# PROJECT SPECIFICATION: PocketCut PWA (Mobile-First Open-Source Video Editor) — v2.1

> **Changelog v2.1:** Ken Burns, fade entre clipes, fade e ajuste automático da música, enquadramento. Muxer MP4 próprio (sem dependências), Mediabunny fica como evolução opcional.
>
> **Changelog v2:** pipeline de decodificação/exportação definido (Mediabunny substitui `mp4-muxer`), mixagem de áudio especificada, FFmpeg.wasm removido do MVP, armazenamento em OPFS, salvamento na galeria via Web Share, Wake Lock, desfazer/refazer, matriz de suporte, função de render única e ajustes de UI/PWA.

## 1. Visão Geral e Contexto de Negócio
- **Problema:** Editores de vídeo web open-source (como o OpenCut) possuem motores excelentes baseados no navegador, mas sua interface é projetada exclusivamente para telas largas (desktop), tornando o uso em smartphones inviável. Por outro lado, editores mobile populares (como CapCut) bloqueiam recursos básicos atrás de assinaturas pagas ou inserem marcas d'água.
- **Solução:** Criar um editor de vídeo web **mobile-first**, gratuito, sem marca d'água e instalável como **PWA (Progressive Web App)**, com arquitetura **100% client-side e zero-backend**, hospedado gratuitamente no **GitHub Pages**.
- **Público-Alvo:** Uso pessoal do criador e compartilhamento restrito com amigos e familiares (sem contas de usuário, login, banco de dados remoto ou monetização).
- **Proposta de Valor:**
  1. **Privacidade Total:** Nenhum vídeo ou áudio é enviado para servidores; todo o processamento acontece localmente no celular.
  2. **Offline-First:** Após o primeiro carregamento, o editor funciona sem internet.
  3. **UX Nativa de Bolso:** Controles grandes, gestos de toque intuitivos (pinça para zoom na timeline, arraste de alças de corte) e layout vertical ergonômico.
  4. **Custo Zero de Infraestrutura:** Hospedagem estática pura via GitHub Pages.

---

## 2. Matriz de Suporte e Limites (Novo)

| Item | Alvo do MVP |
|---|---|
| Navegadores primários | Chrome Android (versão estável atual) e Safari iOS 17+ (PWA instalado) |
| Navegadores secundários | Chrome/Edge desktop (para desenvolvimento e testes) |
| Sem suporte garantido | Firefox Android, navegadores in-app (Instagram, WhatsApp) |
| Duração máxima do projeto | 5 minutos |
| Resolução de exportação | 720p (padrão) e 1080p (opcional) |
| Taxa de quadros de exportação | 30 fps (fixo) |
| Mídias por projeto | Até 30 arquivos importados |

- **Detecção de capacidade obrigatória:** na inicialização, verificar `VideoEncoder`, `VideoDecoder`, `AudioEncoder` e `VideoEncoder.isConfigSupported()` / `AudioEncoder.isConfigSupported()` para os codecs-alvo. Se WebCodecs não estiver disponível, ativar o modo fallback (ver §5.4) e exibir um aviso claro ao usuário.

---

## 3. Escopo Funcional (MVP vs. Evoluções)

### Fase 1: MVP (Essencial para Uso Imediato)
1. **Gestão de Projetos Locais:**
   - Criar, renomear, duplicar e excluir projetos salvos localmente.
   - Duplicar um projeto **não copia os arquivos de mídia**: o novo projeto referencia as mesmas mídias (ver §5.5, contagem de referências).
   - Escolha de proporção de tela: **9:16** (Reels/TikTok/Shorts), **16:9** (YouTube) e **1:1** (Feed).
   - **Salvamento automático** a cada alteração (com *debounce* de ~500 ms).
   - Indicador de espaço usado/disponível (`navigator.storage.estimate()`).
2. **Importação de Mídia:**
   - Carregar múltiplos vídeos, imagens e áudios da galeria/arquivos (`<input type="file" accept="video/*,image/*,audio/*" multiple>`).
   - Ao importar, **copiar o arquivo para o armazenamento local** (OPFS). Não é possível persistir referências a arquivos da galeria entre sessões.
   - Na importação, extrair metadados (duração, resolução, rotação, codec, fps) e gerar **miniaturas** para a timeline.
   - Detectar codecs não decodificáveis (ex.: HEVC em aparelho sem suporte) e informar o usuário em vez de falhar silenciosamente.
