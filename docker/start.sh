#!/bin/sh
# Ponto de entrada da imagem. Com RUN_MIGRATIONS_ON_START=true, aplica as migrations e a seed
# antes de subir o servidor: serve para hospedagens sem etapa de release separada (plano gratis
# do Render, por exemplo) e com UMA instancia so. Com mais de uma, rode o release a parte.
set -e

if [ "${RUN_MIGRATIONS_ON_START:-false}" = "true" ]; then
  ./node_modules/.bin/prisma migrate deploy
  node dist/cli/prisma/seed.js
fi

# exec: o node vira o processo principal e recebe o SIGTERM do deploy direto.
exec node dist/main.js
