// Timeline com agulha central fixa (a timeline desliza sob a agulha). Só Pointer Events.
import { layoutVideo, videoDuration, audioClipEnd, projectDuration, MIN_CLIP_US, US, formatTime } from '../core/model.js';

const LONG_PRESS_MS = 420;
const MOVE_SLOP = 8;
const SNAP_PX = 10;
const MAX_IMAGE_US = 600 * US; // foto pode ser arrastada até 10 min (antes: 60 s)

export class Timeline {
  /**
   * ed: { project(), selection, select(id|null), seek(t), time(), media(id), begin(), changed(light), commitDrag(), pause() }
   */
  constructor(root, ed) {
    this.root = root;
    this.ed = ed;
    this.pps = 60; // pixels por segundo
    root.innerHTML = '';
    this.content = el('div', 'tl-content');
    this.ruler = el('div', 'tl-ruler');
    this.tracks = { video: el('div', 'tl-track video'), text: el('div', 'tl-track text'), audio: el('div', 'tl-track audio') };
    this.content.append(this.ruler, this.tracks.video, this.tracks.text, this.tracks.audio);
    this.playhead = el('div', 'tl-playhead');
    root.append(this.content, this.playhead);
    this.pointers = new Map();
    this.gesture = null;
    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.move(e));
    root.addEventListener('pointerup', (e) => this.up(e));
    root.addEventListener('pointercancel', (e) => this.up(e, true));
    root.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) this.setZoom(this.pps * (e.deltaY < 0 ? 1.1 : 0.9));
      else { this.ed.pause(); this.ed.seek(this.ed.time() + ((e.deltaX || e.deltaY) / this.pps) * US); }
    }, { passive: false });
  }

  get center() { return this.root.clientWidth / 2; }
  x(us) { return (us / US) * this.pps; }

  setZoom(pps) {
    this.pps = Math.max(8, Math.min(400, pps));
    this.render();
  }

  setTime(t) {
    this.content.style.transform = `translate3d(${this.center - this.x(t)}px,0,0)`;
  }

  // ---------- Desenho ----------
  render() {
    const p = this.ed.project();
    if (!p) return;
    const sel = this.ed.selection;
    const total = projectDuration(p);
    const vDur = videoDuration(p);

    // régua
    this.ruler.innerHTML = '';
    const step = this.pps >= 120 ? 1 : this.pps >= 50 ? 2 : this.pps >= 20 ? 5 : 10;
    const endS = Math.ceil(total / US) + 10;
    for (let s = 0; s <= endS; s += step) {
      const tick = el('span', 'tl-tick');
      tick.textContent = formatTime(s * US, false);
      tick.style.left = this.x(s * US) + 'px';
      this.ruler.append(tick);
      const dot = el('span', 'tl-dot');
      dot.style.left = this.x((s + step / 2) * US) + 'px';
      this.ruler.append(dot);
    }

    // trilha principal
    const tv = this.tracks.video;
    tv.innerHTML = '';
    for (const it of layoutVideo(p)) {
      const c = it.clip;
      const m = this.ed.media(c.mediaId);
      const d = el('div', 'clip video' + (sel === c.id ? ' selected' : '') + (this.gesture?.type === 'reorder' && this.gesture.id === c.id ? ' dragging' : ''));
      d.dataset.id = c.id;
      d.dataset.track = 'video';
      const w = Math.max(4, this.x(it.end - it.start) - 2);
      d.style.left = this.x(it.start) + 'px';
      d.style.width = w + 'px';
      const thumbs = el('div', 'thumbs');
      const th = 60, tw = m && m.width && m.height ? Math.max(24, Math.min(110, (th * m.width) / m.height)) : 60;
      const n = Math.min(40, Math.ceil(w / tw));
      for (let i = 0; i < n; i++) {
        const img = el('i');
        img.style.width = tw + 'px';
        let url = m?.thumbs?.[0];
        if (m?.type === 'video' && m.thumbs?.length > 1) {
          const srcT = c.in + ((i + 0.5) / n) * (c.out - c.in);
          url = m.thumbs[Math.min(m.thumbs.length - 1, Math.floor((srcT / m.duration) * m.thumbs.length))];
        }
        if (url) img.style.backgroundImage = `url("${url}")`;
        thumbs.append(img);
      }
      d.append(thumbs);
      if (c.fadeIn && it.index > 0) d.append(el('span', 'fade-mark'));
      const badges = [];
      if (c.speed !== 1) badges.push(c.speed + 'x');
      if (c.kind === 'video' && c.volume === 0) badges.push('mudo');
      if (badges.length) { const b = el('span', 'badge'); b.textContent = badges.join(' · '); d.append(b); }
      if (sel === c.id) this.addHandles(d);
      tv.append(d);
    }
    // botão de adicionar no fim da trilha
    const add = el('button', 'tl-add');
    add.textContent = '+';
    add.setAttribute('aria-label', 'Adicionar mídia');
    add.dataset.action = 'add-media';
    add.style.left = this.x(vDur) + 8 + 'px';
    tv.append(add);

    // texto
    const tt = this.tracks.text;
    tt.innerHTML = '';
    for (const t of p.text) {
      const d = el('div', 'clip text' + (sel === t.id ? ' selected' : ''));
      d.dataset.id = t.id; d.dataset.track = 'text';
      d.style.left = this.x(t.start) + 'px';
      d.style.width = Math.max(4, this.x(t.duration) - 2) + 'px';
      const l = el('span', 'label'); l.textContent = 'T  ' + t.content.replace(/\n/g, ' ');
      d.append(l);
      if (sel === t.id) this.addHandles(d);
      tt.append(d);
    }
    if (!p.text.length) { const hnt = el('span', 'tl-hint'); hnt.textContent = 'Texto'; hnt.style.left = '6px'; hnt.style.top = '7px'; tt.append(hnt); }

    // áudio
    const ta = this.tracks.audio;
    ta.innerHTML = '';
    for (const a of p.audio) {
      const d = el('div', 'clip audio' + (sel === a.id ? ' selected' : ''));
      d.dataset.id = a.id; d.dataset.track = 'audio';
      d.style.left = this.x(a.start) + 'px';
      d.style.width = Math.max(4, this.x(audioClipEnd(p, a, vDur) - a.start) - 2) + 'px';
      const m = this.ed.media(a.mediaId);
      const l = el('span', 'label'); l.textContent = (a.fit ? '∞ ' : '♪ ') + (m?.name || 'Áudio');
      d.append(l);
      if (sel === a.id) this.addHandles(d, a.fit ? ['l'] : ['l', 'r']);
      ta.append(d);
    }
    if (!p.audio.length) { const hnt = el('span', 'tl-hint'); hnt.textContent = 'Música'; hnt.style.left = '6px'; hnt.style.top = '9px'; ta.append(hnt); }

    this.content.style.width = this.x(total) + this.root.clientWidth + 'px';
    this.setTime(this.ed.time());
  }

  addHandles(d, sides = ['l', 'r']) {
    for (const s of sides) {
      const hd = el('div', 'handle ' + s);
      hd.dataset.handle = s;
      d.append(hd);
    }
  }

  timeAtClientX(cx) {
    const r = this.root.getBoundingClientRect();
    return this.ed.time() + ((cx - r.left - this.center) / this.pps) * US;
  }

  // ---------- Gestos ----------
  down(e) {
    this.root.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      clearTimeout(this.lpTimer);
      const [a, b] = [...this.pointers.values()];
      this.gesture = { type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, pps0: this.pps };
      return;
    }
    if (this.pointers.size > 2) return;
    const target = e.target;
    const handle = target.closest?.('.handle');
    const clipEl = target.closest?.('.clip');
    const addBtn = target.closest?.('[data-action="add-media"]');
    const g = { type: 'pending', x0: e.clientX, y0: e.clientY, t0: this.ed.time(), moved: false, addBtn };
    if (clipEl) { g.id = clipEl.dataset.id; g.track = clipEl.dataset.track; }
    if (handle && clipEl) {
      g.type = 'trim';
      g.side = handle.dataset.handle;
      this.ed.pause();
      this.ed.begin();
      g.orig = JSON.parse(JSON.stringify(this.ed.findClip(g.id)));
    } else if (clipEl && g.track === 'video') {
      this.lpTimer = setTimeout(() => {
        if (this.gesture === g && !g.moved) {
          this.ed.pause();
          this.ed.begin();
          g.type = 'reorder';
          this.ed.select(g.id);
          navigator.vibrate?.(15);
          this.render();
        }
      }, LONG_PRESS_MS);
    } else if (clipEl && (g.track === 'text' || g.track === 'audio')) {
      // CapCut: tocar e arrastar o clipe já move — não precisa selecionar
      // antes num toque separado. Seleciona já neste gesto e, se arrastar,
      // vira 'move' no move().
      g.type = 'move-pending';
      g.orig = JSON.parse(JSON.stringify(this.ed.findClip(g.id)));
      if (this.ed.selection !== g.id) this.ed.select(g.id);
    }
    this.gesture = g;
  }

  move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'pinch') {
      if (this.pointers.size < 2) return;
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.setZoom(g.pps0 * (d / g.d0));
      return;
    }
    const dx = e.clientX - g.x0;
    if (!g.moved && Math.abs(dx) < MOVE_SLOP && Math.abs(e.clientY - g.y0) < MOVE_SLOP) return;
    g.moved = true;
    const dUs = (dx / this.pps) * US;

    if (g.type === 'pending') { clearTimeout(this.lpTimer); g.type = 'scrub'; this.ed.pause(); }
    if (g.type === 'move-pending') { g.type = 'move'; this.ed.pause(); this.ed.begin(); }

    if (g.type === 'scrub') {
      this.ed.seek(g.t0 - dUs);
    } else if (g.type === 'trim') {
      this.trim(g, dUs);
    } else if (g.type === 'move') {
      const c = this.ed.findClip(g.id);
      let start = Math.max(0, g.orig.start + dUs);
      const ph = this.ed.time();
      if (Math.abs(this.x(start - ph)) < SNAP_PX) { if (c.start !== ph) navigator.vibrate?.(8); start = ph; }
      c.start = Math.round(start);
      this.ed.changed(true);
    } else if (g.type === 'reorder') {
      const p = this.ed.project();
      const t = this.timeAtClientX(e.clientX);
      const items = layoutVideo(p);
      const from = items.findIndex((it) => it.clip.id === g.id);
      let to = items.findIndex((it) => t < (it.start + it.end) / 2);
      if (to < 0) to = items.length - 1;
      if (to !== from && from >= 0) {
        const [c] = p.video.splice(from, 1);
        p.video.splice(to, 0, c);
        navigator.vibrate?.(8);
        this.ed.changed(true);
      }
    }
  }

  trim(g, dUs) {
    const p = this.ed.project();
    const c = this.ed.findClip(g.id);
    const o = g.orig;
    if (g.track === 'video') {
      const m = this.ed.media(c.mediaId);
      const dSrc = dUs * c.speed;
      if (c.kind === 'image') {
        const out = g.side === 'r' ? o.out + dSrc : o.out - dSrc;
        c.out = Math.round(Math.max(c.in + MIN_CLIP_US, Math.min(MAX_IMAGE_US, out)));
      } else if (g.side === 'l') {
        c.in = Math.round(Math.max(0, Math.min(o.out - MIN_CLIP_US, o.in + dSrc)));
      } else {
        c.out = Math.round(Math.max(o.in + MIN_CLIP_US, Math.min(m?.duration ?? o.out, o.out + dSrc)));
      }
      // mantém a agulha na borda que está sendo aparada (estilo CapCut)
      const it = layoutVideo(p).find((x) => x.clip.id === c.id);
      if (it) this.ed.seek(g.side === 'l' && c.kind !== 'image' ? it.start : it.end - 1);
    } else if (g.track === 'text') {
      const end0 = o.start + o.duration;
      if (g.side === 'l') {
        c.start = Math.round(Math.max(0, Math.min(end0 - MIN_CLIP_US, o.start + dUs)));
        c.duration = end0 - c.start;
      } else {
        c.duration = Math.round(Math.max(MIN_CLIP_US, o.duration + dUs));
      }
    } else if (g.track === 'audio') {
      const m = this.ed.media(c.mediaId);
      if (g.side === 'l') {
        const d = Math.max(-o.in, Math.min(o.out - o.in - MIN_CLIP_US, dUs));
        const d2 = Math.max(-o.start, d);
        c.start = Math.round(o.start + d2);
        c.in = Math.round(o.in + d2);
      } else {
        c.out = Math.round(Math.max(o.in + MIN_CLIP_US, Math.min(m?.duration ?? o.out, o.out + dUs)));
      }
    }
    this.ed.changed(true);
  }

  up(e, cancel = false) {
    this.pointers.delete(e.pointerId);
    clearTimeout(this.lpTimer);
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'pinch') { if (this.pointers.size === 0) this.gesture = null; return; }
    this.gesture = null;
    if (cancel) { if (['trim', 'move', 'reorder'].includes(g.type)) this.ed.commitDrag(); return; }
    if (['trim', 'move', 'reorder'].includes(g.type)) { this.ed.commitDrag(); this.render(); return; }
    if (!g.moved) {
      if (g.addBtn) { this.ed.addMedia(); return; }
      // toque: seleciona/deseleciona
      this.ed.select(g.id && this.ed.selection !== g.id ? g.id : g.id ? g.id : null);
    }
  }
}

function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}
