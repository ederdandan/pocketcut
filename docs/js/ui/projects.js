// Tela de projetos: listar, criar, renomear, duplicar, excluir.
import { newProject, clone, uid, formatTime } from '../core/model.js';
import { listProjects, putProject, deleteProject, estimate } from '../core/storage.js';
import { openSheet, closeSheet, h, field, segmented, promptSheet, confirmSheet, toast } from './sheets.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);

export class Projects {
  constructor({ onOpen }) {
    this.onOpen = onOpen;
    $('btn-new').onclick = () => this.newSheet();
  }

  async render() {
    const list = $('project-list');
    const projects = await listProjects();
    list.innerHTML = '';
    $('empty-projects').hidden = projects.length > 0;
    for (const p of projects) {
      const thumb = h('div', { class: 'project-thumb' });
      if (p.thumb) thumb.style.backgroundImage = `url("${p.thumb}")`;
      const date = new Date(p.updatedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      const open = h('button', { class: 'project-open', onclick: () => this.onOpen(p) },
        thumb,
        h('div', { class: 'project-meta' },
          h('div', { class: 'project-name' }, p.name),
          h('div', { class: 'project-sub' }, `${p.aspect} · ${formatTime(p.duration || 0, false)} · ${date}`)));
      const more = h('button', { class: 'icon-btn', 'aria-label': 'Opções do projeto', html: icon('more'), onclick: () => this.menu(p) });
      list.append(h('li', { class: 'project' }, open, more));
    }
    const est = await estimate();
    if (est?.usage != null) {
      const mb = (n) => (n / 1048576).toFixed(0);
      $('storage-info').textContent = `Usando ${mb(est.usage)} MB` + (est.quota ? ` de ~${(est.quota / 1073741824).toFixed(1)} GB disponíveis` : '') + ' · tudo fica só neste aparelho';
    }
  }

  newSheet() {
    let aspect = '9:16';
    openSheet('Novo projeto', (body) => {
      const n = (this.count || 0) + 1;
      const input = h('input', { class: 'text-input', value: `Meu vídeo ${new Date().toLocaleDateString('pt-BR')}`, maxlength: 60 });
      body.append(
        field('Nome', input),
        field('Proporção', segmented([
          { value: '9:16', label: '9:16 Reels' }, { value: '1:1', label: '1:1 Feed' }, { value: '16:9', label: '16:9 YouTube' },
        ], aspect, (v) => { aspect = v; })),
        h('button', { class: 'btn btn-accent btn-block', onclick: async () => {
          const p = newProject(input.value.trim() || 'Meu vídeo', aspect);
          await putProject(p);
          closeSheet(true);
          this.onOpen(p);
        } }, 'Criar projeto'),
      );
    });
  }

  menu(p) {
    openSheet(p.name, (body) => {
      body.append(h('div', { class: 'menu-list' },
        h('button', { onclick: () => promptSheet('Renomear', p.name, 'Salvar', async (name) => {
          if (!name) return;
          p.name = name; p.updatedAt = Date.now();
          await putProject(p); this.render();
        }) }, 'Renomear'),
        h('button', { onclick: async () => {
          const c = clone(p);
          c.id = uid(); c.name = p.name + ' (cópia)'; c.createdAt = c.updatedAt = Date.now();
          await putProject(c); closeSheet(true); this.render(); toast('Projeto duplicado');
        } }, 'Duplicar'),
        h('button', { style: 'color: var(--danger)', onclick: () => confirmSheet('Excluir projeto?', `"${p.name}" e as mídias que só ele usa serão apagados deste aparelho.`, 'Excluir', async () => {
          await deleteProject(p.id); this.render(); toast('Projeto excluído');
        }) }, 'Excluir'),
      ));
    });
  }
}
