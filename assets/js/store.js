// =========================================================================
// Úložiště projektů – vše zůstává v zařízení (IndexedDB), žádný cloud.
//
// Projekt = album 3D fotek. Fotka = 4 zdrojové snímky + zarovnání + úpravy
// (dá se znovu otevřít a upravit) a hotové snímky pro prohlížení a náhledy.
//
// Přenos mezi zařízeními: soubor .nishika = obyčejný ZIP
//   nishika.json                    – seznam fotek a jejich nastavení
//   photos/<id>/frame-0..3.jpg      – zdrojové snímky (pro další úpravy)
//   photos/<id>/view-0..3.jpg       – hotové snímky (prohlížení)
//   photos/<id>/thumb-0..3.jpg      – malé náhledy (galerie)
// ZIP jde otevřít i běžným programem, fotky se tak nikdy „nezamknou“.
// =========================================================================

const DB_NAME = 'nishika-studio';
const DB_VERSION = 1;
export const FILE_EXT = '.nishika';
const FORMAT = 'nishika-project';
const FORMAT_VERSION = 1;

// ------------------------------------------------------------------ DB ---
let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('photos')) {
          const s = d.createObjectStore('photos', { keyPath: 'id' });
          s.createIndex('projectId', 'projectId');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(storeNames, mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(storeNames, mode);
    const stores = Array.isArray(storeNames) ? storeNames.map(n => t.objectStore(n)) : [t.objectStore(storeNames)];
    let result;
    Promise.resolve(fn(...stores)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Zápis do úložiště se nepovedl.'));
  }));
}

const reqP = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const newId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

/** Požádá prohlížeč, aby data nemazal při nedostatku místa. */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* nevadí */ }
}

// ------------------------------------------------------------ projekty ---
export async function listProjects() {
  const projects = await tx('projects', 'readonly', s => reqP(s.getAll()));
  const photos = await tx('photos', 'readonly', s => reqP(s.getAll()));
  return projects
    .map(p => {
      const own = photos.filter(f => f.projectId === p.id).sort((a, b) => b.updatedAt - a.updatedAt);
      return { ...p, count: own.length, cover: own[0] || null };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createProject(name) {
  const now = Date.now();
  const p = { id: newId(), name: name.trim() || 'Bez názvu', createdAt: now, updatedAt: now };
  await tx('projects', 'readwrite', s => s.put(p));
  return p;
}

export const getProject = (id) => tx('projects', 'readonly', s => reqP(s.get(id)));

export async function renameProject(id, name) {
  const p = await getProject(id);
  if (!p) return;
  p.name = name.trim() || p.name;
  p.updatedAt = Date.now();
  await tx('projects', 'readwrite', s => s.put(p));
}

export async function deleteProject(id) {
  const photos = await listPhotos(id);
  await tx(['projects', 'photos'], 'readwrite', (ps, fs) => {
    ps.delete(id);
    photos.forEach(f => fs.delete(f.id));
  });
}

// --------------------------------------------------------------- fotky ---
export async function listPhotos(projectId) {
  const all = await tx('photos', 'readonly', s => reqP(s.index('projectId').getAll(projectId)));
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export const getPhoto = (id) => tx('photos', 'readonly', s => reqP(s.get(id)));

export async function savePhoto(photo) {
  const now = Date.now();
  const rec = { ...photo, id: photo.id || newId(), createdAt: photo.createdAt || now, updatedAt: now };
  const project = await getProject(rec.projectId);
  await tx(['photos', 'projects'], 'readwrite', (fs, ps) => {
    fs.put(rec);
    if (project) ps.put({ ...project, updatedAt: now });
  });
  return rec;
}

export async function deletePhoto(id) {
  await tx('photos', 'readwrite', s => s.delete(id));
}

// ------------------------------------------------------------- ZIP -------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** Sestaví ZIP (bez komprese – JPG už komprimované jsou). entries: [{name, data: Blob|Uint8Array}] */
async function buildZip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime();
  for (const e of entries) {
    const data = e.data instanceof Blob ? new Uint8Array(await e.data.arrayBuffer()) : e.data;
    const name = enc.encode(e.name);
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true); // UTF-8 názvy
    lh.setUint16(8, 0, true);      // bez komprese
    lh.setUint16(10, time, true);
    lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true);
    lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, data);

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true);
    ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/octet-stream' });
}

