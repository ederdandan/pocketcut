// Importação de mídia (metadados + miniaturas) e fontes de mídia (URLs, imagens, vídeos).
import { uid, s2us } from './model.js';
import { saveMedia, getMediaFile, getMedia } from './storage.js';

const THUMB_H = 96;

function typeOf(file) {
  const t = file.type || '';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('audio/')) return 'audio';
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (['mp4', 'mov', 'm4v', 'webm', 'mkv', '3gp'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif'].includes(ext)) return 'image';
  if (['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac'].includes(ext)) return 'audio';
  return null;
}

function once(el, ok, fail = 'error', ms = 15000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { cleanup(); rej(new Error('Tempo esgotado ao ler a mídia')); }, ms);
    const a = () => { cleanup(); res(); };
    const b = () => { cleanup(); rej(new Error('Formato não suportado neste aparelho')); };
    const cleanup = () => { clearTimeout(t); el.removeEventListener(ok, a); el.removeEventListener(fail, b); };
    el.addEventListener(ok, a, { once: true });
    el.addEventListener(fail, b, { once: true });
  });
}

function thumbFrom(source, sw, sh) {
  const h = THUMB_H;
  const w = Math.max(1, Math.round((sw / sh) * h));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(source, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.7);
}

async function probeVideo(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  try {
    v.src = url;
    await once(v, 'loadeddata');
    if (!isFinite(v.duration) || !v.videoWidth) throw new Error('Formato não suportado neste aparelho');
    const meta = { duration: s2us(v.duration), width: v.videoWidth, height: v.videoHeight };
    const thumbs = [];
    const n = Math.min(6, Math.max(1, Math.ceil(v.duration / 2)));
    for (let i = 0; i < n; i++) {
      v.currentTime = Math.min(v.duration - 0.05, (v.duration * (i + 0.5)) / n);
      await once(v, 'seeked');
      thumbs.push(thumbFrom(v, v.videoWidth, v.videoHeight));
    }
    meta.thumbs = thumbs;
    return meta;
  } finally {
    v.removeAttribute('src'); v.load();
    URL.revokeObjectURL(url);
  }
}

async function probeImage(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // fallback via <img>
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error('Formato de imagem não suportado'); }
    bmp = await createImageBitmap(img);
    URL.revokeObjectURL(url);
  }
  const meta = { duration: 0, width: bmp.width, height: bmp.height, thumbs: [thumbFrom(bmp, bmp.width, bmp.height)] };
  bmp.close?.();
  return meta;
}

async function probeAudio(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('audio');
  a.preload = 'metadata';
  try {
    a.src = url;
    await once(a, 'loadedmetadata');
    if (isFinite(a.duration)) return { duration: s2us(a.duration), thumbs: [] };
    // Alguns MP3 (VBR etc.) chegam com duration = Infinity no Chrome:
    // a duração real só aparece decodificando o arquivo.
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        const ctx = new AC();
        try {
          const buf = await ctx.decodeAudioData(await file.arrayBuffer());
          if (buf && isFinite(buf.duration) && buf.duration > 0) return { duration: s2us(buf.duration), thumbs: [] };
        } finally { try { await ctx.close(); } catch {} }
      }
    } catch {}
    throw new Error('Não consegui ler a duração deste áudio');
  } finally {
    a.removeAttribute('src'); a.load();
    URL.revokeObjectURL(url);
  }
}

/** Importa um arquivo: lê metadados, gera miniaturas e salva no armazenamento local. */
export async function importFile(file) {
  const type = typeOf(file);
  if (!type) throw new Error(`Tipo não suportado: ${file.name}`);
  const info = type === 'video' ? await probeVideo(file) : type === 'image' ? await probeImage(file) : await probeAudio(file);
  const meta = {
    id: uid(),
    type,
    name: file.name,
    mime: file.type,
    size: file.size,
    createdAt: Date.now(),
    ...info,
  };
  return saveMedia(meta, file);
}

// ---------- Fontes de mídia em memória ----------

/**
 * Gerencia URLs de objeto, imagens decodificadas (LRU) e elementos <video>/<audio>.
 * Chame dispose() ao sair do editor para liberar memória.
 */
