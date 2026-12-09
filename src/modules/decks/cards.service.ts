import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { PrismaService } from '../../prisma/prisma.service';
import { CARD_IMAGES_SELECT, CardImagesService } from '../card-images/card-images.service';
import {
  decodeCursor,
  encodeCursor,
  invalidCursorError,
  isUuid,
} from '../../common/pagination/cursor';
import { CardStatusService } from './card-status.service';
import { accessibleDeckWhere } from './deck-access';
import { CardsFilter, QUESTION_REQUIRED_MESSAGE, type ListCardsQueryDto } from './dto/cards.dto';
import type {
  CardItemDto,
  CardListResponseDto,
  CreateCardDto,
  UpdateCardDto,
} from './dto/cards.dto';

export function padPosition(pos: number): string {
  return pos.toString(36).padStart(8, '0');
}

// Cursor da lista de cards: { id, k = posicao em base 36 }. Null se foi adulterado.
export function decodeCardCursor(raw: string): { id: string; position: number } | null {
  const cursor = decodeCursor(raw);
  if (!cursor || !isUuid(cursor.id) || !/^[0-9a-z]{1,8}$/.test(cursor.k)) return null;
  return { id: cursor.id, position: parseInt(cursor.k, 36) };
}

const deckNotFound = (): AppException =>
  new AppException({
    code: ErrorCode.DECK_NOT_FOUND,
    message: 'Deck não encontrado.',
    status: HttpStatus.NOT_FOUND,
  });

const CARD_ITEM_SELECT = {
  id: true,
  position: true,
  question: true,
  answer: true,
  ...CARD_IMAGES_SELECT,
} as const;

/** Card sem texto nem imagem na pergunta. `field` e o caminho do campo no corpo. */
export const questionRequired = (field = 'question'): AppException =>
  new AppException({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Dados inválidos.',
    status: HttpStatus.BAD_REQUEST,
    fields: { [field]: QUESTION_REQUIRED_MESSAGE },
  });

