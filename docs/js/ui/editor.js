// Tela do editor: junta player, timeline, barra contextual, painéis e exportação.
import * as M from '../core/model.js';
import { History } from '../core/history.js';
import { putProject, requestPersist } from '../core/storage.js';
import { importFile, MediaSources } from '../core/media.js';
import { exportProject, estimateSizeBytes } from '../core/exporter.js';
import { Player } from './player.js';
import { Timeline } from './timeline.js';
import { icon } from './icons.js';
import { openSheet, closeSheet, h, field, segmented, slider, toggle, swatches, toast, hideToast } from './sheets.js';
import { canShareFile, shareFile, downloadFile, fileName } from './share.js';

const $ = (id) => document.getElementById(id);
const TEXT_COLORS = ['#FFFFFF', '#000000', '#FDE047', '#F97316', '#EF4444', '#EC4899', '#8B5CF6', '#3B82F6', '#10B981'];
const BG_COLORS = ['#000000', '#FFFFFF', '#6366F1', '#EF4444', '#FDE047', '#10B981'];

export class Editor {
  constructor({ onExit }) {
    this.onExit = onExit;
    this.p = null;
    this.selection = null;
    this.history = new History();
    this.saveTimer = 0;
    this.dragDirty = false;
    this.persistAsked = false;

    $('btn-back').innerHTML = icon('back');
    $('btn-undo').innerHTML = icon('undo');
    $('btn-redo').innerHTML = icon('redo');
    $('btn-back').onclick = () => this.close();
    $('btn-undo').onclick = () => this.undo();
    $('btn-redo').onclick = () => this.redo();
    $('btn-play').onclick = () => this.player?.toggle();
    $('btn-aspect').onclick = () => this.aspectSheet();
    $('btn-export').onclick = () => this.exportSheet();
    $('file-media').onchange = (e) => this.importFiles(e.target.files, 'visual');
    $('file-audio').onchange = (e) => this.importFiles(e.target.files, 'audio');

    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe($('preview-box'));
    this.ro.observe($('timeline'));
    this.bindPreviewGestures();
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.player?.pause(); this.flushSave(); } });
  }

  // ---------- Ciclo de vida ----------
  async open(project) {
    this.p = project;
    this.selection = null;
    this.history.clear();
    this.sources = new MediaSources({ imageMax: 1280, imageCache: 8, videoPool: 2 });
    await this.sources.loadMeta(M.mediaIdsOf(project));
    this.player = new Player($('preview'), this.sources, () => this.p);
    this.player.onTime = (t) => this.onTime(t);
    this.player.onState = (playing) => { $('btn-play').innerHTML = icon(playing ? 'pause' : 'play'); $('btn-play').setAttribute('aria-label', playing ? 'Pausar' : 'Reproduzir'); };
    this.player.onState(false);
    this.timeline = new Timeline($('timeline'), this);
    $('btn-aspect').textContent = project.aspect;
    this.layout();
    this.refresh();
    this.player.seek(0);
  }

  async close() {
    this.player?.dispose();
    this.flushSave();
    this.sources?.dispose();
    this.player = null;
    this.onExit();
  }

  layout() {
    if (!this.player || !this.p) return;
    const box = $('preview-box');
    this.player.resize(box.clientWidth, box.clientHeight, this.p.aspect);
    this.timeline?.render();
  }

  // ---------- Interface usada pela timeline ----------
  project() { return this.p; }
  time() { return this.player ? this.player.time : 0; }
  seek(t) { this.player?.seek(t); }
  pause() { this.player?.pause(); }
  media(id) { return this.sources.meta.get(id); }
  findClip(id) { return M.findClip(this.p, id)?.clip; }
  begin() { this.history.push(this.p); this.dragDirty = true; }
  commitDrag() { if (this.dragDirty) { this.dragDirty = false; this.save(); this.refresh(); } }
  select(id) { this.selection = id; this.refresh(); }
  addMedia() { $('file-media').value = ''; $('file-media').click(); }

  /** Mudança no projeto. light = durante um arraste (sem salvar ainda). */
  changed(light = false) {
    this.timeline.render();
    this.player.seek(Math.min(this.player.time, this.player.duration));
    this.updateTime();
    if (!light) { this.save(); this.refresh(); }
  }

  /** Aplica uma operação com desfazer. */
  edit(fn) {
    this.history.push(this.p);
    const r = fn(this.p);
    this.changed();
    return r;
  }

  undo() { const s = this.history.undo(this.p); if (s) { this.p = s; this.afterHistory(); } }
  redo() { const s = this.history.redo(this.p); if (s) { this.p = s; this.afterHistory(); } }
  afterHistory() {
    if (this.selection && !M.findClip(this.p, this.selection)) this.selection = null;
    $('btn-aspect').textContent = this.p.aspect;
    this.layout();
    this.changed();
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 500);
  }
  flushSave() {
    clearTimeout(this.saveTimer);
    if (!this.p) return;
    this.p.updatedAt = Date.now();
    const first = this.p.video[0];
    this.p.thumb = first ? this.media(first.mediaId)?.thumbs?.[0] || null : null;
    this.p.duration = M.projectDuration(this.p);
    putProject(this.p).catch((e) => toast('Erro ao salvar: ' + e.message));
  }

  refresh() {
    $('btn-undo').disabled = !this.history.canUndo;
    $('btn-redo').disabled = !this.history.canRedo;
    $('preview-empty').hidden = this.p.video.length > 0 || this.p.text.length > 0;
    this.timeline.render();
    this.renderToolbar();
    this.updateTime();
  }

  onTime(t) {
    this.timeline.setTime(t);
    this.updateTime();
  }
  updateTime() {
    if (!this.player) return;
    $('time-label').textContent = `${M.formatTime(this.player.time)} / ${M.formatTime(this.player.duration)}`;
  }

  // ---------- Barra de ferramentas contextual ----------
  renderToolbar() {
    const bar = $('toolbar');
    bar.innerHTML = '';
    const f = this.selection ? M.findClip(this.p, this.selection) : null;
    const tools = [];
    const T = (ic, label, fn, opts = {}) => tools.push({ ic, label, fn, ...opts });
    if (!f) {
      T('media', '+ Mídia', () => this.addMedia());
      T('text', 'Texto', () => this.addText());
      T('audio', 'Música', () => { $('file-audio').value = ''; $('file-audio').click(); });
      T('aspect', 'Proporção', () => this.aspectSheet());
    } else if (f.track === 'video') {
      const c = f.clip;
      T('split', 'Dividir', () => this.split());
      if (c.kind === 'video') {
        T('speed', 'Velocidade', () => this.speedSheet(c));
        T('volume', 'Volume', () => this.volumeSheet(c));
      } else {
        T('motion', 'Movimento', () => this.edit(() => { c.kenBurns = !c.kenBurns; }), { on: c.kenBurns });
      }
      T('filters', 'Filtros', () => this.filtersSheet(c));
      T('fit', c.fit === 'cover' ? 'Preencher' : 'Ajustar', () => this.edit(() => { c.fit = c.fit === 'cover' ? 'contain' : 'cover'; }));
      if (f.index > 0) T('fade', 'Transição', () => this.edit(() => { c.fadeIn = !c.fadeIn; }), { on: c.fadeIn });
      T('copy', 'Duplicar', () => this.duplicate());
      T('trash', 'Excluir', () => this.remove(), { danger: true });
    } else if (f.track === 'text') {
      T('edit', 'Editar', () => this.textSheet(f.clip));
      T('split', 'Dividir', () => this.split());
      T('copy', 'Duplicar', () => this.duplicate());
      T('trash', 'Excluir', () => this.remove(), { danger: true });
    } else if (f.track === 'audio') {
      T('volume', 'Volume', () => this.audioSheet(f.clip));
      T('loop', 'Ajustar', () => this.edit(() => { f.clip.fit = !f.clip.fit; }), { on: f.clip.fit });
      T('split', 'Dividir', () => this.split(), { disabled: f.clip.fit });
      T('trash', 'Excluir', () => this.remove(), { danger: true });
    }
    for (const t of tools) {
      const b = h('button', { class: 'tool' + (t.danger ? ' danger' : '') + (t.on ? ' on' : ''), html: icon(t.ic), onclick: t.fn, disabled: !!t.disabled });
      b.append(h('span', {}, t.label));
      bar.append(b);
    }
  }

  // ---------- Operações ----------
  split() {
    const id = this.selection;
    const test = M.clone(this.p);
    if (!M.splitAt(test, id, Math.round(this.time()))) { toast('Posicione a agulha dentro do clipe para dividir'); return; }
    this.edit((p) => M.splitAt(p, id, Math.round(this.time())));
    navigator.vibrate?.(10);
  }

  remove() {
    const id = this.selection;
    this.selection = null;
    this.edit((p) => M.removeClip(p, id));
  }

  duplicate() {
    const f = M.findClip(this.p, this.selection);
    if (!f) return;
    this.edit((p) => {
      const c = { ...M.clone(f.clip), id: M.uid() };
      if (f.track === 'video') { c.fadeIn = false; p.video.splice(f.index + 1, 0, c); }
      else if (f.track === 'text') { c.start = f.clip.start + f.clip.duration; p.text.push(c); }
      else if (f.track === 'audio') { c.start = M.audioClipEnd(p, f.clip); p.audio.push(c); }
      this.selection = c.id;
    });
  }

  addText() {
    const t = M.newTextClip(Math.round(this.time()));
    this.edit((p) => { p.text.push(t); });
    this.selection = t.id;
    this.refresh();
    this.textSheet(t, true);
  }

  async importFiles(fileList, mode) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    this.player.pause();
    if (!this.persistAsked) { this.persistAsked = true; requestPersist(); }
    const errors = [];
    const imported = [];
    for (let i = 0; i < files.length; i++) {
      toast(`Importando ${i + 1} de ${files.length}…`, 0);
      try {
        const m = await importFile(files[i]);
        this.sources.meta.set(m.id, m);
        imported.push(m);
      } catch (e) {
        errors.push(`${files[i].name}: ${e.message}`);
      }
    }
    hideToast();
    if (imported.length) {
      this.edit((p) => {
        let at = Math.round(this.time());
        for (const m of imported) {
          // Arquivo do tipo errado para o botão usado: antes, um MP3 vindo
          // por "+ Mídia" virava um clipe "de vídeo" sem imagem, e uma
          // imagem vinda por "Música" sumia em silêncio.
          if (mode === 'visual' && m.type === 'audio') { errors.push(`${m.name}: use o botão Música para adicionar áudio`); continue; }
          if (mode === 'audio' && m.type !== 'audio') { errors.push(`${m.name}: este arquivo não é áudio`); continue; }
          if (m.type === 'audio' || mode === 'audio') {
            if (m.type !== 'audio') continue;
            // A música entra INTEIRA, sem "Ajustar ao vídeo" automático:
            // antes, a 1ª música era cortada/loopada para a duração do vídeo
            // (ex.: uma foto de 3 s), então um MP3 de 4:30 aparecia com 3 s
            // e o play parava em 3 s. Agora fit=false por padrão.
            const a = M.newAudioClip(m, p.audio.length ? at : 0);
            p.audio.push(a);
            at = M.audioClipEnd(p, a);
          } else {
            const c = M.newVisualClip(m);
            const idx = M.insertVisual(p, c, at);
            at = M.layoutVideo(p)[idx].end;
          }
        }
        // Foto + música longa (caso CapCut): se a música é mais longa que o
        // vídeo e o último clipe visual é uma foto, estende a foto até o fim
        // da música, para o vídeo não ficar preto depois dos 3 s da foto.
        // Vale para as duas ordens de importação (foto→música e música→foto).
        if (p.audio.length && p.video.length) {
          const audioEnd = Math.max(...p.audio.map((a) => M.audioClipEnd(p, a)));
          const vDur = M.videoDuration(p);
          if (vDur > 0 && vDur < audioEnd) {
            const items = M.layoutVideo(p);
            const last = items[items.length - 1];
            if (last && last.clip.kind === 'image') {
              const want = Math.min(audioEnd - last.start, 600 * M.US);
              last.clip.out = last.clip.in + Math.max(want, M.MIN_CLIP_US);
            }
          }
        }
      });
      if (mode !== 'audio') {
        const last = imported[imported.length - 1];
        const it = M.layoutVideo(this.p).find((x) => x.clip.mediaId === last.id);
        if (it) this.seek(it.start);
      }
    }
    if (errors.length) toast(errors[0], 5000);
    else if (imported.length) toast(imported.length === 1 ? 'Mídia adicionada' : `${imported.length} mídias adicionadas`);
  }

  // ---------- Painéis ----------
  aspectSheet() {
    openSheet('Proporção', (body) => {
      body.append(segmented(
        [{ value: '9:16', label: '9:16' }, { value: '1:1', label: '1:1' }, { value: '16:9', label: '16:9' }],
        this.p.aspect,
        (v) => { this.edit((p) => { p.aspect = v; }); $('btn-aspect').textContent = v; this.layout(); },
      ));
      body.append(h('p', { class: 'muted' }, '9:16 para Reels, TikTok e Shorts · 1:1 para o feed · 16:9 para o YouTube'));
    });
  }

  speedSheet(c) {
    openSheet('Velocidade', (body) => {
      body.append(segmented(M.SPEEDS.map((s) => ({ value: s, label: s + 'x' })), c.speed, (v) => this.edit(() => { c.speed = v; })));
      body.append(h('p', { class: 'muted' }, 'O som do clipe acompanha a velocidade (fica mais grave ou mais agudo).'));
    });
  }

  volumeSheet(c) {
    let pushed = false;
    openSheet('Volume do clipe', (body) => {
      body.append(slider({
        min: 0, max: 2, step: 0.05, value: c.volume, format: (v) => Math.round(v * 100) + '%',
        onInput: (v) => { if (!pushed) { this.history.push(this.p); pushed = true; } c.volume = v; this.timeline.render(); },
        onChange: () => { pushed = false; this.save(); this.refresh(); },
      }));
    });
  }

  filtersSheet(c) {
    const push = () => { if (!this.pushedFilter) { this.history.push(this.p); this.pushedFilter = true; } };
    const end = () => { this.pushedFilter = false; this.save(); this.refresh(); };
    const set = (k, v) => { push(); c.filters[k] = v; this.player.draw(); };
    const pct = (v) => (v > 0 ? '+' : '') + Math.round(v * 100);
    openSheet('Filtros', (body) => {
      body.append(
        field('Brilho', slider({ min: -0.5, max: 0.5, step: 0.05, value: c.filters.brightness, format: pct, onInput: (v) => set('brightness', v), onChange: end })),
        field('Contraste', slider({ min: -0.5, max: 0.5, step: 0.05, value: c.filters.contrast, format: pct, onInput: (v) => set('contrast', v), onChange: end })),
        field('Saturação', slider({ min: -1, max: 1, step: 0.05, value: c.filters.saturation, format: pct, onInput: (v) => set('saturation', v), onChange: end })),
        toggle('Preto e branco', null, c.filters.bw, (v) => { set('bw', v); end(); }),
        h('button', { class: 'btn btn-block', onclick: () => { push(); c.filters = M.defaultFilters(); end(); closeSheet(); this.player.draw(); } }, 'Remover filtros'),
      );
    });
  }

  audioSheet(a) {
    let pushed = false;
    openSheet('Música', (body) => {
      body.append(
        field('Volume', slider({
          min: 0, max: 2, step: 0.05, value: a.volume, format: (v) => Math.round(v * 100) + '%',
          onInput: (v) => { if (!pushed) { this.history.push(this.p); pushed = true; } a.volume = v; },
          onChange: () => { pushed = false; this.save(); this.refresh(); },
        })),
        toggle('Entrada suave', 'Fade in de 1 s', a.fadeIn, (v) => this.edit(() => { a.fadeIn = v; })),
        toggle('Saída suave', 'Fade out de 1 s', a.fadeOut, (v) => this.edit(() => { a.fadeOut = v; })),
        toggle('Ajustar ao vídeo', 'Repete ou corta a música para terminar junto com o vídeo', a.fit, (v) => this.edit(() => { a.fit = v; })),
      );
    });
  }

  textSheet(t, isNew = false) {
    let pushed = isNew;
    const push = () => { if (!pushed) { this.history.push(this.p); pushed = true; } };
    const apply = () => { this.player.draw(); this.timeline.render(); this.save(); };
    openSheet(isNew ? 'Novo texto' : 'Editar texto', (body) => {
      const ta = h('textarea', { class: 'text-input', rows: 3 });
      ta.value = isNew ? '' : t.content;
      ta.placeholder = 'Digite seu texto';
      ta.addEventListener('input', () => { push(); t.content = ta.value || ' '; apply(); });
      body.append(ta);
      body.append(field('Fonte', segmented(Object.entries(M.FONTS).map(([k, f]) => ({ value: k, label: f.label })), t.font, (v) => { push(); t.font = v; apply(); })));
      body.append(field('Cor', swatches(TEXT_COLORS, t.color, (v) => { push(); t.color = v; apply(); })));
      body.append(field('Fundo', swatches(BG_COLORS, t.bg, (v) => { push(); t.bg = v; apply(); }, { allowNone: true })));
      body.append(field('Tamanho', slider({ min: 0.4, max: 3, step: 0.05, value: t.scale, format: (v) => Math.round(v * 100) + '%', onInput: (v) => { push(); t.scale = v; apply(); } })));
      body.append(h('p', { class: 'muted' }, 'Dica: arraste o texto no vídeo para posicionar; use dois dedos para mudar o tamanho.'));
      setTimeout(() => ta.focus(), 80);
    }, { onClose: () => { if (!t.content.trim()) { t.content = 'Seu texto'; apply(); } this.refresh(); } });
  }

  // ---------- Toque no preview (mover/escalar texto) ----------
  bindPreviewGestures() {
    const cv = $('preview');
    const ptrs = new Map();
    let g = null;
    const toCanvas = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height, r };
    };
    const hit = (pt) => {
      const boxes = this.player?.textBoxes || [];
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i], pad = 12;
        if (pt.x >= b.x - pad && pt.x <= b.x + b.w + pad && pt.y >= b.y - pad && pt.y <= b.y + b.h + pad) return b.id;
      }
      return null;
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!this.p) return;
      cv.setPointerCapture?.(e.pointerId);
      ptrs.set(e.pointerId, e);
      if (ptrs.size === 2 && g?.id) {
        const [a, b] = [...ptrs.values()];
        g.pinch = { d0: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, s0: this.findClip(g.id).scale };
        return;
      }
      const pt = toCanvas(e);
      const id = hit(pt);
      const now = performance.now();
      if (id && this.lastTap && this.lastTap.id === id && now - this.lastTap.t < 320) {
        this.lastTap = null;
        this.textSheet(this.findClip(id));
        return;
      }
      this.lastTap = { id, t: now };
      g = { id, pt0: pt, moved: false };
      if (id) { this.pause(); const t = this.findClip(id); g.x0 = t.x; g.y0 = t.y; if (this.selection !== id) this.select(id); }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!g || !ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, e);
      if (!g.id) return;
      const t = this.findClip(g.id);
      if (!t) return;
      if (!g.moved) { this.history.push(this.p); g.moved = true; }
      if (g.pinch && ptrs.size >= 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        t.scale = Math.max(0.3, Math.min(4, g.pinch.s0 * (d / g.pinch.d0)));
      } else if (!g.pinch) {
        const pt = toCanvas(e);
        let x = g.x0 + (pt.x - g.pt0.x) / cv.width;
        let y = g.y0 + (pt.y - g.pt0.y) / cv.height;
        if (Math.abs(x - 0.5) < 0.02) x = 0.5; // ímã no centro
        t.x = Math.max(0, Math.min(1, x));
        t.y = Math.max(0, Math.min(1, y));
      }
      this.player.draw();
    });
    const end = (e) => {
      ptrs.delete(e.pointerId);
      if (!g) return;
      if (ptrs.size === 0) {
        if (g.moved) { this.save(); this.refresh(); }
        else if (!g.id && this.selection && M.findClip(this.p, this.selection)?.track === 'text') this.select(null);
        else if (!g.id) this.player?.toggle();
        g = null;
      } else if (g.pinch) { g.pinch = null; }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }

  // ---------- Exportação ----------
  exportSheet() {
    this.player.pause();
    this.flushSave();
    if (M.projectDuration(this.p) <= 0) { toast('Adicione mídia antes de exportar'); return; }
    // Lembra a última resolução (CapCut também lembra a última exportação).
    let res = 720;
    try { const saved = +localStorage.getItem('pocketcut-export-res'); if (saved === 720 || saved === 1080) res = saved; } catch {}
    const dur = M.projectDuration(this.p);
    const est = h('p', { class: 'muted' }, '');
    const updateEst = () => {
      const mb = estimateSizeBytes(dur, res, this.p.aspect) / 1048576;
      est.textContent = `Duração: ${M.formatTime(dur)} · 30 fps · MP4 · tamanho estimado ~${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB. 1080p fica mais nítido, mas demora mais e ocupa mais espaço.`;
    };
    updateEst();
    openSheet('Exportar vídeo', (body) => {
      body.append(
        field('Resolução', segmented([{ value: 720, label: '720p' }, { value: 1080, label: '1080p' }], res, (v) => { res = v; try { localStorage.setItem('pocketcut-export-res', String(v)); } catch {} updateEst(); })),
        est,
        h('button', { class: 'btn btn-accent btn-block', onclick: () => this.runExport(res) }, 'Exportar'),
      );
    });
  }

  async runExport(resolution) {
    const ctrl = new AbortController();
    let wake = null;
    try { wake = await navigator.wakeLock?.request('screen'); } catch {}
    const bar = h('div');
    const label = h('p', { class: 'muted' }, 'Preparando…');
    openSheet('Exportando…', (body) => {
      body.append(
        h('div', { class: 'progress' }, bar), label,
        h('p', { class: 'muted' }, 'Mantenha o PocketCut aberto e a tela ligada até terminar.'),
        h('button', { class: 'btn btn-block', onclick: () => ctrl.abort() }, 'Cancelar'),
      );
    }, { onClose: () => ctrl.abort() });
    try {
      const out = await exportProject(this.p, {
        resolution,
        signal: ctrl.signal,
        onProgress: (f, msg) => { bar.style.width = Math.round(f * 100) + '%'; label.textContent = `${Math.round(f * 100)}% · ${msg}`; },
      });
      this.showResult(out);
    } catch (e) {
      closeSheet(true);
      if (e.name !== 'AbortError') { console.error(e); toast('Falha na exportação: ' + (e.message || e), 6000); }
      else toast('Exportação cancelada');
    } finally {
      try { await wake?.release(); } catch {}
    }
  }

  showResult(out) {
    const name = fileName(this.p.name, out.ext);
    const file = new File([out.blob], name, { type: out.mime });
    const url = URL.createObjectURL(out.blob);
    const mb = (out.blob.size / 1048576).toFixed(1);
    openSheet('Vídeo pronto!', (body) => {
      const v = h('video', { class: 'result-video', src: url, controls: true, playsinline: true });
      body.append(v, h('p', { class: 'muted' }, `${name} · ${mb} MB` + (out.mode === 'realtime' ? ' · gravado em tempo real' : '') + (out.audio === 'opus' ? ' · áudio Opus (alguns apps podem não aceitar)' : '') + (out.audioFailed ? ' · ⚠ o áudio não pôde ser incluído neste arquivo (formato não decodificável neste aparelho)' : '')));
      if (canShareFile(file)) {
        body.append(h('button', { class: 'btn btn-accent btn-block', onclick: async () => {
          try { await shareFile(file); } catch (e) { if (e.name !== 'AbortError') downloadFile(out.blob, name); }
        } }, 'Salvar na galeria / Compartilhar'));
        body.append(h('button', { class: 'btn btn-block', onclick: () => downloadFile(out.blob, name) }, 'Baixar arquivo'));
      } else {
        body.append(h('button', { class: 'btn btn-accent btn-block', onclick: () => downloadFile(out.blob, name) }, 'Baixar vídeo'));
      }
    }, { onClose: () => setTimeout(() => URL.revokeObjectURL(url), 1000) });
  }
}

