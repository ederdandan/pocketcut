// Persistência: metadados em IndexedDB; arquivos de mídia em OPFS (fallback: IndexedDB).
import { mediaIdsOf } from './model.js';

const DB_NAME = 'pocketcut';
const DB_VERSION = 1;
let dbPromise = null;

function req(r) {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('media')) d.createObjectStore('media', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const d = await db();
  const t = d.transaction(store, mode);
  const s = t.objectStore(store);
  const out = await fn(s);
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  return out;
}

// ---------- Projetos ----------
export const listProjects = () =>
  tx('projects', 'readonly', (s) => req(s.getAll())).then((a) => a.sort((x, y) => y.updatedAt - x.updatedAt));
export const getProject = (id) => tx('projects', 'readonly', (s) => req(s.get(id)));
export const putProject = (p) => tx('projects', 'readwrite', (s) => req(s.put(p)));
export async function deleteProject(id) {
  await tx('projects', 'readwrite', (s) => req(s.delete(id)));
  await collectGarbage();
}

// ---------- Mídia ----------
export const getMedia = (id) => tx('media', 'readonly', (s) => req(s.get(id)));
export const listMedia = () => tx('media', 'readonly', (s) => req(s.getAll()));
const putMediaMeta = (m) => tx('media', 'readwrite', (s) => req(s.put(m)));

let opfsOk = null;
async function opfsDir() {
  if (opfsOk === false) return null;
  try {
    if (!navigator.storage?.getDirectory) throw new Error('no opfs');
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('media', { create: true });
    if (opfsOk === null) {
      // Testa se dá para escrever (createWritable não existe em alguns Safari).
      const h = await dir.getFileHandle('.probe', { create: true });
      if (!h.createWritable) throw new Error('no createWritable');
      const w = await h.createWritable(); await w.write('ok'); await w.close();
      opfsOk = true;
    }
    return dir;
  } catch {
    opfsOk = false;
    return null;
  }
}

export async function saveMedia(meta, file) {
  const dir = await opfsDir();
  if (dir) {
    const h = await dir.getFileHandle(meta.id, { create: true });
    const w = await h.createWritable();
    await w.write(file);
    await w.close();
    meta.store = 'opfs';
  } else {
    await tx('blobs', 'readwrite', (s) => req(s.put(file, meta.id)));
    meta.store = 'idb';
  }
  await putMediaMeta(meta);
  return meta;
}

export async function getMediaFile(meta) {
  if (meta.store === 'opfs') {
    const dir = await opfsDir();
    if (!dir) throw new Error('Armazenamento indisponível');
    const h = await dir.getFileHandle(meta.id);
    const f = await h.getFile();
    return new Blob([f], { type: meta.mime || f.type });
  }
  const b = await tx('blobs', 'readonly', (s) => req(s.get(meta.id)));
  if (!b) throw new Error('Arquivo de mídia não encontrado');
  return b;
}

async function deleteMedia(meta) {
  if (meta.store === 'opfs') {
    const dir = await opfsDir();
    try { await dir?.removeEntry(meta.id); } catch {}
  } else {
    await tx('blobs', 'readwrite', (s) => req(s.delete(meta.id)));
  }
  await tx('media', 'readwrite', (s) => req(s.delete(meta.id)));
}

/** Apaga mídias que nenhum projeto referencia mais. */
export async function collectGarbage(extraKeep = []) {
  const projects = await listProjects();
  const used = new Set(extraKeep);
  for (const p of projects) for (const id of mediaIdsOf(p)) used.add(id);
  const all = await listMedia();
  const now = Date.now();
  for (const m of all) {
    // mídias recém-importadas (<1 min) ainda podem estar sendo usadas por um projeto não salvo
    if (!used.has(m.id) && now - (m.createdAt || 0) > 60_000) await deleteMedia(m);
  }
}

export async function requestPersist() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) || false;
  } catch { return false; }
}

export async function estimate() {
  try { return await navigator.storage.estimate(); } catch { return null; }
}