export class MediaSources {
  constructor({ imageMax = 1920, imageCache = 8, videoPool = 2 } = {}) {
    this.meta = new Map();
    this.urls = new Map();
    this.images = new Map(); // id -> ImageBitmap (LRU via ordem de inserção)
    this.imagePending = new Map();
    this.imageMax = imageMax;
    this.imageCache = imageCache;
    this.videos = new Map(); // id -> HTMLVideoElement
    this.videoPool = videoPool;
    this.videoLRU = [];
    this.onImageReady = null;
  }

  async loadMeta(ids) {
    for (const id of ids) {
      if (!this.meta.has(id)) {
        const m = await getMedia(id);
        if (m) this.meta.set(id, m);
      }
    }
  }

  async url(id) {
    if (this.urls.has(id)) return this.urls.get(id);
    let m = this.meta.get(id);
    if (!m) { m = await getMedia(id); if (!m) throw new Error('Mídia ausente'); this.meta.set(id, m); }
    const blob = await getMediaFile(m);
    const u = URL.createObjectURL(blob);
    this.urls.set(id, u);
    return u;
  }

  async blob(id) {
    const m = this.meta.get(id) || (await getMedia(id));
    return getMediaFile(m);
  }

  /** Imagem pronta para desenhar, ou null (e começa a carregar). */
  image(id) {
    const b = this.images.get(id);
    if (b) { this.images.delete(id); this.images.set(id, b); return b; }
    if (!this.imagePending.has(id)) this.imagePending.set(id, this.loadImage(id));
    return null;
  }

  async loadImage(id) {
    try {
      if (this.images.has(id)) return this.images.get(id);
      const blob = await this.blob(id);
      let bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      const k = Math.min(1, this.imageMax / Math.max(bmp.width, bmp.height));
      if (k < 1) {
        const small = await createImageBitmap(bmp, {
          resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: 'high',
        });
        bmp.close?.();
        bmp = small;
      }
      this.images.set(id, bmp);
      while (this.images.size > this.imageCache) {
        const [oldId, old] = this.images.entries().next().value;
        old.close?.();
        this.images.delete(oldId);
      }
      this.onImageReady?.(id);
      return bmp;
    } finally {
      this.imagePending.delete(id);
    }
  }

  /** Elemento <video> para a mídia (pool limitado: libera decodificadores antigos). */
  async video(id) {
    let v = this.videos.get(id);
    if (!v) {
      v = document.createElement('video');
      v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
      v.preload = 'auto';
      v.crossOrigin = 'anonymous';
      this.videos.set(id, v);
      this.onVideoCreated?.(id, v);
    }
    if (!v.getAttribute('src')) {
      v.src = await this.url(id);
      v.load();
    }
    this.videoLRU = this.videoLRU.filter((x) => x !== id);
    this.videoLRU.push(id);
    while (this.videoLRU.length > this.videoPool) {
      const old = this.videoLRU.shift();
      const ov = this.videos.get(old);
      if (ov) { ov.pause(); ov.removeAttribute('src'); ov.load(); }
    }
    return v;
  }

  peekVideo(id) {
    const v = this.videos.get(id);
    return v && v.getAttribute('src') ? v : null;
  }

  dispose() {
    for (const v of this.videos.values()) { v.pause(); v.removeAttribute('src'); v.load(); }
    this.videos.clear();
    this.videoLRU = [];
    for (const b of this.images.values()) b.close?.();
    this.images.clear();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
  }
}

/** Busca precisa: espera o quadro estar pronto para desenhar. */
export function seekVideo(v, timeS) {
  return new Promise((resolve) => {
    const target = Math.max(0, Math.min(timeS, (v.duration || timeS) - 0.001));
    if (Math.abs(v.currentTime - target) < 0.0005 && v.readyState >= 2) return resolve();
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(to); resolve(); };
    const to = setTimeout(finish, 3000);
    v.addEventListener('seeked', () => {
      if (v.requestVideoFrameCallback) {
        let fired = false;
        v.requestVideoFrameCallback(() => { fired = true; finish(); });
        // em vídeo pausado alguns navegadores não disparam o callback
        setTimeout(() => { if (!fired) finish(); }, 60);
      } else finish();
    }, { once: true });
    v.currentTime = target;
  });
}

export async function waitCanPlay(v) {
  if (v.readyState >= 2) return;
  await once(v, 'loadeddata', 'error', 15000);
}
