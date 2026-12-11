// Mixagem final do áudio com OfflineAudioContext (áudio dos vídeos + trilha de áudio).
import { layoutVideo, videoDuration, audioClipEnd, us2s, AUDIO_FADE_US } from './model.js';

const SAMPLE_RATE = 48000;

/**
 * Retorna um AudioBuffer estéreo 48 kHz com a mixagem do projeto, ou null se não houver áudio.
 * sources.blob(mediaId) → Blob do arquivo original.
 */
export async function mixProject(project, durationUs, sources, onProgress) {
  const dur = us2s(durationUs);
  const frames = Math.max(1, Math.ceil(dur * SAMPLE_RATE));
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx(2, frames, SAMPLE_RATE);
  const decoded = new Map();
  const decodeCtx = new Ctx(2, 1, SAMPLE_RATE);

  async function decode(mediaId) {
    if (decoded.has(mediaId)) return decoded.get(mediaId);
    let buf = null;
    try {
      const blob = await sources.blob(mediaId);
      const ab = await blob.arrayBuffer();
      buf = await new Promise((res, rej) => {
        const p = decodeCtx.decodeAudioData(ab, res, rej);
        if (p && p.then) p.then(res, rej);
      });
    } catch { buf = null; } // vídeo sem faixa de áudio, ou codec não suportado
    decoded.set(mediaId, buf);
    return buf;
  }

  let any = false;
  const vids = layoutVideo(project).filter((it) => it.clip.kind === 'video' && it.clip.volume > 0);
  const auds = project.audio.filter((a) => a.volume > 0);
  const total = vids.length + auds.length || 1;
  let done = 0;

  for (const it of vids) {
    const c = it.clip;
    const buf = await decode(c.mediaId);
    onProgress?.(++done / total);
    if (!buf) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = c.speed;
    const g = ctx.createGain();
    g.gain.value = c.volume;
    src.connect(g).connect(ctx.destination);
    const when = us2s(it.start);
    const srcDur = us2s(c.out - c.in);
    if (us2s(c.in) >= buf.duration) continue;
    src.start(when, us2s(c.in), Math.min(srcDur, buf.duration - us2s(c.in)));
    any = true;
  }

  const vDur = videoDuration(project);
  for (const a of auds) {
    const buf = await decode(a.mediaId);
    onProgress?.(++done / total);
    if (!buf) continue;
    const start = us2s(a.start);
    const end = Math.min(dur, us2s(audioClipEnd(project, a, vDur)));
    if (end <= start) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    src.connect(g).connect(ctx.destination);
    const inS = us2s(a.in), outS = Math.min(buf.duration, us2s(a.out));
    if (a.fit) {
      src.loop = true;
      src.loopStart = inS;
      src.loopEnd = outS;
      src.start(start, inS);
      src.stop(end);
    } else {
      src.start(start, inS, Math.min(outS - inS, end - start));
    }
    const fade = us2s(AUDIO_FADE_US);
    const len = end - start;
    const fIn = a.fadeIn ? Math.min(fade, len / 2) : 0;
    const fOut = a.fadeOut ? Math.min(fade, len / 2) : 0;
    g.gain.setValueAtTime(fIn ? 0 : a.volume, start);
    if (fIn) g.gain.linearRampToValueAtTime(a.volume, start + fIn);
    g.gain.setValueAtTime(a.volume, end - fOut);
    if (fOut) g.gain.linearRampToValueAtTime(0, end);
    any = true;
  }

  if (!any) return null;
  return ctx.startRendering ? await new Promise((res, rej) => {
    ctx.oncomplete = (e) => res(e.renderedBuffer);
    const p = ctx.startRendering();
    if (p && p.then) p.then(res, rej);
  }) : null;
}

export { SAMPLE_RATE };
