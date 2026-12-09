import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { MailService } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { StorageService } from '../src/modules/storage/storage.service';
import { CardImagesCleanupService } from '../src/modules/card-images/card-images-cleanup.service';
import { cardImageKey, cardImageThumbKey } from '../src/modules/card-images/card-image.keys';

const ORIGIN = 'http://localhost:3000';

// Imagens nos cards: envio, quem pode baixar, uso nos cards e no deck novo, e a limpeza das soltas.
describe('Imagens dos cards (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let storage: StorageService;
  let subjectIds: string[] = [];

  const tag = Date.now().toString(36);
  const emails = {
    ana: `e2e-img-ana-${tag}@test.sinapse.local`,
    bia: `e2e-img-bia-${tag}@test.sinapse.local`,
  };
  const password = 'senha-super-forte';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ enqueuePasswordReset: jest.fn().mockResolvedValue(undefined) })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    storage = app.get(StorageService);
    const subjects = await prisma.subject.findMany({
      where: { slug: { in: ['anatomia'] } },
      select: { id: true },
    });
    subjectIds = subjects.map((s) => s.id);
  });

  afterAll(async () => {
    for (const email of Object.values(emails)) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user) continue;
      await prisma.deck.deleteMany({ where: { ownerId: user.id } });
      const images = await prisma.cardImage.findMany({ where: { ownerId: user.id } });
      for (const image of images) {
        await storage.deleteObject(cardImageKey(image.id));
        await storage.deleteObject(cardImageThumbKey(image.id));
      }
      await prisma.cardImage.deleteMany({ where: { ownerId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
    await app.close();
  });

  async function register(email: string, firstName: string) {
    const agent = request.agent(app.getHttpServer());
    const res = await agent
      .post('/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ firstName, lastName: 'E2E', email, password });
    expect(res.status).toBe(201);
    return agent;
  }

  const png = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#c86f8f' } })
      .png()
      .toBuffer();

  const pathOf = (url: string) => new URL(url).pathname;

  it('envia, mostra so para quem ve o card e limpa as soltas', async () => {
    const ana = await register(emails.ana, 'Ana');
    const bia = await register(emails.bia, 'Bia');
    const anonymous = request(app.getHttpServer());

    // --- Envio: reduz para 2048 px no lado maior, em WebP, com miniatura ---
    const up = await ana
      .post('/v1/card-images')
      .set('Origin', ORIGIN)
      .attach('file', await png(3000, 2000), 'lamina.png');
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ width: 2048, height: 1365 });
    const lamina = up.body as { id: string; url: string; thumbUrl: string };
    expect(pathOf(lamina.url)).toBe(`/uploads/cards/${lamina.id}.webp`);
    expect(pathOf(lamina.thumbUrl)).toBe(`/uploads/cards/${lamina.id}-thumb.webp`);

    const notImage = await ana
      .post('/v1/card-images')
      .set('Origin', ORIGIN)
      .attach('file', Buffer.from('%PDF-1.7 nao e imagem'), 'x.png');
    expect(notImage.status).toBe(415);
    expect(notImage.body.error.code).toBe('CARD_IMAGE_FORMAT');

    // Solta: so a dona baixa (a tela de criar deck mostra antes de o card existir).
    const own = await ana.get(pathOf(lamina.thumbUrl));
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toBe('image/webp');
    expect(own.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect((await sharp(own.body as Buffer).metadata()).width).toBe(320);
    expect((await bia.get(pathOf(lamina.url))).status).toBe(404);
    expect((await anonymous.get(pathOf(lamina.url))).status).toBe(404);
    expect((await ana.get('/uploads/cards/..%2Favatars%2Fx.webp')).status).toBe(404);

    // --- Deck com pergunta so de imagem ---
    const deckRes = await ana
      .post('/v1/decks')
      .set('Origin', ORIGIN)
      .send({
        name: 'Patologia com laminas',
        year: 3,
        subjectIds,
        visibility: 'PRIVATE',
        cards: [{ question: '', answer: 'Granuloma', questionImageId: lamina.id }],
      });
    expect(deckRes.status).toBe(201);
    const deckId = deckRes.body.id as string;

    const list = await ana.get(`/v1/decks/${deckId}/cards`);
    expect(list.status).toBe(200);
    const card = list.body.items[0] as {
      id: string;
      question: string;
      questionImage: { id: string; url: string } | null;
      answerImage: unknown;
    };
    expect(card.question).toBe('');
    expect(card.questionImage).toMatchObject({ id: lamina.id, url: lamina.url });
    expect(card.answerImage).toBeNull();

    // Deck privado: so a dona. Publicado na Comunidade: qualquer pessoa logada.
    expect((await bia.get(pathOf(lamina.url))).status).toBe(404);
    expect(
      (await ana.patch(`/v1/decks/${deckId}`).set('Origin', ORIGIN).send({ visibility: 'PUBLIC' }))
        .status,
    ).toBe(200);
    expect((await bia.get(pathOf(lamina.url))).status).toBe(200);
    expect((await anonymous.get(pathOf(lamina.url))).status).toBe(404);
    const preview = await bia.get(`/v1/community/decks/${deckId}`);
    expect(preview.body.previewCards[0].questionImage.id).toBe(lamina.id);

    // --- Regras ao usar imagens ---
    const blank = await ana
      .post(`/v1/decks/${deckId}/cards`)
      .set('Origin', ORIGIN)
      .send({ question: '  ', answer: 'x' });
    expect(blank.status).toBe(400);
    expect(blank.body.error.fields).toEqual({
      question: 'Informe a pergunta ou adicione uma imagem.',
    });
    const reused = await ana
      .post(`/v1/decks/${deckId}/cards`)
      .set('Origin', ORIGIN)
      .send({ question: 'De novo?', answer: 'x', answerImageId: lamina.id });
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe('CARD_IMAGE_IN_USE');

    const biaDeck = await bia
      .post('/v1/decks')
      .set('Origin', ORIGIN)
      .send({ name: 'Da Bia', year: 1, subjectIds, cards: [{ question: 'P?', answer: 'R' }] });
    expect(biaDeck.status).toBe(201);
    const foreign = await bia
      .post(`/v1/decks/${biaDeck.body.id as string}/cards`)
      .set('Origin', ORIGIN)
      .send({ question: 'Pego a da Ana?', answer: 'x', questionImageId: lamina.id });
    expect(foreign.status).toBe(404);
    expect(foreign.body.error.code).toBe('CARD_IMAGE_NOT_FOUND');

    // Tirar a imagem de uma pergunta sem texto nao pode; com texto, pode.
    const noImage = await ana
      .patch(`/v1/cards/${card.id}`)
      .set('Origin', ORIGIN)
      .send({ questionImageId: null });
    expect(noImage.status).toBe(400);

    // Trocar a imagem da resposta: a nova entra, a pergunta sai e fica solta.
    const second = await ana
      .post('/v1/card-images')
      .set('Origin', ORIGIN)
      .attach('file', await png(400, 300), 'corte.png');
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ width: 400, height: 300 });
    const edited = await ana.patch(`/v1/cards/${card.id}`).set('Origin', ORIGIN).send({
      question: 'Qual a estrutura?',
      questionImageId: null,
      answerImageId: second.body.id,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.questionImage).toBeNull();
    expect(edited.body.answerImage.id).toBe(second.body.id);

    // --- Limpeza: so a solta ha mais de 24 h sai (registro e arquivos) ---
    const cleanup = app.get(CardImagesCleanupService);
    expect(await cleanup.run(new Date())).toBe(0);
    await cleanup.run(new Date(Date.now() + 25 * 60 * 60 * 1000));
    expect(await prisma.cardImage.findUnique({ where: { id: lamina.id } })).toBeNull();
    await expect(storage.getObject(cardImageKey(lamina.id))).rejects.toThrow();
    await expect(storage.getObject(cardImageThumbKey(lamina.id))).rejects.toThrow();
    expect(
      await prisma.cardImage.findUnique({ where: { id: second.body.id as string } }),
    ).not.toBeNull();
  });
});
