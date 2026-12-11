# Sinapse — domínio da API

Complementa `docs/produto.md` com o que a API precisa saber: modelo de dados, endpoints, cálculos e fluxos. O rascunho do schema está em `docs/schema.prisma` (validado no Prisma 7.10).

## Modelo de dados

| Entidade | Para quê |
| --- | --- |
| `User` | Nome, sobrenome, email, senha (hash argon2) e data da última troca, avatar, tema, fuso horário, curso |
| `Course`, `Subject` | Catálogo: Medicina (6 anos) e as matérias dela. Preparado para outros cursos |
| `Deck` | Dono, curso, ano, nome, visibilidade (`PRIVATE`/`PUBLIC`), contadores desnormalizados, data da última mudança de conteúdo, ocultação por moderação |
| `DeckSubject` | Matérias do deck (uma ou mais) |
| `Card` | Pergunta, resposta, posição e, opcionais, uma imagem na pergunta e uma na resposta (`questionImageId`, `answerImageId`). A pergunta vale com texto, com imagem ou com os dois |
| `CardImage` | Imagem de card: dona, largura e altura da versão grande. No storage, `cards/<id>.webp` (até 2048px) e `cards/<id>-thumb.webp` (até 320px). Solta (sem card) por mais de 24 h, é apagada |
| `DeckSave` | Deck da comunidade salvo (aba "Da comunidade") |
| `DeckFavorite` | Deck favoritado (aba "Favoritos") |
| `CardState` | Estado FSRS **por usuário e por card**: `due`, estabilidade, dificuldade, repetições… |
| `ReviewLog` | Cada avaliação: nota, tempo gasto, quando. Base de todas as estatísticas |
| `StudySession` | Uma sessão: decks/matérias escolhidos, limite e ordem pedidos, ordem dos cards, contagem por nota |
| `ImportJob` | Importação de PDF/Word: arquivo, status, pares encontrados |
| `Subscription`, `BillingEvent`, `Invoice` | Assinatura (status vindo do gateway), eventos de webhook (idempotência) e cobranças (histórico de pagamentos) |
| `DeckReport` | Denúncia de um deck da comunidade ("Denunciar deck") |
| `AuthSession`, `PasswordReset` | Tokens de renovação (só o hash) e redefinição de senha |

## Endpoints (prefixo `/v1`)

Todos retornam JSON em camelCase, com datas em ISO-8601 UTC e IDs UUID. Listas usam cursor: `{ items, nextCursor }`.

**Autenticação**

| Método e rota | O que faz |
| --- | --- |
| `POST /auth/register` | firstName, lastName, email, password → cria o usuário e já entra (grava os cookies) |
| `POST /auth/login` | email, password, `rememberMe` ("Manter conectado", padrão `true`) → grava os cookies. Marcado: renovação de 30 dias, recomeçando a cada uso. Desmarcado: cookie de renovação sem validade (some ao fechar o navegador) e sessão de 12 horas sem uso. Erro genérico: `INVALID_CREDENTIALS` |
| `POST /auth/refresh` | Troca o cookie de renovação (rotação com detecção de reuso) |
| `POST /auth/logout` | Revoga a sessão e apaga os cookies |
| `POST /auth/forgot-password` | Sempre responde 204, exista o email ou não. O email sai no idioma da conta; com `SYSTEM`, no do `Accept-Language` do pedido (nenhum dos três: espanhol) |
| `POST /auth/reset-password` | token + nova senha |

**Usuário**

| Método e rota | O que faz |
| --- | --- |
| `GET /me` | Perfil (sem o hash da senha), `passwordChangedAt` + resumo da assinatura |
| `PATCH /me` | firstName, lastName, theme, language (`SYSTEM` segue o idioma do dispositivo; `PT_BR`, `ES_AR` ou `EN` vale em qualquer aparelho), timezone |
| `POST /me/avatar` | multipart, imagem até 5 MB → recorte quadrado de 256px e 64px. Servidas em `/uploads/avatars/<arquivo>` (fora do `/v1`): a de 64px é pública (a que os outros veem); a de 256px só a própria pessoa baixa, pelo cookie de sessão (os outros e quem não está logado recebem 404) |
| `POST /me/password` | senha atual + nova |

**Catálogo**

| Método e rota | O que faz |
| --- | --- |
| `GET /courses/:slug` | Curso, anos e matérias |

