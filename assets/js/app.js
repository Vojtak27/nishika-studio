// =========================================================================
// NISHIKA N8000 STUDIO – klientská aplikace (vše běží v prohlížeči)
// =========================================================================
import { autoAlign } from './align.js?v=0.6.0';
import { encodeGIF } from './gif.js?v=0.6.0';
import { detectFrames } from './slicing.js?v=0.6.0';
import { detectFilmType, computeNegativeParams, convertNegative } from './negative.js?v=0.6.0';
import { isTiff, tiffToCanvas } from './tiff.js?v=0.6.0';
import * as store from './store.js?v=0.6.0';

export const APP_VERSION = '0.6.0';
const IMPORT_MAX_DIM = 1400; // max. rozměr jednoho snímku po importu (px)

const state = {
  step: 0, // 0 = galerie, 1–4 = kroky editoru
  editing: null, // { projectId, photoId|null, createdAt?, saved } – fotka, na které se pracuje
  galleryProjectId: null, // otevřený projekt v galerii (null = seznam projektů)
  filmType: 'positive', // 'positive' | 'color' (barevný negativ) | 'bw' (ČB negativ)
  filmTypeManual: false, // uživatel typ zvolil ručně → nepřepisovat automatikou
  importMode: '2pairs', // '2pairs' (typický výstup z laborky) | '1strip' | '4files'
  rawFour: [null, null, null, null], // HTMLImageElement or HTMLCanvasElement
  rawPairs: [null, null],
  rawStrip: null,
  // 4 working frames after import/slicing
  frames: [], // [{ canvas, dx, dy, rot, anchor: {x,y}|null, gain }]
  processedFrames: [], // 4 final cropped/edited canvases for Step 4 & Export
  selectedFrame: 1,
  alignMode: 'auto', // 'auto' | 'manual'
  onionSkin: true,
  // ťukání kotevních bodů: pass 0 = bod A, pass 1 = bod B (jen u varianty se 2 body)
  quickAnchor: { active: false, twoPoint: false, pass: 0, step: 0, points: [[], []] },
  edits: {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    vignette: 15,
    grain: 10,
    matchExposure: true,
    autoCrop: true,
    aspectRatio: 'orig' // 'orig' | '4:5' | '1:1' | '9:16'
  },
  preview: {
    mode: 'wiggle', // 'wiggle' | 'gyro'
    playing: true,
    speed: 130,
    loopType: 'bounce', // 'bounce' | 'loop'
    wiggleIndex: 0,
    lastTick: 0,
    gyroActive: false,
    gyroZero: null, // null = vycentruje se při první události gyroskopu
    gyroLastGamma: 0,
    gyroSensitivity: 25,
    gyroBlend: 'smooth', // 'smooth' | 'sharp'
    gyroPos: 1.5, // 0..3 continuous
    fullscreen: false
  }
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// =========================================================================
// TOAST NOTIFICATIONS (No alert/confirm)
// =========================================================================
function showToast(msg, type = 'info', duration = 3200) {
  const container = $('#toast-container');
  const el = document.createElement('div');
  const colors = {
    info: 'bg-panelLight border-zinc-700 text-white',
    success: 'bg-emerald-950/95 border-emerald-600/60 text-emerald-100',
    warn: 'bg-amber-950/95 border-kodak/60 text-amber-100',
    error: 'bg-red-950/95 border-red-600/60 text-red-100'
  };
  el.className = `pointer-events-auto px-4 py-3 rounded-xl border text-xs sm:text-sm font-medium shadow-xl backdrop-blur transition-all duration-300 translate-x-4 opacity-0 ${colors[type] || colors.info}`;
  el.textContent = msg;
  container.appendChild(el);
  requestAnimationFrame(() => {
    el.classList.remove('translate-x-4', 'opacity-0');
  });
  setTimeout(() => {
    el.classList.add('opacity-0', 'translate-x-4');
    setTimeout(() => el.remove(), 300);
  }, duration);
}

// =========================================================================
// NAVIGATION & STEP MANAGEMENT
// =========================================================================
function goToStep(stepNum) {
  if (stepNum === 0) {
    state.step = 0;
    $$('.step-panel').forEach(p => p.classList.add('hidden'));
    $('#step-0').classList.remove('hidden');
    updateStepNav(0);
    updateEditingBanner();
    renderGallery();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  stopGalleryAnimation();
  if (stepNum > 1 && state.frames.length < 4) {
    showToast('Nejdříve nahraj 4 fotky nebo spusť Demo režim.', 'warn');
    return;
  }
  state.step = stepNum;
  $$('.step-panel').forEach(p => p.classList.add('hidden'));
  $(`#step-${stepNum}`).classList.remove('hidden');
  if (state.editing && stepNum < 4) state.editing.saved = false;
  updateStepNav(stepNum);
  updateEditingBanner();

  if (stepNum === 2) {
    renderAlignCanvas();
  } else if (stepNum === 3) {
    renderEditPreview(0);
  } else if (stepNum === 4) {
    buildProcessedFrames();
    render3DStage();
    updateSaveCard();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateStepNav(stepNum) {
  $$('.step-btn').forEach(btn => {
    const s = Number(btn.dataset.step);
    const badge = btn.querySelector('span');
    if (s === stepNum) {
      btn.className = 'step-btn flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium whitespace-nowrap transition bg-kodak text-black shadow';
      badge.className = 'w-5 h-5 rounded-full bg-black/20 flex items-center justify-center text-xs font-bold';
    } else {
      btn.className = 'step-btn flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium whitespace-nowrap transition bg-panel text-zinc-400 hover:text-white border border-zinc-800';
      badge.className = 'w-5 h-5 rounded-full bg-zinc-800 flex items-center justify-center text-xs font-bold';
    }
  });
}

$$('.step-btn').forEach(b => b.addEventListener('click', () => goToStep(Number(b.dataset.step))));
$$('.goto-btn').forEach(b => b.addEventListener('click', () => goToStep(Number(b.dataset.goto))));
$('#btn-step1-next').addEventListener('click', () => goToStep(2));

// =========================================================================
// DEMO GENERATOR (4 REALISTIC 3D PARALLAX FRAMES)
// =========================================================================
function generateDemoFrames() {
  const W = 480, H = 640;
  const demoCanvases = [];
  // Deliberate realistic Nishika offsets & exposure variance so user can test Auto-Align & Exposure Match
  const deliberateOffsets = [
    { ox: 0, oy: 0, exp: 1.0 },
    { ox: 14, oy: -8, exp: 0.92 },
    { ox: -12, oy: 10, exp: 1.06 },
    { ox: 16, oy: 6, exp: 0.95 }
  ];

  for (let i = 0; i < 4; i++) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    // Camera horizontal baseline shift (-1.5, -0.5, +0.5, +1.5)
    const camX = (i - 1.5);
    const { ox, oy, exp } = deliberateOffsets[i];

    ctx.save();
    ctx.translate(ox, oy);

    // 1. Far Background (Sky & Warm Studio Gradient) - shifts strongly
    const bgShift = camX * 22;
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#181424');
    skyGrad.addColorStop(0.45, '#3b2038');
    skyGrad.addColorStop(0.75, '#a84a28');
    skyGrad.addColorStop(1, '#1a1518');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-40, -40, W + 80, H + 80);

    // Glowing Sun / Neon Ring in background
    ctx.save();
    ctx.translate(W * 0.5 + bgShift, H * 0.32);
    const sunGrad = ctx.createRadialGradient(0, 0, 10, 0, 0, 120);
    sunGrad.addColorStop(0, '#fde68a');
    sunGrad.addColorStop(0.45, '#f59e0b');
    sunGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 120, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Distant Retro Mountains
    ctx.fillStyle = '#251829';
    ctx.beginPath();
    ctx.moveTo(-60, H * 0.65);
    ctx.lineTo(W * 0.22 + bgShift * 0.85, H * 0.44);
    ctx.lineTo(W * 0.52 + bgShift * 0.85, H * 0.56);
    ctx.lineTo(W * 0.82 + bgShift * 0.85, H * 0.41);
    ctx.lineTo(W + 80, H * 0.65);
    ctx.lineTo(W + 80, H + 40);
    ctx.lineTo(-60, H + 40);
    ctx.closePath();
    ctx.fill();

    // Retro Perspective Grid Floor
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y < 8; y++) {
      const py = H * 0.64 + y * y * 4.5;
      ctx.beginPath();
      ctx.moveTo(-40, py);
      ctx.lineTo(W + 40, py);
      ctx.stroke();
    }
    for (let x = -5; x <= 5; x++) {
      ctx.beginPath();
      ctx.moveTo(W * 0.5 + bgShift * 0.8 + x * 24, H * 0.64);
      ctx.lineTo(W * 0.5 + x * 110 - camX * 14, H + 40);
      ctx.stroke();
    }

    // 2. Midground Focal Subject (Stylized Retro 3D Camera on Pedestal) - near zero shift!
    const midShift = camX * 2;
    const cx = W * 0.5 + midShift;
    const cy = H * 0.52;

    // Pedestal shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 125, 115, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Camera body (with slight 3D side perspective)
    const sideDepth = camX * 7;
    ctx.fillStyle = '#18181b';
    roundRect(ctx, cx - 108 + sideDepth, cy - 62, 216, 124, 16);
    ctx.fill();

    ctx.fillStyle = '#27272a';
    ctx.strokeStyle = '#52525b';
    ctx.lineWidth = 2;
    roundRect(ctx, cx - 108, cy - 62, 216, 124, 16);
    ctx.fill();
    ctx.stroke();

    // Top silver plate
    ctx.fillStyle = '#d4d4d8';
    roundRect(ctx, cx - 104, cy - 60, 208, 28, 10);
    ctx.fill();

    // Gold stripe
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(cx - 106, cy - 34, 212, 5);

    // Nishika N8000 label
    ctx.fillStyle = '#18181b';
    ctx.font = 'bold 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NISHIKA N8000 • 3D', cx, cy - 41);

    // 4 Lenses
    for (let l = 0; l < 4; l++) {
      const lx = cx - 66 + l * 44;
      const ly = cy + 12;
      ctx.fillStyle = '#09090b';
      ctx.beginPath();
      ctx.arc(lx, ly, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#71717a';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Glass reflection
      const lensGrad = ctx.createRadialGradient(lx - 4, ly - 4, 2, lx, ly, 12);
      lensGrad.addColorStop(0, '#38bdf8');
      lensGrad.addColorStop(0.5, '#1e3a8a');
      lensGrad.addColorStop(1, '#09090b');
      ctx.fillStyle = lensGrad;
      ctx.beginPath();
      ctx.arc(lx, ly, 11, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath();
      ctx.arc(lx - 3.5, ly - 3.5, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Red LED indicator (great anchor point!)
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(cx, cy - 16, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // 3. Foreground Elements (Floating Bokeh & Film Strip) - shifts strongly in OPPOSITE direction
    const fgShift = -camX * 32;

    // Warm bokeh circles
    const bokehs = [
      { x: 85, y: 140, r: 34, col: 'rgba(245, 158, 11, 0.25)' },
      { x: 390, y: 185, r: 46, col: 'rgba(239, 68, 68, 0.20)' },
      { x: 105, y: 525, r: 40, col: 'rgba(251, 191, 36, 0.22)' },
      { x: 375, y: 510, r: 28, col: 'rgba(56, 189, 248, 0.22)' }
    ];
    bokehs.forEach(b => {
      ctx.fillStyle = b.col;
      ctx.beginPath();
      ctx.arc(b.x + fgShift, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Subtle exposure difference simulation
    if (exp !== 1.0) {
      ctx.fillStyle = exp < 1 ? `rgba(0,0,0,${(1 - exp) * 1.4})` : `rgba(255,245,230,${(exp - 1) * 1.2})`;
      ctx.fillRect(-40, -40, W + 80, H + 80);
    }

    ctx.restore();
    demoCanvases.push(c);
  }

  loadFramesIntoWorkspace(demoCanvases);
  state.rawFour = demoCanvases;
  state.filmType = 'positive';
  state.filmTypeManual = false;
  updateFilmTypeUI();
  render4FileSlots();
  showToast('Demo 3D fotky načteny! Zkus tlačítko "Automaticky zarovnat vše".', 'success');
  goToStep(2);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

$('#btn-load-demo').addEventListener('click', generateDemoFrames);
$('#btn-header-demo').addEventListener('click', generateDemoFrames);

// =========================================================================
// STEP 1: IMPORT & SLICING LOGIC
// =========================================================================
function loadImageFromFile(file) {
  if (isTiff(file)) return tiffToCanvas(file);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Soubor „${file.name}“ nelze načíst jako obrázek.`));
    };
    img.src = url;
  });
}

// Obalí obsluhu výběru souborů: chyby ukáže v toastu a vynuluje input,
// aby šel stejný soubor vybrat znovu.
function fileHandler(fn) {
  return async (e) => {
    try {
      await fn(e);
    } catch (err) {
      console.error(err);
      showToast(`${err.message || 'Obrázek se nepodařilo načíst.'} Zkus JPG nebo PNG (HEIC prohlížeče často neumí).`, 'error');
    } finally {
      e.target.value = '';
    }
  };
}

function imageToCanvas(img, maxDim = IMPORT_MAX_DIM) {
  let w = img.width || img.naturalWidth;
  let h = img.height || img.naturalHeight;
  if (w > maxDim || h > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, w, h);
  return c;
}

function loadFramesIntoWorkspace(canvases) {
  // Normalize all 4 frames to the size of frame 1
  const targetW = canvases[0].width;
  const targetH = canvases[0].height;
  state.frames = canvases.map(src => {
    const c = document.createElement('canvas');
    c.width = targetW;
    c.height = targetH;
    c.getContext('2d').drawImage(src, 0, 0, targetW, targetH);
    return { canvas: c, dx: 0, dy: 0, rot: 0, anchor: null, gain: 1 };
  });
  computeExposureMatch();
  $('#btn-step1-next').disabled = false;
}

// Import Mode Tabs
$$('.import-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.importMode = btn.dataset.importMode;
    $$('.import-mode-btn').forEach(b => {
      b.className = 'import-mode-btn py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium text-zinc-400 hover:text-white transition';
    });
    btn.className = 'import-mode-btn py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium bg-panelLight text-white shadow transition';
    $$('.import-box').forEach(box => box.classList.add('hidden'));
    $(`#import-${state.importMode}`).classList.remove('hidden');
  });
});

// =========================================================================
// NEGATIV / POZITIV
// Originály skenů se uchovávají (canvas.__src), převod jde kdykoli přepnout.
// Parametry převodu jsou společné pro všechny skeny aktuálního režimu.
// =========================================================================
function currentRaws() {
  if (state.importMode === '4files') return { list: state.rawFour, set: (i, c) => { state.rawFour[i] = c; } };
  if (state.importMode === '2pairs') return { list: state.rawPairs, set: (i, c) => { state.rawPairs[i] = c; } };
  return { list: [state.rawStrip], set: (_, c) => { state.rawStrip = c; } };
}

function updateFilmTypeUI() {
  $$('.film-type-btn').forEach(b => {
    const on = b.dataset.filmType === state.filmType;
    b.classList.toggle('bg-kodak', on);
    b.classList.toggle('text-black', on);
    b.classList.toggle('text-zinc-300', !on);
  });
}

function applyFilmType(detect = false) {
  const { list, set } = currentRaws();
  const originals = list.map(c => (c ? c.__src || c : null));
  const loaded = originals.filter(Boolean);
  if (!loaded.length) { updateFilmTypeUI(); return; }
  if (detect && !state.filmTypeManual) {
    const detected = detectFilmType(loaded);
    if (detected !== state.filmType) {
      state.filmType = detected;
      if (detected === 'color') showToast('Rozpoznán barevný negativ – převádím na pozitiv. Přepnout jde nahoře.', 'info', 4500);
    }
  }
  const params = state.filmType === 'positive' ? null : computeNegativeParams(loaded, state.filmType);
  originals.forEach((orig, i) => {
    if (!orig) return;
    const c = params ? convertNegative(orig, params) : orig;
    c.__src = orig;
    set(i, c);
  });
  updateFilmTypeUI();
}

$$('.film-type-btn').forEach(btn => btn.addEventListener('click', () => {
  state.filmType = btn.dataset.filmType;
  state.filmTypeManual = true;
  applyFilmType(false);
  // překreslit náhled aktuálního režimu
  if (state.importMode === '4files') syncFourFiles();
  else if (state.importMode === '2pairs' && state.rawPairs.every(Boolean)) drawPairPreviews();
  else if (state.importMode === '1strip' && state.rawStrip) drawStripPreview();
}));

// Mode A: 4 Separate Files
function render4FileSlots() {
  const container = $('#slots-4files');
  container.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const item = state.rawFour[i];
    const card = document.createElement('div');
    card.className = 'bg-darkroom border border-zinc-800 rounded-xl p-2 flex flex-col gap-2';

    const previewWrap = document.createElement('div');
    previewWrap.className = 'aspect-[3/4] rounded-lg overflow-hidden bg-zinc-900 border border-zinc-800 flex items-center justify-center relative';

    if (item) {
      const thumb = document.createElement('canvas');
      thumb.width = 240;
      thumb.height = 320;
      const tctx = thumb.getContext('2d');
      tctx.drawImage(item, 0, 0, 240, 320);
      thumb.className = 'w-full h-full object-cover';
      previewWrap.appendChild(thumb);
    } else {
      previewWrap.innerHTML = `<span class="text-xs text-zinc-500">Snímek ${i + 1}</span>`;
    }

    const controls = document.createElement('div');
    controls.className = 'flex items-center justify-between gap-1';
    controls.innerHTML = `
      <button class="swap-left px-2 py-1 rounded-lg bg-panelLight text-xs text-zinc-300 hover:text-white disabled:opacity-30" ${i === 0 ? 'disabled' : ''}>←</button>
      <label class="flex-1 text-center py-1 rounded-lg bg-panelLight hover:bg-zinc-700 text-[11px] font-medium text-zinc-200 cursor-pointer">
        ${item ? 'Změnit' : 'Nahrát'}
        <input type="file" accept="image/*" class="hidden single-file-input" data-idx="${i}">
      </label>
      <button class="swap-right px-2 py-1 rounded-lg bg-panelLight text-xs text-zinc-300 hover:text-white disabled:opacity-30" ${i === 3 ? 'disabled' : ''}>→</button>
    `;

    controls.querySelector('.swap-left').addEventListener('click', () => {
      if (i > 0) {
        [state.rawFour[i - 1], state.rawFour[i]] = [state.rawFour[i], state.rawFour[i - 1]];
        syncFourFiles();
      }
    });
    controls.querySelector('.swap-right').addEventListener('click', () => {
      if (i < 3) {
        [state.rawFour[i + 1], state.rawFour[i]] = [state.rawFour[i], state.rawFour[i + 1]];
        syncFourFiles();
      }
    });
    controls.querySelector('.single-file-input').addEventListener('change', fileHandler(async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const img = await loadImageFromFile(f);
      state.rawFour[i] = imageToCanvas(img, IMPORT_MAX_DIM);
      applyFilmType(true);
      syncFourFiles();
    }));

    card.appendChild(previewWrap);
    card.appendChild(controls);
    container.appendChild(card);
  }
}

function syncFourFiles() {
  render4FileSlots();
  if (state.rawFour.every(Boolean)) {
    loadFramesIntoWorkspace(state.rawFour);
    showToast('Všechny 4 snímky připraveny!', 'success');
  }
}

$('#input-4files').addEventListener('change', fileHandler(async (e) => {
  // seřadit podle názvu – skeny bývají číslované 01, 02, 03, 04
  const files = Array.from(e.target.files)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .slice(0, 4);
  if (!files.length) return;
  for (let i = 0; i < files.length; i++) {
    const img = await loadImageFromFile(files[i]);
    state.rawFour[i] = imageToCanvas(img, IMPORT_MAX_DIM);
  }
  applyFilmType(true);
  syncFourFiles();
}));

render4FileSlots();

// Mode B: 2 Pairs
function drawPairPreviews() {
  const ox = Number($('#slice-pair-ox').value) / 100;
  const ot = Number($('#slice-pair-ot').value) / 100;
  const ob = Number($('#slice-pair-ob').value) / 100;
  const gap = Number($('#slice-pair-gap').value) / 100;
  $('#val-pair-ox').textContent = `${$('#slice-pair-ox').value}%`;
  $('#val-pair-ot').textContent = `${$('#slice-pair-ot').value}%`;
  $('#val-pair-ob').textContent = `${$('#slice-pair-ob').value}%`;
  $('#val-pair-gap').textContent = `${$('#slice-pair-gap').value}%`;

  [0, 1].forEach(idx => {
    const img = state.rawPairs[idx];
    if (!img) return;
    const c = $(`#canvas-pair-${idx}`);
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);

    const usableW = img.width * (1 - 2 * ox - gap);
    const fw = usableW / 2;
    const fh = img.height * (1 - ot - ob);
    const y0 = img.height * ot;

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = Math.max(3, img.width * 0.005);
    for (let k = 0; k < 2; k++) {
      const x0 = img.width * ox + k * (fw + img.width * gap);
      ctx.strokeRect(x0, y0, fw, fh);
    }
  });
}

$('#input-2pairs').addEventListener('change', fileHandler(async (e) => {
  const files = Array.from(e.target.files)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .slice(0, 2);
  if (!files.length) return;
  const load = async (f) => imageToCanvas(await loadImageFromFile(f), IMPORT_MAX_DIM * 2);
  if (files.length === 2) {
    state.rawPairs = [await load(files[0]), await load(files[1])];
  } else if (!state.rawPairs[0] || state.rawPairs[1]) {
    // první ze dvou postupně vybíraných skenů
    state.rawPairs = [await load(files[0]), null];
    showToast('První sken načten – teď vyber druhý (snímky 3 + 4).', 'info', 4000);
    return;
  } else {
    state.rawPairs[1] = await load(files[0]);
  }
  $('#preview-2pairs-wrap').classList.remove('hidden');
  applyFilmType(true);
  autoDetectSlices('2pairs');
}));

$('#btn-swap-pairs').addEventListener('click', () => {
  if (!state.rawPairs[0] || !state.rawPairs[1]) return;
  state.rawPairs = [state.rawPairs[1], state.rawPairs[0]];
  drawPairPreviews();
  showToast('Pořadí skenů prohozeno.', 'info');
});

['#slice-pair-ox', '#slice-pair-ot', '#slice-pair-ob', '#slice-pair-gap'].forEach(id => {
  $(id).addEventListener('input', drawPairPreviews);
});

$('#btn-apply-2pairs').addEventListener('click', () => {
  if (!state.rawPairs[0] || !state.rawPairs[1]) return;
  const ox = Number($('#slice-pair-ox').value) / 100;
  const ot = Number($('#slice-pair-ot').value) / 100;
  const ob = Number($('#slice-pair-ob').value) / 100;
  const gap = Number($('#slice-pair-gap').value) / 100;
  const sliced = [];
  state.rawPairs.forEach(img => {
    const fw = (img.width * (1 - 2 * ox - gap)) / 2;
    const fh = img.height * (1 - ot - ob);
    const y0 = img.height * ot;
    for (let k = 0; k < 2; k++) {
      const x0 = img.width * ox + k * (fw + img.width * gap);
      const c = document.createElement('canvas');
      c.width = Math.round(fw);
      c.height = Math.round(fh);
      c.getContext('2d').drawImage(img, x0, y0, fw, fh, 0, 0, c.width, c.height);
      sliced.push(c);
    }
  });
  loadFramesIntoWorkspace(sliced);
  showToast('2 dvojice úspěšně rozřezány na 4 snímky!', 'success');
  goToStep(2);
});

// Automatické nalezení políček – nastaví posuvníky, uživatel jen zkontroluje
function setSlider(id, value) {
  const el = $(id);
  el.value = Math.min(Number(el.max), Math.max(Number(el.min), value));
}
function autoDetectSlices(mode) {
  const isStrip = mode === '1strip';
  const sources = isStrip ? [state.rawStrip] : state.rawPairs;
  if (!sources.every(Boolean)) return;
  const prefix = isStrip ? '#slice-strip-' : '#slice-pair-';
  const limits = {
    oxMax: Number($(`${prefix}ox`).max),
    gapMax: Number($(`${prefix}gap`).max),
    oyMax: Number($(`${prefix}ot`).max)
  };
  const results = sources.map(c => detectFrames(c, isStrip ? 4 : 2, limits)).filter(r => r.ok);
  if (results.length) {
    const avg = (k) => results.reduce((a, r) => a + r[k], 0) / results.length;
    const max = (k) => Math.max(...results.map(r => r[k]));
    setSlider(`${prefix}ox`, avg('ox'));
    setSlider(`${prefix}gap`, avg('gap'));
    // horní/dolní okraj: větší z obou skenů – radši oříznout pár px obrazu
    // než nechat ve snímku proužek filmu
    setSlider(`${prefix}ot`, max('ot'));
    setSlider(`${prefix}ob`, max('ob'));
    showToast('Políčka nalezena automaticky – zkontroluj žluté rámečky.', 'success');
  } else {
    showToast('Políčka se nepodařilo najít automaticky, nastav okraje posuvníky.', 'warn', 4500);
  }
  if (isStrip) drawStripPreview(); else drawPairPreviews();
}
$('#btn-detect-2pairs').addEventListener('click', () => autoDetectSlices('2pairs'));
$('#btn-detect-1strip').addEventListener('click', () => autoDetectSlices('1strip'));

// Mode C: 1 Long Strip
function drawStripPreview() {
  const img = state.rawStrip;
  if (!img) return;
  const ox = Number($('#slice-strip-ox').value) / 100;
  const ot = Number($('#slice-strip-ot').value) / 100;
  const ob = Number($('#slice-strip-ob').value) / 100;
  const gap = Number($('#slice-strip-gap').value) / 100;
  $('#val-strip-ox').textContent = `${$('#slice-strip-ox').value}%`;
  $('#val-strip-ot').textContent = `${$('#slice-strip-ot').value}%`;
  $('#val-strip-ob').textContent = `${$('#slice-strip-ob').value}%`;
  $('#val-strip-gap').textContent = `${$('#slice-strip-gap').value}%`;

  const c = $('#canvas-strip');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);

  const fw = (img.width * (1 - 2 * ox - 3 * gap)) / 4;
  const fh = img.height * (1 - ot - ob);
  const y0 = img.height * ot;

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = Math.max(3, img.width * 0.003);
  for (let k = 0; k < 4; k++) {
    const x0 = img.width * ox + k * (fw + img.width * gap);
    ctx.strokeRect(x0, y0, fw, fh);
  }
}

$('#input-1strip').addEventListener('change', fileHandler(async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  state.rawStrip = imageToCanvas(await loadImageFromFile(f), IMPORT_MAX_DIM * 4);
  $('#preview-1strip-wrap').classList.remove('hidden');
  applyFilmType(true);
  autoDetectSlices('1strip');
}));

['#slice-strip-ox', '#slice-strip-ot', '#slice-strip-ob', '#slice-strip-gap'].forEach(id => {
  $(id).addEventListener('input', drawStripPreview);
});

$('#btn-apply-1strip').addEventListener('click', () => {
  const img = state.rawStrip;
  if (!img) return;
  const ox = Number($('#slice-strip-ox').value) / 100;
  const ot = Number($('#slice-strip-ot').value) / 100;
  const ob = Number($('#slice-strip-ob').value) / 100;
  const gap = Number($('#slice-strip-gap').value) / 100;
  const fw = (img.width * (1 - 2 * ox - 3 * gap)) / 4;
  const fh = img.height * (1 - ot - ob);
  const y0 = img.height * ot;
  const sliced = [];
  for (let k = 0; k < 4; k++) {
    const x0 = img.width * ox + k * (fw + img.width * gap);
    const c = document.createElement('canvas');
    c.width = Math.round(fw);
    c.height = Math.round(fh);
    c.getContext('2d').drawImage(img, x0, y0, fw, fh, 0, 0, c.width, c.height);
    sliced.push(c);
  }
  loadFramesIntoWorkspace(sliced);
  showToast('Pás úspěšně rozřezán na 4 snímky!', 'success');
  goToStep(2);
});

// =========================================================================
// STEP 2: ALIGNMENT (AUTO TEMPLATE MATCHING + MANUAL / QUICK ANCHOR)
// =========================================================================
function computeExposureMatch() {
  if (state.frames.length < 4) return;
  const stats = state.frames.map(f => {
    const c = document.createElement('canvas');
    c.width = 96; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.drawImage(f.canvas, 0, 0, 96, 128);
    const d = ctx.getImageData(0, 0, 96, 128).data;
    let sum = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    return sum / n;
  });
  const refMean = stats[0] || 128;
  state.frames.forEach((f, idx) => {
    f.gain = idx === 0 ? 1 : Math.min(1.35, Math.max(0.7, refMean / (stats[idx] || refMean)));
  });
}

function autoAlignAll() {
  if (state.frames.length < 4) return;
  const btn = $('#btn-auto-align');
  btn.disabled = true;
  // nechat prohlížeč vykreslit stav tlačítka, výpočet trvá desítky ms
  setTimeout(() => {
    try {
      const offsets = autoAlign(state.frames.map(f => f.canvas), state.frames[0].anchor);
      offsets.forEach((o, i) => {
        state.frames[i].dx = o.dx;
        state.frames[i].dy = o.dy;
      });
      renderAlignCanvas();
      showToast(state.frames[0].anchor
        ? 'Snímky zarovnány na kotevní bod.'
        : 'Snímky zarovnány na střed. Pro lepší výsledek ťukni na snímku 1 na hlavní motiv a spusť znovu.', 'success');
    } finally {
      btn.disabled = false;
    }
  }, 20);
}

function renderAlignCanvas() {
  if (state.frames.length < 4) return;
  const canvas = $('#canvas-align');
  const f0 = state.frames[0];
  const cur = state.frames[state.selectedFrame];
  canvas.width = f0.canvas.width;
  canvas.height = f0.canvas.height;
  // náhled drží skutečný poměr stran fotky (dřív se natahoval na 3:4)
  $('#align-wrap').style.aspectRatio = `${canvas.width} / ${canvas.height}`;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Při ťukání kotevních bodů se snímky kreslí bez posunu – kliknutý bod
  // pak odpovídá přímo souřadnicím ve fotce.
  const drawFrame = (f, alpha = 1, raw = false) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (raw) {
      ctx.drawImage(f.canvas, 0, 0);
    } else {
      ctx.translate(canvas.width / 2 + f.dx, canvas.height / 2 + f.dy);
      ctx.rotate((f.rot * Math.PI) / 180);
      ctx.drawImage(f.canvas, -canvas.width / 2, -canvas.height / 2);
    }
    ctx.restore();
  };

  if (state.quickAnchor.active) {
    drawFrame(cur, 1, true);
  } else if (state.onionSkin && state.selectedFrame !== 0) {
    drawFrame(f0, 1);
    drawFrame(cur, 0.52);
  } else {
    drawFrame(cur, 1);
  }

  // Draw Anchor Crosshair if set
  const u = Math.max(1, canvas.width / 480); // velikost kříže nezávislá na rozlišení
  const drawCross = (pt, color, label) => {
    if (!pt) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 14 * u, 0, Math.PI * 2);
    ctx.moveTo(pt.x - 22 * u, pt.y);
    ctx.lineTo(pt.x + 22 * u, pt.y);
    ctx.moveTo(pt.x, pt.y - 22 * u);
    ctx.lineTo(pt.x, pt.y + 22 * u);
    ctx.stroke();
    if (label) {
      ctx.font = `bold ${13 * u}px Inter, sans-serif`;
      ctx.fillText(label, pt.x + 17 * u, pt.y - 17 * u);
    }
    ctx.restore();
  };
  const qa = state.quickAnchor;
  if (qa.active) {
    // bod A tohoto snímku (šedě při ťukání bodu B), na snímcích 2–4 i bod ze snímku 1 jako nápověda
    if (qa.pass === 1) drawCross(qa.points[0][state.selectedFrame], 'rgba(161,161,170,0.9)', 'A');
    drawCross(qa.points[qa.pass][state.selectedFrame], '#ef4444', qa.twoPoint ? (qa.pass ? 'B' : 'A') : '');
  } else {
    drawCross(f0.anchor, '#ef4444', '');
  }

  // Update UI labels
  $('#align-coords').textContent = `X: ${cur.dx} px | Y: ${cur.dy} px | ${cur.rot.toFixed(1)}°`;
  $('#slider-rot').value = cur.rot;
  $('#slider-rot').disabled = state.selectedFrame === 0;
  $('#val-rot').textContent = `${cur.rot.toFixed(1)}°`;
  $('#align-status-badge').textContent = qa.active
    ? (qa.twoPoint
      ? `Bod ${qa.pass ? 'B' : 'A'}: ťukni na snímku ${state.selectedFrame + 1} ze 4`
      : `Ťukni na kotevní bod na snímku ${state.selectedFrame + 1} ze 4`)
    : (state.selectedFrame === 0 ? 'Referenční snímek 1 (kotevní)' : `Upravuješ snímek ${state.selectedFrame + 1} (vůči snímku 1)`);

  $$('.frame-select-btn').forEach(btn => {
    const idx = Number(btn.dataset.frame);
    if (idx === state.selectedFrame) {
      btn.className = 'frame-select-btn py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-kodak text-black border border-kodak transition';
    } else {
      btn.className = 'frame-select-btn py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-panelLight text-zinc-300 border border-zinc-700 transition';
    }
  });
}

