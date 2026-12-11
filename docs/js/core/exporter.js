// Exportação: WebCodecs (rápido, quadro a quadro) com fallback MediaRecorder (tempo real).
import { visualAt, projectDuration, exportSize, layoutVideo, us2s } from './model.js';
import { renderFrame } from './render.js';
import { mixProject, SAMPLE_RATE } from './audiomix.js';
import { Mp4Muxer } from './mp4.js';
import { MediaSources, seekVideo, waitCanPlay } from './media.js';

const FPS = 30;
const FRAME_US = 1_000_000 / FPS;

const AVC_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f'];

async function pickVideoConfig(width, height) {
  if (!('VideoEncoder' in window)) return null;
  // Bitrate menor: antes 6 Mbps (720p) / 10 Mbps (1080p) geravam um MP4 de
  // 202,8 MB para 4:30 de foto parada + música — o codificador usava o
  // teto o tempo todo. 2,5 / 4,5 Mbps bastam para foto/vídeo parado e
  // cortam o arquivo para ~85 MB (720p) / ~150 MB (1080p) em 4:30.
  const bitrate = width * height >= 1920 * 1080 * 0.9 ? 4_500_000 : 2_500_000;
  for (const codec of AVC_CODECS) {
    // Tenta primeiro bitrate variável (VBR): para foto parada o codificador
    // usa bem menos que o teto — no CapCut o bitrate também é variável.
    // Se o aparelho não aceitar VBR, cai para o modo padrão.
    for (const extra of [{ bitrateMode: 'variable' }, {}]) {
      const cfg = { codec, width, height, bitrate, framerate: FPS, avc: { format: 'avc' }, ...extra };
      try {
        const r = await VideoEncoder.isConfigSupported(cfg);
        if (r.supported) return r.config || cfg;
      } catch {}
    }
  }
  return null;
}

/** Estimativa do tamanho do MP4 (vídeo + áudio AAC 160 kbps), para mostrar antes de exportar. */
export function estimateSizeBytes(durationUs, resolution = 720, aspect = '9:16') {
  const { width, height } = exportSize(aspect, resolution);
  const vBitrate = width * height >= 1920 * 1080 * 0.9 ? 4_500_000 : 2_500_000;
  return Math.round(((vBitrate + 160_000) / 8) * (durationUs / 1_000_000));
}

async function pickAudioConfig() {
  if (!('AudioEncoder' in window)) return null;
  const tries = [
    { kind: 'aac', cfg: { codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: 160_000 } },
    { kind: 'opus', cfg: { codec: 'opus', sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: 160_000 } },
  ];
  for (const t of tries) {
    try {
      const r = await AudioEncoder.isConfigSupported(t.cfg);
      if (r.supported) return t;
    } catch {}
  }
  return null;
}

function recorderMime() {
  if (!('MediaRecorder' in window)) return null;
  const list = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs="avc1.42E01E, mp4a.40.2"', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return list.find((m) => MediaRecorder.isTypeSupported?.(m)) || null;
}

/** Diz o que este aparelho consegue fazer. */
export async function exportCapabilities(width = 720, height = 1280) {
  const video = await pickVideoConfig(width, height);
  const audio = await pickAudioConfig();
  const rec = recorderMime();
  return { webcodecsVideo: !!video, audio: audio?.kind || null, recorder: rec };
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    if (c.getContext('2d')) return c;
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Exporta o projeto.
 * opts: { resolution: 720|1080, onProgress(fração, etapa), signal: AbortSignal }
 * Retorna { blob, mime, ext, mode, audio }.
 */
export async function exportProject(project, { resolution = 720, onProgress = () => {}, signal } = {}) {
  const { width, height } = exportSize(project.aspect, resolution);
  const durationUs = projectDuration(project);
  if (durationUs <= 0) throw new Error('O projeto está vazio');

  const sources = new MediaSources({ imageMax: Math.max(width, height) * 1.25, imageCache: 4, videoPool: 1 });
  try {
    onProgress(0, 'Preparando áudio…');
    const vcfg = await pickVideoConfig(width, height);
    const acfg = await pickAudioConfig();
    const mix = await mixProject(project, durationUs, sources, (p) => onProgress(p * 0.08, 'Mixando áudio…'));
    if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');

    const canWebCodecs = vcfg && (!mix || acfg);
    // Se o projeto TEM áudio mas a mixagem falhou (codec não decodificável),
    // o export não pode sair mudo em silêncio: sinaliza para o editor avisar.
    const hasAudio = project.audio.some((a) => a.volume > 0)
      || layoutVideo(project).some((it) => it.clip.kind === 'video' && it.clip.volume > 0);
    const audioFailed = hasAudio && !mix;
    if (canWebCodecs) {
      const out = await exportWebCodecs({ project, width, height, durationUs, vcfg, acfg, mix, sources, onProgress, signal });
      return { ...out, audioFailed };
    }
    const mime = recorderMime();
    if (!mime) throw new Error('Este navegador não consegue exportar vídeo. Use o Chrome (Android) ou o Safari (iOS 17+).');
    const out = await exportRealtime({ project, width, height, durationUs, mix, sources, mime, onProgress, signal });
    return { ...out, audioFailed };
  } finally {
    sources.dispose();
  }
}

async function frameSource(sources, item) {
  const c = item.clip;
  if (c.kind === 'image') {
    const bmp = await sources.loadImage(c.mediaId);
    return bmp ? { source: bmp, width: bmp.width, height: bmp.height } : null;
  }
  const v = await sources.video(c.mediaId);
  v.muted = true;
  await waitCanPlay(v);
  await seekVideo(v, us2s(item.srcTime));
  return { source: v, width: v.videoWidth, height: v.videoHeight };
}

async function exportWebCodecs({ project, width, height, durationUs, vcfg, acfg, mix, sources, onProgress, signal }) {
  const muxer = new Mp4Muxer({
    video: { width, height },
    audio: mix && acfg ? { codec: acfg.kind, sampleRate: SAMPLE_RATE, channels: 2 } : null,
  });
  let encError = null;
  const venc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encError = e; },
  });
  venc.configure(vcfg);

  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  const total = Math.max(1, Math.round(durationUs / FRAME_US));
  const started = performance.now();

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) { venc.close(); throw new DOMException('Cancelado', 'AbortError'); }
    if (encError) throw encError;
    const t = Math.round(i * FRAME_US);
    const item = visualAt(project, t);
    const src = item ? await frameSource(sources, item) : null;
    renderFrame(project, t, ctx, width, height, () => src);
    const frame = new VideoFrame(canvas, { timestamp: t, duration: Math.round(FRAME_US) });
    venc.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();
    while (venc.encodeQueueSize > 4) await sleep(4);
    if (i % 5 === 0) {
      const frac = (i + 1) / total;
      const elapsed = (performance.now() - started) / 1000;
      const eta = frac > 0.02 ? Math.round(elapsed / frac - elapsed) : null;
      onProgress(0.08 + frac * 0.87, eta != null ? `Renderizando… ~${eta}s restantes` : 'Renderizando…');
    }
  }
  await venc.flush();
  venc.close();
  if (encError) throw encError;

  let audioKind = null;
  if (mix && acfg) {
    onProgress(0.96, 'Codificando áudio…');
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => { encError = e; } });
    aenc.configure(acfg.cfg);
    const L = mix.getChannelData(0), R = mix.getChannelData(1);
    const N = 4800;
    for (let off = 0; off < mix.length; off += N) {
      const n = Math.min(N, mix.length - off);
      const data = new Float32Array(n * 2);
      data.set(L.subarray(off, off + n), 0);
      data.set(R.subarray(off, off + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: SAMPLE_RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((off / SAMPLE_RATE) * 1e6), data });
      aenc.encode(ad);
      ad.close();
      if (aenc.encodeQueueSize > 20) await sleep(2);
    }
    await aenc.flush();
    aenc.close();
    if (encError) throw encError;
    audioKind = acfg.kind;
  }
  onProgress(0.99, 'Finalizando arquivo…');
  const blob = muxer.finalize();
  onProgress(1, 'Pronto!');
  return { blob, mime: 'video/mp4', ext: 'mp4', mode: 'webcodecs', audio: audioKind };
}

