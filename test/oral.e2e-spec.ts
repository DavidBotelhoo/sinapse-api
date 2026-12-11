import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { createValidationPipe } from '../src/common/validation/validation-pipe.factory';
import { PrismaService } from '../src/prisma/prisma.service';
import { MailService } from '../src/modules/mail/mail.service';
import { ImportKind, ImportStatus } from '../src/generated/prisma/enums';
import { OralGrader } from '../src/modules/oral/core/oral-grader';
import { OralAiUnavailableError } from '../src/modules/oral/core/oral-ai.client';
import type { OralGradeInput, OralGraderTier } from '../src/modules/oral/core/oral.types';
import { GoogleTtsClient } from '../src/modules/oral/core/google-tts.client';
import { speechKey, usageMonth } from '../src/modules/oral/oral-speech.service';
import { StorageService } from '../src/modules/storage/storage.service';

const ORIGIN = 'http://localhost:3000';

// Google de mentira: devolve sempre o mesmo "MP3".
const synthesize = jest.fn(() => Promise.resolve(Buffer.from('ID3-audio-falso')));

// O corpo de uma resposta binária (MP3), inteiro.
const binary = (res: unknown, done: (err: Error | null, body: Buffer) => void) => {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
};

// Corretor de mentira: a correção inicial cobre só o primeiro ponto; a revisão cobre todos.
const grade = jest.fn((input: OralGradeInput, tier: OralGraderTier) => {
  const covered = tier === 'review' ? input.points.length : 1;
  const points = input.points.map((_, i) =>
    i < covered
      ? { status: 'covered' as const, note: null }
      : { status: 'missing' as const, note: 'Faltou.' },
  );
  return Promise.resolve({
    grading: {
      points,
      errors: [],
      feedback: 'Bem.',
      followUp: covered < input.points.length ? 'E o resto?' : null,
    },
    score: covered / input.points.length,
    model: tier === 'review' ? 'fake-review' : 'fake-grader',
  });
});