// Alignment UI Event Listeners
$('#btn-mode-auto').addEventListener('click', () => {
  state.alignMode = 'auto';
  $('#btn-mode-auto').className = 'py-2 rounded-lg text-xs sm:text-sm font-semibold bg-kodak text-black transition';
  $('#btn-mode-manual').className = 'py-2 rounded-lg text-xs sm:text-sm font-semibold text-zinc-400 hover:text-white transition';
  $('#panel-align-auto').classList.remove('hidden');
  $('#panel-align-manual').classList.add('hidden');
});

$('#btn-mode-manual').addEventListener('click', () => {
  state.alignMode = 'manual';
  $('#btn-mode-manual').className = 'py-2 rounded-lg text-xs sm:text-sm font-semibold bg-kodak text-black transition';
  $('#btn-mode-auto').className = 'py-2 rounded-lg text-xs sm:text-sm font-semibold text-zinc-400 hover:text-white transition';
  $('#panel-align-manual').classList.remove('hidden');
  $('#panel-align-auto').classList.add('hidden');
});

$('#btn-auto-align').addEventListener('click', autoAlignAll);
$('#btn-auto-exposure').addEventListener('click', () => {
  computeExposureMatch();
  state.edits.matchExposure = true;
  $('#chk-match-exposure').checked = true;
  showToast('Jas a expozice mezi snímky byly sjednoceny!', 'success');
});