// ---------- Fallback em tempo real (MediaRecorder) ----------
async function exportRealtime({ project, width, height, durationUs, mix, sources, mime, onProgress, signal }) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  const stream = canvas.captureStream(FPS);
  const AC = window.AudioContext || window.webkitAudioContext;
  const actx = new AC({ sampleRate: SAMPLE_RATE });
  await actx.resume();
  const dest = actx.createMediaStreamDestination();
  let srcNode = null;
  if (mix) {
    srcNode = actx.createBufferSource();
    srcNode.buffer = mix;
    srcNode.connect(dest);
    dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
  }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: width * height >= 1920 * 1080 * 0.9 ? 4_500_000 : 2_500_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });

  // pré-carrega o primeiro quadro
  const first = visualAt(project, 0);
  let current = null; // { clipId, v }
  if (first) await frameSource(sources, first);
  renderFrame(project, 0, ctx, width, height, () => null);

  rec.start(1000);
  const t0 = actx.currentTime + 0.1;
  srcNode?.start(t0);

  await new Promise((resolve, reject) => {
    const tick = async () => {
      if (signal?.aborted) { reject(new DOMException('Cancelado', 'AbortError')); return; }
      const t = Math.max(0, (actx.currentTime - t0) * 1e6);
      if (t >= durationUs) { resolve(); return; }
      const item = visualAt(project, t);
      let src = null;
      if (item) {
        const c = item.clip;
        if (c.kind === 'image') {
          const b = sources.image(c.mediaId);
          src = b ? { source: b, width: b.width, height: b.height } : null;
          if (current) { current.v.pause(); current = null; }
        } else {
          const v = sources.peekVideo(c.mediaId) || (await sources.video(c.mediaId));
          v.muted = true;
          const want = us2s(item.srcTime);
          if (!current || current.clipId !== c.id) {
            if (current && current.v !== v) current.v.pause();
            v.playbackRate = c.speed;
            v.currentTime = want;
            v.play().catch(() => {});
            current = { clipId: c.id, v };
          } else if (Math.abs(v.currentTime - want) > 0.3) {
            v.currentTime = want;
          }
          src = v.readyState >= 2 ? { source: v, width: v.videoWidth, height: v.videoHeight } : null;
        }
        // pré-carrega a próxima imagem
        if (item.next && item.next.clip.kind === 'image') sources.image(item.next.clip.mediaId);
      }
      renderFrame(project, t, ctx, width, height, () => src);
      onProgress(0.08 + (t / durationUs) * 0.9, 'Gravando em tempo real… mantenha esta tela aberta');
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }).finally(() => {
    current?.v.pause();
    try { rec.state !== 'inactive' && rec.stop(); } catch {}
    try { srcNode?.stop(); } catch {}
  });
  await stopped;
  actx.close();
  stream.getTracks().forEach((t) => t.stop());
  const type = mime.split(';')[0];
  onProgress(1, 'Pronto!');
  return { blob: new Blob(chunks, { type }), mime: type, ext: type.includes('mp4') ? 'mp4' : 'webm', mode: 'realtime', audio: mix ? 'recorder' : null };
}