**Decks e cards**

| Método e rota | O que faz |
| --- | --- |
| `GET /decks` | `scope=all\|mine\|community\|favorites`, `year[]`, `subjectIds[]`, `q`, `cursor`. Abas de Flashcards. Cada item: ano, matérias, nome, `cardCount`, `isMine`, `visibility` (se é seu), dono `{ firstName, avatarUrl }` (se é da comunidade), `isFavorite`, `dueToday`, `overdue`, `masteryPct`. A resposta traz também `counts { all, mine, community, favorites }` com os mesmos filtros |
| `GET /decks/recent?limit=4` | Últimos decks estudados (pela última avaliação) |
| `POST /decks` | name, year, subjectIds, visibility, `cards[]` (`{ question, answer }`, 1 a 3000, na ordem da tela) e `importIds[]` (arquivos usados, até 10) → cria deck e cards numa transação e marca os arquivos como `CONSUMED`. `importId` sozinho, sem `cards` (cliente antigo), ainda cria com os pares do arquivo |
| `GET /decks/:id` | Detalhe (se for do usuário ou salvo por ele): `isMine`, `isSaved`, `isFavorite`, `saveCount`, `contentUpdatedAt`, dono e `myStats { masteryPct, dueToday, overdue, newCount, masteredCount, accuracy }` (`accuracy` nula sem avaliações) |
| `PATCH /decks/:id` | name, year, subjectIds, visibility (só o dono) |
| `DELETE /decks/:id` | Exclusão lógica (só o dono) |
| `GET /decks/:id/cards` | `status=all\|due\|new\|mastered`, `q`, `cursor`. Cada card: posição, pergunta, resposta e a situação para o usuário (`NEW`, `DUE_TODAY`, `OVERDUE`, `SCHEDULED` com `dueInDays`, `MASTERED`). Também traz `counts { all, due, new, mastered }` |
| `POST /card-images` | multipart, JPG/PNG/WebP até 10 MB e 40 MP → WebP sem metadados (até 2048px e miniatura de 320px). Devolve `{ id, url, thumbUrl, width, height }` de uma imagem solta, que vira do card quando ele usa o `id` em `questionImageId`/`answerImageId` (criar card, editar card, `POST /decks`). Exige assinatura ativa; 30 por minuto. Servidas em `/uploads/cards/<arquivo>` (fora do `/v1`), só para quem pode ver o card: a dona (inclusive solta), quem tem o deck e, se o deck está na Comunidade, qualquer pessoa logada |
| `POST /decks/:id/cards` | Adicionar card à mão (só o dono). Aceita `questionImageId` e `answerImageId` |
| `POST /decks/:id/imports` | `importId` → acrescenta ao deck os pares de outro arquivo ("Importar mais cards", só o dono) |
| `PATCH /cards/:id`, `DELETE /cards/:id` | Editar ou remover card (só o dono). Atualiza `contentUpdatedAt` do deck. No PATCH, `questionImageId`/`answerImageId` trocam a imagem e `null` tira; a que sai fica solta |
| `PUT /decks/:id/favorite`, `DELETE /decks/:id/favorite` | Favoritar |
| `PUT /decks/:id/save`, `DELETE /decks/:id/save` | Salvar deck da comunidade / "Remover dos meus flashcards" (mantém `saveCount` em dia) |
| `POST /decks/:id/report` | `reason` (`WRONG_CONTENT`, `COPYRIGHT`, `OFFENSIVE`, `SPAM`, `OTHER`) e `details` opcional. Um por usuário e deck |

**Comunidade**

| Método e rota | O que faz |
| --- | --- |
| `GET /community/decks` | `year[]`, `subjectIds[]`, `q`, `sort=popular\|recent`, `cursor`. Cada item: ano, matérias, nome, `cardCount`, `saveCount`, `isSaved` e dono = `{ firstName, avatarUrl }`, nada além disso. Traz `total` (para "1.248 decks públicos"). Decks ocultados pela moderação não aparecem |
| `GET /community/decks/:id` | Prévia de um deck público: os dados acima, `contentUpdatedAt` e `previewCards` com os **6 primeiros** cards. Os demais só depois de salvar |

**Importação**

