// =========================================================================
// GIF89a enkodér bez závislostí
//  - společná paleta pro všechny snímky (median cut, 256 barev)
//    → barvy mezi snímky „neblikají“, wigglegram je klidný
//  - ordered (Bayer) dithering – stabilní mezi snímky, žádné „jiskření“
//  - LZW komprese dle specifikace GIF89a
// =========================================================================

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Spočítá společnou paletu (median cut) ze seznamu RGBA bufferů. */
export function buildPalette(rgbaList, maxColors = 256) {
  // 15bitový histogram (5 bitů na kanál)
  const hist = new Uint32Array(32768);
  for (const d of rgbaList) {
    const px = d.length / 4;
    const step = Math.max(1, Math.floor(px / 80000)); // vzorkování pro rychlost
    for (let p = 0; p < px; p += step) {
      const i = p * 4;
      hist[((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)]++;
    }
  }
  const colors = [];
  for (let k = 0; k < 32768; k++) if (hist[k]) colors.push(k);

  const ch = (k, c) => (c === 0 ? k >> 10 : c === 1 ? (k >> 5) & 31 : k & 31);

  const makeBox = (list) => {
    const min = [31, 31, 31], max = [0, 0, 0];
    let count = 0;
    for (const k of list) {
      count += hist[k];
      for (let c = 0; c < 3; c++) {
        const v = ch(k, c);
        if (v < min[c]) min[c] = v;
        if (v > max[c]) max[c] = v;
      }
    }
    const ranges = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const axis = ranges.indexOf(Math.max(...ranges));
    return { list, count, axis, range: ranges[axis] };
  };

  let boxes = [makeBox(colors)];
  while (boxes.length < maxColors) {
    // rozdělí krabici s největším rozsahem váženým počtem pixelů
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.list.length < 2 || b.range === 0) continue;
      const score = b.range * Math.sqrt(b.count);
      if (score > best) { best = score; bi = i; }
    }
    if (bi < 0) break;
    const b = boxes[bi];
    const sorted = b.list.slice().sort((p, q) => ch(p, b.axis) - ch(q, b.axis));
    let acc = 0, cut = 1;
    for (let i = 0; i < sorted.length - 1; i++) {
      acc += hist[sorted[i]];
      if (acc >= b.count / 2) { cut = i + 1; break; }
      cut = i + 1;
    }
    boxes.splice(bi, 1, makeBox(sorted.slice(0, cut)), makeBox(sorted.slice(cut)));
  }

  const palette = new Uint8Array(256 * 3);
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0;
    for (const k of b.list) {
      const w = hist[k];
      r += (ch(k, 0) * 8 + 4) * w;
      g += (ch(k, 1) * 8 + 4) * w;
      bl += (ch(k, 2) * 8 + 4) * w;
    }
    const n = b.count || 1;
    palette[i * 3] = Math.round(r / n);
    palette[i * 3 + 1] = Math.round(g / n);
    palette[i * 3 + 2] = Math.round(bl / n);
  });
  return { palette, size: boxes.length };
}

/** Převede RGBA na indexy palety s ordered ditheringem. */
export function indexFrame(rgba, width, palette, paletteSize, ditherStrength = 10) {
  const cache = new Int16Array(32768).fill(-1);
  const nearest = (key) => {
    let idx = cache[key];
    if (idx >= 0) return idx;
    const r = (key >> 10) * 8 + 4, g = ((key >> 5) & 31) * 8 + 4, b = (key & 31) * 8 + 4;
    let best = Infinity;
    for (let i = 0; i < paletteSize; i++) {
      const dr = r - palette[i * 3], dg = g - palette[i * 3 + 1], db = b - palette[i * 3 + 2];
      const dist = 2 * dr * dr + 4 * dg * dg + 3 * db * db; // vážení dle citlivosti oka
      if (dist < best) { best = dist; idx = i; }
    }
    cache[key] = idx;
    return idx;
  };

  const out = new Uint8Array(rgba.length / 4);
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const x = p % width, y = (p / width) | 0;
    const t = (BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.47) * ditherStrength;
    const r = clamp(rgba[i] + t), g = clamp(rgba[i + 1] + t), b = clamp(rgba[i + 2] + t);
    out[p] = nearest(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
  }
  return out;
}

/** LZW komprese indexů, vrací pole bajtů včetně sub-bloků. */
export function lzwEncode(indexStream, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const out = [];
  let bitBuf = 0, bitCount = 0;

  const writeBits = (code, size) => {
    bitBuf |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();

  writeBits(clearCode, codeSize);
  let prefix = indexStream[0];

  for (let i = 1; i < indexStream.length; i++) {
    const k = indexStream[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    writeBits(prefix, codeSize);
    if (nextCode < 4096) {
      dict.set(key, nextCode++);
      if (nextCode > 1 << codeSize && codeSize < 12) codeSize++;
    } else {
      writeBits(clearCode, codeSize);
      dict = new Map();
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
    }
    prefix = k;
  }
  writeBits(prefix, codeSize);
  writeBits(eoiCode, codeSize);
  if (bitCount > 0) out.push(bitBuf & 0xff);

  const blocks = [minCodeSize];
  for (let i = 0; i < out.length; i += 255) {
    const chunk = out.slice(i, i + 255);
    blocks.push(chunk.length);
    for (let j = 0; j < chunk.length; j++) blocks.push(chunk[j]);
  }
  blocks.push(0);
  return blocks;
}

/**
 * Sestaví animovaný GIF.
 * @param {Uint8ClampedArray[]} frames RGBA data jednotlivých snímků (stejné rozměry)
 * @param {number} w šířka, @param {number} h výška
 * @param {number} delayMs prodleva snímku
 * @param {(pct:number)=>Promise<void>|void} onProgress
 */
export async function encodeGIF(frames, w, h, delayMs, onProgress = () => {}) {
  const { palette, size } = buildPalette(frames);
  const bytes = [];
  const pushStr = (s) => { for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i)); };
  const push16 = (v) => bytes.push(v & 0xff, (v >> 8) & 0xff);

  pushStr('GIF89a');
  push16(w);
  push16(h);
  bytes.push(0xf7, 0x00, 0x00); // globální tabulka barev, 256 položek
  for (let i = 0; i < palette.length; i++) bytes.push(palette[i]);

  // NETSCAPE2.0 – nekonečná smyčka
  bytes.push(0x21, 0xff, 0x0b);
  pushStr('NETSCAPE2.0');
  bytes.push(0x03, 0x01, 0x00, 0x00, 0x00);

  const delayCs = Math.max(2, Math.round(delayMs / 10));
  for (let f = 0; f < frames.length; f++) {
    await onProgress((f + 1) / frames.length);
    const indexed = indexFrame(frames[f], w, palette, size);
    bytes.push(0x21, 0xf9, 0x04, 0x04); // Graphic Control Extension
    push16(delayCs);
    bytes.push(0x00, 0x00);
    bytes.push(0x2c); // Image Descriptor
    push16(0); push16(0); push16(w); push16(h);
    bytes.push(0x00);
    const lzw = lzwEncode(indexed, 8);
    for (let j = 0; j < lzw.length; j++) bytes.push(lzw[j]);
  }
  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
}