$$('.frame-select-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.selectedFrame = Number(btn.dataset.frame);
    renderAlignCanvas();
  });
});

$('#chk-onion-skin').addEventListener('change', (e) => {
  state.onionSkin = e.target.checked;
  renderAlignCanvas();
});

function nudgeSelected(dx, dy) {
  if (state.selectedFrame === 0) {
    showToast('Snímek 1 je referenční. Vyber snímek 2, 3 nebo 4.', 'info');
    return;
  }
  state.frames[state.selectedFrame].dx += dx;
  state.frames[state.selectedFrame].dy += dy;
  renderAlignCanvas();
}

$$('.nudge-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const [dx, dy] = btn.dataset.nudge.split(',').map(Number);
    nudgeSelected(dx, dy);
  });
});

// Klávesnice v kroku 2: šipky = posun o 1 px (Shift = 10 px), 1–4 = výběr snímku
document.addEventListener('keydown', (e) => {
  if (state.step !== 2 || state.frames.length < 4) return;
  if (e.target.closest('input, textarea, select')) return;
  if (e.key === 'Escape' && state.quickAnchor.active) {
    state.quickAnchor.active = false;
    renderAlignCanvas();
    showToast('Ťukání kotevních bodů zrušeno.', 'info');
    return;
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key]) {
    e.preventDefault();
    const m = e.shiftKey ? 10 : 1;
    nudgeSelected(arrows[e.key][0] * m, arrows[e.key][1] * m);
  } else if (['1', '2', '3', '4'].includes(e.key) && !state.quickAnchor.active) {
    state.selectedFrame = Number(e.key) - 1;
    renderAlignCanvas();
  }
});

$('#slider-rot').addEventListener('input', (e) => {
  if (state.selectedFrame === 0) return;
  state.frames[state.selectedFrame].rot = Number(e.target.value);
  renderAlignCanvas();
});

$('#btn-reset-frame').addEventListener('click', () => {
  const f = state.frames[state.selectedFrame];
  if (!f) return;
  f.dx = 0; f.dy = 0; f.rot = 0;
  if (state.selectedFrame === 0) f.anchor = null; // u snímku 1 smaže kotevní bod
  renderAlignCanvas();
});

// Quick Anchor Tap Mode (1 -> 2 -> 3 -> 4)
function startQuickAnchor(twoPoint) {
  state.quickAnchor = { active: true, twoPoint, pass: 0, step: 0, points: [[], []] };
  state.selectedFrame = 0;
  showToast(twoPoint
    ? 'Bod A: ťukni na stejné místo postupně na snímcích 1 → 4. Pak totéž pro bod B.'
    : 'Ťukni na stejný bod (např. oko) postupně na snímcích 1, 2, 3 a 4.', 'info', 5000);
  renderAlignCanvas();
}
$('#btn-quick-anchor').addEventListener('click', () => startQuickAnchor(false));
$('#btn-quick-anchor-2').addEventListener('click', () => startQuickAnchor(true));