3. **Timeline Multi-Trilha Touch-Friendly:**
   - **Trilha Principal (Vídeo/Imagem):** reordenar clipes, dividir no ponto da agulha (*Split*), aparar início/fim (*Trim* com alças largas) e excluir. Imagens recebem duração padrão de 3 s, ajustável.
   - **Trilha de Texto/Legenda:** adicionar camadas de texto, editar conteúdo, fonte, cor, fundo e posição/escala por toque direto no preview.
   - **Trilha de Áudio:** adicionar música de fundo ou narração; ajustar volume do clipe de vídeo e da trilha de áudio.
   - **Controles de Navegação:** Play/Pause, agulha (*playhead*) com scrub fluido e zoom horizontal por pinça.
4. **Recursos para vídeos de imagens + música (adicionados na v2.1):**
   - **Movimento nas imagens (Ken Burns):** zoom/pan lento e suave em clipes de imagem, ligável por clipe (ligado por padrão).
   - **Fade entre clipes:** transição "escurecer" (dip to black, 0,5 s) ligável na entrada de cada clipe.
   - **Fade in/out na música:** 1 s de entrada e saída suaves, ligáveis por clipe de áudio.
   - **Ajustar música ao vídeo:** a faixa repete (loop) ou é cortada automaticamente para terminar junto com o vídeo.
   - **Enquadramento:** "Ajustar" (mostra a imagem inteira, com faixas pretas) ou "Preencher" (corta para ocupar a tela).
5. **Ajustes Básicos de Clipe:**
   - Velocidade (`0.5x`, `1x`, `1.5x`, `2x`). No MVP, o áudio do clipe acelera/desacelera **junto com a mudança de tom** (sem correção de pitch). A correção de tom fica para a Fase 2.
   - Filtros visuais simples (Brilho, Contraste, Saturação, Preto e Branco) via `ctx.filter` do Canvas 2D.
6. **Desfazer/Refazer:**
   - Histórico de pelo menos 50 passos, implementado com *snapshots* imutáveis do estado da timeline (o estado é pequeno, apenas metadados).
   - Botões de desfazer/refazer sempre visíveis na barra superior.
7. **Exportação Local:**
   - Renderização no navegador em `.mp4` (H.264 + AAC), com fallback descrito em §5.4.
   - Barra de progresso real (frames processados ÷ total), estimativa de tempo restante e botão **Cancelar**.
   - Tela mantida ligada durante a exportação (Wake Lock API) e aviso para não sair do app.
   - Entrega do arquivo conforme §5.6 (galeria via Web Share no iOS; download no Android).