| Método e rota | O que faz |
| --- | --- |
| `POST /imports` | multipart (`.pdf`/`.docx`, até 20 MB, conferido pelos bytes iniciais) → `{ id, status }` |
| `GET /imports/:id` | status, progresso (0–100), pairsFound, pairsMissingAnswer, `suggestedName` (do nome do arquivo), prévia dos pares (os sem resposta marcados) |

**Estudo**

| Método e rota | O que faz |
| --- | --- |
| `GET /study/overview` | "Revisão de hoje" (`dueToday`, `overdue`, `deckCount`, `estimatedMinutes`) e as opções da tela Estudar: por matéria e por deck, com `cardCount`, `dueToday`, `overdue` e o ano |
| `POST /study/sessions` | `deckIds` e/ou `subjectIds`, `limit` (10, 20, 30 ou nulo = todos; padrão 20), `order` (`DUE_FIRST` padrão, `SHUFFLE`). Também aceita `mode=today` para a "Revisão de hoje" → `{ sessionId, cards, total }` |
| `POST /study/sessions/:id/reviews` | cardId, rating (`AGAIN`/`HARD`/`GOOD`/`EASY`), durationMs → atualiza CardState e grava ReviewLog |
| `POST /study/sessions/:id/finish` | Fecha e devolve o resumo: contagem por nota, taxa de acerto, tempo total e médio, streak (e se aumentou) e os cards errados ("Para rever") |
| `POST /study/sessions/:id/repeat` | Nova sessão com os mesmos cards ("Estudar novamente") |

**Estatísticas**

| Método e rota | O que faz |
| --- | --- |
| `GET /me/stats` | streak, semana (dias estudados), cardsThisWeek, cardsDeltaPct, minutesThisWeek, minutesPerDay[7], accuracy7d |
| `GET /me/agenda?days=7` | Por dia: total vencendo; por deck no dia escolhido (`date=`) |

**Assinatura**

| Método e rota | O que faz |
| --- | --- |
| `GET /billing/plans` | Planos e preços |
| `GET /billing/subscription` | Assinatura atual: plano, status, `trialEndsAt`, `currentPeriodEnd`, `paymentMethodLabel`, `graceUntil` (prazo para atualizar o cartão quando o pagamento foi recusado) |
| `GET /billing/invoices` | Histórico de pagamentos: data, plano, valor, cartão, status |
| `POST /billing/checkout` | plan → URL de checkout do gateway |
| `POST /billing/portal` | URL para gerenciar pagamento ou cancelar |
| `POST /webhooks/billing` | Webhook do gateway (assinatura verificada, idempotente via BillingEvent) |

Erros: `{ "error": { "code": "DECK_NOT_FOUND", "message": "Deck não encontrado.", "fields": { "email": "…" } } }`, com mensagens em português, prontas para mostrar. Recurso privado de outro usuário responde **404**, não 403.

## Cálculos

Todos os cálculos de data usam o `timezone` do usuário. A semana vai de segunda a domingo.

- **Streak:** dias consecutivos com ao menos um `ReviewLog`, contando para trás a partir de hoje. Se hoje ainda não tem revisão, comece de ontem (a sequência só quebra quando o dia acaba).
- **Cards estudados:** número de `ReviewLog` na semana atual. Variação = (atual − mesmo período da semana anterior) ÷ semana anterior.
- **Horas estudadas:** soma de `durationMs` na semana atual (cada avaliação já vem limitada a 5 minutos) e o total por dia.
- **Taxa de acerto:** (`HARD` + `GOOD` + `EASY`) ÷ total de `ReviewLog` nos últimos 7 dias.
- **Agenda:** `CardState.due` agrupado por dia no fuso do usuário, para os decks que ele tem (próprios + salvos). Vencidos de dias anteriores contam em "Hoje", marcados como atrasados.
- **Situação de um card** (para o usuário): sem `CardState` ou `state = NEW` → `NEW`; `due` antes do início de hoje → `OVERDUE`; `due` hoje → `DUE_TODAY`; `state = REVIEW` e `scheduledDays >= 21` → `MASTERED` (mesmo com `due` no futuro); senão `SCHEDULED` com `dueInDays`.
- **Domínio de um deck:** cards `MASTERED` ÷ `cardCount`, arredondado.
- **Situação de um deck ou matéria:** `overdue > 0` → "N atrasados"; senão `dueToday > 0` → "N para hoje"; senão "Em dia". `dueToday` não inclui os atrasados.
- **Tempo estimado:** cards × média de `durationMs` das últimas 200 avaliações do usuário (40 s sem histórico), arredondado para minutos.
- **Montagem da sessão:** junta os cards dos decks e das matérias escolhidos que o usuário tem (próprios + salvos). `DUE_FIRST`: atrasados (mais antigos primeiro), depois os de hoje, depois os novos na ordem do deck. `SHUFFLE`: os mesmos cards embaralhados. Corta em `limit`.