// Dopočítá posun (a u 2 bodů i rotaci) všech snímků z naťukaných bodů.
// Snímek se kreslí jako: c + d + R(rot)·(p − c); hledáme d (a rot) tak,
// aby bod A snímku i padl na bod A snímku 1 (a směr A→B se shodoval).
function applyQuickAnchor() {
  const { twoPoint, points } = state.quickAnchor;
  const [A, B] = points;
  let usedTwo = twoPoint;
  if (twoPoint && Math.hypot(B[0].x - A[0].x, B[0].y - A[0].y) < state.frames[0].canvas.width * 0.05) {
    usedTwo = false;
    showToast('Body A a B jsou moc blízko u sebe – rotaci nepočítám, srovnávám jen posun.', 'warn', 4500);
  }
  state.frames[0].anchor = A[0];
  state.frames[0].dx = 0;
  state.frames[0].dy = 0;
  for (let i = 1; i < 4; i++) {
    const f = state.frames[i];
    if (usedTwo) {
      const a0 = Math.atan2(B[0].y - A[0].y, B[0].x - A[0].x);
      const ai = Math.atan2(B[i].y - A[i].y, B[i].x - A[i].x);
      let deg = ((a0 - ai) * 180) / Math.PI;
      deg = ((deg + 540) % 360) - 180; // do rozsahu −180…180
      f.rot = Math.round(Math.max(-10, Math.min(10, deg)) * 10) / 10;
    }
    const cx = f.canvas.width / 2, cy = f.canvas.height / 2;
    const a = (f.rot * Math.PI) / 180;
    const p = A[i];
    const rx = cx + Math.cos(a) * (p.x - cx) - Math.sin(a) * (p.y - cy);
    const ry = cy + Math.sin(a) * (p.x - cx) + Math.cos(a) * (p.y - cy);
    f.dx = Math.round(A[0].x - rx);
    f.dy = Math.round(A[0].y - ry);
  }
  return usedTwo;
}

// Canvas Pointer Drag & Anchor Tap
let dragInfo = null;
const alignCanvas = $('#canvas-align');

function getCanvasCoords(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * canvas.width,
    y: ((clientY - rect.top) / rect.height) * canvas.height
  };
}

alignCanvas.addEventListener('pointerdown', (e) => {
  if (state.frames.length < 4) return;
  const pt = getCanvasCoords(alignCanvas, e.clientX, e.clientY);

  const qa = state.quickAnchor;
  if (qa.active) {
    qa.points[qa.pass][qa.step] = pt;
    if (qa.step < 3) {
      qa.step++;
    } else if (qa.twoPoint && qa.pass === 0) {
      qa.pass = 1;
      qa.step = 0;
      showToast('Teď bod B – jiné místo ve stejné vzdálenosti, opět na snímcích 1 → 4.', 'info', 4500);
    } else {
      qa.active = false;
      const withRotation = applyQuickAnchor();
      state.selectedFrame = 1;
      renderAlignCanvas();
      showToast(withRotation ? 'Snímky srovnány podle 2 bodů (posun + rotace).' : 'Všechny 4 snímky zarovnány na kotevní bod!', 'success');
      return;
    }
    state.selectedFrame = qa.step;
    renderAlignCanvas();
    return;
  }

  if (state.selectedFrame === 0) {
    state.frames[0].anchor = pt;
    renderAlignCanvas();
    showToast('Kotevní bod nastaven na snímku 1.', 'info');
    return;
  }

  alignCanvas.setPointerCapture(e.pointerId);
  dragInfo = {
    startX: pt.x,
    startY: pt.y,
    origDx: state.frames[state.selectedFrame].dx,
    origDy: state.frames[state.selectedFrame].dy
  };
});

alignCanvas.addEventListener('pointermove', (e) => {
  if (!dragInfo) return;
  const pt = getCanvasCoords(alignCanvas, e.clientX, e.clientY);
  state.frames[state.selectedFrame].dx = Math.round(dragInfo.origDx + (pt.x - dragInfo.startX));
  state.frames[state.selectedFrame].dy = Math.round(dragInfo.origDy + (pt.y - dragInfo.startY));
  renderAlignCanvas();
});

const endDrag = () => { dragInfo = null; };
alignCanvas.addEventListener('pointerup', endDrag);
alignCanvas.addEventListener('pointercancel', endDrag);

// =========================================================================
// STEP 3: PHOTO EDITS & SAFE CROP RENDERING PIPELINE
// =========================================================================
function computeSafeCropBox() {
  const W = state.frames[0].canvas.width;
  const H = state.frames[0].canvas.height;
  let left = 0, right = W, top = 0, bottom = H;

  if (state.edits.autoCrop) {
    let maxPosX = 0, minNegX = 0, maxPosY = 0, minNegY = 0, maxRot = 0;
    state.frames.forEach(f => {
      maxPosX = Math.max(maxPosX, f.dx);
      minNegX = Math.min(minNegX, f.dx);
      maxPosY = Math.max(maxPosY, f.dy);
      minNegY = Math.min(minNegY, f.dy);
      maxRot = Math.max(maxRot, Math.abs(f.rot));
    });
    const rotMargin = Math.ceil((Math.sin((maxRot * Math.PI) / 180) * Math.max(W, H)) / 2);
    left = Math.max(0, maxPosX) + rotMargin;
    right = W + Math.min(0, minNegX) - rotMargin;
    top = Math.max(0, maxPosY) + rotMargin;
    bottom = H + Math.min(0, minNegY) - rotMargin;
  }

  let cw = Math.max(100, right - left);
  let ch = Math.max(100, bottom - top);

  // Apply target aspect ratio
  const ratioMap = { '4:5': 4 / 5, '1:1': 1, '9:16': 9 / 16 };
  const targetR = ratioMap[state.edits.aspectRatio];
  if (targetR) {
    const curR = cw / ch;
    if (curR > targetR) {
      const newW = ch * targetR;
      left += (cw - newW) / 2;
      cw = newW;
    } else {
      const newH = cw / targetR;
      top += (ch - newH) / 2;
      ch = newH;
    }
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    w: Math.round(cw),
    h: Math.round(ch)
  };
}

// Vykreslí jeden upravený snímek (zarovnání, ořez, barvy, efekty).
// `scale` < 1 se používá pro rychlý náhled v kroku 3.
function renderProcessedFrame(frameIndex, targetCanvas, scale = 1) {
  const f = state.frames[frameIndex];
  const baseW = f.canvas.width;
  const baseH = f.canvas.height;
  const crop = computeSafeCropBox();

  const outW = Math.max(1, Math.round(crop.w * scale));
  const outH = Math.max(1, Math.round(crop.h * scale));
  targetCanvas.width = outW;
  targetCanvas.height = outH;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });

  // 1) geometrie – posun, otočení, ořez
  ctx.save();
  ctx.scale(outW / crop.w, outH / crop.h);
  ctx.translate(-crop.x + baseW / 2 + f.dx, -crop.y + baseH / 2 + f.dy);
  ctx.rotate((f.rot * Math.PI) / 180);
  ctx.drawImage(f.canvas, -baseW / 2, -baseH / 2);
  ctx.restore();

  // 2) jas / kontrast / sytost / zrno – po pixelech
  //    (ctx.filter nefunguje ve všech prohlížečích, např. starší Safari na iPhonu)
  const { brightness, contrast, saturation, temperature, vignette, grain, matchExposure } = state.edits;
  const bMul = Math.max(0.2, ((100 + brightness) / 100) * (matchExposure ? f.gain : 1));
  const cMul = (100 + contrast) / 100;
  const sMul = (100 + saturation) / 100;
  const grainAmp = grain * 0.7;
  const identity = Math.abs(bMul - 1) < 1e-3 && contrast === 0 && saturation === 0 && grain === 0;

  if (!identity) {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const d = imgData.data;
    // matice sytosti dle specifikace CSS filtru saturate()
    const s00 = 0.213 + 0.787 * sMul, s01 = 0.715 - 0.715 * sMul, s02 = 0.072 - 0.072 * sMul;
    const s10 = 0.213 - 0.213 * sMul, s11 = 0.715 + 0.285 * sMul, s12 = 0.072 - 0.072 * sMul;
    const s20 = 0.213 - 0.213 * sMul, s21 = 0.715 - 0.715 * sMul, s22 = 0.072 + 0.928 * sMul;
    const cOff = 128 * (1 - cMul);
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] * bMul * cMul + cOff;
      let g = d[i + 1] * bMul * cMul + cOff;
      let b = d[i + 2] * bMul * cMul + cOff;
      const n = grainAmp ? (Math.random() - 0.5) * grainAmp : 0;
      d[i] = s00 * r + s01 * g + s02 * b + n;
      d[i + 1] = s10 * r + s11 * g + s12 * b + n;
      d[i + 2] = s20 * r + s21 * g + s22 * b + n;
    }
    ctx.putImageData(imgData, 0, 0); // Uint8ClampedArray ořízne hodnoty na 0–255 sám
  }

  // 3) teplota barev
  if (temperature !== 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = temperature > 0
      ? `rgba(255, 160, 40, ${Math.abs(temperature) / 100})`
      : `rgba(60, 150, 255, ${Math.abs(temperature) / 100})`;
    ctx.fillRect(0, 0, outW, outH);
    ctx.restore();
  }

  // 4) vinětace
  if (vignette > 0) {
    ctx.save();
    const rad = Math.max(outW, outH) * 0.72;
    const grad = ctx.createRadialGradient(outW / 2, outH / 2, rad * 0.35, outW / 2, outH / 2, rad);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${vignette / 100})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
    ctx.restore();
  }
}

const PREVIEW_MAX_DIM = 720;
function renderEditPreview(frameIdx = 0) {
  if (state.frames.length < 4) return;
  const crop = computeSafeCropBox();
  renderProcessedFrame(frameIdx, $('#canvas-edit'), Math.min(1, PREVIEW_MAX_DIM / Math.max(crop.w, crop.h)));
}

function buildProcessedFrames() {
  if (state.frames.length < 4) return;
  state.processedFrames = state.frames.map((_, idx) => {
    const c = document.createElement('canvas');
    renderProcessedFrame(idx, c);
    return c;
  });
}

// Edit Sliders Listeners
const editBindings = [
  ['brightness', ''],
  ['contrast', ''],
  ['saturation', ''],
  ['temperature', ''],
  ['vignette', '%'],
  ['grain', '%']
];
editBindings.forEach(([key, suffix]) => {
  const el = $(`#edit-${key}`);
  el.addEventListener('input', () => {
    state.edits[key] = Number(el.value);
    $(`#val-${key}`).textContent = `${el.value}${suffix}`;
    renderEditPreview(0);
  });
});

$('#chk-match-exposure').addEventListener('change', (e) => {
  state.edits.matchExposure = e.target.checked;
  renderEditPreview(0);
});
$('#chk-auto-crop').addEventListener('change', (e) => {
  state.edits.autoCrop = e.target.checked;
  renderEditPreview(0);
});

$$('.ratio-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.edits.aspectRatio = btn.dataset.ratio;
    $$('.ratio-btn').forEach(b => b.className = 'ratio-btn py-2 rounded-xl text-xs font-semibold bg-panelLight text-zinc-300 hover:text-white transition');
    btn.className = 'ratio-btn py-2 rounded-xl text-xs font-semibold bg-kodak text-black transition';
    renderEditPreview(0);
  });
});

$('#btn-reset-edits').addEventListener('click', () => {
  Object.assign(state.edits, { brightness: 0, contrast: 0, saturation: 0, temperature: 0, vignette: 15, grain: 10 });
  editBindings.forEach(([key, suffix]) => {
    $(`#edit-${key}`).value = state.edits[key];
    $(`#val-${key}`).textContent = `${state.edits[key]}${suffix}`;
  });
  renderEditPreview(0);
});

