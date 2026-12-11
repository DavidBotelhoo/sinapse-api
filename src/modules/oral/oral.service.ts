import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { type AppLocale, userLocale } from '../../common/i18n/locale';
import { startOfTodayUtc } from '../../common/time/user-day';
import type { Env } from '../../config/env';
import { ImportKind, ImportStatus, type OralLanguage } from '../../generated/prisma/enums';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportsService, suggestName } from '../imports/imports.service';
import type { ImportCreatedDto } from '../imports/dto/import.dto';
import { OralAiUnavailableError } from './core/oral-ai.client';
import { OralGrader } from './core/oral-grader';
import { needsReview } from './core/oral-import-extractor';
import { detectOralLanguage, oralLocale } from './core/oral-language';
import type { OralGrading, OralImportItem, OralPointStatus } from './core/oral.types';
import {
  computeMastery,
  DEFAULT_SESSION_SIZE,
  effectiveScore,
  pickOralQuestions,
} from './oral-rules';
import type {
  CreateOralSetDto,
  OralAttemptDto,
  OralImportDetailDto,
  OralImportQuestionDto,
  OralSessionDto,
  OralSetDetailDto,
  OralSetSummaryDto,
  StartOralSessionDto,
  SubmitOralAnswerDto,
} from './dto/oral.dto';

const STATUS_PROGRESS: Record<ImportStatus, number> = {
  PENDING: 0,
  PROCESSING: 25,
  READY: 100,
  FAILED: 0,
  CONSUMED: 100,
};

/** Perguntas lidas para detectar o idioma de um conjunto. */
const LANGUAGE_SAMPLE = 50;

const notFound = (code: string, message: string): AppException =>
  new AppException({ code, message, status: HttpStatus.NOT_FOUND });

const setNotFound = (): AppException =>
  notFound(ErrorCode.ORAL_SET_NOT_FOUND, 'Conjunto de perguntas não encontrado.');

const graderUnavailable = (): AppException =>
  new AppException({
    code: ErrorCode.ORAL_GRADER_UNAVAILABLE,
    message: 'Não conseguimos corrigir agora. Tente de novo em instantes.',
    status: HttpStatus.SERVICE_UNAVAILABLE,
  });

const ATTEMPT_SELECT = {
  id: true,
  questionId: true,
  mode: true,
  transcript: true,
  score: true,
  grading: true,
  reviewScore: true,
  review: true,
  disputedAt: true,
  createdAt: true,
  question: { select: { answer: true, points: true } },
} as const;

type AttemptRow = Prisma.OralAttemptGetPayload<{ select: typeof ATTEMPT_SELECT }>;