### Fase 2: Melhorias Futuras (Pós-MVP)
- Transições com sobreposição (Dissolve cruzado, Slide). *Exigirá decodificar dois clipes simultaneamente.*
- Stickers/Emojis e importação de PNG transparente (marca d'água própria).
- Extração de áudio de um vídeo existente.
- Correção de tom (pitch) na mudança de velocidade.
- Geração automática de legendas offline (Whisper WASM leve, opcional, baixado sob demanda).
- Proxies reais (transcodificação para baixa resolução na importação) para aparelhos mais fracos.

---

## 4. Requisitos Não-Funcionais e Restrições
- **Zero-Backend:** proibido exigir servidor Node/Python, banco de dados remoto, Docker ou APIs pagas externas.
- **Compatibilidade com GitHub Pages:**
  - O GitHub Pages **não** permite headers customizados (`Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy`).
  - **Regra Crítica:** o motor **NÃO pode depender de `SharedArrayBuffer`**. Usar **WebCodecs** + muxer MP4 client-side (próprio no MVP; Mediabunny como evolução). **FFmpeg.wasm fica fora do MVP.**
  - O app roda em subcaminho (`https://<usuario>.github.io/<repo>/`): **todos os caminhos devem ser relativos**, o `scope` e o `start_url` do manifest devem ser `./`, e o Service Worker deve ser registrado com escopo relativo.
- **Performance e Memória Mobile:**
  - Todo `VideoFrame` deve ser fechado com `frame.close()` imediatamente após o uso; todo `URL.createObjectURL` deve ter `URL.revokeObjectURL` correspondente.
  - Controlar a fila do encoder (`encoder.encodeQueueSize`) e do decoder (*backpressure*) para não acumular frames na memória.
  - Preview em canvas de resolução reduzida (ex.: largura máx. 540 px); renderização em 720p/1080p apenas na exportação.
  - Limite de no máximo 2 elementos `<video>` ativos simultaneamente no preview (iOS limita decodificadores de hardware); pré-carregar o próximo clipe perto do corte.
- **Armazenamento:**
  - Chamar `navigator.storage.persist()` na primeira importação para reduzir o risco de o navegador apagar os dados.
  - Avisar o usuário (em especial no iOS) que instalar o PWA na tela inicial protege os projetos contra limpeza automática.
- **PWA Completo:**
  - `manifest.json` com `display: "standalone"`, `orientation: "portrait"`, `start_url: "./"`, `scope: "./"` e ícones 192/512 px (incluindo `maskable`).
  - Service Worker (`sw.js`) com pré-cache versionado dos assets estáticos, bibliotecas e **fontes** para funcionamento 100% offline. Ao publicar nova versão, avisar o usuário com "Nova versão disponível — Atualizar".

---

## 5. Arquitetura Técnica

### 5.1 Stack Frontend
- HTML5, **CSS puro com variáveis** (sem Tailwind via CDN, que não é indicado para produção) e **JavaScript em ES Modules** sem bundler.
- Dependências servidas localmente (copiadas para `/vendor`), nunca via CDN em tempo de execução, para garantir o modo offline.
- **Zero dependências externas no MVP.** O muxer MP4 é próprio (`js/core/mp4.js`, ~300 linhas) e o IndexedDB é usado nativamente. **Mediabunny** pode ser adotado depois para decodificação com precisão de quadro.

### 5.2 Modelo de Dados
- O projeto é um objeto JSON com tempos em **microssegundos (inteiros)** para evitar erros de arredondamento:
  - `project { id, name, aspectRatio, createdAt, updatedAt, tracks: { video[], text[], audio[] } }`
  - `videoClip { id, mediaId, start, in, out, speed, volume, filters }`
  - `textClip { id, start, duration, content, font, color, background, x, y, scale }` (posição normalizada 0–1)
  - `audioClip { id, mediaId, start, in, out, volume }`
  - `media { id, type, fileName, opfsPath, duration, width, height, rotation, codec, refCount }`

### 5.3 Função de Render Única (Regra Central)
- Existe **uma única função** `renderFrame(project, timeUs, ctx, width, height)` que desenha o quadro completo (vídeo/imagem com escala, rotação e filtros + camadas de texto) em um contexto 2D.
- **Preview e exportação usam a mesma função.** Isso garante que texto, filtros e posições saiam idênticos.
- A diferença entre os modos está apenas na **fonte dos frames**:
  - **Preview:** frames vindos de elementos `<video>` ocultos (sincronizados via `requestVideoFrameCallback` / `requestAnimationFrame`).
  - **Exportação (MVP):** frames obtidos por busca (*seek*) quadro a quadro em um `<video>` dedicado, que já aplica a rotação do vídeo. Evolução: `VideoDecoder` via Mediabunny, mais rápido e preciso.

### 5.4 Pipeline de Exportação
1. **Vídeo:** para cada instante `t` (passo de 1/30 s), obter o frame-fonte correto de cada clipe (seek em `<video>` no MVP), aplicar a velocidade (mapeamento de tempo), chamar `renderFrame` em um `OffscreenCanvas` na resolução de saída, criar um `VideoFrame` e enviar ao `VideoEncoder` (H.264, perfil compatível com WhatsApp/Instagram).
2. **Áudio:** mixar todas as fontes em um `OfflineAudioContext` (áudio dos clipes de vídeo + trilha de áudio, com volume e `playbackRate` por clipe), gerar um `AudioBuffer` final e codificá-lo com `AudioEncoder` em **AAC**.
3. **Mux:** o muxer próprio gera o MP4 final (`fastStart` habilitado para reprodução imediata em redes sociais).
4. **Rotação:** aplicar a rotação dos metadados do vídeo-fonte (comum em vídeos de celular) dentro do `renderFrame`.
5. **Fallbacks (em ordem):**
   - Sem codificação AAC disponível → exportar MP4 sem AAC usando Opus **somente se** suportado, avisando que pode não ser aceito por alguns apps.
   - Sem WebCodecs → `MediaRecorder` + `canvas.captureStream()` + `MediaStreamAudioDestinationNode`, gerando `.webm` (ou `.mp4` se o navegador suportar) **em tempo real** (a exportação dura o mesmo que o vídeo). Avisar o usuário.

### 5.5 Persistência
- **Arquivos de mídia:** OPFS (`navigator.storage.getDirectory()`), adequado para arquivos grandes.
- **Metadados de projetos e mídias:** IndexedDB (via `idb-keyval` ou nativo).
- **Contagem de referências:** uma mídia só é apagada do OPFS quando nenhum projeto a referencia mais (`refCount === 0`).

### 5.6 Entrega do Arquivo Exportado
- Se `navigator.canShare({ files: [file] })` for verdadeiro → `navigator.share({ files })` (no iOS, permite "Salvar vídeo" direto no app Fotos).
- Caso contrário → download via `<a download>` com `URL.revokeObjectURL` após o uso.
- Nome do arquivo: `PocketCut_<nome-do-projeto>_<data>.mp4`.

---

## 6. Diretrizes de Interface (UI/UX Mobile-First)
- **Layout Vertical Fixo (`100dvh`, sem scroll da página)**, respeitando `env(safe-area-inset-*)` (notch e barra de gestos):
  - **Topo (10%):** Voltar (Projetos), Desfazer/Refazer, seletor de Proporção e botão de destaque **Exportar**.
  - **Área de Preview (45%):** canvas centralizado com área segura, arrastar/pinçar texto com o dedo, Play/Pause e contador de tempo (`00:04.2 / 00:15.0`).
  - **Timeline (33%):** horizontal rolável com agulha central fixa (estilo CapCut, a timeline desliza sob a agulha), mostrando miniaturas dos clipes, trilha de texto e trilha de áudio.
  - **Barra de Ferramentas Contextual (12%):** ícones grandes (área de toque `>= 44px`) que mudam conforme a seleção:
    - *Nada selecionado:* `+ Mídia`, `Texto`, `Áudio`, `Proporção`.
    - *Clipe de vídeo/imagem selecionado:* `Dividir`, `Velocidade`, `Volume`, `Filtros`, `Excluir`.
    - *Texto selecionado:* `Editar`, `Fonte`, `Cor`, `Fundo`, `Dividir`, `Excluir`.
    - *Áudio selecionado:* `Dividir`, `Volume`, `Excluir`.
- **Gestos:**
  - Usar exclusivamente **Pointer Events** (`pointerdown/move/up/cancel`), com suporte a múltiplos ponteiros para a pinça.
  - `touch-action: none` no canvas de preview e na timeline, para que a pinça e o arraste não acionem zoom/rolagem do navegador.
  - Pressionar e segurar um clipe para reordenar (evita conflito com a rolagem da timeline).
  - Feedback tátil leve (`navigator.vibrate`, quando disponível) ao encaixar no corte ou na agulha.
- **Fontes:** no MVP, famílias do sistema (sem serifa, serifa, monoespaçada, arredondada), que funcionam offline sem download. Fontes OFL embutidas ficam como evolução. Aguardar `document.fonts.ready` antes de renderizar texto, inclusive na exportação.
- **Tema Visual:** dark mode profundo (`#0F1115`), superfícies em `#1A1D24` e cor de destaque `#6366F1` para alças de corte, agulha e seleção.

---

## 7. Estrutura de Arquivos Sugerida
```
/docs                      ← publicado pelo GitHub Pages
  index.html
  manifest.json
  sw.js
  /icons
  /fonts
  /css
    app.css
  /js
    /core                  ← motor: nunca importa nada de /ui
      model.js             ← modelo de dados, tempos, operações da timeline
      history.js           ← desfazer/refazer
      storage.js           ← OPFS + IndexedDB + limpeza de mídias órfãs
      media.js             ← importação, metadados, miniaturas, fontes de mídia
      render.js            ← renderFrame() — usado por preview E exportação
      audiomix.js          ← mixagem com OfflineAudioContext
      mp4.js               ← muxer MP4 (H.264 + AAC/Opus)
      exporter.js          ← pipeline WebCodecs + fallback MediaRecorder
    /ui
      app.js               ← bootstrap, detecção de capacidades, telas
      projects.js          ← lista de projetos
      editor.js            ← tela do editor
      player.js            ← loop de reprodução com <video>/<audio>
      timeline.js          ← timeline e gestos
      toolbar.js           ← barra contextual
      sheets.js            ← painéis inferiores (velocidade, volume, texto…)
      share.js             ← Web Share / download
```

---

## 8. Critérios de Aceite para a IA Implementadora
1. Estrutura de arquivos estática e limpa (§7), rodando localmente com um servidor estático simples e publicável direto na pasta `/docs` do GitHub Pages, **funcionando em subcaminho**.
2. **Todos os eventos de timeline e preview funcionam via Pointer Events**, testados com toque real (não apenas mouse).
3. Fluxo completo funcionando ponta a ponta, sem servidor: **importar vídeo → cortar/dividir → adicionar texto → adicionar música → exportar MP4 → salvar na galeria**.
4. O MP4 exportado **reproduz no WhatsApp, no Instagram e na galeria** do Android e do iOS, com áudio sincronizado.
5. Preview e exportação são **visualmente idênticos** (mesma `renderFrame`).
6. Um projeto de 1 minuto em 720p exporta sem travar num smartphone intermediário (ex.: ~4 GB de RAM), sem crescimento contínuo de memória durante a exportação.
7. Após o primeiro carregamento, o app abre e exporta **com o modo avião ativado**.
8. Projetos e mídias continuam disponíveis após fechar e reabrir o PWA; desfazer/refazer funciona para todas as operações da timeline.
9. Em navegadores sem WebCodecs, o fallback (§5.4) é ativado automaticamente com aviso ao usuário, em vez de erro.