// =========================================================================
// STEP 4: 3D PREVIEW (WIGGLEGRAM + GYROSCOPE)
// =========================================================================
function drawGyroOnCanvas(canvas, pos) {
  if (state.processedFrames.length < 4) return;
  const clamped = Math.max(0, Math.min(3, pos));
  const f0 = state.processedFrames[0];
  if (canvas.width !== f0.width || canvas.height !== f0.height) {
    canvas.width = f0.width;
    canvas.height = f0.height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (state.preview.gyroBlend === 'sharp') {
    const idx = Math.round(clamped);
    ctx.drawImage(state.processedFrames[idx], 0, 0);
  } else {
    const i0 = Math.floor(clamped);
    const i1 = Math.min(3, i0 + 1);
    const frac = clamped - i0;
    ctx.globalAlpha = 1;
    ctx.drawImage(state.processedFrames[i0], 0, 0);
    if (frac > 0.01) {
      ctx.globalAlpha = frac;
      ctx.drawImage(state.processedFrames[i1], 0, 0);
    }
    ctx.globalAlpha = 1;
  }
}

function render3DStage() {
  if (state.processedFrames.length < 4) return;
  const canvas = $('#canvas-3d');
  if (state.preview.mode === 'wiggle') {
    const seq = state.preview.loopType === 'bounce' ? [0, 1, 2, 3, 2, 1] : [0, 1, 2, 3];
    const idx = seq[state.preview.wiggleIndex % seq.length];
    const src = state.processedFrames[idx];
    canvas.width = src.width;
    canvas.height = src.height;
    canvas.getContext('2d').drawImage(src, 0, 0);
  } else {
    drawGyroOnCanvas(canvas, state.preview.gyroPos);
    if (state.preview.fullscreen) {
      drawGyroOnCanvas($('#canvas-fullscreen-gyro'), state.preview.gyroPos);
    }
    $('#gyro-hud-frame').textContent = `Snímek ${(state.preview.gyroPos + 1).toFixed(1)}`;
    $('#gyro-hud-bar').style.width = `${(state.preview.gyroPos / 3) * 100}%`;
  }
}

// Main Animation Loop (Step 3 live preview + Step 4 Wigglegram)
let editAnimIdx = 0;
let lastEditTick = 0;
function animationLoop(ts) {
  if (state.step === 3 && $('#chk-edit-animate').checked && state.frames.length === 4) {
    if (ts - lastEditTick > 160) {
      const seq = [0, 1, 2, 3, 2, 1];
      renderEditPreview(seq[editAnimIdx % seq.length]);
      editAnimIdx++;
      lastEditTick = ts;
    }
  }
  if (state.step === 4 && state.preview.mode === 'wiggle' && state.preview.playing && state.processedFrames.length === 4) {
    if (ts - state.preview.lastTick >= state.preview.speed) {
      state.preview.wiggleIndex++;
      state.preview.lastTick = ts;
      render3DStage();
    }
  }
  requestAnimationFrame(animationLoop);
}
requestAnimationFrame(animationLoop);

// Step 4 Mode Switcher
$('#btn-preview-wiggle').addEventListener('click', () => {
  state.preview.mode = 'wiggle';
  $('#btn-preview-wiggle').className = 'py-2.5 rounded-lg text-xs sm:text-sm font-semibold bg-kodak text-black transition';
  $('#btn-preview-gyro').className = 'py-2.5 rounded-lg text-xs sm:text-sm font-semibold text-zinc-400 hover:text-white transition';
  $('#controls-wiggle').classList.remove('hidden');
  $('#controls-gyro').classList.add('hidden');
  $('#gyro-hud').classList.add('hidden');
  render3DStage();
});

$('#btn-preview-gyro').addEventListener('click', () => {
  state.preview.mode = 'gyro';
  $('#btn-preview-gyro').className = 'py-2.5 rounded-lg text-xs sm:text-sm font-semibold bg-kodak text-black transition';
  $('#btn-preview-wiggle').className = 'py-2.5 rounded-lg text-xs sm:text-sm font-semibold text-zinc-400 hover:text-white transition';
  $('#controls-gyro').classList.remove('hidden');
  $('#controls-wiggle').classList.add('hidden');
  $('#gyro-hud').classList.remove('hidden');
  render3DStage();
});

$('#btn-play-pause').addEventListener('click', () => {
  state.preview.playing = !state.preview.playing;
  $('#btn-play-pause').textContent = state.preview.playing ? '⏸ Pozastavit' : '▶ Přehrát';
});

$$('.loop-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.preview.loopType = btn.dataset.loop;
    $$('.loop-btn').forEach(b => b.className = 'loop-btn px-3 py-2 rounded-lg text-xs font-semibold bg-panelLight text-zinc-300');
    btn.className = 'loop-btn px-3 py-2 rounded-lg text-xs font-semibold bg-kodak text-black';
  });
});

$('#slider-speed').addEventListener('input', (e) => {
  state.preview.speed = Number(e.target.value);
  $('#val-speed').textContent = `${state.preview.speed} ms`;
});

// Gyroscope & Mouse/Touch Scrubbing
// Náklon do stran podle aktuální orientace displeje (na šířku se mění osa).
function sideTilt(e) {
  const angle = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
  if (angle === 90) return e.beta;
  if (angle === -90 || angle === 270) return -e.beta;
  if (angle === 180) return -e.gamma;
  return e.gamma;
}

let gyroEventSeen = false;
function handleOrientation(e) {
  if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
  gyroEventSeen = true;
  const tilt = sideTilt(e);
  state.preview.gyroLastGamma = tilt;
  if (!state.preview.gyroActive) return;
  if (state.preview.gyroZero === null) state.preview.gyroZero = tilt; // první měření = střed
  const delta = tilt - state.preview.gyroZero;
  const sens = state.preview.gyroSensitivity;
  const norm = Math.max(-1, Math.min(1, delta / sens));
  state.preview.gyroPos = ((norm + 1) / 2) * 3;
  $('#gyro-hud-label').textContent = `Gyroskop: ${delta.toFixed(0)}°`;
  if (state.step === 4 && state.preview.mode === 'gyro') {
    render3DStage();
  }
}

$('#btn-enable-gyro').addEventListener('click', async () => {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const perm = await DeviceOrientationEvent.requestPermission();
      if (perm !== 'granted') {
        showToast('Oprávnění pro gyroskop bylo zamítnuto.', 'warn');
        return;
      }
    }
    window.addEventListener('deviceorientation', handleOrientation);
    state.preview.gyroActive = true;
    state.preview.gyroZero = gyroEventSeen ? state.preview.gyroLastGamma : null;
    showToast('Gyroskop aktivován! Nakláněj telefon do stran.', 'success');
    setTimeout(() => {
      if (!gyroEventSeen) showToast('Zařízení neposílá data z gyroskopu – ovládej náhled myší nebo prstem.', 'info');
    }, 1500);
  } catch (err) {
    showToast('Gyroskop není na tomto zařízení dostupný. Použij myš nebo prst.', 'info');
  }
});

$('#btn-zero-gyro').addEventListener('click', () => {
  state.preview.gyroZero = gyroEventSeen ? state.preview.gyroLastGamma : null;
  state.preview.gyroPos = 1.5;
  render3DStage();
  showToast('Nulová poloha vycentrována.', 'info');
});

$('#slider-gyro-sens').addEventListener('input', (e) => {
  state.preview.gyroSensitivity = Number(e.target.value);
  $('#val-gyro-sens').textContent = `${state.preview.gyroSensitivity}°`;
});

$$('.gblend-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.preview.gyroBlend = btn.dataset.gblend;
    $$('.gblend-btn').forEach(b => b.className = 'gblend-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-panelLight text-zinc-300');
    btn.className = 'gblend-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-kodak text-black';
    render3DStage();
  });
});

// Mouse / Touch scrub on 3D canvas (works on Windows & touchscreens)
function bindScrub(el) {
  const updateFromClientX = (clientX) => {
    if (state.preview.mode !== 'gyro') return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    state.preview.gyroPos = ratio * 3;
    render3DStage();
  };
  el.addEventListener('mousemove', (e) => updateFromClientX(e.clientX));
  el.addEventListener('touchmove', (e) => {
    if (e.touches[0]) updateFromClientX(e.touches[0].clientX);
  }, { passive: true });
}
bindScrub($('#stage-3d-wrap'));
bindScrub($('#canvas-fullscreen-gyro'));

$('#btn-fullscreen-gyro').addEventListener('click', () => {
  state.preview.fullscreen = true;
  $('#modal-fullscreen-gyro').classList.remove('hidden');
  render3DStage();
});
$('#btn-close-fullscreen').addEventListener('click', () => {
  state.preview.fullscreen = false;
  $('#modal-fullscreen-gyro').classList.add('hidden');
});

// =========================================================================
// EXPORTS: 1) PURE JS GIF89a ENCODER, 2) VIDEO, 3) STANDALONE 3D HTML CARD
// =========================================================================
function setExportProgress(show, label = '', pct = 0) {
  if (exportDelivery && show) { $('#viewer-counter').textContent = `${label} ${Math.round(pct)} %`; }
  const wrap = $('#export-progress-wrap');
  if (!show) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  $('#export-progress-label').textContent = label;
  $('#export-progress-pct').textContent = `${Math.round(pct)}%`;
  $('#export-progress-bar').style.width = `${Math.round(pct)}%`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Exporty se nesmí spustit dvakrát současně
let exportBusy = false;
async function runExport(fn) {
  if (exportBusy || state.processedFrames.length < 4) return;
  exportBusy = true;
  $$('#btn-export-gif, #btn-export-video, #btn-export-html').forEach(b => { b.disabled = true; b.classList.add('opacity-60'); });
  try {
    await fn();
  } catch (err) {
    console.error(err);
    showToast(`Export selhal: ${err.message || err}`, 'error');
  } finally {
    setExportProgress(false);
    exportBusy = false;
    $$('#btn-export-gif, #btn-export-video, #btn-export-html').forEach(b => { b.disabled = false; b.classList.remove('opacity-60'); });
  }
}

// Hotový soubor: na zařízeních se sdílením (mobil) nabídne Sdílet / Uložit,
// jinde se rovnou stáhne. Sdílení musí spustit až klepnutí uživatele –
// po delším generování by prohlížeč share okno zablokoval.
let lastExport = null;
function canShareFile(file) {
  try {
    return !!(navigator.canShare && navigator.canShare({ files: [file] }));
  } catch {
    return false;
  }
}
let exportDelivery = null; // galerie si může převzít hotový soubor (prohlížeč fotek)
function deliverExport(blob, filename) {
  if (exportDelivery) { exportDelivery(blob, filename); return; }
  const file = new File([blob], filename, { type: blob.type });
  if (!canShareFile(file)) {
    downloadBlob(blob, filename);
    return;
  }
  lastExport = { blob, filename, file };
  $('#export-ready-name').textContent = `${filename} (${(blob.size / 1024 / 1024).toFixed(1)} MB)`;
  $('#export-ready').classList.remove('hidden');
}
$('#btn-share-export').addEventListener('click', async () => {
  if (!lastExport) return;
  try {
    await navigator.share({ files: [lastExport.file], title: 'Nishika N8000 – 3D' });
  } catch (err) {
    if (err.name !== 'AbortError') {
      showToast('Sdílení se nepovedlo, soubor ukládám.', 'warn');
      downloadBlob(lastExport.blob, lastExport.filename);
    }
  }
});
$('#btn-save-export').addEventListener('click', () => {
  if (lastExport) downloadBlob(lastExport.blob, lastExport.filename);
});
$('#btn-export-ready-close').addEventListener('click', () => $('#export-ready').classList.add('hidden'));

const wiggleSequence = () => (state.preview.loopType === 'bounce' ? [0, 1, 2, 3, 2, 1] : [0, 1, 2, 3]);

// --- Export 1: GIF (vlastní enkodér, viz gif.js) ---
async function exportGIF() {
  setExportProgress(true, 'Připravuji snímky pro GIF...', 5);
  await new Promise(r => setTimeout(r, 30));

  const srcW = state.processedFrames[0].width;
  const srcH = state.processedFrames[0].height;
  const maxDim = 720;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);

  const tmp = document.createElement('canvas');
  tmp.width = w; tmp.height = h;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.imageSmoothingQuality = 'high';
  const rgba = state.processedFrames.map(f => {
    tctx.drawImage(f, 0, 0, w, h);
    return tctx.getImageData(0, 0, w, h).data;
  });
  const seq = wiggleSequence();

  setExportProgress(true, 'Počítám barevnou paletu...', 12);
  await new Promise(r => setTimeout(r, 20));
  const blob = await encodeGIF(seq.map(i => rgba[i]), w, h, state.preview.speed, async (p) => {
    setExportProgress(true, `Komprimuji snímek ${Math.round(p * seq.length)} / ${seq.length}...`, 15 + p * 80);
    await new Promise(r => setTimeout(r, 0));
  });
  deliverExport(blob, `nishika-3d-${Date.now()}.gif`);
  showToast(`3D GIF je hotový (${(blob.size / 1024 / 1024).toFixed(1)} MB).`, 'success');
}

$('#btn-export-gif').addEventListener('click', () => runExport(exportGIF));

