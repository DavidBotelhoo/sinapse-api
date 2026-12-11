# Sinapse API

API do Sinapse, app de flashcards por assinatura para estudantes de Medicina. NestJS + PostgreSQL (Prisma 7) + Redis (BullMQ). O front (`sinapse-web`) consome o contrato OpenAPI publicado em `/docs-json`.

## Requisitos

- Node 24 LTS (mínimo 20.19) e pnpm 9
- Docker (Postgres 16, Redis 7 e Mailpit pelo `docker-compose.yml`)

## Subir do zero

```bash
pnpm install
cp .env.example .env
# troque JWT_ACCESS_SECRET e BILLING_WEBHOOK_SECRET por valores seus:
openssl rand -hex 32

docker compose up -d        # postgres :5432, redis :6379, mailpit :1025 (UI em http://localhost:8025)
pnpm prisma generate        # cliente do Prisma em src/generated/prisma (não vai para o git)
pnpm prisma migrate dev     # cria as tabelas
pnpm prisma db seed         # curso Medicina (6 anos) e as matérias
pnpm start:dev              # API em http://localhost:3333/v1, docs em http://localhost:3333/docs
```

Para conferir: `curl http://localhost:3333/v1/health` responde `{"status":"ok",...}`.

Os emails de desenvolvimento (redefinição de senha) chegam no Mailpit. Para dar acesso vitalício a uma conta sua: `pnpm users:set-role voce@exemplo.com SUPER_ADMIN`.

## Variáveis de ambiente

A API valida tudo na inicialização (`src/config/env.ts`) e não sobe se faltar algo obrigatório. O `.env.example` tem valores que funcionam em desenvolvimento.

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test` ou `production` (cookies `Secure` só em produção) |
| `PORT` | `3333` | Porta HTTP |
| `WEB_URL` | `http://localhost:3000` | Origem do front: CORS, conferência do `Origin` (CSRF) e links dos emails |
| `COOKIE_DOMAIN` | `localhost` | Domínio dos cookies de sessão (em produção, o domínio pai do front e da API) |
| `TRUST_PROXY` | `0` | Quantos proxies confiáveis ficam na frente da API (load balancer, CDN). Com `1`, o IP do cliente vem do `X-Forwarded-For`. Deixe `0` sem proxy |
| `DATABASE_URL` | obrigatória | Postgres |
| `REDIS_URL` | obrigatória | Redis (filas `imports` e `mail`) |
| `JWT_ACCESS_SECRET` | obrigatória | Assinatura do cookie de acesso, mínimo de 32 caracteres |
| `STORAGE_DRIVER` | `local` | Onde ficam os arquivos: `local` (pasta `uploads/`) ou `s3` (bucket S3, Cloudflare R2 ou MinIO). Veja abaixo |
| `STORAGE_PUBLIC_URL` | `http://localhost:{PORT}/uploads` | URL pública de `/uploads` da API, base do `avatarUrl` (ex. `https://api.sinapse.app/uploads`). Obrigatória em produção |
| `STORAGE_BUCKET` | vazia | Nome do bucket. Obrigatória com `s3` |
| `STORAGE_ENDPOINT` | vazia | Endpoint do compatível (R2: `https://<account-id>.r2.cloudflarestorage.com`). Vazia no AWS S3 |
| `STORAGE_REGION` | `auto` | `auto` no R2; no AWS S3, a região do bucket (ex. `sa-east-1`) |
| `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | vazias | Chaves de acesso ao bucket (as duas juntas). Sem nenhuma, vale a cadeia padrão da AWS (papel IAM) |
| `STORAGE_FORCE_PATH_STYLE` | `false` | `true` no MinIO (bucket no caminho da URL) |
| `MAIL_FROM` | `Sinapse <nao-responda@sinapse.app>` | Remetente |
| `SMTP_URL` | `smtp://localhost:1025` | Servidor de email (Mailpit em desenvolvimento) |
| `BILLING_PROVIDER` | `fake` | Gateway de pagamento. Por enquanto só o provedor de teste |
| `BILLING_WEBHOOK_SECRET` | obrigatória | Segredo da assinatura do webhook, mínimo de 32 caracteres |
| `BILLING_PRICE_MONTHLY_CENTS`, `BILLING_PRICE_YEARLY_CENTS` | obrigatórias | Preços em centavos |
| `BILLING_TRIAL_DAYS` | `7` | Dias de teste grátis no cadastro |
| `BILLING_GRACE_DAYS` | `5` | Prazo para trocar o cartão depois de um pagamento recusado |
| `ANTHROPIC_API_KEY` | vazia | Modo Oral: correção das respostas pela IA. Sem ela, corrigir responde 503 e o resto da API funciona |
| `ORAL_GRADER_MODEL` | `claude-haiku-5-5` | Modelo que corrige todas as respostas e completa as perguntas importadas sem resposta ou sem pontos |
| `ORAL_REVIEW_MODEL` | `claude-opus-5-5` | Modelo que corrige de novo quando o aluno clica em "Discordo da correção" |
| `ORAL_DISPUTES_PER_DAY` | `5` | Revisões por aluno por dia. `0` desliga o "Discordo" |
| `GOOGLE_TTS_CREDENTIALS` | vazia | Voz do professor: o JSON da conta de serviço do Google Cloud (API Text-to-Speech ligada), puro ou em base64. Sem credencial, vale a voz do navegador |
| `GOOGLE_TTS_API_KEY` | vazia | Alternativa à conta de serviço: chave de API restrita ao Text-to-Speech. Com as duas, vale a conta de serviço |
| `ORAL_VOICE` | `Charon` | Nome da voz do Chirp 3 HD |
| `ORAL_VOICE_MONTHLY_CHARS` | `950000` | Teto de caracteres enviados ao Google por mês, somando todo mundo. `0` desliga a voz do Google |
| `ORAL_VOICE_USER_MONTHLY_CHARS` | `30000` | O mesmo teto, por aluno. `0` = sem teto por aluno |
| `FSRS_REQUEST_RETENTION`, `FSRS_MAXIMUM_INTERVAL`, `FSRS_ENABLE_FUZZ`, `FSRS_WEIGHTS` | padrão do ts-fsrs | Parâmetros da repetição espaçada |

