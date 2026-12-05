// =========================================================================
// Načítání TIFF souborů (domácí skenery je ukládají často, prohlížeče je
// samy otevřít neumí). Knihovna UTIF (+ pako pro kompresi Deflate) se
// stáhne až při prvním TIFFu – běžné JPG/PNG ji nepotřebují.
// Umí 8 i 16 bitů na kanál, bez komprese, LZW, Deflate i PackBits.
// =========================================================================

let libPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Nepodařilo se načíst ${src}`));
    document.head.appendChild(s);
  });
}

function loadLib() {
  if (!libPromise) {
    const base = new URL('../vendor/', import.meta.url);
    libPromise = loadScript(new URL('pako_inflate.min.js', base).href)
      .then(() => loadScript(new URL('UTIF.js', base).href));
  }
  return libPromise;
}

export const isTiff = (file) =>
  /image\/tiff/i.test(file.type) || /\.tiff?$/i.test(file.name);

/** Dekóduje TIFF soubor do canvasu (vezme největší obrázek v souboru). */
export async function tiffToCanvas(file) {
  await loadLib();
  const UTIF = self.UTIF;
  const buf = await file.arrayBuffer();
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error(`Soubor „${file.name}“ neobsahuje žádný obrázek.`);
  // některé skenery ukládají napřed malý náhled → vybrat největší stránku
  const size = (ifd) => (ifd.t256 ? ifd.t256[0] : 0) * (ifd.t257 ? ifd.t257[0] : 0);
  const ifd = ifds.reduce((a, b) => (size(b) > size(a) ? b : a));
  UTIF.decodeImage(buf, ifd);
  const rgba = UTIF.toRGBA8(ifd);
  const c = document.createElement('canvas');
  c.width = ifd.width;
  c.height = ifd.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), ifd.width, ifd.height), 0, 0);
  return c;
}
