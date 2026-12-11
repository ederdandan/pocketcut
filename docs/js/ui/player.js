// Reprodução do preview: sincroniza <video>/<audio> ocultos e desenha no canvas via renderFrame().
import { visualAt, projectDuration, videoDuration, audioSrcTime, audioGainAt, us2s } from '../core/model.js';
import { renderFrame } from '../core/render.js';
import { seekVideo } from '../core/media.js';

export class Player {
  constructor(canvas, sources, getProject) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sources = sources;
    this.getProject = getProject;
    this.time = 0;
    this.playing = false;
    this.textBoxes = [];
    this.onTime = null; // (t) => void
    this.onState = null; // (playing) => void
    this.actx = null;
    this.videoGains = new Map(); // mediaId -> GainNode
    this.audioEls = new Map(); // clipId -> { el, gain, mediaId }
    this.activeVideo = null; // { clipId, v }
    this.raf = 0;
    this.seekBusy = false;
    this.seekWanted = null;
    this.lastFrame = null; // { mediaId, source } para evitar piscar preto ao trocar de clipe
    sources.onVideoCreated = (id, v) => this.routeVideo(id, v);
    sources.onImageReady = () => { if (!this.playing) this.draw(); };
  }

  // ---------- Áudio (Web Audio para volume funcionar também no iOS) ----------
  ensureAudio() {
    if (this.actx) { if (this.actx.state === 'suspended') this.actx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.actx = new AC();
    for (const [id, v] of this.sources.videos) this.routeVideo(id, v);
    for (const a of this.audioEls.values()) this.routeAudio(a);
  }
  routeVideo(id, v) {
    if (!this.actx || this.videoGains.has(id)) return;
    try {
      const src = this.actx.createMediaElementSource(v);
      const g = this.actx.createGain();
      g.gain.value = 0;
      src.connect(g).connect(this.actx.destination);
      this.videoGains.set(id, g);
    } catch {}
  }
  routeAudio(a) {
    if (!this.actx || a.gain) return;
    try {
      const src = this.actx.createMediaElementSource(a.el);
      a.gain = this.actx.createGain();
      a.gain.gain.value = 0;
      src.connect(a.gain).connect(this.actx.destination);
    } catch {}
  }
  setVideoVolume(id, vol) {
    const g = this.videoGains.get(id);
    if (g) g.gain.value = vol;
    else { const v = this.sources.peekVideo(id); if (v) v.volume = Math.min(1, vol); }
  }

  async audioEl(clip) {
    let a = this.audioEls.get(clip.id);
    if (!a) {
      const el = document.createElement('audio');
      el.preload = 'auto';
      el.src = await this.sources.url(clip.mediaId);
      a = { el, gain: null, mediaId: clip.mediaId };
      this.audioEls.set(clip.id, a);
      this.routeAudio(a);
    }
    return a;
  }

  // ---------- Tamanho ----------
  resize(boxW, boxH, aspect) {
    const [aw, ah] = aspect.split(':').map(Number);
    let cw = boxW, ch = (boxW * ah) / aw;
    if (ch > boxH) { ch = boxH; cw = (boxH * aw) / ah; }
    cw = Math.floor(cw); ch = Math.floor(ch);
    // resolução do proxy: no máximo ~960 px no maior lado
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const k = Math.min(dpr, 960 / Math.max(cw, ch));
    this.canvas.style.width = cw + 'px';
    this.canvas.style.height = ch + 'px';
    this.canvas.width = Math.max(2, Math.round(cw * k));
    this.canvas.height = Math.max(2, Math.round(ch * k));
    this.draw();
  }

  get duration() { return projectDuration(this.getProject()); }

  // ---------- Desenho ----------
  sourceFor(item) {
    const c = item.clip;
    if (c.kind === 'image') {
      const b = this.sources.image(c.mediaId);
      return b ? { source: b, width: b.width, height: b.height } : null;
    }
    const v = this.sources.peekVideo(c.mediaId);
    if (v && v.readyState >= 2 && v.videoWidth) {
      this.lastFrame = { mediaId: c.mediaId, source: v };
      return { source: v, width: v.videoWidth, height: v.videoHeight };
    }
    return null;
  }

  draw() {
    const p = this.getProject();
    if (!p) return;
    this.textBoxes = renderFrame(p, this.time, this.ctx, this.canvas.width, this.canvas.height, (it) => this.sourceFor(it));
  }

  // ---------- Busca (pausado) ----------
  seek(t) {
    const d = this.duration;
    this.time = Math.max(0, Math.min(t, d));
    this.onTime?.(this.time);
    if (this.playing) { this.syncMedia(true); return; }
    this.requestSeekFrame();
  }

  async requestSeekFrame() {
    const p = this.getProject();
    const item = visualAt(p, this.time);
    if (!item || item.clip.kind !== 'video') { this.draw(); return; }
    this.seekWanted = { mediaId: item.clip.mediaId, t: us2s(item.srcTime) };
    if (this.seekBusy) return;
    this.seekBusy = true;
    try {
      while (this.seekWanted) {
        const w = this.seekWanted;
        this.seekWanted = null;
        const v = await this.sources.video(w.mediaId);
        if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
        await seekVideo(v, w.t);
        this.draw();
      }
    } catch {} finally { this.seekBusy = false; }
  }

  // ---------- Reprodução ----------
  play() {
    if (this.playing) return;
    const d = this.duration;
    if (d <= 0) return;
    if (this.time >= d - 50_000) this.time = 0;
    this.ensureAudio();
    this.playing = true;
    this.clockStart = performance.now();
    this.timeStart = this.time;
    this.onState?.(true);
    this.syncMedia(true);
    const loop = () => {
      if (!this.playing) return;
      const now = performance.now();
      const t = this.timeStart + (now - this.clockStart) * 1000;
      if (t >= this.duration) {
        this.time = this.duration;
        this.pause();
        this.draw();
        this.onTime?.(this.time);
        return;
      }
      this.time = t;
      this.syncMedia(false);
      this.draw();
      this.onTime?.(this.time);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    if (this.activeVideo) this.activeVideo.v.pause();
    this.activeVideo = null;
    for (const a of this.audioEls.values()) a.el.pause();
    this.onState?.(false);
    this.requestSeekFrame();
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  syncMedia(force) {
    if (force) { this.clockStart = performance.now(); this.timeStart = this.time; }
    const p = this.getProject();
    const t = this.time;
    const item = visualAt(p, t);

    // vídeo principal
    if (item && item.clip.kind === 'video') {
      const c = item.clip;
      const want = us2s(item.srcTime);
      const v = this.sources.peekVideo(c.mediaId);
      if (!v) {
        this.sources.video(c.mediaId).then(() => { if (this.playing) this.syncMedia(false); }).catch(() => {});
      } else {
        const changed = !this.activeVideo || this.activeVideo.clipId !== c.id;
        if (changed) {
          if (this.activeVideo && this.activeVideo.v !== v) this.activeVideo.v.pause();
          this.activeVideo = { clipId: c.id, v };
          v.playbackRate = c.speed;
          v.currentTime = want;
        } else if (force || Math.abs(v.currentTime - want) > 0.25) {
          v.currentTime = want;
        }
        this.setVideoVolume(c.mediaId, c.volume);
        if (v.paused) v.play().catch(() => {});
      }
      // pré-carrega o próximo
      const nx = item.next;
      if (nx && nx.clip.kind === 'video' && item.end - t < 1_200_000 && nx.clip.mediaId !== c.mediaId) {
        this.sources.video(nx.clip.mediaId).then((nv) => {
          if (Math.abs(nv.currentTime - us2s(nx.clip.in)) > 0.1) nv.currentTime = us2s(nx.clip.in);
        }).catch(() => {});
      }
      if (nx && nx.clip.kind === 'image') this.sources.image(nx.clip.mediaId);
    } else {
      if (this.activeVideo) { this.activeVideo.v.pause(); this.activeVideo = null; }
      if (item?.next?.clip.kind === 'video' && item.end - t < 1_200_000) this.sources.video(item.next.clip.mediaId);
      if (item?.next?.clip.kind === 'image') this.sources.image(item.next.clip.mediaId);
    }

    // trilha de áudio
    const vDur = videoDuration(p);
    const live = new Set();
    for (const a of p.audio) {
      live.add(a.id);
      const src = audioSrcTime(p, a, t, vDur);
      const entry = this.audioEls.get(a.id);
      if (src == null) { entry?.el.pause(); continue; }
      if (!entry) { this.audioEl(a).then(() => this.playing && this.syncMedia(false)).catch(() => {}); continue; }
      const want = us2s(src);
      const el = entry.el;
      if (force || el.paused || Math.abs(el.currentTime - want) > 0.25) el.currentTime = want;
      const g = audioGainAt(p, a, t, vDur);
      if (entry.gain) entry.gain.gain.value = g; else el.volume = Math.min(1, g);
      if (el.paused) el.play().catch(() => {});
    }
    for (const [id, a] of this.audioEls) {
      if (!live.has(id)) { a.el.pause(); a.el.removeAttribute('src'); a.el.load(); this.audioEls.delete(id); }
    }
  }

  dispose() {
    this.pause();
    for (const a of this.audioEls.values()) { a.el.pause(); a.el.removeAttribute('src'); a.el.load(); }
    this.audioEls.clear();
    this.videoGains.clear();
    try { this.actx?.close(); } catch {}
    this.actx = null;
  }
}
