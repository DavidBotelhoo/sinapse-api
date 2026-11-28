# syntax=docker/dockerfile:1
# Imagem de producao da API. A mesma imagem roda o servidor (padrao) e a etapa de release
# antes de cada deploy:
#   docker build -t sinapse-api .
#   docker run --env-file .env.production sinapse-api node_modules/.bin/prisma migrate deploy
#   docker run --env-file .env.production sinapse-api node dist/cli/prisma/seed.js
#   docker run --env-file .env.production -p 3333:3333 sinapse-api
# Sem etapa de release na hospedagem (uma instancia so): RUN_MIGRATIONS_ON_START=true faz o
# container aplicar migrations e seed antes de subir (docker/start.sh).
# Detalhes em README.md, secao "Producao".

# Debian (glibc), nao Alpine: argon2 e sharp usam binarios prontos para glibc.
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

# Todas as dependencias, para compilar.
FROM base AS build
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm prisma generate && pnpm build

# So as dependencias de producao (prisma fica nelas para o migrate deploy).
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3333
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
# schema e migrations para o "prisma migrate deploy"
COPY --chown=node:node package.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node docker/start.sh ./docker/start.sh
# So usada com STORAGE_DRIVER=local.
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 3333
# start-period cobre as migrations na subida e o banco acordando (planos que dormem).
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["sh", "docker/start.sh"]
