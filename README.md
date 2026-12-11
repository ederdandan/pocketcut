# PocketCut

Editor de vídeo de bolso: **gratuito, sem marca d'água e 100% no navegador do celular**.
Nenhum vídeo sai do seu aparelho. Instalável como app (PWA) e funciona offline.

## O que ele faz
- Projetos salvos no aparelho (criar, renomear, duplicar, excluir) com salvamento automático
- Proporções 9:16 (Reels/TikTok/Shorts), 1:1 (Feed) e 16:9 (YouTube)
- Importar vídeos, fotos e músicas da galeria
- Timeline com agulha fixa no centro: arrastar para navegar, pinça para zoom
- Dividir, aparar (alças laterais), reordenar (toque longo e arraste), duplicar e excluir clipes
- Velocidade (0,5x–2x), volume, filtros (brilho, contraste, saturação, P&B)
- Fotos com movimento suave (Ken Burns), modo Ajustar/Preencher
- Transição "escurecer" entre clipes
- Textos com fonte, cor, fundo e tamanho; arraste e pinça direto no vídeo
- Música com fade in/out e opção "Ajustar ao vídeo" (repete ou corta automaticamente)
- Desfazer/Refazer
- Exportação em MP4 (720p ou 1080p, 30 fps) e botão para salvar na galeria/compartilhar

## Publicar no GitHub Pages (sem terminal)
1. No GitHub, crie um repositório novo (ex.: `pocketcut`), **público**.
2. Na página do repositório, clique em **Add file → Upload files** e arraste **todo o conteúdo** desta pasta
   (`docs/`, `README.md`, `SPEC.md`, `LICENSE`). Clique em **Commit changes**.
3. Vá em **Settings → Pages**. Em *Build and deployment*, escolha **Deploy from a branch**,
   branch **main** e pasta **/docs**. Salve.
4. Em 1–2 minutos o app estará em `https://SEU-USUARIO.github.io/pocketcut/`.
5. No celular, abra o link e instale: no Android, menu ⋮ → **Instalar app**; no iPhone,
   **Compartilhar → Adicionar à Tela de Início** (no iPhone isso também evita que o sistema apague seus projetos).

## Atualizar o app depois
Ao mudar qualquer arquivo, abra `docs/sw.js` e aumente a versão (`pocketcut-v1` → `pocketcut-v2`).
Assim os celulares recebem o aviso "Nova versão disponível".

## Rodar no computador
Qualquer servidor estático serve, por exemplo: `python3 -m http.server 8000 --directory docs`
e abra `http://localhost:8000`.

## Compatibilidade
| Navegador | Exportação |
|---|---|
| Chrome Android (atual) | Rápida (WebCodecs), MP4 H.264 |
| Safari iOS 17+ | Funciona; se o aparelho não tiver codificador de áudio no WebCodecs, exporta em tempo real (dura o mesmo que o vídeo) |
| Firefox / navegadores internos (Instagram, WhatsApp) | Não garantido |

## Estrutura
```
docs/                 ← o site publicado
  index.html, manifest.json, sw.js, css/, icons/
  js/core/            ← motor (nunca importa nada de ui/)
    model.js          modelo de dados e operações da timeline
    history.js        desfazer/refazer
    storage.js        IndexedDB + OPFS
    media.js          importação, miniaturas, fontes de mídia
    render.js         renderFrame(): usada no preview E na exportação
    audiomix.js       mixagem com OfflineAudioContext
    mp4.js            muxer MP4 próprio (H.264 + AAC/Opus)
    exporter.js       WebCodecs + fallback MediaRecorder
  js/ui/              ← interface (telas, timeline, gestos, painéis)
SPEC.md               especificação do projeto
```
Sem dependências externas e sem etapa de build: é só HTML, CSS e JavaScript.

## Limitações conhecidas (MVP)
- A exportação busca quadro a quadro em um `<video>`; em vídeos longos pode ser lenta.
  Evolução prevista: decodificação com `VideoDecoder`.
- Onde o navegador não tem codificador AAC, o áudio sai em Opus (o app avisa); alguns apps podem não aceitar.
- Projetos de até ~5 minutos são o alvo recomendado.

Licença MIT.