## FSRS

- Biblioteca `ts-fsrs` (exige Node 20+). Uma instância de `fsrs()` com os parâmetros padrão; guarde os parâmetros em config para poder otimizar depois.
- Mapeamento: Errei → `Rating.Again`, Difícil → `Rating.Hard`, Acertei → `Rating.Good`, Fácil → `Rating.Easy`. Fácil num card novo pula o aprendizado e já volta em dias.
- O primeiro estudo de um card cria o `CardState` com `createEmptyCard()`. Depois de cada avaliação, grave o card devolvido pelo `ts-fsrs` e o `ReviewLog` na mesma transação.
- Não confie no relógio do cliente: o `now` é o do servidor. O `durationMs` vem do cliente, limitado entre 0 e 300000.

## Importação de PDF e Word

1. `POST /imports` valida tipo e tamanho, envia o arquivo para o storage (R2/S3), cria o `ImportJob` (`PENDING`) e coloca na fila `imports`.
2. O worker extrai o texto (PDF: `unpdf` ou `pdf-parse`; DOCX: `mammoth`) e separa os pares:
   - primeiro por padrão ("P:"/"R:", "Pergunta:"/"Resposta:", "Pregunta:"/"Respuesta:", "Question:"/"Answer:", pergunta numerada seguida da resposta);
   - se não achar padrão, opcionalmente usa um LLM atrás da interface `PairExtractor` (decisão em aberto 2).
3. Grava `pairs`, `pairsFound` e `pairsMissingAnswer` e muda para `READY` (ou `FAILED` com uma mensagem em português).
4. O front põe os pares na lista de cards da tela de criar deck, onde podem ser editados, removidos ou somados a cards escritos à mão e a outros arquivos; `POST /decks` com `cards` e `importIds` cria o deck e marca os jobs como `CONSUMED`.
5. Arquivos e jobs não consumidos são apagados depois de 24 h (job agendado).

## Modo Oral

Simulador de prova oral: o professor faz uma pergunta, o aluno responde falando (o navegador transcreve) ou escrevendo, e a IA corrige pela rubrica. Separado dos flashcards: não usa decks e não mexe no FSRS; serve para medir o domínio do assunto.