**Arquivos:** fotos de perfil (`avatars/`) e arquivos importados (`imports/`, PDF/Word, apagados quando viram cards ou depois de 24 h). Com `STORAGE_DRIVER=local` ficam na pasta `uploads/`, o que só serve para desenvolvimento ou uma única instância com disco que não se apaga a cada deploy. Em produção use `STORAGE_DRIVER=s3`:

- O bucket fica **privado**: não ligue acesso público nem domínio público nele. A própria API serve as fotos em `/uploads/avatars/<arquivo>` (lendo do bucket, com ETag): a miniatura para todo mundo e a foto grande só para a dona, pelo cookie de sessão. Os arquivos importados nunca saem dela.
- Cloudflare R2: crie o bucket, gere um token de API com "Object Read & Write" só para ele e use `STORAGE_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `STORAGE_REGION=auto` e as chaves do token.
- `STORAGE_PUBLIC_URL` aponta para a API (ex. `https://api.sinapse.app/uploads`).
- Trocar de `local` para `s3` não leva os arquivos junto: copie a pasta `uploads/avatars` para o prefixo `avatars/` do bucket (os importados expiram sozinhos).

## Comandos

```bash
pnpm start:dev              # API com recarga automática
pnpm build && pnpm start:prod
pnpm lint
pnpm test                   # unitários
pnpm test:e2e               # e2e (veja abaixo)
pnpm prisma migrate dev     # nova migration em desenvolvimento
pnpm prisma migrate deploy  # aplica as migrations em produção
pnpm release                # migrations + seed (o que roda antes de cada deploy; precisa do build)
pnpm prisma studio          # navegar no banco
pnpm users:set-role <email> <USER|ADMIN|SUPER_ADMIN>   # ADMIN e SUPER_ADMIN têm acesso vitalício
pnpm users:set-role:prod <email> <papel>               # o mesmo, compilado (sem ts-node), para produção
pnpm billing:simulate <email> <aprovado|recusado|cancelado|teste-terminado> [--plano mensal|anual] [--dias-atras N]
                            # só em dev, com a API rodando: evento assinado do provedor de teste
```

**Testes e2e:** sobem a API inteira contra o banco do `DATABASE_URL` e o Redis do `.env` (os do `docker compose`). Cada teste cria contas próprias (`...@test.sinapse.local`) e apaga tudo no fim. Rode com o banco migrado e o seed aplicado.

## Produção

**Imagem:** o `Dockerfile` gera a imagem da API (Node 24, só dependências de produção, usuário `node`, healthcheck em `/v1/health`). A mesma imagem roda o servidor e a etapa de release.

```bash
docker build -t sinapse-api .
docker run --env-file .env.production -p 3333:3333 sinapse-api
```

**O que precisa existir antes:**

