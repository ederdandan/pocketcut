// Modelo de dados do PocketCut. Tempos em microssegundos (inteiros).
// Este módulo é puro: não toca em DOM, armazenamento ou interface.

export const US = 1_000_000;
export const s2us = (s) => Math.round(s * US);
export const us2s = (us) => us / US;

export const IMAGE_DEFAULT_US = 3 * US;
export const MIN_CLIP_US = 100_000; // 0,1 s
export const TRANSITION_US = 500_000; // fade de 0,5 s
export const AUDIO_FADE_US = 1 * US;

export const ASPECTS = {
  '9:16': { w: 9, h: 16 },
  '16:9': { w: 16, h: 9 },
  '1:1': { w: 1, h: 1 },
};

export const SPEEDS = [0.5, 1, 1.5, 2];

export const FONTS = {
  sans: { label: 'Clássica', css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', weight: 700 },
  serif: { label: 'Elegante', css: 'Georgia, "Times New Roman", serif', weight: 700 },
  mono: { label: 'Máquina', css: 'ui-monospace, Menlo, Consolas, monospace', weight: 700 },
  round: { label: 'Arredondada', css: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, sans-serif', weight: 800 },
};

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

export function newProject(name, aspect = '9:16') {
  const now = Date.now();
  return {
    id: uid(),
    version: 1,
    name: name || 'Projeto sem nome',
    aspect,
    createdAt: now,
    updatedAt: now,
    video: [], // trilha principal sequencial (magnética)
    text: [],
    audio: [],
  };
}

export const defaultFilters = () => ({ brightness: 0, contrast: 0, saturation: 0, bw: false });

export function newVisualClip(media) {
  const isImage = media.type === 'image';
  return {
    id: uid(),
    mediaId: media.id,
    kind: isImage ? 'image' : 'video',
    in: 0,
    out: isImage ? IMAGE_DEFAULT_US : media.duration,
    speed: 1,
    volume: 1,
    filters: defaultFilters(),
    // Foto: mostrar a imagem INTEIRA por padrão ('contain'). Antes era
    // 'cover' (Preencher): a foto preenchia o quadro cortando as bordas —
    // numa foto quadrada em vídeo 16:9 isso cortava ~40% em cima/embaixo
    // (foi o que aconteceu com o logo da Catequese em Canção). Quem quiser
    // preencher o quadro pode tocar na foto > Preencher.
    fit: 'contain',
    // Ken Burns desligado por padrão: o zoom 1.0→1.15 cortava ainda mais as
    // bordas e mantinha o codificador no bitrate máximo o vídeo todo.
    // Quem quiser movimento liga em Movimento.
    kenBurns: false,
    fadeIn: false,
  };
}

export function newTextClip(startUs) {
  return {
    id: uid(),
    start: startUs,
    duration: 3 * US,
    content: 'Seu texto',
    font: 'sans',
    color: '#FFFFFF',
    bg: null,
    x: 0.5,
    y: 0.75,
    scale: 1,
  };
}

export function newAudioClip(media, startUs) {
  return {
    id: uid(),
    mediaId: media.id,
    start: startUs,
    in: 0,
    out: media.duration,
    volume: 1,
    // CapCut: fade in/out começam em 0 (são opt-in, no painel Fade).
    // Antes o PocketCut aplicava 1 s de fade in E out em toda música nova,
    // deixando o começo da música abafado sem o usuário pedir.
    fadeIn: false,
    fadeOut: false,
    fit: false, // ajustar ao vídeo (loop + corte)
  };
}

// ---------- Trilha principal ----------

export const visualDuration = (c) => Math.max(1, Math.round((c.out - c.in) / c.speed));

/** Retorna os clipes da trilha principal com start/end calculados. */
export function layoutVideo(project) {
  let t = 0;
  return project.video.map((c, index) => {
    const d = visualDuration(c);
    const item = { clip: c, index, start: t, end: t + d };
    t += d;
    return item;
  });
}

export function videoDuration(project) {
  let t = 0;
  for (const c of project.video) t += visualDuration(c);
  return t;
}

export function audioClipEnd(project, a, vidDur = videoDuration(project)) {
  // "Ajustar ao vídeo" só faz sentido havendo vídeo: sem vídeo, a música
  // com fit=true terminava em 0,1 s e a duração do projeto zerava.
  if (a.fit && vidDur > 0) return Math.max(a.start + MIN_CLIP_US, vidDur);
  return a.start + (a.out - a.in);
}

export function projectDuration(project) {
  const v = videoDuration(project);
  let d = v;
  for (const t of project.text) d = Math.max(d, t.start + t.duration);
  // Áudio com fit só é ignorado quando há vídeo para ele acompanhar; sem
  // vídeo, ele conta normalmente (ver audioClipEnd).
  for (const a of project.audio) if (!a.fit || v <= 0) d = Math.max(d, audioClipEnd(project, a, v));
  return d;
}

/** Clipe visual ativo no tempo t (µs) com o tempo da fonte em µs. */
export function visualAt(project, t) {
  const items = layoutVideo(project);
  for (const it of items) {
    if (t >= it.start && t < it.end) {
      const local = t - it.start;
      return { ...it, local, srcTime: it.clip.in + Math.round(local * it.clip.speed), next: items[it.index + 1] || null };
    }
  }
  const last = items[items.length - 1];
  if (last && t >= last.end && t <= last.end + 1) {
    const local = last.end - last.start - 1;
    return { ...last, local, srcTime: last.clip.in + Math.round(local * last.clip.speed), next: null };
  }
  return null;
}

/** Opacidade da transição "escurecer" no tempo local do clipe. */
export function fadeAlpha(item) {
  const half = TRANSITION_US / 2;
  let a = 1;
  const dur = item.end - item.start;
  if (item.clip.fadeIn && item.index > 0) a = Math.min(a, item.local / half);
  if (item.next && item.next.clip.fadeIn) a = Math.min(a, (dur - item.local) / half);
  return Math.max(0, Math.min(1, a));
}

export function textsAt(project, t) {
  return project.text.filter((x) => t >= x.start && t < x.start + x.duration);
}

/** Tempo da fonte (µs) para um clipe de áudio no tempo t, ou null se inativo. */
export function audioSrcTime(project, a, t, vidDur) {
  const end = audioClipEnd(project, a, vidDur);
  if (t < a.start || t >= end) return null;
  const len = Math.max(1, a.out - a.in);
  const local = t - a.start;
  return a.in + (a.fit ? local % len : local);
}

/** Envelope de volume (fades) para o áudio no tempo t. */
export function audioGainAt(project, a, t, vidDur) {
  const end = audioClipEnd(project, a, vidDur);
  if (t < a.start || t >= end) return 0;
  let g = a.volume;
  if (a.fadeIn) g *= Math.min(1, (t - a.start) / AUDIO_FADE_US);
  if (a.fadeOut) g *= Math.min(1, (end - t) / AUDIO_FADE_US);
  return Math.max(0, g);
}

// ---------- Operações (mutam o projeto recebido) ----------

export function findClip(project, id) {
  for (const track of ['video', 'text', 'audio']) {
    const i = project[track].findIndex((c) => c.id === id);
    if (i >= 0) return { track, index: i, clip: project[track][i] };
  }
  return null;
}

export function insertVisual(project, clip, atTime) {
  // insere após o clipe sob a agulha (ou no fim)
  const items = layoutVideo(project);
  let idx = items.length;
  for (const it of items) if (atTime >= it.start && atTime < it.end) { idx = it.index + 1; break; }
  project.video.splice(idx, 0, clip);
  return idx;
}

/** Divide o clipe no tempo global t. Retorna o id do novo clipe ou null. */
export function splitAt(project, id, t) {
  const f = findClip(project, id);
  if (!f) return null;
  const c = f.clip;
  if (f.track === 'video') {
    const it = layoutVideo(project)[f.index];
    const local = t - it.start;
    if (local < MIN_CLIP_US || it.end - t < MIN_CLIP_US) return null;
    const cut = c.in + Math.round(local * c.speed);
    const b = { ...clone(c), id: uid(), in: cut, fadeIn: false };
    c.out = cut;
    project.video.splice(f.index + 1, 0, b);
    return b.id;
  }
  if (f.track === 'text') {
    const local = t - c.start;
    if (local < MIN_CLIP_US || c.duration - local < MIN_CLIP_US) return null;
    const b = { ...clone(c), id: uid(), start: t, duration: c.duration - local };
    c.duration = local;
    project.text.splice(f.index + 1, 0, b);
    return b.id;
  }
  if (f.track === 'audio') {
    if (c.fit) return null;
    const local = t - c.start;
    if (local < MIN_CLIP_US || c.out - c.in - local < MIN_CLIP_US) return null;
    const b = { ...clone(c), id: uid(), start: t, in: c.in + local, fadeIn: false };
    c.out = c.in + local;
    c.fadeOut = false;
    project.audio.splice(f.index + 1, 0, b);
    return b.id;
  }
  return null;
}

export function removeClip(project, id) {
  const f = findClip(project, id);
  if (!f) return false;
  project[f.track].splice(f.index, 1);
  if (f.track === 'video' && project.video[f.index] && f.index === 0) project.video[0].fadeIn = false;
  return true;
}

export function moveVisual(project, from, to) {
  if (from === to) return;
  const [c] = project.video.splice(from, 1);
  project.video.splice(to, 0, c);
}

export function mediaIdsOf(project) {
  const ids = new Set();
  for (const c of project.video) ids.add(c.mediaId);
  for (const a of project.audio) ids.add(a.mediaId);
  return ids;
}

export function exportSize(aspect, res /* 720 | 1080 */) {
  const a = ASPECTS[aspect] || ASPECTS['9:16'];
  const even = (n) => Math.round(n / 2) * 2;
  if (a.w === a.h) return { width: res, height: res };
  if (a.w < a.h) return { width: res, height: even((res * a.h) / a.w) };
  return { width: even((res * a.w) / a.h), height: res };
}

export function formatTime(us, withTenths = true) {
  // Arredonda os décimos ANTES de separar minutos/segundos: antes,
  // 119,95 s virava "01:60.0" (59,95 s arredondado para 60,0 s).
  const tenths = Math.max(0, Math.round(us / (US / 10)));
  const m = Math.floor(tenths / 600);
  if (!withTenths) return `${String(m).padStart(2, '0')}:${String(Math.floor((tenths % 600) / 10)).padStart(2, '0')}`;
  const ss = ((tenths % 600) / 10).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${ss}`;
}
