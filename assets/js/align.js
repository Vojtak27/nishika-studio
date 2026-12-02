// =========================================================================
// Automatické zarovnání snímků (template matching)
//  1) obraz se převede na šedou a normalizuje (průměr 0, rozptyl 1),
//     takže rozdílná expozice snímků nezkresluje výsledek
//  2) hrubé hledání na zmenšeném obraze
//  3) zpřesnění v plném rozlišení (±4 px kolem hrubého odhadu)
// =========================================================================

/** Šedotónový, normalizovaný obraz canvasu v daném měřítku. */
export function normalizedGray(canvas, scale = 1) {
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < g.length; i++) {
    const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    g[i] = v;
    sum += v;
  }
  const mean = sum / g.length;
  let varSum = 0;
  for (let i = 0; i < g.length; i++) {
    g[i] -= mean;
    varSum += g[i] * g[i];
  }
  const std = Math.sqrt(varSum / g.length) || 1;
  for (let i = 0; i < g.length; i++) g[i] /= std;
  return { g, w, h };
}

/**
 * Najde posun (dx, dy), o který je třeba posunout `cur`, aby seděl na `ref`
 * v okolí bodu (ax, ay).
 */
export function matchOffset(ref, cur, ax, ay, halfPatch, searchR, step, cx0 = 0, cy0 = 0) {
  const { w, h } = ref;
  let best = { dx: cx0, dy: cy0, err: Infinity };
  for (let dy = cy0 - searchR; dy <= cy0 + searchR; dy++) {
    for (let dx = cx0 - searchR; dx <= cx0 + searchR; dx++) {
      let err = 0, count = 0;
      for (let py = -halfPatch; py <= halfPatch; py += step) {
        const ry = ay + py, cy = ry - dy;
        if (ry < 0 || ry >= h || cy < 0 || cy >= h) continue;
        const rRow = ry * w, cRow = cy * w;
        for (let px = -halfPatch; px <= halfPatch; px += step) {
          const rx = ax + px, cx = rx - dx;
          if (rx < 0 || rx >= w || cx < 0 || cx >= w) continue;
          err += Math.abs(ref.g[rRow + rx] - cur.g[cRow + cx]);
          count++;
        }
      }
      if (count > 30) {
        const e = err / count;
        if (e < best.err) best = { dx, dy, err: e };
      }
    }
  }
  return best;
}

/**
 * Zarovná snímky 2–4 na snímek 1.
 * @param {HTMLCanvasElement[]} canvases
 * @param {{x:number,y:number}|null} anchor kotevní bod na snímku 1 (v pixelech)
 * @returns {{dx:number,dy:number}[]}
 */
export function autoAlign(canvases, anchor) {
  const W = canvases[0].width, H = canvases[0].height;
  const coarseScale = Math.min(1, 200 / W);
  const fineScale = Math.min(1, 1200 / Math.max(W, H));
  const a = anchor || { x: W / 2, y: H / 2 };

  const refC = normalizedGray(canvases[0], coarseScale);
  const refF = normalizedGray(canvases[0], fineScale);
  const minC = Math.min(refC.w, refC.h);
  const minF = Math.min(refF.w, refF.h);

  const result = [{ dx: 0, dy: 0 }];
  for (let i = 1; i < canvases.length; i++) {
    const curC = normalizedGray(canvases[i], coarseScale);
    const coarse = matchOffset(
      refC, curC,
      Math.round(a.x * coarseScale), Math.round(a.y * coarseScale),
      Math.round(minC * 0.16), Math.round(minC * 0.15), 2
    );
    const curF = normalizedGray(canvases[i], fineScale);
    const k = fineScale / coarseScale;
    const fine = matchOffset(
      refF, curF,
      Math.round(a.x * fineScale), Math.round(a.y * fineScale),
      Math.round(minF * 0.12), Math.max(3, Math.ceil(k)), 2,
      Math.round(coarse.dx * k), Math.round(coarse.dy * k)
    );
    result.push({ dx: Math.round(fine.dx / fineScale), dy: Math.round(fine.dy / fineScale) });
  }
  return result;
}