- Postgres 16+ gerenciado, com backup automático.
- Redis 7 para as filas, com `maxmemory-policy noeviction` (o BullMQ perde jobs se o Redis apagar chaves para liberar memória).
- Bucket S3/R2 **privado** (veja "Arquivos" acima).
- SMTP transacional (Resend, SES, Postmark…), com SPF, DKIM e DMARC no domínio do `MAIL_FROM`.
- Front e API no mesmo domínio pai, por exemplo `sinapse.app` e `api.sinapse.app` (os cookies são do domínio pai).

**Antes de cada deploy** (a etapa de release ou pre-deploy da plataforma, na imagem nova):

```bash
node_modules/.bin/prisma migrate deploy && node dist/cli/prisma/seed.js
```

O seed só faz upsert do curso e das matérias, então pode rodar todo deploy. Sem etapa de release na plataforma e com **uma** instância só, use `RUN_MIGRATIONS_ON_START=true`: o container (`docker/start.sh`) roda os dois comandos antes de subir o servidor.

**Variáveis em produção** (as demais como na tabela acima):

| Variável | Valor |
| --- | --- |
| `NODE_ENV` | `production` (liga o `Secure` dos cookies e exige `STORAGE_PUBLIC_URL`) |
| `WEB_URL` | Origem exata do front, ex. `https://sinapse.app` |
| `COOKIE_DOMAIN` | O domínio pai, ex. `sinapse.app` |
| `TRUST_PROXY` | Quantos proxies ficam na frente (normalmente `1`, o load balancer da plataforma). Confira no log: o campo `clientIp` de cada requisição tem que ser o IP de quem acessou, não o do proxy |
| `JWT_ACCESS_SECRET`, `BILLING_WEBHOOK_SECRET` | Novos, gerados com `openssl rand -hex 32` (nunca os de desenvolvimento) |
| `STORAGE_DRIVER` e `STORAGE_*` | `s3`, com o bucket privado |
| `STORAGE_PUBLIC_URL` | `https://api.sinapse.app/uploads` |
| `SMTP_URL`, `MAIL_FROM` | Do provedor de email. A API não sobe em produção com o remetente de exemplo nem com SMTP em `localhost` |
| `REDIS_URL` | `rediss://...` (com TLS) nos gerenciados, como a Upstash |
| `RUN_MIGRATIONS_ON_START` | `true` só sem etapa de release e com uma instância (veja acima) |
| `ANTHROPIC_API_KEY` | Uma chave só para produção, com limite de gasto definido no painel da Anthropic: a API limita as correções por minuto, não por dia nem por mês |
| `GOOGLE_TTS_CREDENTIALS` | O JSON da conta de serviço em base64 (uma linha só, sem aspas). O log avisa ao subir se ela faltar ou estiver inválida |
| `BILLING_PRICE_*` | Preços reais. `BILLING_PROVIDER=fake` não cobra ninguém: só lance com o gateway de verdade |

**Filas e Redis cobrado por comando:** parados, os workers só consultam o Redis a cada 5 min e conferem jobs travados a cada 10 min (`src/common/queue/worker-options.ts`); um job novo continua sendo pego na hora. A limpeza das importações expiradas roda num timer da própria API (1 min depois de subir e depois de hora em hora), e não como job agendado do BullMQ, que obrigaria o worker a consultar o Redis a cada 10 s. Medido com a API ligada o mês inteiro e sem uso: perto de 150 mil comandos por mês, contando os de dentro dos scripts do BullMQ (a Upstash cobra cada um). Antes passava de 6 milhões.

**Limites de requisição:** contam **por conta** para quem está logado e **por IP** no resto (`src/common/auth/account-throttler.guard.ts`). As páginas que o web monta no servidor chamam a API com o IP do servidor, e por IP todo mundo que passasse por ele dividiria o mesmo limite. Login, cadastro, senha e refresh continuam por IP mesmo com sessão, porque ali o limite protege contra tentativa de senha. O `TRUST_PROXY` certo continua importando para essas rotas e para quem não está logado.

**Escala:** as filas (`imports` e `mail`) rodam no mesmo processo da API. Com várias instâncias, elas dividem os jobs pelo Redis; com `STORAGE_DRIVER=s3` nada fica no disco da máquina. No deploy a plataforma manda SIGTERM e a API fecha filas, banco e storage antes de sair.

**Conta de admin:** com a imagem e as variáveis de produção, `node dist/cli/scripts/set-user-role.js <email> ADMIN`.

**CI:** `.github/workflows/ci.yml` roda lint, testes unitários, build, migrations + seed e e2e (com Postgres, Redis e Mailpit) e compila a imagem Docker, sem publicar.

### Deploy gratuito (até umas 10 pessoas)

Tudo no leste dos EUA (Ohio), perto um do outro; para quem está no Brasil ou na Argentina, cada ida e volta leva por volta de 120–160 ms. O web fica na Netlify (README do `sinapse-web`, seção "Deploy").

