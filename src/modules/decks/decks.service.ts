import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { PrismaService } from '../../prisma/prisma.service';
import { decodeDateCursor, encodeCursor, invalidCursorError } from '../../common/pagination/cursor';
import { loadUserTimezone } from '../../common/time/user-timezone';
import type { Prisma } from '../../generated/prisma/client';
import { ImportKind, ImportStatus } from '../../generated/prisma/enums';
import { resolveUserCourseId } from '../catalog/user-course';
import { StorageService } from '../storage/storage.service';
import { CardImagesService } from '../card-images/card-images.service';
import { questionRequired } from './cards.service';
import { PUBLIC_OWNER_SELECT, toPublicOwner } from '../users/public-owner';
import { CardStatusService } from './card-status.service';
import { accessibleDeckWhere } from './deck-access';
import { DeckScope, type ListDecksQueryDto } from './dto/list-decks.query.dto';
import type { CreateDeckDto } from './dto/create-deck.dto';
import type { UpdateDeckDto } from './dto/update-deck.dto';
import type {
  DeckDetailDto,
  DeckListCountsDto,
  DeckListItemDto,
  DeckListResponseDto,
  DeckOwnerDto,
  MyStatsDto,
} from './dto/common.dto';

interface DeckWithRelations {
  id: string;
  name: string;
  year: number;
  cardCount: number;
  saveCount: number;
  visibility: 'PRIVATE' | 'PUBLIC';
  ownerId: string;
  contentUpdatedAt: Date;
  createdAt: Date;
  subjects: Array<{ subject: { id: string; slug: string; name: string } }>;
  owner: { firstName: string; avatarKey: string | null };
}

const DECK_SELECT = {
  id: true,
  name: true,
  year: true,
  cardCount: true,
  saveCount: true,
  visibility: true,
  ownerId: true,
  contentUpdatedAt: true,
  createdAt: true,
  subjects: {
    select: { subject: { select: { id: true, slug: true, name: true } } },
  },
  owner: { select: PUBLIC_OWNER_SELECT },
} as const;

const importAlreadyUsed = (): AppException =>
  new AppException({
    code: ErrorCode.IMPORT_ALREADY_USED,
    message: 'Esse arquivo já virou cards. Envie de novo para importar outra vez.',
    status: HttpStatus.CONFLICT,
  });

const noCards = (): AppException =>
  new AppException({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Dados inválidos.',
    status: HttpStatus.BAD_REQUEST,
    fields: { cards: 'Adicione ao menos um card.' },
  });

const deckNotFound = (): AppException =>
  new AppException({
    code: ErrorCode.DECK_NOT_FOUND,
    message: 'Deck não encontrado.',
    status: HttpStatus.NOT_FOUND,
  });

interface ImportPair {
  question: string;
  answer: string | null;
  questionImageId?: string | null;
  answerImageId?: string | null;
}

@Injectable()
export class DecksService {
  private readonly logger = new Logger(DecksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cardStatus: CardStatusService,
    private readonly storage: StorageService,
    private readonly images: CardImagesService,
  ) {}

  async list(
    userId: string,
    timezone: string,
    query: ListDecksQueryDto,
  ): Promise<DeckListResponseDto> {
    const baseFilters = this.commonFilters(query);
    const scopedWhere = this.buildWhere(userId, query.scope, baseFilters);

    const cursor = query.cursor ? decodeDateCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw invalidCursorError();
    const cursorWhere = cursor
      ? {
          OR: [
            { createdAt: { lt: cursor.date } },
            { createdAt: cursor.date, id: { lt: cursor.id } },
          ],
        }
      : {};

    const take = query.limit + 1;
    const decks = await this.prisma.deck.findMany({
      where: { AND: [scopedWhere, cursorWhere] },
      select: DECK_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });

    const hasMore = decks.length > query.limit;
    const page = hasMore ? decks.slice(0, query.limit) : decks;
    const nextCursor =
      hasMore && page.length > 0
        ? encodeCursor({
            id: page[page.length - 1]!.id,
            k: page[page.length - 1]!.createdAt.toISOString(),
          })
        : null;

    const counts = await this.computeCounts(userId, baseFilters);

    const deckIds = page.map((d) => d.id);
    const [stats, favs, lastStudied] = await Promise.all([
      this.cardStatus.deckStatsFor(userId, deckIds, timezone),
      this.prisma.deckFavorite.findMany({
        where: { userId, deckId: { in: deckIds } },
        select: { deckId: true },
      }),
      this.lastStudiedFor(userId, deckIds),
    ]);
    const favSet = new Set(favs.map((f) => f.deckId));

    const items = page.map((d) => this.toListItem(d, userId, favSet, stats, lastStudied));

    return { items, nextCursor, counts };
  }