const cardNotFound = (): AppException =>
  new AppException({
    code: ErrorCode.CARD_NOT_FOUND,
    message: 'Card não encontrado.',
    status: HttpStatus.NOT_FOUND,
  });

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cardStatus: CardStatusService,
    private readonly images: CardImagesService,
  ) {}

  async list(
    userId: string,
    timezone: string,
    deckId: string,
    query: ListCardsQueryDto,
  ): Promise<CardListResponseDto> {
    await this.assertVisibleDeck(userId, deckId);

    const base: Record<string, unknown> = { deckId, deletedAt: null };
    if (query.q && query.q.length > 0) {
      base.OR = [
        { question: { contains: query.q, mode: 'insensitive' } },
        { answer: { contains: query.q, mode: 'insensitive' } },
      ];
    }

    const cardIdsByStatus = await this.filterIdsByStatus(userId, deckId, timezone, query.status);
    if (query.status !== CardsFilter.ALL) {
      base.id = { in: cardIdsByStatus };
    }

    const cursor = query.cursor ? decodeCardCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw invalidCursorError();
    const cursorWhere = cursor
      ? {
          OR: [
            { position: { gt: cursor.position } },
            { position: cursor.position, id: { gt: cursor.id } },
          ],
        }
      : {};

    const take = query.limit + 1;
    const cards = await this.prisma.card.findMany({
      where: { AND: [base, cursorWhere] },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      take,
      select: CARD_ITEM_SELECT,
    });

    const hasMore = cards.length > query.limit;
    const page = hasMore ? cards.slice(0, query.limit) : cards;

    const statusMap = await this.cardStatus.cardStatusesFor(
      userId,
      page.map((c) => c.id),
      timezone,
    );

    const items: CardItemDto[] = page.map((c) => {
      const s = statusMap.get(c.id) ?? { status: 'NEW' as const, dueInDays: null };
      return {
        id: c.id,
        position: c.position,
        question: c.question,
        answer: c.answer,
        ...this.images.imagesOf(c),
        status: s.status,
        dueInDays: s.dueInDays,
      };
    });

    const nextCursor =
      hasMore && page.length > 0
        ? encodeCursor({
            id: page[page.length - 1]!.id,
            k: padPosition(page[page.length - 1]!.position),
          })
        : null;

    const counts = await this.cardStatus.deckCardCounts(userId, deckId, timezone);

    return { items, nextCursor, counts };
  }

  async create(userId: string, deckId: string, dto: CreateCardDto): Promise<CardItemDto> {
    await this.assertOwnedDeck(userId, deckId);
    if (!dto.question && !dto.questionImageId) throw questionRequired();
    await this.images.assertAttachable(userId, [dto.questionImageId, dto.answerImageId]);
    const now = new Date();

    const card = await this.prisma.$transaction(async (tx) => {
      const last = await tx.card.findFirst({
        where: { deckId, deletedAt: null },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      const nextPosition = (last?.position ?? 0) + 1;
      const created = await tx.card.create({
        data: {
          deckId,
          question: dto.question,
          answer: dto.answer,
          position: nextPosition,
          questionImageId: dto.questionImageId ?? null,
          answerImageId: dto.answerImageId ?? null,
        },
        select: CARD_ITEM_SELECT,
      });
      await tx.deck.update({
        where: { id: deckId },
        data: { cardCount: { increment: 1 }, contentUpdatedAt: now },
      });
      return created;
    });

    return {
      id: card.id,
      position: card.position,
      question: card.question,
      answer: card.answer,
      ...this.images.imagesOf(card),
      status: 'NEW',
      dueInDays: null,
    };
  }

  async update(
    userId: string,
    timezone: string,
    cardId: string,
    dto: UpdateCardDto,
  ): Promise<CardItemDto> {
    const card = await this.prisma.card.findFirst({
      where: { id: cardId, deletedAt: null },
      include: { deck: { select: { ownerId: true, deletedAt: true } } },
    });
    if (!card || card.deck.deletedAt || card.deck.ownerId !== userId) {
      throw cardNotFound();
    }

    // A pergunta precisa continuar com texto ou imagem depois da edicao.
    const nextQuestion = dto.question ?? card.question;
    const nextQuestionImage =
      dto.questionImageId === undefined ? card.questionImageId : dto.questionImageId;
    if (!nextQuestion && !nextQuestionImage) throw questionRequired();
    const nextAnswerImage =
      dto.answerImageId === undefined ? card.answerImageId : dto.answerImageId;
    if (nextQuestionImage && nextQuestionImage === nextAnswerImage) {
      throw questionRequired('answerImageId');
    }
    await this.images.assertAttachable(userId, [dto.questionImageId, dto.answerImageId], [cardId]);

    const now = new Date();
    const data: Record<string, unknown> = {};
    if (dto.question !== undefined) data.question = dto.question;
    if (dto.answer !== undefined) data.answer = dto.answer;
    if (dto.questionImageId !== undefined) data.questionImageId = dto.questionImageId;
    if (dto.answerImageId !== undefined) data.answerImageId = dto.answerImageId;

    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.card.update({
        where: { id: cardId },
        data,
        select: { ...CARD_ITEM_SELECT, deckId: true },
      });
      await tx.deck.update({
        where: { id: u.deckId },
        data: { contentUpdatedAt: now },
      });
      return u;
    });

    // Editar o texto nao muda a revisao: devolve a situacao atual do card para o usuario.
    const statuses = await this.cardStatus.cardStatusesFor(userId, [updated.id], timezone);
    const status = statuses.get(updated.id) ?? { status: 'NEW' as const, dueInDays: null };

    return {
      id: updated.id,
      position: updated.position,
      question: updated.question,
      answer: updated.answer,
      ...this.images.imagesOf(updated),
      status: status.status,
      dueInDays: status.dueInDays,
    };
  }

  async delete(userId: string, cardId: string): Promise<void> {
    const card = await this.prisma.card.findFirst({
      where: { id: cardId, deletedAt: null },
      include: { deck: { select: { ownerId: true, deletedAt: true } } },
    });
    if (!card || card.deck.deletedAt || card.deck.ownerId !== userId) {
      throw cardNotFound();
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.card.update({ where: { id: cardId }, data: { deletedAt: now } });
      await tx.deck.update({
        where: { id: card.deckId },
        data: { cardCount: { decrement: 1 }, contentUpdatedAt: now },
      });
    });
  }

  // ---------- helpers ----------

  private async assertVisibleDeck(userId: string, deckId: string): Promise<void> {
    const deck = await this.prisma.deck.findFirst({
      where: { id: deckId, ...accessibleDeckWhere(userId) },
      select: { id: true },
    });
    if (!deck) throw deckNotFound();
  }

  private async assertOwnedDeck(userId: string, deckId: string): Promise<void> {
    const deck = await this.prisma.deck.findFirst({
      where: { id: deckId, ownerId: userId, deletedAt: null },
      select: { id: true },
    });
    if (!deck) throw deckNotFound();
  }

  private async filterIdsByStatus(
    userId: string,
    deckId: string,
    timezone: string,
    status: CardsFilter,
  ): Promise<string[]> {
    if (status === CardsFilter.ALL) return [];

    const cards = await this.prisma.card.findMany({
      where: { deckId, deletedAt: null },
      select: { id: true },
    });
    const statusMap = await this.cardStatus.cardStatusesFor(
      userId,
      cards.map((c) => c.id),
      timezone,
    );
    const match = (s: string): boolean => {
      switch (status) {
        case CardsFilter.NEW:
          return s === 'NEW';
        case CardsFilter.MASTERED:
          return s === 'MASTERED';
        case CardsFilter.DUE:
          return s === 'DUE_TODAY' || s === 'OVERDUE';
      }
    };
    const out: string[] = [];
    for (const [id, result] of statusMap) {
      if (match(result.status)) out.push(id);
    }
    return out;
  }
}