| Peça | Serviço (plano grátis) | Região |
| --- | --- | --- |
| API | Render, Web Service com Docker, instância Free | Ohio |
| Postgres | Neon | AWS `us-east-2` (Ohio) |
| Redis | Upstash | `us-east-2` ou a mais próxima de Ohio |
| Arquivos | Cloudflare R2 | automática |
| Email | Resend | — |

Precisa de um domínio próprio: o web em `<dominio>` e a API em `api.<dominio>` (os cookies de login são do domínio pai, e o Resend só envia de um domínio verificado). DNS no Cloudflare.

1. **Neon:** crie o projeto em AWS `us-east-2` e copie a connection string **direta** (sem `-pooler` no host), com `sslmode=require`. Ela vira o `DATABASE_URL`.
2. **Upstash:** crie um banco Redis e deixe o **eviction desligado** (o BullMQ exige que o Redis nunca apague chaves). Copie a URL `rediss://default:<senha>@<host>:6379` para o `REDIS_URL`.
3. **Cloudflare R2:** crie um bucket (sem acesso público) e um token de API "Object Read & Write" só para ele. `STORAGE_DRIVER=s3`, `STORAGE_BUCKET`, `STORAGE_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `STORAGE_REGION=auto`, `STORAGE_ACCESS_KEY` e `STORAGE_SECRET_KEY` do token.
4. **Resend:** adicione o domínio e crie no Cloudflare os registros DNS que ele pedir (SPF e DKIM). Crie uma chave de API. `SMTP_URL=smtps://resend:<chave>@smtp.resend.com:2465` (o plano grátis do Render bloqueia as portas 25, 465 e 587; a 2465 é do próprio Resend). `MAIL_FROM="Sinapse <nao-responda@<dominio>>"`.
5. **Render:** New > Web Service > o repositório `sinapse-api`, runtime Docker, região Ohio, instância Free. Health check path `/v1/health`. Variáveis: as da tabela de produção acima, mais `RUN_MIGRATIONS_ON_START=true`, `WEB_URL=https://<dominio>`, `COOKIE_DOMAIN=<dominio>`, `STORAGE_PUBLIC_URL=https://api.<dominio>/uploads`, `TRUST_PROXY=3` e segredos novos (`openssl rand -hex 32`). Em Settings > Custom Domains, adicione `api.<dominio>` e crie o CNAME no Cloudflare (nuvem cinza, só DNS).
6. **Conferir:** `https://api.<dominio>/v1/health`; criar conta e entrar pelo web (os dois cookies chegam com `Secure`); trocar a foto; importar um PDF; pedir "Esqueci a senha" e ver o email chegar. Nos logs do Render, o `clientIp` tem que ser o seu IP. No Render (novembro de 2026) o `x-forwarded-for` chega com 3 IPs (o seu, o da borda e um `10.x` interno), por isso `TRUST_PROXY=3`: com `1`, todo mundo aparece com o IP interno e divide o mesmo limite de requisições. Se o Render mudar e o `clientIp` deixar de ser o seu, conte os IPs à direita do seu no `x-forwarded-for` e some 1.
7. **Na primeira semana:** no painel do Neon, veja se o banco desliga quando ninguém usa (o grátis tem 100 horas de processamento por mês). Na Upstash, acompanhe os comandos do mês (limite de 500 mil).

**Como o plano grátis se comporta:** o Render desliga a API depois de 15 min sem acesso e leva cerca de 1 min para voltar no próximo acesso; o Neon também dorme depois de 5 min. Um monitor externo chamando `/v1/health` a cada 5 min mantém a API acordada (as 750 horas grátis cobrem o mês inteiro); confira nos termos do Render antes. Com 0,1 vCPU, login e importação de PDFs grandes ficam mais lentos.

**Testadores:** o teste grátis acaba em `BILLING_TRIAL_DAYS` (7 dias) e, como o pagamento ainda é o provedor de teste, ninguém consegue assinar. Para um beta, use `BILLING_TRIAL_DAYS=90` ou dê acesso vitalício a cada pessoa, rodando no seu computador com o `DATABASE_URL` do Neon: `pnpm users:set-role <email> ADMIN`.

## Contrato com o front

`/docs` (interface) e `/docs-json` (OpenAPI). Toda rota declara o DTO de resposta e os erros, sempre no formato `{ "error": { "code", "message", "fields"? } }`, com `message` em português pronta para mostrar. Mudou rota ou DTO: o front roda `pnpm api:types`.

Mais detalhes em `CLAUDE.md` e `docs/` (produto, domínio e schema).
