import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { MailService } from '../src/modules/mail/mail.service';
import { StorageService } from '../src/modules/storage/storage.service';
import { avatarThumbKey } from '../src/modules/users/public-owner';

const ORIGIN = 'http://localhost:3000';
const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Recurso não encontrado.' } };

// Quem baixa cada versao da foto (docs/produto.md, "Privacidade na Comunidade"): a grande
// (256 px) so a dona; a miniatura (64 px) todo mundo, porque e a que aparece na Comunidade.
describe('Fotos de perfil: quem baixa cada versao (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let storage: StorageService;

  const stamp = Date.now().toString(36);
  const emails = {
    ana: `e2e-avatar-ana-${stamp}@test.sinapse.local`,
    bia: `e2e-avatar-bia-${stamp}@test.sinapse.local`,
  };
  let ana: ReturnType<typeof request.agent>;
  let bia: ReturnType<typeof request.agent>;
  let largeKey: string;
  let thumbKey: string;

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

    ana = request.agent(app.getHttpServer());
    bia = request.agent(app.getHttpServer());
    for (const [agent, email, firstName] of [
      [ana, emails.ana, 'Ana'],
      [bia, emails.bia, 'Bia'],
    ] as const) {
      const reg = await agent
        .post('/v1/auth/register')
        .set('Origin', ORIGIN)
        .send({ firstName, lastName: 'E2E', email, password: 'senha-super-forte' });
      expect(reg.status).toBe(201);
    }

    const png = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 14, g: 92, b: 94 } },
    })
      .png()
      .toBuffer();
    const up = await ana
      .post('/v1/me/avatar')
      .set('Origin', ORIGIN)
      .attach('file', png, { filename: 'foto.png', contentType: 'image/png' });
    expect(up.status).toBe(201);

    const { avatarKey } = await prisma.user.findUniqueOrThrow({
      where: { email: emails.ana },
      select: { avatarKey: true },
    });
    largeKey = avatarKey!;
    thumbKey = avatarThumbKey(largeKey)!;
    // O /me da dona aponta para a grande, nesta mesma rota.
    expect(up.body.avatarUrl).toMatch(new RegExp(`/uploads/${largeKey}$`));
  });

  afterAll(async () => {
    if (largeKey) await storage.deleteObject(largeKey);
    if (thumbKey) await storage.deleteObject(thumbKey);
    await prisma.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
    await app.close();
  });

  const path = (key: string) => `/uploads/${key}`;

  it('a dona ve a foto grande, sem cache compartilhado', async () => {
    const res = await ana.get(path(largeKey));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('private, no-cache');
    const { width } = await sharp(res.body as Buffer).metadata();
    expect(width).toBe(256);

    // Conferindo de novo pelo ETag: 304 para a dona.
    const again = await ana.get(path(largeKey)).set('If-None-Match', res.headers['etag'] as string);
    expect(again.status).toBe(304);
  });

  it('outra pessoa logada: 404 na grande, mesmo adivinhando pela miniatura ou com o ETag', async () => {
    const guessed = path(thumbKey).replace(/-64\.webp$/, '.webp');
    expect(guessed).toBe(path(largeKey));

    const res = await bia.get(guessed);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);

    // Mesmo navegador de quem ja viu a foto (cache com o ETag): a conferencia passa pela sessao.
    const owner = await ana.get(path(largeKey));
    const conditional = await bia
      .get(path(largeKey))
      .set('If-None-Match', owner.headers['etag'] as string);
    expect(conditional.status).toBe(404);
  });

  it('sem login: 404 na grande', async () => {
    const res = await request(app.getHttpServer()).get(path(largeKey));
    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  it('sessao invalida: 404 na grande', async () => {
    const res = await request(app.getHttpServer())
      .get(path(largeKey))
      .set('Cookie', 'sn_access=nao-e-um-jwt');
    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  it('todo mundo ve a miniatura: sem login, outra pessoa e a dona', async () => {
    for (const client of [request(app.getHttpServer()), bia, ana]) {
      const res = await client.get(path(thumbKey));
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/webp');
      expect(res.headers['cache-control']).toBe('public, max-age=0');
      const { width } = await sharp(res.body as Buffer).metadata();
      expect(width).toBe(64);
    }
  });
});
