// renderFrame(): a ÚNICA função de desenho. Usada pelo preview E pela exportação.
import { visualAt, fadeAlpha, textsAt, FONTS } from './model.js';

let filterSupport = null;
function supportsCtxFilter() {
  if (filterSupport !== null) return filterSupport;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const x = c.getContext('2d');
    x.filter = 'brightness(0)';
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 1, 1);
    filterSupport = x.getImageData(0, 0, 1, 1).data[0] < 20;
  } catch { filterSupport = false; }
  return filterSupport;
}

function filterCss(f) {
  const parts = [];
  if (f.brightness) parts.push(`brightness(${1 + f.brightness})`);
  if (f.contrast) parts.push(`contrast(${1 + f.contrast})`);
  if (f.bw) parts.push('grayscale(1)');
  else if (f.saturation) parts.push(`saturate(${1 + f.saturation})`);
  return parts.length ? parts.join(' ') : 'none';
}

// Fallback para navegadores sem ctx.filter (ex.: Safari antigo): aproximações com blend modes.
function filterFallback(ctx, f, x, y, w, h) {
  ctx.save();
  if (f.bw || f.saturation < 0) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = f.bw ? 1 : Math.min(1, -f.saturation);
    ctx.fillStyle = '#808080';
    ctx.fillRect(x, y, w, h);
  }
  if (f.brightness) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.min(1, Math.abs(f.brightness));
    ctx.fillStyle = f.brightness > 0 ? '#fff' : '#000';
    ctx.fillRect(x, y, w, h);
  }
  if (f.contrast > 0) {
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = Math.min(1, f.contrast);
    ctx.fillStyle = '#808080';
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

function hasFilters(f) {
  return f && (f.brightness || f.contrast || f.saturation || f.bw);
}

/** Retângulo de destino para encaixar sw×sh em W×H. */
function fitRect(sw, sh, W, H, mode) {
  const k = mode === 'cover' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
  const w = sw * k, h = sh * k;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

/** Movimento Ken Burns: zoom 1.0→1.15 com leve deslocamento, variando por clipe. */
function kenBurns(r, progress, seed, W, H) {
  const p = progress * progress * (3 - 2 * progress); // ease in-out
  const zoomIn = seed % 2 === 0;
  const z = zoomIn ? 1 + 0.15 * p : 1.15 - 0.15 * p;
  const dirX = (seed % 3) - 1, dirY = ((seed >> 2) % 3) - 1;
  const w = r.w * z, h = r.h * z;
  const pan = 0.04 * (zoomIn ? p : 1 - p);
  return { x: (W - w) / 2 + dirX * pan * W, y: (H - h) / 2 + dirY * pan * H, w, h };
}

function seedOf(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function textLayout(ctx, t, W, H) {
  const font = FONTS[t.font] || FONTS.sans;
  const size = Math.max(8, H * 0.045 * t.scale);
  ctx.font = `${font.weight} ${size}px ${font.css}`;
  const lines = String(t.content || ' ').split('\n');
  const lh = size * 1.2;
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l || ' ').width);
  const pad = size * 0.35;
  const bw = maxW + pad * 2, bh = lines.length * lh + pad * 2 - (lh - size);
  return { size, lines, lh, pad, x: t.x * W - bw / 2, y: t.y * H - bh / 2, w: bw, h: bh, font };
}

function drawText(ctx, t, W, H) {
  const L = textLayout(ctx, t, W, H);
  if (t.bg) {
    ctx.fillStyle = t.bg;
    const r = Math.min(L.size * 0.3, L.h / 2);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(L.x, L.y, L.w, L.h, r);
    else ctx.rect(L.x, L.y, L.w, L.h);
    ctx.fill();
  }
  ctx.fillStyle = t.color || '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  if (!t.bg) {
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = L.size * 0.15;
    ctx.shadowOffsetY = L.size * 0.04;
  }
  L.lines.forEach((line, i) => ctx.fillText(line, t.x * W, L.y + L.pad + i * L.lh));
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  return { id: t.id, x: L.x, y: L.y, w: L.w, h: L.h };
}

/**
 * Desenha o quadro do tempo t (µs).
 * getSource(item) → { source, width, height } | null  (item = resultado de visualAt)
 * Retorna as caixas dos textos desenhados (para toque no preview).
 */
export function renderFrame(project, t, ctx, W, H, getSource) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  const item = visualAt(project, t);
  if (item) {
    const src = getSource(item);
    if (src && src.width && src.height) {
      const c = item.clip;
      let r = fitRect(src.width, src.height, W, H, c.fit);
      if (c.kind === 'image' && c.kenBurns) {
        const dur = item.end - item.start;
        r = kenBurns(r, Math.min(1, item.local / dur), seedOf(c.id), W, H);
      }
      ctx.globalAlpha = fadeAlpha(item);
      const f = c.filters;
      const useCss = hasFilters(f) && supportsCtxFilter();
      if (useCss) ctx.filter = filterCss(f);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src.source, r.x, r.y, r.w, r.h);
      ctx.filter = 'none';
      if (hasFilters(f) && !useCss) {
        const cx = Math.max(0, r.x), cy = Math.max(0, r.y);
        filterFallback(ctx, f, cx, cy, Math.min(W, r.x + r.w) - cx, Math.min(H, r.y + r.h) - cy);
      }
      ctx.globalAlpha = 1;
    }
  }

  const boxes = [];
  for (const tx of textsAt(project, t)) boxes.push(drawText(ctx, tx, W, H));
  ctx.restore();
  return boxes;
}