  async recent(userId: string, timezone: string, limit: number): Promise<DeckListItemDto[]> {
    // So decks que o usuario ainda tem: um deck tirado dos salvos sai dos recentes.
    const groups = await this.prisma.reviewLog.groupBy({
      by: ['deckId'],
      where: { userId, deck: accessibleDeckWhere(userId) },
      _max: { reviewedAt: true },
      orderBy: { _max: { reviewedAt: 'desc' } },
      take: limit,
    });
    const ids = groups.map((g) => g.deckId);
    if (ids.length === 0) return [];
    const lastStudied = new Map<string, Date>();
    for (const g of groups) {
      if (g._max.reviewedAt) lastStudied.set(g.deckId, g._max.reviewedAt);
    }

    const decks = await this.prisma.deck.findMany({
      where: { id: { in: ids } },
      select: DECK_SELECT,
    });
    const byId = new Map(decks.map((d) => [d.id, d]));
    const ordered = ids.map((id) => byId.get(id)).filter((d): d is DeckWithRelations => !!d);

    const [stats, favs] = await Promise.all([
      this.cardStatus.deckStatsFor(userId, ids, timezone),
      this.prisma.deckFavorite.findMany({
        where: { userId, deckId: { in: ids } },
        select: { deckId: true },
      }),
    ]);
    const favSet = new Set(favs.map((f) => f.deckId));

    return ordered.map((d) => this.toListItem(d, userId, favSet, stats, lastStudied));
  }