describe('Modo Oral (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const suffix = Date.now().toString(36);
  const email = `e2e-oral-${suffix}@test.sinapse.local`;
  const password = 'senha-super-forte';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ enqueuePasswordReset: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(OralGrader)
      .useValue({ grade })
      .overrideProvider(GoogleTtsClient)
      .useValue({ available: true, synthesize })
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('v1');
    app.use(cookieParser());
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user) {
      await prisma.oralSpeechUsage.deleteMany({ where: { scope: user.id } });
      await prisma.importJob.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } }); // cascata: conjuntos, sessões, respostas
    }
    await app.close();
  });

  it('arquivo → prévia → conjunto → sessão por tema → resposta → contestação', async () => {
    const agent = request.agent(app.getHttpServer());
    const reg = await agent
      .post('/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ firstName: 'Oral', lastName: 'E2E', email, password });
    expect(reg.status).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email } });

    // Arquivo já lido (o processor tem teste próprio do parser).
    const job = await prisma.importJob.create({
      data: {
        userId: me.id,
        kind: ImportKind.ORAL,
        fileKey: `imports/e2e-oral-${suffix}.pdf`,
        fileName: 'micro_final oral.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        status: ImportStatus.READY,
        pairs: [
          {
            topic: 'Nematódeos',
            question: 'Coceira anal noturna numa criança: o que você pensa?',
            answer: 'Oxiúrose. Diagnóstico pela fita adesiva.',
            points: ['Oxiúrose', 'Fita adesiva'],
            aiGenerated: false,
          },
          {
            topic: 'Nematódeos',
            question: 'Complicação do Ascaris?',
            answer: '',
            points: [],
            aiGenerated: false,
          },
          {
            topic: 'Protozoários',
            question: 'Como se transmite a giardíase?',
            answer: 'Via fecal-oral, por cistos.',
            points: ['Fecal-oral', 'Cistos'],
            aiGenerated: true,
          },
        ],
        pairsFound: 3,
        pairsMissingAnswer: 2,
      },
    });

    // A importação do Oral não aparece na rota dos flashcards.
    expect((await agent.get(`/v1/imports/${job.id}`)).status).toBe(404);

    const preview = await agent.get(`/v1/oral/imports/${job.id}`);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      status: 'READY',
      suggestedName: 'micro final oral',
      questionsFound: 3,
      needsReviewCount: 2,
      language: 'PT_BR',
    });
    expect(preview.body.questions.map((q: { needsReview: boolean }) => q.needsReview)).toEqual([
      false,
      true,
      true,
    ]);

    // Pergunta sem pontos não passa.
    const invalid = await agent
      .post('/v1/oral/sets')
      .set('Origin', ORIGIN)
      .send({ title: 'Micro', questions: [{ question: 'P?', answer: 'R', points: [] }] });
    expect(invalid.status).toBe(400);

    const created = await agent
      .post('/v1/oral/sets')
      .set('Origin', ORIGIN)
      .send({
        title: 'Microbiologia',
        importIds: [job.id],
        questions: [
          {
            topic: 'Nematódeos',
            question: 'Coceira anal noturna numa criança: o que você pensa?',
            answer: 'Oxiúrose. Diagnóstico pela fita adesiva.',
            points: ['Oxiúrose', 'Fita adesiva'],
          },
          {
            topic: 'Nematódeos',
            question: 'Complicação do Ascaris?',
            answer: 'Obstrução intestinal.',
            points: ['Obstrução intestinal'],
          },
          {
            topic: 'Protozoários',
            question: 'Como se transmite a giardíase?',
            answer: 'Via fecal-oral, por cistos.',
            points: ['Fecal-oral', 'Cistos'],
            aiGenerated: true,
          },
        ],
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      title: 'Microbiologia',
      questionCount: 3,
      answeredCount: 0,
      mastery: null,
      topics: [
        { topic: 'Nematódeos', questionCount: 2, answeredCount: 0, mastery: null },
        { topic: 'Protozoários', questionCount: 1, answeredCount: 0, mastery: null },
      ],
    });
    const setId = created.body.id as string;

    // O arquivo foi usado: não monta outro conjunto.
    const reuse = await agent
      .post('/v1/oral/sets')
      .set('Origin', ORIGIN)
      .send({
        title: 'De novo',
        importIds: [job.id],
        questions: [{ question: 'P?', answer: 'R', points: ['X'] }],
      });
    expect(reuse.status).toBe(409);

    // Tema que não existe.
    const empty = await agent
      .post('/v1/oral/sessions')
      .set('Origin', ORIGIN)
      .send({ setId, topic: 'Cestódeos' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('ORAL_NO_QUESTIONS');

    // Sessão só de Nematódeos.
    const session = await agent
      .post('/v1/oral/sessions')
      .set('Origin', ORIGIN)
      .send({ setId, topic: 'Nematódeos', size: 5 });
    expect(session.status).toBe(201);
    expect(session.body.questions).toHaveLength(2);
    expect(session.body.disputesLeftToday).toBe(5);
    expect(session.body.language).toBe('PT_BR');
    for (const q of session.body.questions as Array<{ topic: string; attempt: unknown }>) {
      expect(q.topic).toBe('Nematódeos');
      expect(q.attempt).toBeNull();
      // A sessão não entrega a resposta nem os pontos antes de responder.
      expect(q).not.toHaveProperty('answer');
    }
    const sessionId = session.body.id as string;
    const first = session.body.questions.find((q: { question: string }) =>
      q.question.startsWith('Coceira'),
    ) as { id: string };

    // Voz do professor: gera na primeira vez, guarda e reaproveita sem gastar cota.
    const line = `Pode entrar e sente-se, ${suffix}.`;
    const speak = (text: string, id = sessionId) =>
      agent
        .post(`/v1/oral/sessions/${id}/speech`)
        .set('Origin', ORIGIN)
        .set('Accept-Language', 'pt-BR')
        .buffer(true)
        .parse(binary)
        .send({ text });
    const month = usageMonth(new Date());
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const usage = () =>
      prisma.oralSpeechUsage.findUnique({ where: { scope_month: { scope: user.id, month } } });

    const voice = await speak(line);
    expect(voice.status).toBe(200);
    expect(voice.headers['content-type']).toBe('audio/mpeg');
    expect((voice.body as Buffer).toString()).toBe('ID3-audio-falso');
    expect(synthesize).toHaveBeenCalledWith({
      text: line,
      languageCode: 'pt-BR',
      voiceName: 'pt-BR-Chirp3-HD-Charon',
    });
    expect((await usage())?.chars).toBe(line.length);

    const cached = await speak(`  ${line}  `);
    expect(cached.status).toBe(200);
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect((await usage())?.chars).toBe(line.length);

    // Cota do aluno gasta: 204, e o web usa a voz do navegador.
    await prisma.oralSpeechUsage.update({
      where: { scope_month: { scope: user.id, month } },
      data: { chars: 30_000 },
    });
    const over = await speak(`Outra frase, ${suffix}.`);
    expect(over.status).toBe(204);
    expect(synthesize).toHaveBeenCalledTimes(1);

    expect((await speak('Oi', '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await speak('x'.repeat(601))).status).toBe(400);

    const storage = app.get(StorageService);
    await storage.deleteObject(speechKey('pt-BR-Chirp3-HD-Charon', line));
    await prisma.oralSpeechUsage.update({
      where: { scope_month: { scope: 'all', month } },
      data: { chars: { decrement: line.length } },
    });

    const answer = await agent
      .post(`/v1/oral/sessions/${sessionId}/answers`)
      .set('Origin', ORIGIN)
      .send({ questionId: first.id, transcript: '  É oxiúrose.  ', mode: 'VOICE' });
    expect(answer.status).toBe(201);
    expect(answer.body).toMatchObject({
      transcript: 'É oxiúrose.',
      mode: 'VOICE',
      score: 50,
      points: [
        { text: 'Oxiúrose', status: 'covered', note: null },
        { text: 'Fita adesiva', status: 'missing', note: 'Faltou.' },
      ],
      followUp: 'E o resto?',
      referenceAnswer: 'Oxiúrose. Diagnóstico pela fita adesiva.',
      reviewed: false,
      originalScore: null,
    });
    expect(grade).toHaveBeenLastCalledWith(
      expect.objectContaining({ points: ['Oxiúrose', 'Fita adesiva'], transcript: 'É oxiúrose.' }),
      'grader',
    );

    // A mesma pergunta duas vezes na sessão.
    const again = await agent
      .post(`/v1/oral/sessions/${sessionId}/answers`)
      .set('Origin', ORIGIN)
      .send({ questionId: first.id, transcript: 'De novo', mode: 'TEXT' });
    expect(again.status).toBe(409);

    // Contestação: a revisão corrige de novo e a nota dela vale.
    const disputed = await agent
      .post(`/v1/oral/attempts/${answer.body.id as string}/dispute`)
      .set('Origin', ORIGIN);
    expect(disputed.status).toBe(200);
    expect(disputed.body).toMatchObject({ score: 100, reviewed: true, originalScore: 50 });
    expect(grade).toHaveBeenLastCalledWith(expect.anything(), 'review');

    const twice = await agent
      .post(`/v1/oral/attempts/${answer.body.id as string}/dispute`)
      .set('Origin', ORIGIN);
    expect(twice.status).toBe(409);

    // IA fora do ar: 503 e a resposta não é gravada.
    const second = session.body.questions.find((q: { id: string }) => q.id !== first.id) as {
      id: string;
    };
    grade.mockRejectedValueOnce(new OralAiUnavailableError('fora do ar'));
    const down = await agent
      .post(`/v1/oral/sessions/${sessionId}/answers`)
      .set('Origin', ORIGIN)
      .send({ questionId: second.id, transcript: 'Obstrução', mode: 'TEXT' });
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('ORAL_GRADER_UNAVAILABLE');

    const last = await agent
      .post(`/v1/oral/sessions/${sessionId}/answers`)
      .set('Origin', ORIGIN)
      .send({ questionId: second.id, transcript: 'Obstrução', mode: 'TEXT' });
    expect(last.status).toBe(201);

    const done = await agent.get(`/v1/oral/sessions/${sessionId}`);
    expect(done.body.finishedAt).not.toBeNull();
    expect(done.body.disputesLeftToday).toBe(4);

    // Domínio: Nematódeos com as duas respondidas (100 e 100), Protozoários sem resposta.
    const detail = await agent.get(`/v1/oral/sets/${setId}`);
    expect(detail.body).toMatchObject({
      answeredCount: 2,
      mastery: 100,
      topics: [
        { topic: 'Nematódeos', answeredCount: 2, mastery: 100 },
        { topic: 'Protozoários', answeredCount: 0, mastery: null },
      ],
    });

    const list = await agent.get('/v1/oral/sets');
    expect(list.body).toEqual([
      expect.objectContaining({ id: setId, questionCount: 3, answeredCount: 2, mastery: 100 }),
    ]);

    // Perguntas em espanhol com o app em português: o professor comenta em espanhol. Sem o idioma
    // gravado (conjunto antigo), ele é detectado na hora.
    const spanish = await agent
      .post('/v1/oral/sets')
      .set('Origin', ORIGIN)
      .send({
        title: 'Parasitología',
        questions: [
          { question: '¿Cuál es el agente de la giardiasis?', answer: 'Giardia.', points: ['G'] },
          { question: '¿Cómo se transmite la malaria?', answer: 'Anopheles.', points: ['A'] },
        ],
      });
    expect(spanish.status).toBe(201);
    const stored = () =>
      prisma.oralSet.findUniqueOrThrow({ where: { id: spanish.body.id as string } });
    expect((await stored()).language).toBe('ES_AR');
    await prisma.oralSet.update({
      where: { id: spanish.body.id as string },
      data: { language: null },
    });
    const oral = await agent
      .post('/v1/oral/sessions')
      .set('Origin', ORIGIN)
      .send({ setId: spanish.body.id });
    expect(oral.body.language).toBe('ES_AR');
    const mixed = await agent
      .post(`/v1/oral/sessions/${oral.body.id as string}/answers`)
      .set('Origin', ORIGIN)
      .set('Accept-Language', 'pt-BR')
      .send({
        questionId: oral.body.questions[0].id,
        transcript: 'Es por el mosquito, acho que o Anopheles',
        mode: 'VOICE',
      });
    expect(mixed.status).toBe(201);
    expect(grade).toHaveBeenLastCalledWith(expect.objectContaining({ locale: 'es-AR' }), 'grader');

    // A escolha da pessoa na prévia vale mais que a detecção.
    const chosen = await agent
      .post('/v1/oral/sets')
      .set('Origin', ORIGIN)
      .send({
        title: 'Escolhido',
        language: 'EN',
        questions: [{ question: 'O que é DNA?', answer: 'R', points: ['X'] }],
      });
    const chosenSet = await prisma.oralSet.findUniqueOrThrow({
      where: { id: chosen.body.id as string },
    });
    expect(chosenSet.language).toBe('EN');

    const removed = await agent.delete(`/v1/oral/sets/${setId}`).set('Origin', ORIGIN);
    expect(removed.status).toBe(204);
    expect((await agent.get(`/v1/oral/sets/${setId}`)).status).toBe(404);
  });
});