@Injectable()
export class OralService {
  private readonly logger = new Logger(OralService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly imports: ImportsService,
    private readonly grader: OralGrader,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // -------------------------------------------------------------------------
  // Importação
  // -------------------------------------------------------------------------

  createImport(userId: string, file: Express.Multer.File | undefined): Promise<ImportCreatedDto> {
    return this.imports.create(userId, file, ImportKind.ORAL);
  }

  async getImport(userId: string, importId: string): Promise<OralImportDetailDto> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: importId, userId, kind: ImportKind.ORAL },
    });
    if (!job) throw notFound(ErrorCode.IMPORT_NOT_FOUND, 'Importação não encontrada.');
    const questions = importItemsFromJson(job.pairs).map((item): OralImportQuestionDto => ({
      ...item,
      needsReview: needsReview(item),
    }));
    return {
      id: job.id,
      status: job.status,
      progress: STATUS_PROGRESS[job.status] ?? 0,
      suggestedName: suggestName(job.fileName),
      questionsFound: job.pairsFound,
      needsReviewCount: job.pairsMissingAnswer,
      questions,
      language: detectOralLanguage(questions.map((q) => q.question)),
      error: job.error,
    };
  }

  // -------------------------------------------------------------------------
  // Conjuntos
  // -------------------------------------------------------------------------

  // O conjunto nasce com as perguntas como ficaram na prévia (editadas ou não). Os arquivos
  // usados viram CONSUMED na mesma transação, como na criação de deck.
  async createSet(userId: string, dto: CreateOralSetDto): Promise<OralSetDetailDto> {
    const importIds = [...new Set(dto.importIds ?? [])];
    for (const importId of importIds) {
      const job = await this.prisma.importJob.findFirst({
        where: { id: importId, userId, kind: ImportKind.ORAL },
        select: { status: true },
      });
      if (!job) throw notFound(ErrorCode.IMPORT_NOT_FOUND, 'Importação não encontrada.');
      if (job.status === ImportStatus.CONSUMED) throw importAlreadyUsed();
      if (job.status !== ImportStatus.READY) {
        throw new AppException({
          code: ErrorCode.IMPORT_NOT_READY,
          message: 'A importação ainda não está pronta.',
          status: HttpStatus.BAD_REQUEST,
        });
      }
    }

    const set = await this.prisma.$transaction(async (tx) => {
      for (const importId of importIds) {
        const consumed = await tx.importJob.updateMany({
          where: { id: importId, status: ImportStatus.READY },
          data: { status: ImportStatus.CONSUMED },
        });
        if (consumed.count === 0) throw importAlreadyUsed();
      }
      return tx.oralSet.create({
        data: {
          userId,
          title: dto.title,
          language: dto.language ?? detectOralLanguage(dto.questions.map((q) => q.question)),
          questions: {
            create: dto.questions.map((q, index) => ({
              position: index + 1,
              topic: q.topic ?? null,
              question: q.question,
              answer: q.answer,
              points: q.points,
              aiGenerated: q.aiGenerated ?? false,
            })),
          },
        },
        select: { id: true },
      });
    });
    return this.getSet(userId, set.id);
  }

  async listSets(userId: string): Promise<OralSetSummaryDto[]> {
    const sets = await this.prisma.oralSet.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        createdAt: true,
        questions: { select: { id: true, topic: true } },
      },
    });
    const scores = await this.lastScores(
      userId,
      sets.flatMap((s) => s.questions.map((q) => q.id)),
    );
    return sets.map((s) => {
      const m = computeMastery(s.questions, scores);
      return {
        id: s.id,
        title: s.title,
        createdAt: s.createdAt,
        questionCount: m.questionCount,
        answeredCount: m.answeredCount,
        mastery: m.mastery,
      };
    });
  }

  async getSet(userId: string, setId: string): Promise<OralSetDetailDto> {
    const set = await this.prisma.oralSet.findFirst({
      where: { id: setId, userId },
      select: {
        id: true,
        title: true,
        createdAt: true,
        questions: { select: { id: true, topic: true }, orderBy: { position: 'asc' } },
      },
    });
    if (!set) throw setNotFound();
    const scores = await this.lastScores(
      userId,
      set.questions.map((q) => q.id),
    );
    const m = computeMastery(set.questions, scores);
    return {
      id: set.id,
      title: set.title,
      createdAt: set.createdAt,
      questionCount: m.questionCount,
      answeredCount: m.answeredCount,
      mastery: m.mastery,
      topics: m.topics,
    };
  }

  async deleteSet(userId: string, setId: string): Promise<void> {
    const deleted = await this.prisma.oralSet.deleteMany({ where: { id: setId, userId } });
    if (deleted.count === 0) throw setNotFound();
  }

  // -------------------------------------------------------------------------
  // Sessões
  // -------------------------------------------------------------------------

  async startSession(userId: string, dto: StartOralSessionDto): Promise<OralSessionDto> {
    const set = await this.prisma.oralSet.findFirst({
      where: { id: dto.setId, userId },
      select: { id: true },
    });
    if (!set) throw setNotFound();

    const topic = dto.topic ?? null;
    const candidates = await this.prisma.oralQuestion.findMany({
      where: { setId: set.id, ...(topic !== null ? { topic } : {}) },
      select: { id: true },
    });
    if (candidates.length === 0) {
      throw new AppException({
        code: ErrorCode.ORAL_NO_QUESTIONS,
        message: 'Esse tema não tem perguntas.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    const scores = await this.lastScores(
      userId,
      candidates.map((c) => c.id),
    );
    const questionIds = pickOralQuestions(candidates, scores, dto.size ?? DEFAULT_SESSION_SIZE);

    const session = await this.prisma.oralSession.create({
      data: { userId, setId: set.id, topic, questionIds },
      select: { id: true },
    });
    return this.getSession(userId, session.id);
  }

  async getSession(userId: string, sessionId: string): Promise<OralSessionDto> {
    const session = await this.prisma.oralSession.findFirst({
      where: { id: sessionId, userId },
      select: {
        id: true,
        setId: true,
        topic: true,
        questionIds: true,
        finishedAt: true,
        set: { select: { title: true } },
        attempts: { select: ATTEMPT_SELECT },
      },
    });
    if (!session) {
      throw notFound(ErrorCode.ORAL_SESSION_NOT_FOUND, 'Sessão de oral não encontrada.');
    }
    const questions = await this.prisma.oralQuestion.findMany({
      where: { id: { in: session.questionIds } },
      select: { id: true, topic: true, question: true },
    });
    const byId = new Map(questions.map((q) => [q.id, q]));
    const attempts = new Map(session.attempts.map((a) => [a.questionId, a]));

    return {
      id: session.id,
      setId: session.setId,
      setTitle: session.set.title,
      language: await this.setLanguage(session.setId),
      topic: session.topic,
      finishedAt: session.finishedAt,
      disputesLeftToday: await this.disputesLeftToday(userId),
      // Pergunta apagada do conjunto (não há edição ainda) some da sessão.
      questions: session.questionIds.flatMap((id) => {
        const q = byId.get(id);
        if (!q) return [];
        const attempt = attempts.get(id);
        return [{ ...q, attempt: attempt ? toAttemptDto(attempt) : null }];
      }),
    };
  }

  // -------------------------------------------------------------------------
  // Respostas e contestação
  // -------------------------------------------------------------------------

  async submitAnswer(
    userId: string,
    sessionId: string,
    dto: SubmitOralAnswerDto,
    acceptLanguage: string | undefined,
  ): Promise<OralAttemptDto> {
    const session = await this.prisma.oralSession.findFirst({
      where: { id: sessionId, userId },
      select: { id: true, setId: true, questionIds: true, finishedAt: true },
    });
    if (!session) {
      throw notFound(ErrorCode.ORAL_SESSION_NOT_FOUND, 'Sessão de oral não encontrada.');
    }
    if (!session.questionIds.includes(dto.questionId)) {
      throw new AppException({
        code: ErrorCode.ORAL_QUESTION_NOT_IN_SESSION,
        message: 'Essa pergunta não é desta sessão.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    const already = await this.prisma.oralAttempt.findUnique({
      where: { sessionId_questionId: { sessionId, questionId: dto.questionId } },
      select: { id: true },
    });
    if (already) throw alreadyAnswered();

    const question = await this.prisma.oralQuestion.findUnique({
      where: { id: dto.questionId },
      select: { question: true, answer: true, points: true },
    });
    if (!question) {
      throw notFound(ErrorCode.ORAL_SESSION_NOT_FOUND, 'Sessão de oral não encontrada.');
    }

    const result = await this.gradeOrUnavailable(
      {
        locale: await this.gradingLocale(userId, session.setId, acceptLanguage),
        question: question.question,
        answer: question.answer,
        points: pointsFromJson(question.points),
        transcript: dto.transcript,
      },
      'grader',
    );

    let attempt: AttemptRow;
    try {
      attempt = await this.prisma.oralAttempt.create({
        data: {
          userId,
          sessionId,
          questionId: dto.questionId,
          mode: dto.mode,
          transcript: dto.transcript,
          score: result.score,
          grading: result.grading,
          model: result.model,
        },
        select: ATTEMPT_SELECT,
      });
    } catch (err) {
      // Dois envios ao mesmo tempo: o segundo bate no @@unique.
      if (isUniqueViolation(err)) throw alreadyAnswered();
      throw err;
    }

    const answered = await this.prisma.oralAttempt.count({ where: { sessionId } });
    if (answered >= session.questionIds.length && !session.finishedAt) {
      await this.prisma.oralSession.update({
        where: { id: sessionId },
        data: { finishedAt: new Date() },
      });
    }
    return toAttemptDto(attempt);
  }

  // "Discordo da correção": o modelo de revisão corrige de novo, do zero (sem ver a primeira
  // nota), e a nota dele passa a valer. Uma vez por resposta, com limite por dia.
  async dispute(
    userId: string,
    attemptId: string,
    acceptLanguage: string | undefined,
  ): Promise<OralAttemptDto> {
    const attempt = await this.prisma.oralAttempt.findFirst({
      where: { id: attemptId, userId },
      select: {
        id: true,
        transcript: true,
        disputedAt: true,
        session: { select: { setId: true } },
        question: { select: { question: true, answer: true, points: true } },
      },
    });
    if (!attempt) {
      throw notFound(ErrorCode.ORAL_ATTEMPT_NOT_FOUND, 'Resposta não encontrada.');
    }
    if (attempt.disputedAt) {
      throw new AppException({
        code: ErrorCode.ORAL_ALREADY_DISPUTED,
        message: 'Essa correção já foi revisada.',
        status: HttpStatus.CONFLICT,
      });
    }
    if ((await this.disputesLeftToday(userId)) <= 0) {
      throw new AppException({
        code: ErrorCode.ORAL_DISPUTE_LIMIT,
        message: 'Você já usou as revisões de hoje. Amanhã tem mais.',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    }

    // Marca antes de corrigir: dois cliques não viram duas revisões (nem passam do limite).
    const claimed = await this.prisma.oralAttempt.updateMany({
      where: { id: attempt.id, disputedAt: null },
      data: { disputedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new AppException({
        code: ErrorCode.ORAL_ALREADY_DISPUTED,
        message: 'Essa correção já foi revisada.',
        status: HttpStatus.CONFLICT,
      });
    }

    let result;
    try {
      result = await this.gradeOrUnavailable(
        {
          locale: await this.gradingLocale(userId, attempt.session.setId, acceptLanguage),
          question: attempt.question.question,
          answer: attempt.question.answer,
          points: pointsFromJson(attempt.question.points),
          transcript: attempt.transcript,
        },
        'review',
      );
    } catch (err) {
      // A revisão não aconteceu: devolve a contestação para o aluno tentar de novo.
      await this.prisma.oralAttempt.update({
        where: { id: attempt.id },
        data: { disputedAt: null },
      });
      throw err;
    }

    const updated = await this.prisma.oralAttempt.update({
      where: { id: attempt.id },
      data: { reviewScore: result.score, review: result.grading, reviewModel: result.model },
      select: ATTEMPT_SELECT,
    });
    return toAttemptDto(updated);
  }

  // -------------------------------------------------------------------------
  // Apoio
  // -------------------------------------------------------------------------

  /** Nota (0..1) da última tentativa de cada pergunta respondida. */
  private async lastScores(userId: string, questionIds: string[]): Promise<Map<string, number>> {
    if (questionIds.length === 0) return new Map();
    const rows = await this.prisma.oralAttempt.findMany({
      where: { userId, questionId: { in: questionIds } },
      orderBy: { createdAt: 'desc' },
      distinct: ['questionId'],
      select: { questionId: true, score: true, reviewScore: true },
    });
    return new Map(rows.map((r) => [r.questionId, effectiveScore(r)]));
  }

  private async disputesLeftToday(userId: string): Promise<number> {
    const limit = this.config.get('ORAL_DISPUTES_PER_DAY', { infer: true });
    if (limit <= 0) return 0;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    });
    const used = await this.prisma.oralAttempt.count({
      where: {
        userId,
        disputedAt: { gte: startOfTodayUtc(user?.timezone ?? 'America/Sao_Paulo') },
      },
    });
    return Math.max(0, limit - used);
  }

  /** O idioma das perguntas. Sem o gravado (conjunto de antes da coluna), detecta na hora. */
  private async setLanguage(setId: string): Promise<OralLanguage | null> {
    const set = await this.prisma.oralSet.findUnique({
      where: { id: setId },
      select: { language: true },
    });
    if (set?.language) return set.language;
    const sample = await this.prisma.oralQuestion.findMany({
      where: { setId },
      orderBy: { position: 'asc' },
      take: LANGUAGE_SAMPLE,
      select: { question: true },
    });
    return detectOralLanguage(sample.map((q) => q.question));
  }

  // O professor comenta no idioma da pergunta; sem saber qual é, no do app.
  private async gradingLocale(
    userId: string,
    setId: string,
    acceptLanguage: string | undefined,
  ): Promise<AppLocale> {
    const language = await this.setLanguage(setId);
    if (language) return oralLocale(language);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { language: true },
    });
    return userLocale(user?.language ?? 'SYSTEM', acceptLanguage);
  }

  private async gradeOrUnavailable(
    input: Parameters<OralGrader['grade']>[0],
    tier: Parameters<OralGrader['grade']>[1],
  ) {
    try {
      return await this.grader.grade(input, tier);
    } catch (err) {
      if (err instanceof OralAiUnavailableError) {
        this.logger.error({ err, tier }, 'Correção do Oral indisponível.');
        throw graderUnavailable();
      }
      throw err;
    }
  }
}

// ---------------------------------------------------------------------------

function importAlreadyUsed(): AppException {
  return new AppException({
    code: ErrorCode.IMPORT_ALREADY_USED,
    message: 'Esse arquivo já foi usado.',
    status: HttpStatus.CONFLICT,
  });
}

function alreadyAnswered(): AppException {
  return new AppException({
    code: ErrorCode.ORAL_ALREADY_ANSWERED,
    message: 'Você já respondeu essa pergunta nesta sessão.',
    status: HttpStatus.CONFLICT,
  });
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

const toPercent = (score: number): number => Math.round(score * 100);

function pointsFromJson(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
}

const STATUSES: ReadonlySet<string> = new Set(['covered', 'partial', 'missing']);

function gradingFromJson(raw: unknown): OralGrading {
  const obj = (raw ?? {}) as Partial<Record<keyof OralGrading, unknown>>;
  const points = Array.isArray(obj.points) ? obj.points : [];
  return {
    points: points.map((p) => {
      const item = (p ?? {}) as { status?: unknown; note?: unknown };
      const status =
        typeof item.status === 'string' && STATUSES.has(item.status)
          ? (item.status as OralPointStatus)
          : 'missing';
      return { status, note: typeof item.note === 'string' ? item.note : null };
    }),
    errors: Array.isArray(obj.errors)
      ? obj.errors.filter((e): e is string => typeof e === 'string')
      : [],
    feedback: typeof obj.feedback === 'string' ? obj.feedback : '',
    followUp: typeof obj.followUp === 'string' ? obj.followUp : null,
  };
}

function toAttemptDto(a: AttemptRow): OralAttemptDto {
  const reviewed = a.review !== null && a.reviewScore !== null;
  const grading = gradingFromJson(reviewed ? a.review : a.grading);
  const texts = pointsFromJson(a.question.points);
  return {
    id: a.id,
    questionId: a.questionId,
    mode: a.mode,
    transcript: a.transcript,
    score: toPercent(effectiveScore(a)),
    points: texts.map((text, i) => ({
      text,
      status: grading.points[i]?.status ?? 'missing',
      note: grading.points[i]?.note ?? null,
    })),
    errors: grading.errors,
    feedback: grading.feedback,
    followUp: grading.followUp,
    referenceAnswer: a.question.answer,
    reviewed,
    originalScore: reviewed ? toPercent(a.score) : null,
    createdAt: a.createdAt,
  };
}

function importItemsFromJson(raw: unknown): OralImportItem[] {
  if (!Array.isArray(raw)) return [];
  const out: OralImportItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.question !== 'string' || o.question.length === 0) continue;
    out.push({
      topic: typeof o.topic === 'string' ? o.topic : null,
      question: o.question,
      answer: typeof o.answer === 'string' ? o.answer : '',
      points: pointsFromJson(o.points),
      aiGenerated: o.aiGenerated === true,
    });
  }
  return out;
}
