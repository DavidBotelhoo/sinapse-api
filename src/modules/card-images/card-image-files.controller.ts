import { Controller, Get, HttpStatus, Param, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { PrismaService } from '../../prisma/prisma.service';
import { ACCESS_COOKIE } from '../auth/cookies.util';
import { TokenService } from '../auth/token.service';
import { accessibleDeckWhere } from '../decks/deck-access';
import { StorageObjectNotFoundError, StorageService } from '../storage/storage.service';
import { CARD_IMAGE_FILES_PATH, CARD_IMAGE_THUMB_SUFFIX } from './card-image.keys';

// <uuid>.webp ou <uuid>-thumb.webp: nada de barra nem "..", entao nunca sai da pasta cards/.
const CARD_IMAGE_FILE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(-thumb)?\.webp$/i;

const notFound = (): AppException =>
  new AppException({
    code: ErrorCode.NOT_FOUND,
    message: 'Recurso não encontrado.',
    status: HttpStatus.NOT_FOUND,
  });

// Imagens dos cards, lidas do storage (bucket privado). Quem pode ver a imagem e quem pode ver o
// card: a dona (inclusive a imagem ainda solta, enviada na tela de criar deck), quem tem o deck
// (proprio ou salvo) e qualquer pessoa logada, se o deck esta na Comunidade. Os outros (e quem
// nao esta logado) recebem 404, como recurso privado de outro usuario. A <img> do web manda o
// cookie de sessao (dominio pai), como na foto de perfil.
//
// O nome muda quando a imagem muda (outro id), entao o navegador guarda por um ano sem conferir.
// "private": nenhum cache compartilhado guarda, porque depende de quem pede.
//
// Sem limite de requisicoes: uma lista de cards carrega varias miniaturas de uma vez.
@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller(CARD_IMAGE_FILES_PATH)
export class CardImageFilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly tokens: TokenService,
  ) {}

  @Get(':file')
  async get(@Param('file') file: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const match = CARD_IMAGE_FILE.exec(file);
    if (!match) throw notFound();
    const imageId = match[1]!.toLowerCase();

    const userId = await this.sessionUserId(req);
    if (!userId || !(await this.canSee(userId, imageId))) throw notFound();

    let body: Buffer;
    try {
      body = await this.storage.getObject(
        `cards/${imageId}${match[2] ? CARD_IMAGE_THUMB_SUFFIX : ''}.webp`,
      );
    } catch (err) {
      if (err instanceof StorageObjectNotFoundError) throw notFound();
      throw err;
    }

    res.set({
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(body);
  }

  private async canSee(userId: string, imageId: string): Promise<boolean> {
    const image = await this.prisma.cardImage.findUnique({
      where: { id: imageId },
      select: { ownerId: true },
    });
    if (!image) return false;
    if (image.ownerId === userId) return true;

    const card = await this.prisma.card.findFirst({
      where: {
        deletedAt: null,
        OR: [{ questionImageId: imageId }, { answerImageId: imageId }],
        deck: {
          OR: [
            accessibleDeckWhere(userId),
            { visibility: 'PUBLIC', hiddenAt: null, deletedAt: null },
          ],
        },
      },
      select: { id: true },
    });
    return card !== null;
  }

  // Sessao vencida ou invalida conta como sem login.
  private async sessionUserId(req: Request): Promise<string | null> {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const token = cookies[ACCESS_COOKIE];
    if (!token) return null;
    try {
      return (await this.tokens.verifyAccess(token)).sub;
    } catch {
      return null;
    }
  }
}