// --- Export 2: Video (MP4/WebM přes MediaRecorder) ---
async function exportVideo() {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
    showToast('Tvůj prohlížeč nepodporuje nahrávání videa. Použij GIF.', 'error');
    return;
  }

  // H.264 vyžaduje sudé rozměry
  const w = state.processedFrames[0].width & ~1;
  const h = state.processedFrames[0].height & ~1;
  const recCanvas = document.createElement('canvas');
  recCanvas.width = w; recCanvas.height = h;
  const rctx = recCanvas.getContext('2d');

  const mimeTypes = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mimeType = mimeTypes.find(m => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';

  const seq = wiggleSequence();
  const draw = (idx) => rctx.drawImage(state.processedFrames[idx], 0, 0, w, h);
  draw(seq[0]);

  const stream = recCanvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  const stopped = new Promise(r => { recorder.onstop = r; });

  // délka aspoň ~4 s (Instagram/TikTok kratší video nemají rády)
  const loopMs = seq.length * state.preview.speed;
  const totalMs = Math.max(4000, Math.ceil(4000 / loopMs) * loopMs);

  recorder.start(250);
  const t0 = performance.now();
  // kreslí se ~30× za sekundu, aby stream měl plynulý časový průběh
  await new Promise(resolve => {
    const tick = () => {
      const t = performance.now() - t0;
      if (t >= totalMs) return resolve();
      draw(seq[Math.floor(t / state.preview.speed) % seq.length]);
      setExportProgress(true, 'Nahrávám 3D video...', (t / totalMs) * 95);
      setTimeout(tick, 33);
    };
    tick();
  });

  recorder.stop();
  await stopped;
  stream.getTracks().forEach(t => t.stop());

  const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
  deliverExport(blob, `nishika-3d-${Date.now()}.${ext}`);
  showToast(`Video (.${ext}) je hotové.`, 'success');
}

$('#btn-export-video').addEventListener('click', () => runExport(exportVideo));

// --- Export 3: Samostatná interaktivní 3D karta (.html) ---
function exportInteractiveHTML() {
  // JPEG v rozumném rozlišení, aby soubor šel poslat přes messenger
  const maxDim = 1200;
  const src0 = state.processedFrames[0];
  const scale = Math.min(1, maxDim / Math.max(src0.width, src0.height));
  const tmp = document.createElement('canvas');
  tmp.width = Math.round(src0.width * scale);
  tmp.height = Math.round(src0.height * scale);
  const tctx = tmp.getContext('2d');
  const dataUrls = state.processedFrames.map(c => {
    tctx.drawImage(c, 0, 0, tmp.width, tmp.height);
    return tmp.toDataURL('image/jpeg', 0.88);
  });
  const sens = state.preview.gyroSensitivity;
  const blend = state.preview.gyroBlend;

  const htmlDoc = `<!DOCTYPE html>
<html lang="cs">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>Nishika N8000 – interaktivní 3D karta</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0d0d0f;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;overflow:hidden}
  .card{position:relative;max-width:92vw;max-height:76vh;border-radius:18px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.75);border:1px solid #27272a;touch-action:none}
  canvas{display:block;max-width:92vw;max-height:76vh;width:auto;height:auto}
  .controls{margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
  button{background:#f59e0b;color:#000;border:none;padding:10px 16px;border-radius:12px;font-weight:700;font-size:13px;cursor:pointer}
  button.sec{background:#27272a;color:#fff}
  p{font-size:12px;color:#a1a1aa;margin-top:10px;text-align:center}
</style>
</head>
<body>
  <div class="card"><canvas id="c"></canvas></div>
  <div class="controls">
    <button id="btnGyro">📱 Aktivovat gyroskop</button>
    <button id="btnZero" class="sec">🎯 Vycentrovat</button>
  </div>
  <p>Nakláněj telefon do stran nebo přejeď prstem / myší přes fotku</p>
<script>
  const srcs = ${JSON.stringify(dataUrls)};
  const sens = ${sens}, blend = ${JSON.stringify(blend)};
  const canvas = document.getElementById('c'), ctx = canvas.getContext('2d');
  const imgs = [];
  let loaded = 0, pos = 1.5, gyroOn = false, zero = null, lastT = 0;

  srcs.forEach((s, i) => {
    const im = new Image();
    im.onload = () => {
      imgs[i] = im;
      if (++loaded === 4) { canvas.width = imgs[0].width; canvas.height = imgs[0].height; draw(); }
    };
    im.src = s;
  });

  function draw() {
    if (loaded < 4) return;
    const cl = Math.max(0, Math.min(3, pos));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (blend === 'sharp') {
      ctx.drawImage(imgs[Math.round(cl)], 0, 0);
    } else {
      const i0 = Math.floor(cl), i1 = Math.min(3, i0 + 1), f = cl - i0;
      ctx.globalAlpha = 1; ctx.drawImage(imgs[i0], 0, 0);
      if (f > 0.01) { ctx.globalAlpha = f; ctx.drawImage(imgs[i1], 0, 0); }
      ctx.globalAlpha = 1;
    }
  }

  function scrub(x) {
    const r = canvas.getBoundingClientRect();
    pos = Math.max(0, Math.min(1, (x - r.left) / r.width)) * 3;
    draw();
  }
  canvas.addEventListener('mousemove', e => scrub(e.clientX));
  canvas.addEventListener('touchmove', e => { if (e.touches[0]) scrub(e.touches[0].clientX); }, { passive: true });

  function sideTilt(e) {
    const a = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
    if (a === 90) return e.beta;
    if (a === -90 || a === 270) return -e.beta;
    if (a === 180) return -e.gamma;
    return e.gamma;
  }
  window.addEventListener('deviceorientation', e => {
    if (typeof e.gamma !== 'number') return;
    lastT = sideTilt(e);
    if (!gyroOn) return;
    if (zero === null) zero = lastT;
    const norm = Math.max(-1, Math.min(1, (lastT - zero) / sens));
    pos = ((norm + 1) / 2) * 3;
    draw();
  });

  document.getElementById('btnGyro').onclick = async () => {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        if (await DeviceOrientationEvent.requestPermission() !== 'granted') return;
      }
      gyroOn = true; zero = null;
    } catch (e) { /* zařízení bez gyroskopu */ }
  };
  document.getElementById('btnZero').onclick = () => { zero = gyroOn ? lastT : null; pos = 1.5; draw(); };
<\/script>
</body>
</html>`;

  const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
  deliverExport(blob, `nishika-3d-karta-${Date.now()}.html`);
  showToast('Interaktivní 3D karta (.html) je hotová.', 'success');
}

$('#btn-export-html').addEventListener('click', () => runExport(async () => exportInteractiveHTML()));

// Verze v patičce – hned je vidět, jestli prohlížeč nenačetl starou verzi z cache
$('#app-version').textContent = `v${APP_VERSION}`;

// =========================================================================
// INSTALACE NA PLOCHU (PWA) A OFFLINE REŽIM
// =========================================================================
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker se nezaregistroval:', err));
}

const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null;
const installButtons = [$('#btn-install'), $('#btn-install-desktop')];
const showInstallButtons = (show) => installButtons.forEach(b => b.classList.toggle('hidden', !show));

// Chrome / Edge / Android: vlastní tlačítko místo systémové lišty
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstallButtons(true);
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  showInstallButtons(false);
  showToast('Aplikace nainstalována – najdeš ji na ploše.', 'success');
});
// iPhone/iPad neumí výzvu k instalaci – zobrazí se návod
if (isIOS && !isStandalone) showInstallButtons(true);

installButtons.forEach(b => b.addEventListener('click', async () => {
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') showInstallButtons(false);
    installPrompt = null;
  } else if (isIOS) {
    showToast('V Safari klepni na tlačítko Sdílet (čtverec se šipkou) a zvol „Přidat na plochu“.', 'info', 7000);
  }
}));

// =========================================================================
// VĚNOVÁNÍ – ukáže se při prvním spuštění, pak jen z patičky
// =========================================================================
const DEDICATION_KEY = 'nishika-dedication-seen';
const dedication = $('#dedication-modal');
const showDedication = () => { dedication.classList.remove('hidden'); dedication.classList.add('flex'); };
const hideDedication = () => {
  dedication.classList.add('hidden');
  dedication.classList.remove('flex');
  try { localStorage.setItem(DEDICATION_KEY, '1'); } catch { /* soukromý režim apod. */ }
};
$('#btn-close-dedication').addEventListener('click', hideDedication);
$('#btn-show-dedication').addEventListener('click', showDedication);
dedication.addEventListener('click', (e) => { if (e.target === dedication) hideDedication(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dedication.classList.contains('hidden')) hideDedication(); });
let seenDedication = false;
try { seenDedication = localStorage.getItem(DEDICATION_KEY) === '1'; } catch { /* ignorovat */ }
if (!seenDedication) showDedication();


// =========================================================================
// DIALOGOVÉ OKNO – jednoduchá náhrada prompt/confirm, velká tlačítka
// =========================================================================
function openDialog({ title, text = '', input = null, okLabel = 'OK', cancelLabel = 'Zrušit', options = null, danger = false }) {
  return new Promise((resolve) => {
    const dlg = $('#dialog');
    const inp = $('#dialog-input');
    const ok = $('#dialog-ok');
    const opts = $('#dialog-options');
    $('#dialog-title').textContent = title;
    $('#dialog-text').textContent = text;
    $('#dialog-text').classList.toggle('hidden', !text);
    inp.classList.toggle('hidden', !input);
    if (input) { inp.value = input.value || ''; inp.placeholder = input.placeholder || ''; }
    ok.textContent = okLabel;
    ok.className = `px-4 py-2.5 rounded-xl text-sm font-semibold ${danger ? 'bg-red-600 hover:bg-red-700 text-white' : 'bg-kodak hover:bg-kodakHover text-black'}${options ? ' hidden' : ''}`;
    $('#dialog-cancel').textContent = cancelLabel;
    opts.innerHTML = '';
    opts.classList.toggle('hidden', !options);
    opts.classList.toggle('flex', !!options);

    const close = (value) => {
      dlg.classList.add('hidden');
      dlg.classList.remove('flex');
      $('#dialog-form').onsubmit = null;
      $('#dialog-cancel').onclick = null;
      document.removeEventListener('keydown', onKey);
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    (options || []).forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = o.label;
      b.className = `w-full px-4 py-3 rounded-xl text-sm font-semibold text-left ${o.primary ? 'bg-kodak hover:bg-kodakHover text-black' : 'bg-panelLight hover:bg-zinc-700 text-white'}`;
      b.onclick = () => close(o.value);
      opts.appendChild(b);
    });
    $('#dialog-form').onsubmit = (e) => {
      e.preventDefault();
      if (input) {
        const v = inp.value.trim();
        if (!v) { inp.focus(); return; }
        close(v);
      } else close(true);
    };
    $('#dialog-cancel').onclick = () => close(null);
    dlg.classList.remove('hidden');
    dlg.classList.add('flex');
    setTimeout(() => (input ? inp : (options ? opts.querySelector('button') : ok))?.focus(), 30);
  });
}

// =========================================================================
// GALERIE – projekty (alba) a jejich 3D fotky, vše uložené v zařízení
// =========================================================================
const fmtDate = (t) => new Date(t).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
const photoCount = (n) => (n === 1 ? '1 fotka' : n >= 2 && n <= 4 ? `${n} fotky` : `${n} fotek`);
const loadBitmaps = (blobs) => Promise.all((blobs || []).map(b => createImageBitmap(b)));

// Vrtící se náhledy – jeden společný časovač pro všechny dlaždice
let galleryTiles = [];
let galleryTimer = null;
let galleryTick = 0;
const BOUNCE = [0, 1, 2, 3, 2, 1];
function stopGalleryAnimation() {
  clearInterval(galleryTimer);
  galleryTimer = null;
  galleryTiles.forEach(t => t.bitmaps.forEach(b => b.close && b.close()));
  galleryTiles = [];
}
function startGalleryAnimation() {
  clearInterval(galleryTimer);
  galleryTimer = setInterval(() => {
    galleryTick++;
    galleryTiles.forEach(t => {
      if (t.bitmaps.length < 4) return;
      const ctx = t.canvas.getContext('2d');
      ctx.drawImage(t.bitmaps[BOUNCE[galleryTick % BOUNCE.length]], 0, 0, t.canvas.width, t.canvas.height);
    });
  }, 140);
}
async function addTile(canvas, thumbs) {
  const bitmaps = await loadBitmaps(thumbs);
  if (!bitmaps.length) return;
  canvas.width = bitmaps[0].width;
  canvas.height = bitmaps[0].height;
  canvas.getContext('2d').drawImage(bitmaps[0], 0, 0);
  galleryTiles.push({ canvas, bitmaps });
}

