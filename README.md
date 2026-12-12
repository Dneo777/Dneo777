# Instagram Auto Poster

Publica automaticamente (seg/qua/sex, 17:00 UTC) uma imagem + legenda no Instagram.
Tema: pessoas e comportamentos em ambiente profissional. Sem custos de API.

## Ficheiros
- `posts.js` – 30 posts (frase para a imagem + legenda completa).
- `image.js` + `fonts/` – imagem tipográfica gerada por código (usada se não houver imagem pré-feita).
- `images/01.jpg … 30.jpg` – (opcional) imagens pré-feitas, uma por post, pela ordem de `posts.js`.
  Se existir `images/NN.jpg`, é usada em vez da tipográfica e a publicação é marcada como "gerada por IA".
- `post.js` – escolhe o post do dia e publica.
- `.github/workflows/post-instagram.yml` – agendamento no GitHub Actions.

## Segredos (GitHub > Settings > Secrets and variables > Actions)
- `IG_ACCESS_TOKEN` – token de utilizador de sistema (login unificado).
- `IG_USER_ID` – ID numérico da conta de Instagram.

## Como testar
Actions > "Publicar no Instagram" > Run workflow.
O repositório tem de ser **público** (o Instagram vai buscar a imagem a raw.githubusercontent.com).

## Stories e imagens IA (atualização)

- Cada post publica também um **story 9:16** (sem legenda; a API não permite stickers nem links). Desliga com `IG_STORY=0`.
- Rotação: **Seg e Qua** = posts simples (`posts.js`, 30). **Sex** = post com imagem IA (`posts-ia.js`, 15), usando `images/ia-NN.jpg` (4:5, JPEG). Se a imagem ainda não existir, a sexta usa um post simples.
- As imagens IA levam a etiqueta "gerado por IA" (`IG_AI_LABEL=0` desliga).