/** Přečte ZIP → Map(name → Uint8Array). Umí i komprimované (Deflate) soubory. */
async function readZip(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Soubor není projekt Nishika (poškozený nebo jiný soubor).');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Poškozený soubor projektu.');
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    let data = buf.subarray(start, start + compSize);
    if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
    } else if (method !== 0) {
      throw new Error('Nepodporovaná komprese v souboru projektu.');
    }
    files.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ------------------------------------------------- export / import ------
const PHOTO_META_KEYS = ['id', 'name', 'createdAt', 'updatedAt', 'align', 'edits', 'preview', 'filmType', 'width', 'height'];

/** Celý projekt jako soubor .nishika (Blob). */
export async function exportProject(projectId, appVersion) {
  const project = await getProject(projectId);
  if (!project) throw new Error('Projekt nenalezen.');
  const photos = await listPhotos(projectId);
  const entries = [];
  const meta = {
    format: FORMAT,
    version: FORMAT_VERSION,
    app: appVersion,
    exportedAt: new Date().toISOString(),
    project: { id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt },
    photos: []
  };
  for (const ph of photos) {
    const m = {};
    PHOTO_META_KEYS.forEach(k => { m[k] = ph[k]; });
    const dir = `photos/${ph.id}`;
    m.files = { frames: [], view: [], thumbs: [] };
    for (const kind of ['frames', 'view', 'thumbs']) {
      const prefix = kind === 'frames' ? 'frame' : kind === 'view' ? 'view' : 'thumb';
      (ph[kind] || []).forEach((b, i) => {
        const name = `${dir}/${prefix}-${i}.jpg`;
        entries.push({ name, data: b });
        m.files[kind].push(name);
      });
    }
    meta.photos.push(m);
  }
  entries.unshift({ name: 'nishika.json', data: new TextEncoder().encode(JSON.stringify(meta, null, 2)) });
  return buildZip(entries);
}

/**
 * Načte soubor .nishika do zařízení. Stejný projekt (stejné id) se sloučí:
 * u každé fotky vyhraje novější verze, nic se nesmaže.
 * @returns {{project, added:number, updated:number}}
 */
export async function importProject(file) {
  const files = await readZip(file);
  const json = files.get('nishika.json');
  if (!json) throw new Error(`„${file.name}“ není projekt Nishika.`);
  const meta = JSON.parse(new TextDecoder().decode(json));
  if (meta.format !== FORMAT) throw new Error(`„${file.name}“ není projekt Nishika.`);
  if (meta.version > FORMAT_VERSION) throw new Error('Projekt je z novější verze aplikace – aktualizuj ji (stačí stránku načíst znovu).');

  const blob = (name) => {
    const d = files.get(name);
    if (!d) throw new Error(`V projektu chybí soubor ${name}.`);
    return new Blob([d], { type: 'image/jpeg' });
  };

  const existing = await getProject(meta.project.id);
  const project = existing
    ? { ...existing, name: meta.project.updatedAt > existing.updatedAt ? meta.project.name : existing.name, updatedAt: Math.max(existing.updatedAt, meta.project.updatedAt) }
    : { ...meta.project };

  let added = 0, updated = 0;
  const toWrite = [];
  for (const m of meta.photos) {
    const cur = await getPhoto(m.id);
    if (cur && cur.updatedAt >= m.updatedAt) continue;
    const rec = { projectId: project.id };
    PHOTO_META_KEYS.forEach(k => { rec[k] = m[k]; });
    rec.frames = m.files.frames.map(blob);
    rec.view = m.files.view.map(blob);
    rec.thumbs = m.files.thumbs.map(blob);
    toWrite.push(rec);
    if (cur) updated++; else added++;
  }
  await tx(['projects', 'photos'], 'readwrite', (ps, fs) => {
    ps.put(project);
    toWrite.forEach(r => fs.put(r));
  });
  return { project, added, updated };
}

/** Bezpečný název souboru z názvu projektu. */
export function projectFileName(name) {
  const clean = (name || 'projekt').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'projekt';
  return `${clean}${FILE_EXT}`;
}