async function renderGallery() {
  stopGalleryAnimation();
  if (state.galleryProjectId) {
    const project = await store.getProject(state.galleryProjectId);
    if (project) return renderProjectView(project);
    state.galleryProjectId = null;
  }
  $('#gallery-project').classList.add('hidden');
  $('#gallery-projects').classList.remove('hidden');
  let projects = [];
  try {
    projects = await store.listProjects();
  } catch (err) {
    console.error(err);
    showToast('Úložiště v tomhle prohlížeči není dostupné (soukromý režim?). Galerie nepůjde uložit.', 'error', 6000);
  }
  const grid = $('#projects-grid');
  grid.innerHTML = '';
  $('#projects-empty').classList.toggle('hidden', projects.length > 0);
  for (const p of projects) {
    const card = document.createElement('button');
    card.className = 'text-left bg-panel border border-zinc-800 hover:border-kodak/60 rounded-2xl overflow-hidden transition active:scale-[0.98]';
    card.innerHTML = `
      <div class="aspect-[3/4] bg-darkroom flex items-center justify-center overflow-hidden">
        ${p.cover ? '<canvas class="w-full h-full object-cover"></canvas>' : '<span class="text-zinc-600 text-sm">zatím prázdný</span>'}
      </div>
      <div class="p-3">
        <div class="font-semibold text-white truncate"></div>
        <div class="text-xs text-zinc-400 mt-0.5">${photoCount(p.count)} · ${fmtDate(p.updatedAt)}</div>
      </div>`;
    card.querySelector('.font-semibold').textContent = p.name;
    card.addEventListener('click', () => openProject(p.id));
    grid.appendChild(card);
    if (p.cover) addTile(card.querySelector('canvas'), p.cover.thumbs);
  }
  startGalleryAnimation();
}

let currentPhotos = [];
async function renderProjectView(project) {
  $('#gallery-projects').classList.add('hidden');
  $('#gallery-project').classList.remove('hidden');
  currentPhotos = await store.listPhotos(project.id);
  $('#project-title').textContent = project.name;
  $('#project-meta').textContent = `${photoCount(currentPhotos.length)} · založeno ${fmtDate(project.createdAt)}`;
  $('#photos-empty').classList.toggle('hidden', currentPhotos.length > 0);
  $('#btn-slideshow').disabled = currentPhotos.length === 0;
  $('#btn-slideshow').classList.toggle('opacity-50', currentPhotos.length === 0);
  const grid = $('#photos-grid');
  grid.innerHTML = '';
  currentPhotos.forEach((ph, i) => {
    const tile = document.createElement('button');
    tile.className = 'bg-panel border border-zinc-800 hover:border-kodak/60 rounded-2xl overflow-hidden transition active:scale-[0.98]';
    tile.setAttribute('aria-label', `Otevřít fotku ${i + 1}`);
    tile.innerHTML = '<div class="aspect-[3/4] bg-darkroom overflow-hidden"><canvas class="w-full h-full object-cover"></canvas></div>';
    tile.addEventListener('click', () => openViewer(currentPhotos, i));
    grid.appendChild(tile);
    addTile(tile.querySelector('canvas'), ph.thumbs);
  });
  startGalleryAnimation();
}

function openProject(id) {
  state.galleryProjectId = id;
  if (state.step !== 0) goToStep(0); else renderGallery();
}

$('#btn-all-projects').addEventListener('click', () => { state.galleryProjectId = null; renderGallery(); });

async function newProjectFlow() {
  const name = await openDialog({ title: 'Nový projekt', text: 'Jak se bude jmenovat? Třeba podle akce nebo místa.', input: { placeholder: 'např. Vánoce 2026' }, okLabel: 'Založit' });
  if (!name) return null;
  const p = await store.createProject(name);
  store.requestPersistence();
  return p;
}
$('#btn-new-project').addEventListener('click', async () => { const p = await newProjectFlow(); if (p) openProject(p.id); });
$('#btn-new-project-empty').addEventListener('click', async () => { const p = await newProjectFlow(); if (p) openProject(p.id); });
$('#btn-try-demo').addEventListener('click', () => { state.editing = null; generateDemoFrames(); });

$('#btn-rename-project').addEventListener('click', async () => {
  const p = await store.getProject(state.galleryProjectId);
  if (!p) return;
  const name = await openDialog({ title: 'Přejmenovat projekt', input: { value: p.name }, okLabel: 'Uložit' });
  if (!name) return;
  await store.renameProject(p.id, name);
  renderGallery();
});

$('#btn-delete-project').addEventListener('click', async () => {
  const p = await store.getProject(state.galleryProjectId);
  if (!p) return;
  const ok = await openDialog({
    title: `Smazat „${p.name}“?`,
    text: `Projekt a ${photoCount(currentPhotos.length)} se smažou z tohoto zařízení. Soubory projektu, které sis uložil, zůstanou.`,
    okLabel: 'Smazat', danger: true
  });
  if (!ok) return;
  await store.deleteProject(p.id);
  if (state.editing && state.editing.projectId === p.id) state.editing = null;
  state.galleryProjectId = null;
  showToast('Projekt smazán.', 'info');
  renderGallery();
});

// ---- Uložení projektu do souboru (přenos do jiného zařízení, záloha) ----
const isTouchDevice = () => matchMedia('(pointer: coarse)').matches;
$('#btn-save-project-file').addEventListener('click', async () => {
  const p = await store.getProject(state.galleryProjectId);
  if (!p) return;
  const btn = $('#btn-save-project-file');
  btn.disabled = true;
  btn.textContent = 'Připravuji soubor…';
  try {
    const blob = await store.exportProject(p.id, APP_VERSION);
    const filename = store.projectFileName(p.name);
    const sizeMB = (blob.size / 1024 / 1024).toFixed(1);
    // Počítač (Chrome/Edge): okno „Uložit jako“ – vybere se složka
    if (window.showSaveFilePicker && !isTouchDevice()) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'Projekt Nishika', accept: { 'application/octet-stream': ['.nishika'] } }]
        });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        showToast(`Projekt uložen (${sizeMB} MB). Na jiném zařízení ho otevři tlačítkem „Otevřít ze souboru“.`, 'success', 5000);
      } catch (err) {
        if (err.name !== 'AbortError') throw err;
      }
      return;
    }
    // Telefon / tablet: uložit do Stažených, nebo rovnou poslat (Quick Share, Bluetooth…)
    const file = new File([blob], filename, { type: 'application/octet-stream' });
    let choice = 'save';
    if (canShareFile(file)) {
      choice = await openDialog({
        title: 'Uložit projekt',
        text: `Soubor ${filename} (${sizeMB} MB) obsahuje všechny fotky projektu.`,
        options: [
          { value: 'save', label: 'Uložit do zařízení (Stažené soubory)', primary: true },
          { value: 'share', label: 'Poslat do jiného zařízení (Quick Share, Bluetooth…)' }
        ]
      });
    }
    if (choice === 'save') {
      downloadBlob(blob, filename);
      showToast(`Projekt uložen do Stažených souborů (${sizeMB} MB).`, 'success', 5000);
    } else if (choice === 'share') {
      try { await navigator.share({ files: [file], title: p.name }); } catch (err) { if (err.name !== 'AbortError') throw err; }
    }
  } catch (err) {
    console.error(err);
    showToast(`Projekt se nepodařilo uložit: ${err.message || err}`, 'error', 6000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Uložit do souboru';
  }
});

// ---- Otevření projektů ze souborů (jde vybrat víc najednou) ----
$('#input-open-project').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  const opened = [];
  for (const f of files) {
    try {
      const r = await store.importProject(f);
      opened.push(r);
    } catch (err) {
      console.error(err);
      showToast(err.message || `Soubor „${f.name}“ se nepodařilo otevřít.`, 'error', 6000);
    }
  }
  if (!opened.length) return;
  store.requestPersistence();
  const ids = [...new Set(opened.map(r => r.project.id))];
  if (ids.length === 1) {
    const added = opened.reduce((a, r) => a + r.added, 0);
    const updated = opened.reduce((a, r) => a + r.updated, 0);
    const what = added || updated
      ? [added && (added === 1 ? '1 nová fotka' : added <= 4 ? `${added} nové fotky` : `${added} nových fotek`),
        updated && (updated === 1 ? '1 upravená' : updated <= 4 ? `${updated} upravené` : `${updated} upravených`)].filter(Boolean).join(', ')
      : 'nic nového, už ho tu máš';
    showToast(`Projekt „${opened[0].project.name}“ otevřen – ${what}.`, 'success', 5000);
    openProject(ids[0]);
  } else {
    showToast(ids.length <= 4 ? `Otevřeny ${ids.length} projekty.` : `Otevřeno ${ids.length} projektů.`, 'success', 5000);
    state.galleryProjectId = null;
    renderGallery();
  }
});

// =========================================================================
// PROHLÍŽEČ FOTEK – přes celou obrazovku, vrtění / naklánění / prst
// =========================================================================
const viewer = { photos: [], index: 0, bitmaps: [], mode: 'wiggle', pos: 1.5, scrubUntil: 0, timer: null, slideshow: null, tiltZero: null, lastTilt: 0 };

function viewerDraw() {
  const c = $('#viewer-canvas');
  const bm = viewer.bitmaps;
  if (bm.length < 4) return;
  const ctx = c.getContext('2d');
  const ph = viewer.photos[viewer.index];
  if (viewer.mode === 'wiggle' && Date.now() > viewer.scrubUntil) {
    const seq = (ph.preview && ph.preview.loopType === 'loop') ? [0, 1, 2, 3] : BOUNCE;
    const speed = (ph.preview && ph.preview.speed) || 130;
    ctx.drawImage(bm[seq[Math.floor(Date.now() / speed) % seq.length]], 0, 0);
  } else {
    const p = Math.max(0, Math.min(3, viewer.pos));
    const i0 = Math.floor(p), i1 = Math.min(3, i0 + 1), f = p - i0;
    ctx.globalAlpha = 1;
    ctx.drawImage(bm[i0], 0, 0);
    if (f > 0.01) { ctx.globalAlpha = f; ctx.drawImage(bm[i1], 0, 0); ctx.globalAlpha = 1; }
  }
}

async function viewerShow(index) {
  const n = viewer.photos.length;
  if (!n) return closeViewer();
  viewer.index = (index + n) % n;
  viewer.bitmaps.forEach(b => b.close && b.close());
  viewer.bitmaps = [];
  const ph = viewer.photos[viewer.index];
  const bms = await loadBitmaps(ph.view);
  if (viewer.photos[viewer.index] !== ph) { bms.forEach(b => b.close()); return; }
  viewer.bitmaps = bms;
  const c = $('#viewer-canvas');
  c.width = bms[0].width;
  c.height = bms[0].height;
  $('#viewer-counter').textContent = `${viewer.slideshow ? 'Promítání · ' : ''}Fotka ${viewer.index + 1} z ${n}`;
  const single = n < 2;
  $('#viewer-prev').classList.toggle('hidden', single);
  $('#viewer-next').classList.toggle('hidden', single);
  viewerDraw();
}

function onViewerTilt(e) {
  if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
  const t = sideTilt(e);
  viewer.lastTilt = t;
  if (viewer.mode !== 'tilt') return;
  if (viewer.tiltZero === null) viewer.tiltZero = t;
  const norm = Math.max(-1, Math.min(1, (t - viewer.tiltZero) / 20));
  viewer.pos = ((norm + 1) / 2) * 3;
}

function onViewerKey(e) {
  if ($('#viewer').classList.contains('hidden')) return;
  if (!$('#dialog').classList.contains('hidden')) return;
  if (e.key === 'Escape') closeViewer();
  else if (e.key === 'ArrowRight') { stopSlideshow(); viewerShow(viewer.index + 1); }
  else if (e.key === 'ArrowLeft') { stopSlideshow(); viewerShow(viewer.index - 1); }
}

function stopSlideshow() {
  clearInterval(viewer.slideshow);
  viewer.slideshow = null;
}

function openViewer(photos, index, { slideshow = false } = {}) {
  viewer.photos = photos;
  viewer.mode = 'wiggle';
  viewer.tiltZero = null;
  $('#viewer-mode').textContent = 'Naklánět telefonem';
  stopGalleryAnimation();
  $('#viewer').classList.remove('hidden');
  $('#viewer').classList.add('flex');
  document.body.style.overflow = 'hidden';
  $('#toast-container').style.top = '4.5rem'; // upozornění pod horní lištou prohlížeče
  clearInterval(viewer.timer);
  viewer.timer = setInterval(viewerDraw, 33);
  window.addEventListener('deviceorientation', onViewerTilt);
  document.addEventListener('keydown', onViewerKey);
  stopSlideshow();
  if (slideshow && photos.length > 1) viewer.slideshow = setInterval(() => viewerShow(viewer.index + 1), 5000);
  viewerShow(index);
}

function closeViewer() {
  clearInterval(viewer.timer);
  stopSlideshow();
  window.removeEventListener('deviceorientation', onViewerTilt);
  document.removeEventListener('keydown', onViewerKey);
  viewer.bitmaps.forEach(b => b.close && b.close());
  viewer.bitmaps = [];
  $('#viewer').classList.add('hidden');
  $('#viewer').classList.remove('flex');
  document.body.style.overflow = '';
  $('#toast-container').style.top = '';
  if (state.step === 0) renderGallery();
}

