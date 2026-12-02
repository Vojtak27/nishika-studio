// =========================================================================
// Automatické nalezení políček na skenu (pás se 4 políčky nebo dvojice)
//
// Mezery mezi políčky a okraje skenu jsou „prázdné“ sloupce: mají v sobě
// skoro žádnou kresbu (nízký rozptyl jasu shora dolů). Políčka Nishiky
// jsou stejně široká a pravidelně rozmístěná, takže stačí najít kombinaci
// (vnější okraj, mezera), při které do okrajů a mezer padne co nejvíc
// prázdných sloupců a co nejméně sloupců s kresbou. Stejně se pak hledá
// horní a dolní okraj podle řádků, zkontrolovaný proti formátu políčka
// Nishiky N8000 (poměr stran cca 0,82, na výšku).
//
// Parametry odpovídají posuvníkům v UI (procenta šířky/výšky skenu).
// =========================================================================

const ANALYSIS_MAX = 1000; // analyzuje se zmenšená kopie (rychlost)

function lumaImage(canvas) {
  const scale = Math.min(1, ANALYSIS_MAX / Math.max(canvas.width, canvas.height));
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const y = new Float32Array(w * h);
  for (let i = 0; i < y.length; i++) y[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { y, w, h };
}

/** Míra kresby v každém sloupci (x0..x1) nebo řádku – směrodatná odchylka jasu. */
function profile(img, axis, from, to) {
  const { y, w, h } = img;
  const len = axis === 'col' ? w : h;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0, s2 = 0, n = 0;
    for (let j = from; j < to; j++) {
      const v = axis === 'col' ? y[j * w + i] : y[i * w + j];
      s += v; s2 += v * v; n++;
    }
    const m = s / n;
    out[i] = Math.sqrt(Math.max(0, s2 / n - m * m));
  }
  // lehké vyhlazení (3 px)
  const sm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    sm[i] = (out[Math.max(0, i - 1)] + out[i] + out[Math.min(len - 1, i + 1)]) / 3;
  }
  return sm;
}

/** Prefixové součty „zisku“: prázdný sloupec +, sloupec s kresbou −. */
function gainPrefix(prof) {
  const sorted = Array.from(prof).sort((a, b) => a - b);
  // mezery bývají jen pár procent šířky → spodní percentil musí být nízko
  const lo = sorted[Math.floor(sorted.length * 0.01)];
  const md = sorted[Math.floor(sorted.length * 0.5)];
  const T = lo + 0.3 * (md - lo);
  const scale = Math.max(1, md - lo);
  const P = new Float64Array(prof.length + 1);
  for (let i = 0; i < prof.length; i++) P[i + 1] = P[i] + (T - prof[i]) / scale;
  return { P, T, contrast: (md - lo) };
}

const sumRange = (P, a, b) => {
  const lo = Math.max(0, Math.min(P.length - 1, Math.round(a)));
  const hi = Math.max(0, Math.min(P.length - 1, Math.round(b)));
  return hi > lo ? P[hi] - P[lo] : 0;
};

/**
 * @param {HTMLCanvasElement} canvas sken
 * @param {number} n počet políček vedle sebe (4 = pás, 2 = dvojice)
 * @param {{oxMax:number,gapMax:number,oyMax:number}} limits maxima posuvníků v %
 * @returns {{ox:number,gap:number,ot:number,ob:number,ok:boolean}} hodnoty v %
 */