  // Ultima avaliacao do usuario em cada deck ("ha 2 horas").
  private async lastStudiedFor(userId: string, deckIds: string[]): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    if (deckIds.length === 0) return out;
    const groups = await this.prisma.reviewLog.groupBy({
      by: ['deckId'],
      where: { userId, deckId: { in: deckIds } },
      _max: { reviewedAt: true },
    });
    for (const g of groups) {
      if (g._max.reviewedAt) out.set(g.deckId, g._max.reviewedAt);
    }
    return out;
  }

  // O deck nasce com os cards montados na tela (escritos a mao, vindos de arquivos e editados),
  // na ordem em que vieram. Os arquivos usados viram CONSUMED na mesma transacao. Sem `cards`
  // (cliente antigo), os cards sao os pares dos arquivos como foram lidos.
  async create(userId: string, dto: CreateDeckDto): Promise<DeckDetailDto> {
    const importIds = [
      ...new Set([...(dto.importIds ?? []), ...(dto.importId ? [dto.importId] : [])]),
    ];
    if (!dto.cards && importIds.length === 0) throw noCards();

    const importJobs: Array<{ id: string; fileKey: string; pairs: unknown }> = [];
    for (const importId of importIds) {
      importJobs.push(await this.loadReadyImport(userId, importId));
    }

    await this.assertCourseSubjects(userId, dto.subjectIds);
    const pairs: ImportPair[] =
      dto.cards ?? importJobs.flatMap((job) => this.pairsFromImport(job.pairs));
    // Pergunta so com imagem vale; sem texto nem imagem, nao.
    const blank = pairs.findIndex((p) => !p.question && !p.questionImageId);
    if (blank >= 0) throw questionRequired(`cards.${blank}.question`);
    await this.images.assertAttachable(
      userId,
      pairs.flatMap((p) => [p.questionImageId, p.answerImageId]),
    );

    const courseId = await this.resolveCourseId(userId);
    const now = new Date();

    const deck = await this.prisma.$transaction(async (tx) => {
      for (const job of importJobs) {
        await this.consumeImport(tx, job.id);
      }
      const created = await tx.deck.create({
        data: {
          ownerId: userId,
          courseId,
          year: dto.year,
          name: dto.name,
          visibility: dto.visibility,
          cardCount: pairs.length,
          contentUpdatedAt: now,
          subjects: {
            create: dto.subjectIds.map((subjectId) => ({ subjectId })),
          },
          cards: {
            create: pairs.map((p, index) => ({
              question: p.question,
              answer: p.answer ?? '',
              position: index + 1,
              questionImageId: p.questionImageId ?? null,
              answerImageId: p.answerImageId ?? null,
            })),
          },
        },
        select: DECK_SELECT,
      });
      return created;
    });

    await Promise.all(importJobs.map((job) => this.discardImportFile(job.fileKey)));
    const timezone = await loadUserTimezone(this.prisma, userId);
    return this.detailFor(userId, timezone, deck);
  }

  async findDetail(userId: string, timezone: string, deckId: string): Promise<DeckDetailDto> {
    const deck = await this.loadVisibleDeck(userId, deckId);
    return this.detailFor(userId, timezone, deck);
  }

  async update(userId: string, deckId: string, dto: UpdateDeckDto): Promise<DeckDetailDto> {
    const deck = await this.loadOwnedDeck(userId, deckId);
    if (dto.subjectIds) {
      await this.assertCourseSubjects(userId, dto.subjectIds);
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.subjectIds) {
        await tx.deckSubject.deleteMany({ where: { deckId } });
        await tx.deckSubject.createMany({
          data: dto.subjectIds.map((subjectId) => ({ deckId, subjectId })),
        });
      }
      const data: Record<string, unknown> = { contentUpdatedAt: now };
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.year !== undefined) data.year = dto.year;
      if (dto.visibility !== undefined) data.visibility = dto.visibility;
      return tx.deck.update({ where: { id: deck.id }, data, select: DECK_SELECT });
    });

    const timezone = await loadUserTimezone(this.prisma, userId);
    return this.detailFor(userId, timezone, updated);
  }

  async delete(userId: string, deckId: string): Promise<void> {
    const deck = await this.loadOwnedDeck(userId, deckId);
    await this.prisma.deck.update({
      where: { id: deck.id },
      data: { deletedAt: new Date() },
    });
  }

  async appendImport(userId: string, deckId: string, importId: string): Promise<DeckDetailDto> {
    const deck = await this.loadOwnedDeck(userId, deckId);
    const importJob = await this.loadReadyImport(userId, importId);

    const pairs = this.pairsFromImport(importJob.pairs);
    if (pairs.length === 0) {
      throw new AppException({
        code: ErrorCode.BAD_REQUEST,
        message: 'Nenhum par para importar.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.consumeImport(tx, importJob.id);
      const last = await tx.card.findFirst({
        where: { deckId: deck.id, deletedAt: null },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      const basePos = last?.position ?? 0;

      await tx.card.createMany({
        data: pairs.map((p, index) => ({
          deckId: deck.id,
          question: p.question,
          answer: p.answer ?? '',
          position: basePos + index + 1,
        })),
      });

      return tx.deck.update({
        where: { id: deck.id },
        data: {
          cardCount: { increment: pairs.length },
          contentUpdatedAt: now,
        },
        select: DECK_SELECT,
      });
    });

    await this.discardImportFile(importJob.fileKey);
    const timezone = await loadUserTimezone(this.prisma, userId);
    return this.detailFor(userId, timezone, updated);
  }

  async addFavorite(userId: string, deckId: string): Promise<void> {
    await this.loadVisibleDeck(userId, deckId);
    await this.prisma.deckFavorite.upsert({
      where: { userId_deckId: { userId, deckId } },
      create: { userId, deckId },
      update: {},
    });
  }

  async removeFavorite(userId: string, deckId: string): Promise<void> {
    await this.prisma.deckFavorite.deleteMany({ where: { userId, deckId } });
  }

  async save(userId: string, deckId: string): Promise<void> {
    const deck = await this.prisma.deck.findFirst({
      where: {
        id: deckId,
        deletedAt: null,
        hiddenAt: null,
        visibility: 'PUBLIC',
        ownerId: { not: userId },
      },
    });
    if (!deck) throw deckNotFound();
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.deckSave.createMany({
        data: [{ userId, deckId }],
        skipDuplicates: true,
      });
      if (result.count > 0) {
        await tx.deck.update({ where: { id: deckId }, data: { saveCount: { increment: 1 } } });
      }
    });
  }

  async unsave(userId: string, deckId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.deckSave.deleteMany({ where: { userId, deckId } });
      if (deleted.count > 0) {
        await tx.deck.update({ where: { id: deckId }, data: { saveCount: { decrement: 1 } } });
      }
    });
  }

  // ----------------- helpers compartilhados -----------------

  private commonFilters(query: ListDecksQueryDto): Record<string, unknown> {
    const where: Record<string, unknown> = {};
    if (query.year && query.year.length > 0) where.year = { in: query.year };
    if (query.subjectIds && query.subjectIds.length > 0) {
      where.subjects = { some: { subjectId: { in: query.subjectIds } } };
    }
    if (query.q && query.q.length > 0) {
      where.name = { contains: query.q, mode: 'insensitive' };
    }
    return where;
  }

  private buildWhere(
    userId: string,
    scope: DeckScope,
    baseFilters: Record<string, unknown>,
  ): Record<string, unknown> {
    const base = { deletedAt: null, ...baseFilters };
    switch (scope) {
      case DeckScope.MINE:
        return { ...base, ownerId: userId };
      case DeckScope.COMMUNITY:
        // Salvos da Comunidade, inclusive os que a moderacao ocultou depois.
        return {
          ...base,
          ownerId: { not: userId },
          saves: { some: { userId } },
        };
      case DeckScope.FAVORITES:
        return {
          ...base,
          ...accessibleDeckWhere(userId),
          favorites: { some: { userId } },
        };
      case DeckScope.ALL:
      default:
        return { ...base, ...accessibleDeckWhere(userId) };
    }
  }

  private async computeCounts(
    userId: string,
    baseFilters: Record<string, unknown>,
  ): Promise<DeckListCountsDto> {
    const [all, mine, community, favorites] = await Promise.all([
      this.prisma.deck.count({ where: this.buildWhere(userId, DeckScope.ALL, baseFilters) }),
      this.prisma.deck.count({ where: this.buildWhere(userId, DeckScope.MINE, baseFilters) }),
      this.prisma.deck.count({ where: this.buildWhere(userId, DeckScope.COMMUNITY, baseFilters) }),
      this.prisma.deck.count({ where: this.buildWhere(userId, DeckScope.FAVORITES, baseFilters) }),
    ]);
    return { all, mine, community, favorites };
  }

  private async loadVisibleDeck(userId: string, deckId: string): Promise<DeckWithRelations> {
    const deck = await this.prisma.deck.findFirst({
      where: { id: deckId, ...accessibleDeckWhere(userId) },
      select: DECK_SELECT,
    });
    if (!deck) throw deckNotFound();
    return deck;
  }

  private async loadOwnedDeck(userId: string, deckId: string): Promise<DeckWithRelations> {
    const deck = await this.prisma.deck.findFirst({
      where: { id: deckId, ownerId: userId, deletedAt: null },
      select: DECK_SELECT,
    });
    if (!deck) throw deckNotFound();
    return deck;
  }

  private async assertCourseSubjects(userId: string, subjectIds: string[]): Promise<void> {
    const courseId = await this.resolveCourseId(userId);
    const count = await this.prisma.subject.count({
      where: { id: { in: subjectIds }, courseId },
    });
    if (count !== subjectIds.length) {
      throw new AppException({
        code: ErrorCode.BAD_REQUEST,
        message: 'Matéria inválida para o curso.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }

  private resolveCourseId(userId: string): Promise<string> {
    return resolveUserCourseId(this.prisma, userId);
  }

  // Importacao do usuario pronta para virar cards.
  private async loadReadyImport(
    userId: string,
    importId: string,
  ): Promise<{ id: string; fileKey: string; pairs: unknown }> {
    const job = await this.prisma.importJob.findFirst({
      where: { id: importId, userId, kind: ImportKind.FLASHCARDS },
      select: { id: true, fileKey: true, pairs: true, status: true },
    });
    if (!job) {
      throw new AppException({
        code: ErrorCode.IMPORT_NOT_FOUND,
        message: 'Importação não encontrada.',
        status: HttpStatus.NOT_FOUND,
      });
    }
    if (job.status === ImportStatus.CONSUMED) throw importAlreadyUsed();
    if (job.status !== ImportStatus.READY) {
      throw new AppException({
        code: ErrorCode.IMPORT_NOT_READY,
        message: 'A importação ainda não está pronta.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    return job;
  }

  // Marca a importacao como usada dentro da transacao que cria os cards. Com dois pedidos ao
  // mesmo tempo, so um muda o status de READY; o outro desfaz a transacao (nada de deck duplo).
  private async consumeImport(tx: Prisma.TransactionClient, importId: string): Promise<void> {
    const consumed = await tx.importJob.updateMany({
      where: { id: importId, status: ImportStatus.READY },
      data: { status: ImportStatus.CONSUMED },
    });
    if (consumed.count === 0) throw importAlreadyUsed();
  }

  // Depois de virar cards, o arquivo enviado nao serve mais: apaga do storage. Falhar aqui
  // nao desfaz o deck.
  private async discardImportFile(fileKey: string): Promise<void> {
    try {
      await this.storage.deleteObject(fileKey);
    } catch (err) {
      this.logger.warn({ err, fileKey }, 'Nao foi possivel apagar o arquivo importado.');
    }
  }

  private pairsFromImport(raw: unknown): ImportPair[] {
    if (!Array.isArray(raw)) return [];
    const out: ImportPair[] = [];
    for (const item of raw) {
      if (item && typeof item === 'object') {
        const obj = item as { question?: unknown; answer?: unknown };
        if (typeof obj.question === 'string' && obj.question.length > 0) {
          const answer = typeof obj.answer === 'string' ? obj.answer : null;
          out.push({ question: obj.question, answer });
        }
      }
    }
    return out;
  }

  private toListItem(
    deck: DeckWithRelations,
    userId: string,
    favorites: Set<string>,
    stats: Map<string, { dueToday: number; overdue: number; masteryPct: number }>,
    lastStudied: Map<string, Date>,
  ): DeckListItemDto {
    const isMine = deck.ownerId === userId;
    const st = stats.get(deck.id);
    const studiedAt = lastStudied.get(deck.id);
    return {
      id: deck.id,
      name: deck.name,
      year: deck.year,
      cardCount: deck.cardCount,
      subjects: deck.subjects.map((ds) => ds.subject),
      isMine,
      visibility: isMine ? deck.visibility : null,
      owner: isMine ? null : this.ownerSummary(deck.owner),
      isFavorite: favorites.has(deck.id),
      dueToday: st?.dueToday ?? 0,
      overdue: st?.overdue ?? 0,
      masteryPct: st?.masteryPct ?? 0,
      contentUpdatedAt: deck.contentUpdatedAt.toISOString(),
      lastStudiedAt: studiedAt ? studiedAt.toISOString() : null,
    };
  }

  private async detailFor(
    userId: string,
    timezone: string,
    deck: DeckWithRelations,
  ): Promise<DeckDetailDto> {
    const isMine = deck.ownerId === userId;
    const [statsMap, isFavorite, isSaved, reviewAgg] = await Promise.all([
      this.cardStatus.deckStatsFor(userId, [deck.id], timezone),
      this.prisma.deckFavorite
        .findUnique({ where: { userId_deckId: { userId, deckId: deck.id } } })
        .then((f) => !!f),
      isMine
        ? Promise.resolve(false)
        : this.prisma.deckSave
            .findUnique({ where: { userId_deckId: { userId, deckId: deck.id } } })
            .then((s) => !!s),
      this.prisma.reviewLog.groupBy({
        by: ['rating'],
        where: { userId, deckId: deck.id },
        _count: { _all: true },
      }),
    ]);

    const stats = statsMap.get(deck.id) ?? {
      cardCount: deck.cardCount,
      newCount: deck.cardCount,
      dueToday: 0,
      overdue: 0,
      masteredCount: 0,
      masteryPct: 0,
    };

    const totalReviews = reviewAgg.reduce((acc, r) => acc + r._count._all, 0);
    const correctReviews = reviewAgg
      .filter((r) => r.rating !== 'AGAIN')
      .reduce((acc, r) => acc + r._count._all, 0);
    const accuracy = totalReviews > 0 ? Math.round((correctReviews * 100) / totalReviews) : null;

    const myStats: MyStatsDto = {
      masteryPct: stats.masteryPct,
      dueToday: stats.dueToday,
      overdue: stats.overdue,
      newCount: stats.newCount,
      masteredCount: stats.masteredCount,
      accuracy,
    };

    return {
      id: deck.id,
      name: deck.name,
      year: deck.year,
      cardCount: deck.cardCount,
      subjects: deck.subjects.map((ds) => ds.subject),
      isMine,
      isSaved,
      isFavorite,
      visibility: deck.visibility,
      saveCount: deck.saveCount,
      owner: this.ownerSummary(deck.owner),
      contentUpdatedAt: deck.contentUpdatedAt.toISOString(),
      myStats,
    };
  }

  private ownerSummary(owner: { firstName: string; avatarKey: string | null }): DeckOwnerDto {
    return toPublicOwner(owner, (key) => this.storage.publicUrl(key));
  }
}