$('#viewer-close').addEventListener('click', closeViewer);
$('#viewer-prev').addEventListener('click', () => { stopSlideshow(); viewerShow(viewer.index - 1); });
$('#viewer-next').addEventListener('click', () => { stopSlideshow(); viewerShow(viewer.index + 1); });
$('#btn-slideshow').addEventListener('click', () => { if (currentPhotos.length) openViewer(currentPhotos, 0, { slideshow: true }); });

// prst / myš přes fotku = ruční pohyb mezi snímky
const viewerStage = $('#viewer-stage');
const viewerScrub = (clientX) => {
  const r = $('#viewer-canvas').getBoundingClientRect();
  viewer.pos = Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * 3;
  if (viewer.mode === 'wiggle') viewer.scrubUntil = Date.now() + 1500;
};
viewerStage.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) viewerScrub(e.clientX); });
viewerStage.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) viewerScrub(e.clientX); });

$('#viewer-mode').addEventListener('click', async () => {
  if (viewer.mode === 'tilt') {
    viewer.mode = 'wiggle';
    $('#viewer-mode').textContent = 'Naklánět telefonem';
    return;
  }
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') return;
    }
  } catch { /* bez gyroskopu */ }
  viewer.mode = 'tilt';
  viewer.tiltZero = null;
  viewer.pos = 1.5;
  $('#viewer-mode').textContent = 'Zpět na vrtění';
  showToast('Nakláněj telefonem do stran. Bez gyroskopu jezdi prstem nebo myší přes fotku.', 'info', 3500);
});

// Export z prohlížeče: hotové snímky fotky → video / GIF
async function viewerExport(kind) {
  const ph = viewer.photos[viewer.index];
  const canvases = viewer.bitmaps.map(b => {
    const c = document.createElement('canvas');
    c.width = b.width; c.height = b.height;
    c.getContext('2d').drawImage(b, 0, 0);
    return c;
  });
  if (canvases.length < 4) return;
  const saved = { frames: state.processedFrames, speed: state.preview.speed, loop: state.preview.loopType };
  state.processedFrames = canvases;
  state.preview.speed = (ph.preview && ph.preview.speed) || 130;
  state.preview.loopType = (ph.preview && ph.preview.loopType) || 'bounce';
  let result = null;
  exportDelivery = (blob, filename) => { result = { blob, filename }; };
  const stopShow = !!viewer.slideshow;
  stopSlideshow();
  try {
    await runExport(kind === 'video' ? exportVideo : exportGIF);
  } finally {
    exportDelivery = null;
    state.processedFrames = saved.frames;
    state.preview.speed = saved.speed;
    state.preview.loopType = saved.loop;
    viewerShow(viewer.index);
  }
  if (!result) return;
  const file = new File([result.blob], result.filename, { type: result.blob.type });
  if (!canShareFile(file)) { downloadBlob(result.blob, result.filename); return; }
  const choice = await openDialog({
    title: kind === 'video' ? 'Video je hotové' : 'GIF je hotový',
    text: kind === 'video' ? 'Video jde poslat do WhatsAppu, Messengeru i dát na Instagram.' : 'GIF se hodí hlavně do zpráv.',
    options: [
      { value: 'share', label: 'Poslat (WhatsApp, e-mail…)', primary: true },
      { value: 'save', label: 'Uložit do zařízení' }
    ]
  });
  if (choice === 'save') downloadBlob(result.blob, result.filename);
  else if (choice === 'share') {
    try { await navigator.share({ files: [file] }); } catch (err) { if (err.name !== 'AbortError') downloadBlob(result.blob, result.filename); }
  }
  if (stopShow) { /* promítání po exportu nepokračuje – uživatel ho spustí znovu */ }
}
$('#viewer-video').addEventListener('click', () => viewerExport('video'));
$('#viewer-gif').addEventListener('click', () => viewerExport('gif'));

$('#viewer-delete').addEventListener('click', async () => {
  const ph = viewer.photos[viewer.index];
  const ok = await openDialog({ title: 'Smazat tuhle fotku?', text: 'Fotka zmizí z projektu v tomhle zařízení.', okLabel: 'Smazat', danger: true });
  if (!ok) return;
  await store.deletePhoto(ph.id);
  viewer.photos = viewer.photos.filter(p => p.id !== ph.id);
  if (!viewer.photos.length) { closeViewer(); return; }
  viewerShow(Math.min(viewer.index, viewer.photos.length - 1));
});

$('#viewer-edit').addEventListener('click', async () => {
  const ph = viewer.photos[viewer.index];
  closeViewer();
  await loadPhotoIntoEditor(ph);
});

// =========================================================================
// EDITOR ↔ GALERIE – nová fotka, úprava uložené, uložení do projektu
// =========================================================================
const DEFAULT_EDITS = { brightness: 0, contrast: 0, saturation: 0, temperature: 0, vignette: 15, grain: 10, matchExposure: true, autoCrop: true, aspectRatio: 'orig' };

function syncEditorControls() {
  editBindings.forEach(([key, suffix]) => {
    $(`#edit-${key}`).value = state.edits[key];
    $(`#val-${key}`).textContent = `${state.edits[key]}${suffix}`;
  });
  $('#chk-match-exposure').checked = state.edits.matchExposure;
  $('#chk-auto-crop').checked = state.edits.autoCrop;
  $$('.ratio-btn').forEach(b => {
    b.className = b.dataset.ratio === state.edits.aspectRatio
      ? 'ratio-btn py-2 rounded-xl text-xs font-semibold bg-kodak text-black transition'
      : 'ratio-btn py-2 rounded-xl text-xs font-semibold bg-panelLight text-zinc-300 hover:text-white transition';
  });
  $('#slider-speed').value = state.preview.speed;
  $('#val-speed').textContent = `${state.preview.speed} ms`;
  $$('.loop-btn').forEach(b => {
    b.className = b.dataset.loop === state.preview.loopType
      ? 'loop-btn px-3 py-2 rounded-lg text-xs font-semibold bg-kodak text-black'
      : 'loop-btn px-3 py-2 rounded-lg text-xs font-semibold bg-panelLight text-zinc-300';
  });
}

function resetWorkspace() {
  state.frames = [];
  state.processedFrames = [];
  state.rawFour = [null, null, null, null];
  state.rawPairs = [null, null];
  state.rawStrip = null;
  state.filmType = 'positive';
  state.filmTypeManual = false;
  state.selectedFrame = 1;
  state.edits = { ...DEFAULT_EDITS };
  state.preview.speed = 130;
  state.preview.loopType = 'bounce';
  syncEditorControls();
  updateFilmTypeUI();
  render4FileSlots();
  $('#preview-2pairs-wrap').classList.add('hidden');
  $('#preview-1strip-wrap').classList.add('hidden');
  $('#btn-step1-next').disabled = true;
}

async function startNewPhoto(projectId) {
  if (state.editing && !state.editing.saved && state.frames.length === 4) {
    const ok = await openDialog({ title: 'Zahodit rozpracovanou fotku?', text: 'Fotka, na které jsi pracoval, není uložená v projektu.', okLabel: 'Zahodit a začít novou', danger: true });
    if (!ok) return;
  }
  resetWorkspace();
  state.editing = { projectId, photoId: null, saved: false };
  goToStep(1);
}
$('#btn-new-photo').addEventListener('click', () => startNewPhoto(state.galleryProjectId));

async function loadPhotoIntoEditor(ph) {
  const bitmaps = await loadBitmaps(ph.frames);
  resetWorkspace();
  state.frames = bitmaps.map((b, i) => {
    const c = document.createElement('canvas');
    c.width = b.width; c.height = b.height;
    c.getContext('2d', { willReadFrequently: true }).drawImage(b, 0, 0);
    b.close && b.close();
    const a = (ph.align && ph.align[i]) || {};
    return { canvas: c, dx: a.dx || 0, dy: a.dy || 0, rot: a.rot || 0, anchor: a.anchor || null, gain: a.gain ?? 1 };
  });
  state.edits = { ...DEFAULT_EDITS, ...(ph.edits || {}) };
  if (ph.preview) {
    state.preview.speed = ph.preview.speed || 130;
    state.preview.loopType = ph.preview.loopType || 'bounce';
    if (ph.preview.gyroSensitivity) state.preview.gyroSensitivity = ph.preview.gyroSensitivity;
    if (ph.preview.gyroBlend) state.preview.gyroBlend = ph.preview.gyroBlend;
  }
  state.filmType = ph.filmType || 'positive';
  syncEditorControls();
  $('#btn-step1-next').disabled = false;
  state.editing = { projectId: ph.projectId, photoId: ph.id, createdAt: ph.createdAt, saved: true };
  goToStep(2);
  showToast('Fotka otevřena k úpravě. Až budeš hotový, ulož ji v posledním kroku.', 'info', 4000);
}

async function updateEditingBanner() {
  const show = state.step >= 1 && state.editing;
  $('#editing-banner').classList.toggle('hidden', !show);
  if (!show) return;
  const p = await store.getProject(state.editing.projectId).catch(() => null);
  $('#editing-label').textContent = state.editing.photoId ? 'Upravuješ fotku v projektu' : 'Nová 3D fotka do projektu';
  $('#editing-project-name').textContent = p ? `„${p.name}“` : '';
}
$('#btn-back-gallery').addEventListener('click', () => {
  if (state.editing) state.galleryProjectId = state.editing.projectId;
  goToStep(0);
});

async function updateSaveCard() {
  const btn = $('#btn-save-to-project');
  if (state.editing && state.editing.photoId) btn.textContent = 'Uložit změny do projektu';
  else if (state.editing) {
    const p = await store.getProject(state.editing.projectId).catch(() => null);
    btn.textContent = p ? `Uložit do projektu „${p.name}“` : 'Uložit do projektu';
  } else btn.textContent = 'Uložit do projektu…';
}

const canvasToJpeg = (c, q) => new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Obrázek se nepodařilo uložit.'))), 'image/jpeg', q));
function scaledCanvas(src, maxDim) {
  const s = Math.min(1, maxDim / Math.max(src.width, src.height));
  if (s === 1) return src;
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * s);
  c.height = Math.round(src.height * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

async function chooseProjectForSave() {
  const projects = await store.listProjects();
  const choice = await openDialog({
    title: 'Do kterého projektu?',
    text: projects.length ? 'Vyber projekt, kam se fotka uloží.' : 'Zatím nemáš žádný projekt – založ si první.',
    options: [
      ...projects.slice(0, 6).map((p, i) => ({ value: p.id, label: `${p.name} (${photoCount(p.count)})`, primary: i === 0 })),
      { value: '__new', label: '+ Nový projekt…', primary: projects.length === 0 }
    ]
  });
  if (!choice) return null;
  if (choice === '__new') { const p = await newProjectFlow(); return p ? p.id : null; }
  return choice;
}

$('#btn-save-to-project').addEventListener('click', async () => {
  if (state.frames.length < 4) return;
  if (!state.editing) {
    const projectId = await chooseProjectForSave();
    if (!projectId) return;
    state.editing = { projectId, photoId: null, saved: false };
  }
  const btn = $('#btn-save-to-project');
  btn.disabled = true;
  btn.textContent = 'Ukládám…';
  try {
    buildProcessedFrames();
    const frames = await Promise.all(state.frames.map(f => canvasToJpeg(f.canvas, 0.92)));
    const view = await Promise.all(state.processedFrames.map(c => canvasToJpeg(scaledCanvas(c, 1200), 0.88)));
    const thumbs = await Promise.all(state.processedFrames.map(c => canvasToJpeg(scaledCanvas(c, 360), 0.8)));
    const v0 = scaledCanvas(state.processedFrames[0], 1200);
    const rec = await store.savePhoto({
      id: state.editing.photoId || undefined,
      createdAt: state.editing.createdAt,
      projectId: state.editing.projectId,
      name: '',
      frames, view, thumbs,
      width: v0.width, height: v0.height,
      align: state.frames.map(f => ({ dx: f.dx, dy: f.dy, rot: f.rot, gain: f.gain, anchor: f.anchor })),
      edits: { ...state.edits },
      preview: { speed: state.preview.speed, loopType: state.preview.loopType, gyroSensitivity: state.preview.gyroSensitivity, gyroBlend: state.preview.gyroBlend },
      filmType: state.filmType
    });
    store.requestPersistence();
    state.editing = { projectId: rec.projectId, photoId: rec.id, createdAt: rec.createdAt, saved: true };
    showToast('Uloženo do projektu!', 'success');
    state.galleryProjectId = rec.projectId;
    goToStep(0);
  } catch (err) {
    console.error(err);
    showToast(`Uložení se nepovedlo: ${err.message || err}`, 'error', 6000);
  } finally {
    btn.disabled = false;
    updateSaveCard();
  }
});

// Start: aplikace se otevře na galerii
goToStep(0);
