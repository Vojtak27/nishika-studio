// =========================================================================
// Převod naskenovaných negativů na pozitiv
//
// 1) Barva filmové podložky (neexponovaný film – okraje, mezery mezi snímky):
//    nejčastější světlá barva skenu (u barevného negativu oranžová).
//    Přepálené pixely (světlo z děr perforace) a natištěný text na okraji
//    filmu se ignorují.
// 2) Optická hustota každého kanálu vůči podložce: D = log10(podložka / hodnota)
//    → podložka = černá, oranžová maska zmizí.
// 3) Každý kanál se roztáhne do nejhustšího místa → vyvážení barev.
// ČB negativ: totéž v jasu.
//
// DŮLEŽITÉ: parametry se počítají ze všech skenů najednou a použijí se stejné
// pro všechny snímky – jinak by se barvy mezi snímky wigglegramu lišily
// a animace by „blikala“.
// =========================================================================

const SAMPLE_TARGET = 500000; // počet vzorků pro statistiky (rychlost)
const CLIP = 250;             // přepálené pixely (díry perforace) se nepočítají
const GAMMA = 0.8;            // lehké zesvětlení středních tónů

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Vzorky pixelů ze všech skenů (bez přepálených). */
function samplePixels(canvases) {
  const pixels = canvases.reduce((a, c) => a + c.width * c.height, 0);
  const step = Math.max(1, Math.floor(pixels / SAMPLE_TARGET));
  const out = [];
  for (const c of canvases) {
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    for (let p = 0; p < d.length / 4; p += step) {
      const i = p * 4;
      if (d[i] >= CLIP && d[i + 1] >= CLIP && d[i + 2] >= CLIP) continue;
      out.push(d[i], d[i + 1], d[i + 2]);
    }
  }
  return new Uint8Array(out);
}

function percentileOf(values, p) {
  const h = new Uint32Array(256);
  for (const v of values) h[v]++;
  const target = values.length * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += h[i];
    if (acc >= target) return i;
  }
  return 255;
}

/**
 * Barva podložky = nejčastější barva mezi světlými pixely (horních 15 % jasu).
 * U barevného negativu jen mezi oranžovými.
 */
function findFilmBase(px, orange) {
  const n = px.length / 3;
  const ys = new Uint8Array(n);
  for (let k = 0; k < n; k++) ys[k] = luma(px[k * 3], px[k * 3 + 1], px[k * 3 + 2]);
  const thr = percentileOf(ys, 0.85);
  const bins = new Uint32Array(4096);
  const sum = new Float64Array(4096 * 3);
  for (let k = 0; k < n; k++) {
    const r = px[k * 3], g = px[k * 3 + 1], b = px[k * 3 + 2];
    if (ys[k] < thr) continue;
    if (orange && r < b * 1.25) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    bins[key]++;
    sum[key * 3] += r; sum[key * 3 + 1] += g; sum[key * 3 + 2] += b;
  }
  let best = 0;
  for (let k = 1; k < 4096; k++) if (bins[k] > bins[best]) best = k;
  if (bins[best] < n * 0.002) return null; // žádná výrazná plocha podložky
  return [0, 1, 2].map(c => sum[best * 3 + c] / bins[best]);
}

/**
 * Odhadne typ skenu.
 * @returns {'color'|'positive'} ČB negativ se automaticky nepozná (vypadá jako pozitiv).
 */
export function detectFilmType(canvases) {
  const px = samplePixels(canvases);
  if (px.length < 300) return 'positive';
  const base = findFilmBase(px, true);
  const channel = (c) => px.filter((_, i) => i % 3 === c);
  const mid = [0, 1, 2].map(c => percentileOf(channel(c), 0.5));
  // barevný negativ: výrazně oranžová podložka a oranžový nádech celého skenu
  const orangeBase = base && base[0] > 90 && base[0] > base[2] * 1.5 && base[1] > base[2] * 1.15;
  const orangeMid = mid[0] > mid[2] * 1.5;
  return orangeBase && orangeMid ? 'color' : 'positive';
}

/** Spočítá společné parametry převodu pro všechny skeny. */
export function computeNegativeParams(canvases, type) {
  const px = samplePixels(canvases);
  let base = findFilmBase(px, type === 'color');
  if (!base) {
    // podložka na skenu není vidět (ořez těsně na snímek) → nejsvětlejší místa
    base = [0, 1, 2].map(c => percentileOf(px.filter((_, i) => i % 3 === c), 0.995));
  }
  if (type === 'bw') {
    const b = luma(base[0], base[1], base[2]);
    base = [b, b, b];
  }
  const density = (v, c) => Math.log10(base[c] / Math.max(v, 0.5));
  // nejhustší místo negativu (= nejsvětlejší v pozitivu), 0,2 % kvůli šumu
  let hi;
  if (type === 'bw') {
    const ys = new Uint8Array(px.length / 3);
    for (let k = 0; k < ys.length; k++) ys[k] = luma(px[k * 3], px[k * 3 + 1], px[k * 3 + 2]);
    const h = Math.max(0.05, density(percentileOf(ys, 0.002), 0));
    hi = [h, h, h];
  } else {
    hi = [0, 1, 2].map(c => Math.max(0.05, density(percentileOf(px.filter((_, i) => i % 3 === c), 0.002), c)));
  }
  return { type, base, hi };
}

/** Převede jeden canvas podle společných parametrů (vrací nový canvas). */
export function convertNegative(src, params) {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const img = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height);
  const d = img.data;

  // tabulka 256 hodnot pro každý kanál → rychlé i pro velké skeny
  const luts = [0, 1, 2].map(c => {
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      const dens = Math.log10(params.base[c] / Math.max(v, 0.5));
      const t = Math.min(1, Math.max(0, dens / params.hi[c]));
      lut[v] = Math.round(255 * Math.pow(t, GAMMA));
    }
    return lut;
  });

  if (params.type === 'bw') {
    for (let i = 0; i < d.length; i += 4) {
      const v = luts[0][Math.round(luma(d[i], d[i + 1], d[i + 2]))];
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  } else {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = luts[0][d[i]];
      d[i + 1] = luts[1][d[i + 1]];
      d[i + 2] = luts[2][d[i + 2]];
    }
  }
  out.getContext('2d', { willReadFrequently: true }).putImageData(img, 0, 0);
  return out;
}
