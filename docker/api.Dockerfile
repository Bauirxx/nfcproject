# syntax=docker/dockerfile:1
#
# Imagem do backend NestJS. Serve para dois fins:
#   1. o stack local (`scripts/docker-local.sh`);
#   2. o deploy, em qualquer alojamento que aceite um Dockerfile (Render, Railway, Fly, Cloud Run).
#
# Decisões (ADR-0029):
# - imagens base fixadas por digest, como as Actions do CI (regra 10);
# - `pnpm install --frozen-lockfile` e `ignore-scripts` herdado do `.npmrc` e do `pnpm-workspace.yaml`;
# - a imagem final não tem pnpm, nem código-fonte, nem dependências de desenvolvimento: só `dist/` e o
#   `sharp` (módulo nativo, que o esbuild deixa de fora do pacote);
# - corre como utilizador sem privilégios e sem shell de root.

FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build

# O pnpm vem do campo `packageManager` do package.json, pelo corepack: a versão é a do repositório.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# Primeiro só os manifestos e o lockfile: enquanto as dependências não mudarem, esta camada fica em cache.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @nfc-business/api...

# Só o que o backend compila: o `apps/web` não entra nesta imagem.
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @nfc-business/api build

# O esbuild deixa de fora (`external`) os módulos que têm de ser lidos do disco em execução: o `sharp`
# (binário nativo) e o `pdfkit` (métricas .afm dentro do próprio pacote). Ambos têm de existir em
# node_modules no arranque.
#
# O `pnpm deploy` escreve uma árvore de produção completa, com as dependências das dependências. Copiar
# à mão a pasta do pnpm de um pacote — como esta imagem fazia — traz só as dependências diretas: foi
# assim que o `pdfkit` entrou no pacote sem o `fontkit` por baixo e a imagem passou a morrer no arranque
# com `Cannot find module 'pdfkit'` (T-BE-42). Com o `deploy`, acrescentar um `external` novo não exige
# lembrar-se deste ficheiro.
RUN pnpm deploy --filter @nfc-business/api --prod /runtime \
 && cd /runtime \
 && node -e "const s=require('sharp');const PDFDocument=require('pdfkit');const d=new PDFDocument();d.font('Helvetica').fontSize(10).text('ok');d.end();console.log('sharp carregado: libvips',s.versions.vips,'| pdfkit carregado com as metricas das fontes')"

FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

# `dumb-init` dá um PID 1 que encaminha os sinais: sem ele o `enableShutdownHooks` do Nest nunca corre
# e o contentor leva SIGKILL ao fim do tempo de espera.
RUN apk add --no-cache dumb-init=1.2.5-r3 || apk add --no-cache dumb-init

ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

# O utilizador `node` (uid 1000) já existe na imagem base. Nada em /app é escrito em execução.
COPY --from=build --chown=root:root /runtime/node_modules ./node_modules
COPY --from=build --chown=root:root /app/apps/api/dist ./dist

USER node
EXPOSE 3000

# O health do backend é público (`@Public()`), o que o torna utilizável como healthcheck do alojamento.
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/server.cjs"]