- **Arquivo próprio:** o aluno gera o arquivo na IA que preferir com o prompt do app (`Tema:`, `P:`, `R:`, `Pontos:` com itens "- ", nos três idiomas). `POST /oral/imports` cria um `ImportJob` com `kind = ORAL`, na mesma fila `imports` (sem segundo worker no Redis). O processor lê o formato e, para perguntas sem resposta ou sem pontos, a IA (modelo de `ORAL_GRADER_MODEL`, em lotes de 15) completa e marca `aiGenerated`. `pairsMissingAnswer` conta as perguntas para revisar. A importação do Oral não aparece em `GET /imports/:id` nem serve para `POST /decks`.
- **Prévia e conjunto:** `GET /oral/imports/:id` → perguntas com `needsReview`. `POST /oral/sets` com `title`, `importIds` e `questions` (cada uma com 1 a 10 pontos) cria o `OralSet` e consome os arquivos.
- **Idioma das perguntas:** pode não ser o do app (site em português, perguntas em espanhol). A prévia traz `language` (`PT_BR`, `ES_AR`, `EN` ou null), detectado sem IA por palavras comuns e acentos (`detectOralLanguage`); a pessoa pode corrigir e `POST /oral/sets` grava em `OralSet.language` (ausente: detectado). A sessão devolve `language`; conjunto sem idioma gravado é detectado na leitura, e null quer dizer "use o do app". No idioma da pergunta ficam a pergunta, o tema sorteado, o microfone e o comentário do professor; saudação, transições e encerramento ficam no do app.
- **Sessão:** `POST /oral/sessions` com `setId`, `topic` (ausente ou null = todos os temas, "que o professor sorteie") e `size` (padrão 5, máximo 20). Sorteio: nunca respondidas primeiro (aleatório), depois da menor para a maior nota da última tentativa. A sessão não devolve resposta nem pontos antes de o aluno responder.
- **Correção:** `POST /oral/sessions/:id/answers` corrige na hora com `ORAL_GRADER_MODEL` (Haiku). A IA classifica cada ponto como `covered`, `partial` ou `missing`, lista afirmações erradas e escreve o feedback e uma repergunta para serem lidos em voz alta, no idioma das perguntas. O aluno pode responder em português, espanhol ou inglês, ou misturar: o idioma não tira nota. **A nota sai do código**, não do modelo: coberto 1, parcial 0,5, ausente 0, média dos pontos.
- **Contestação:** `POST /oral/attempts/:id/dispute` ("discordo da correção") corrige de novo, do zero, com `ORAL_REVIEW_MODEL` (Opus), e a nota da revisão passa a valer. Uma por resposta e `ORAL_DISPUTES_PER_DAY` por dia, no fuso do aluno; se a revisão falhar, a contestação volta.
- **Domínio:** por tema e no conjunto, a média da nota que vale na última tentativa de cada pergunta respondida (0 a 100). Pergunta nunca respondida não entra na média; a tela mostra "N de M respondidas".
- **Sem `ANTHROPIC_API_KEY`** (ou com a API do Claude fora do ar), corrigir e contestar respondem 503 `ORAL_GRADER_UNAVAILABLE` e a resposta não é gravada; o resto funciona.
- **Voz do professor:** `POST /oral/sessions/:id/speech` com `{ text, language }` (texto até 600 caracteres; `language` escolhe a voz da fala, ausente = idioma da conta) devolve o MP3 da fala (Google Text-to-Speech, voz Chirp 3 HD `ORAL_VOICE`, masculina: pt-BR, es-US para o es-AR, que o Chirp não tem, e en-US). Cada texto numa voz vira um arquivo `oral-speech/<sha256(voz + texto)>.mp3` no storage e nunca é gerado de novo: a saudação, as transições e as perguntas repetidas não gastam cota. Só o que não está no storage conta em `OralSpeechUsage` (por mês em UTC, `scope` = `all` ou o id do aluno), reservado antes de chamar o Google numa instrução só (`INSERT ... ON CONFLICT ... RETURNING`) e desfeito se passar de `ORAL_VOICE_MONTHLY_CHARS` (padrão 950 mil, abaixo do 1 milhão grátis por mês do Chirp 3 HD) ou de `ORAL_VOICE_USER_MONTHLY_CHARS` (padrão 30 mil por aluno), ou se o Google falhar. Sem credencial (`GOOGLE_TTS_CREDENTIALS`, a conta de serviço, ou `GOOGLE_TTS_API_KEY`), com a cota gasta ou com o Google fora do ar, a rota responde **204** e o web fala com a voz do navegador (`speechSynthesis`).

## Assinatura

- O gateway ainda não foi escolhido (precisa aceitar Pix e cartão recorrente no Brasil). Implemente a interface `BillingProvider` e, em desenvolvimento, um `FakeBillingProvider`.
- O status vem **só** do webhook. Um guard `RequiresActiveSubscription` protege estudo e importação, conforme a decisão em aberto 4 (período de teste).
- Do meio de pagamento, guarde apenas um rótulo como "Visa final 4417", nunca o número do cartão.
- Status e o que o front mostra: `TRIALING`/`ACTIVE` → plano atual com renovação; `PAST_DUE` → aviso "Não conseguimos cobrar seu cartão" com o prazo `graceUntil` (o acesso continua até lá); `CANCELED` com período pago em curso → acesso até `currentPeriodEnd`; `EXPIRED` ou sem assinatura depois do teste → "Seu teste grátis terminou", só leitura.
- Cada cobrança confirmada pelo webhook vira um `Invoice` (valor em centavos, status, data, rótulo do cartão). É o histórico da aba Assinatura.

## Moderação

- `POST /decks/:id/report` grava um `DeckReport` (um por usuário e deck; repetir atualiza o motivo). Só para decks públicos que não são do usuário.
- Ocultar um deck é ação de admin (decisão em aberto 7): `Deck.hiddenAt` preenchido tira o deck da Comunidade e da prévia, mas quem já salvou continua estudando.
