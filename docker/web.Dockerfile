# syntax=docker/dockerfile:1
#
# Imagem do frontend: build do Vite servido por nginx, com os cabeçalhos e a CSP de produção
# (`docker/web-nginx.conf`). Serve para o stack local e para qualquer alojamento de contentores;
# no Vercel continua a usar-se o build estático do `vercel.json`, que faz o mesmo no edge.
#
# Decisões (ADR-0029): imagens fixadas por digest, `--frozen-lockfile`, nenhum segredo no build
# (o frontend não tem variáveis `VITE_`, regra 9) e nginx sem privilégios.

FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @nfc-business/web...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# `mode=production`: o MSW nunca entra no build (ADR-0009) — o plugin do service worker só corre
# em `development` e em `e2e`.
RUN pnpm --filter @nfc-business/web build \
 && test ! -f apps/web/dist/mockServiceWorker.js \
 && echo 'build sem o service worker do MSW: confirmado'

FROM nginx:1.29-alpine@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de

COPY docker/web-nginx.conf /etc/nginx/nginx.conf
COPY docker/web-security-headers.conf /etc/nginx/web-security-headers.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

# O conteúdo é só de leitura para quem o serve; o nginx escreve apenas em /tmp.
#
# Não se corre `nginx -t` aqui: a configuração aponta para o serviço `api`, que só existe na rede do
# compose, e o teste falharia por não resolver o nome. A validação é feita no arranque, contra a
# configuração a sério e com a rede montada (`scripts/docker-local.sh`, passo 7).

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