export function detectFrames(canvas, n, limits) {
  const img = lumaImage(canvas);
  const { w, h } = img;

  // --- vodorovně: okraje + mezery ---
  const colP = gainPrefix(profile(img, 'col', Math.round(h * 0.1), Math.round(h * 0.9)));
  let best = { score: -Infinity, ox: 0, gap: 0 };
  const STEP = 0.1;
  for (let ox = 0; ox <= limits.oxMax + 1e-9; ox += STEP) {
    for (let gap = 0; gap <= limits.gapMax + 1e-9; gap += STEP) {
      const oxPx = (ox / 100) * w, gapPx = (gap / 100) * w;
      const fw = (w - 2 * oxPx - (n - 1) * gapPx) / n;
      if (fw < w * 0.1) continue;
      let score = sumRange(colP.P, 0, oxPx) + sumRange(colP.P, w - oxPx, w);
      for (let k = 1; k < n; k++) {
        const g0 = oxPx + k * fw + (k - 1) * gapPx;
        score += sumRange(colP.P, g0, g0 + gapPx);
      }
      if (score > best.score + 1e-9) best = { score, ox, gap };
    }
  }

  // --- svisle: horní a dolní okraj ---
  // Okraj = souvislý pás řádků od kraje skenu, které jsou bez kresby a mají
  // barvu filmové podložky (tu známe z nalezených mezer). Hledání jen podle
  // „prázdnosti“ by si pletlo okraj s jednolitou oblohou.
  const oxPx = (best.ox / 100) * w, gapPx = (best.gap / 100) * w;
  const fw = (w - 2 * oxPx - (n - 1) * gapPx) / n;
  const emptyCols = [];
  for (let x = 0; x < w; x++) {
    const inMargin = x < oxPx - 1 || x > w - oxPx + 1;
    let inGap = false;
    for (let k = 1; k < n && !inGap; k++) {
      const g0 = oxPx + k * fw + (k - 1) * gapPx;
      inGap = x > g0 + 1 && x < g0 + gapPx - 1;
    }
    if (inMargin || inGap) emptyCols.push(x);
  }
  let base = null;
  if (emptyCols.length) {
    let s = 0, cnt = 0;
    for (const x of emptyCols) for (let yy = Math.round(h * 0.2); yy < Math.round(h * 0.8); yy++) { s += img.y[yy * w + x]; cnt++; }
    base = s / cnt;
  }
  const x0 = Math.round(oxPx + fw * 0.1), x1 = Math.round(oxPx + (n - 1) * (fw + gapPx) + fw * 0.9);
  const rowStd = profile(img, 'row', x0, x1);
  const rowMean = new Float32Array(h);
  for (let yy = 0; yy < h; yy++) {
    let s = 0;
    for (let x = x0; x < x1; x++) s += img.y[yy * w + x];
    rowMean[yy] = s / Math.max(1, x1 - x0);
  }
  const isMarginRow = (yy) => rowStd[yy] < colP.T * 1.2 && (base === null || Math.abs(rowMean[yy] - base) < 8);
  const maxRows = Math.round((limits.oyMax / 100) * h);
  let top = 0; while (top < maxRows && isMarginRow(top)) top++;
  let bottom = 0; while (bottom < maxRows && isMarginRow(h - 1 - bottom)) bottom++;
  // Kontrola podle formátu Nishiky N8000 / Nimsla: obrazové políčko má
  // na skenech poměr šířka : výška ≈ 0,82 (cca 18 × 22 mm, na výšku).
  // Když okraje nalezené podle barvy dávají nesmyslný poměr (např. tmavá
  // obloha splynula s filmem), dopočítá se výška políčka ze šířky.
  const FRAME_RATIO = 18 / 22;
  const ratio = fw / Math.max(1, h - top - bottom);
  if (ratio < FRAME_RATIO * 0.94 || ratio > FRAME_RATIO * 1.06) {
    const fh = Math.min(h, fw / FRAME_RATIO);
    // Tmavá obloha okraj vždy jen prodlouží, nikdy nezkrátí → kratšímu
    // z obou nalezených okrajů věříme, druhý dopočítáme z poměru stran.
    if (top <= bottom) bottom = Math.max(0, h - fh - top);
    else top = Math.max(0, h - fh - bottom);
    if (top + bottom + fh > h + 1) top = bottom = Math.max(0, (h - fh) / 2);
  }
  const pctY = (px) => (px > 0 ? Math.min(limits.oyMax, ((px + 1) / h) * 100) : 0);
  const bestY = { ot: pctY(top), ob: pctY(bottom) };

  const round = (v) => Math.round(v * 10) / 10;
  // malá rezerva: měkké okraje mezer by jinak nechaly v políčku tmavý proužek,
  // který by se ve wigglegramu viditelně třásl (oříznutí pár px obrazu nevadí)
  const pad = (v, by) => (v > 0 ? v + by : 0);
  return {
    ox: round(pad(best.ox, 0.2)),
    gap: round(pad(best.gap, 0.4)),
    ot: round(pad(bestY.ot, 0.3)),
    ob: round(pad(bestY.ob, 0.3)),
    // „ok“ = našly se opravdu prázdné pásy (jinak necháme posuvníky být)
    ok: best.score > 0.5 && colP.contrast > 2
  };
}
