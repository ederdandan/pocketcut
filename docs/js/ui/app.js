// Bootstrap: telas, detecção de capacidades, Service Worker e atualização.
import { Projects } from './projects.js';
import { Editor } from './editor.js';
import { initSheets, closeSheet, isSheetOpen, toast } from './sheets.js';
import { getProject, collectGarbage } from '../core/storage.js';
import { exportCapabilities } from '../core/exporter.js';

const $ = (id) => document.getElementById(id);

initSheets();

const projects = new Projects({ onOpen: (p) => openEditor(p.id) });
const editor = new Editor({ onExit: () => showProjects() });

async function openEditor(id) {
  const p = await getProject(id);
  if (!p) return;
  $('screen-projects').hidden = true;
  $('screen-editor').hidden = false;
  history.pushState({ editor: id }, '', '#editor');
  await editor.open(p);
}

function showProjects() {
  $('screen-editor').hidden = true;
  $('screen-projects').hidden = false;
  if (location.hash === '#editor') history.back();
  projects.render();
}

// Botão "voltar" do Android: fecha painel ou volta aos projetos.
window.addEventListener('popstate', () => {
  if (isSheetOpen()) { closeSheet(); history.pushState({ editor: true }, '', '#editor'); return; }
  if (!$('screen-editor').hidden) editor.close();
});

async function checkCapabilities() {
  const warn = [];
  if (!('indexedDB' in window)) warn.push('Este navegador não permite salvar projetos.');
  const caps = await exportCapabilities().catch(() => null);
  if (caps) { // não foi possível medir: não inventa aviso errado
    if (!caps.webcodecsVideo && !caps.recorder) warn.push('Este navegador não consegue exportar vídeo. Use o Chrome (Android) ou o Safari (iOS 17+).');
    else if (!caps.webcodecsVideo || !caps.audio) warn.push('A exportação aqui será em tempo real (dura o mesmo que o vídeo). Para exportar mais rápido, use o Chrome atualizado.');
  }
  if (warn.length) { $('cap-warning').textContent = warn.join(' '); $('cap-warning').hidden = false; }

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!standalone && ios) {
    $('install-hint').innerHTML = 'Dica: toque em <b>Compartilhar → Adicionar à Tela de Início</b> para instalar. Assim o iPhone não apaga seus projetos.';
    $('install-hint').hidden = false;
  }
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
    const ask = (w) => {
      toast('Nova versão disponível — toque para atualizar', 0);
      $('toast').classList.add('clickable');
      $('toast').onclick = () => { w.postMessage('skipWaiting'); $('toast').hidden = true; $('toast').classList.remove('clickable'); };
    };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); });
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    // Salva antes de recarregar: sem isso, uma edição feita há menos de
    // 500 ms (debounce do salvamento) se perdia na atualização.
    try { editor.flushSave(); } catch {}
    setTimeout(() => location.reload(), 600);
  });
}

if (location.hash === '#editor') history.replaceState(null, '', location.pathname);
projects.render();
checkCapabilities();
registerSW();
collectGarbage().catch(() => {});

// para testes/depuração
window.__pocketcut = { editor, projects, openEditor };
