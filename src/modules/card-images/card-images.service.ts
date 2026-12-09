import { HttpStatus, Injectable } from '@nestjs/common';
import sharp, { type OutputInfo, type Sharp } from 'sharp';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { detectImageKind } from '../../common/images/image-kind';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { cardImageKey, cardImageThumbKey } from './card-image.keys';
import type { CardImageDto } from './dto/card-image.dto';

export const MAX_CARD_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
// Como no avatar: um PNG pequeno pode declarar uma imagem enorme. 40 MP cobre foto de celular
// e captura de lamina.
export const MAX_CARD_IMAGE_PIXELS = 40_000_000;
// Lado maior da versao grande: detalhe suficiente para lamina de patologia ampliada.
export const CARD_IMAGE_LARGE_SIZE = 2048;
export const CARD_IMAGE_THUMB_SIZE = 320;

const IMAGE_MIME = 'image/webp';

/** O que precisa de uma imagem para montar a resposta (as URLs saem do id). */
export const CARD_IMAGE_SELECT = { id: true, width: true, height: true } as const;

/** Para os selects de card: as duas imagens, se tiver. */
export const CARD_IMAGES_SELECT = {
  questionImage: { select: CARD_IMAGE_SELECT },
  answerImage: { select: CARD_IMAGE_SELECT },
} as const;

export interface CardImageRow {
  id: string;
  width: number;
  height: number;
}

export const cardImageTooLarge = (): AppException =>
  new AppException({
    code: ErrorCode.CARD_IMAGE_TOO_LARGE,
    message: 'A imagem precisa ter no máximo 10 MB.',
    status: HttpStatus.PAYLOAD_TOO_LARGE,
  });

const cardImageUnreadable = (): AppException =>
  new AppException({
    code: ErrorCode.CARD_IMAGE_FORMAT,
    message: 'Não conseguimos ler essa imagem. Use JPG, PNG ou WebP.',
    status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  });

const cardImageNotFound = (): AppException =>
  new AppException({
    code: ErrorCode.CARD_IMAGE_NOT_FOUND,
    message: 'Imagem não encontrada. Envie de novo.',
    status: HttpStatus.NOT_FOUND,
  });

const cardImageInUse = (): AppException =>
  new AppException({
    code: ErrorCode.CARD_IMAGE_IN_USE,
    message: 'Essa imagem já está em outro card. Envie de novo.',
    status: HttpStatus.CONFLICT,
  });

@Injectable()
export class CardImagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  toDto(image: CardImageRow): CardImageDto {
    return {
      id: image.id,
      url: this.storage.publicUrl(cardImageKey(image.id)),
      thumbUrl: this.storage.publicUrl(cardImageThumbKey(image.id)),
      width: image.width,
      height: image.height,
    };
  }

  /** As duas imagens de um card no formato da resposta (null quando o lado nao tem). */
  imagesOf(card: { questionImage: CardImageRow | null; answerImage: CardImageRow | null }): {
    questionImage: CardImageDto | null;
    answerImage: CardImageDto | null;
  } {
    return {
      questionImage: card.questionImage ? this.toDto(card.questionImage) : null,
      answerImage: card.answerImage ? this.toDto(card.answerImage) : null,
    };
  }

  // Guarda a imagem solta (sem card). Ela vira do card quando um card aponta para ela; solta por
  // 24 h, a limpeza apaga.
  async upload(userId: string, file: Express.Multer.File | undefined): Promise<CardImageDto> {
    if (!file) {
      throw new AppException({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Envie uma imagem.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    if (file.size > MAX_CARD_IMAGE_BYTES) throw cardImageTooLarge();
    if (!detectImageKind(file.buffer)) {
      throw new AppException({
        code: ErrorCode.CARD_IMAGE_FORMAT,
        message: 'Use JPG, PNG ou WebP.',
        status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      });
    }
    await this.assertDimensions(file.buffer);

    let large: { data: Buffer; info: OutputInfo };
    let thumb: Buffer;
    try {
      [large, thumb] = await Promise.all([
        this.pipeline(file.buffer, CARD_IMAGE_LARGE_SIZE).toBuffer({ resolveWithObject: true }),
        this.pipeline(file.buffer, CARD_IMAGE_THUMB_SIZE).toBuffer(),
      ]);
    } catch {
      throw cardImageUnreadable();
    }

    const image = await this.prisma.cardImage.create({
      data: {
        ownerId: userId,
        width: large.info.width,
        height: large.info.height,
        sizeBytes: large.data.length + thumb.length,
      },
      select: CARD_IMAGE_SELECT,
    });
    try {
      await Promise.all([
        this.storage.putObject({
          key: cardImageKey(image.id),
          body: large.data,
          contentType: IMAGE_MIME,
        }),
        this.storage.putObject({
          key: cardImageThumbKey(image.id),
          body: thumb,
          contentType: IMAGE_MIME,
        }),
      ]);
    } catch (err) {
      // Sem os arquivos, o registro nao serve: some com ele (a limpeza levaria 24 h).
      await this.prisma.cardImage.deleteMany({ where: { id: image.id } });
      throw err;
    }
    return this.toDto(image);
  }

  /**
   * Confere as imagens que um card (novo ou editado) vai usar: precisam ser de quem esta salvando
   * e nao estar em outro card. `ownCardIds` sao os cards sendo editados: a imagem que ja e deles
   * pode continuar.
   */
  async assertAttachable(
    userId: string,
    imageIds: ReadonlyArray<string | null | undefined>,
    ownCardIds: ReadonlyArray<string> = [],
  ): Promise<void> {
    const ids = imageIds.filter((id): id is string => typeof id === 'string');
    if (ids.length === 0) return;
    if (new Set(ids).size !== ids.length) throw cardImageInUse();

    const images = await this.prisma.cardImage.findMany({
      where: { id: { in: ids }, ownerId: userId },
      select: {
        id: true,
        questionOf: { select: { id: true } },
        answerOf: { select: { id: true } },
      },
    });
    if (images.length !== ids.length) throw cardImageNotFound();
    const own = new Set(ownCardIds);
    for (const image of images) {
      for (const card of [image.questionOf, image.answerOf]) {
        if (card && !own.has(card.id)) throw cardImageInUse();
      }
    }
  }

  // Le so o cabecalho para recusar imagens gigantes antes de decodificar.
  private async assertDimensions(input: Buffer): Promise<void> {
    let width: number | undefined;
    let height: number | undefined;
    try {
      ({ width, height } = await sharp(input, { limitInputPixels: false }).metadata());
    } catch {
      throw cardImageUnreadable();
    }
    if (!width || !height) throw cardImageUnreadable();
    if (width * height > MAX_CARD_IMAGE_PIXELS) {
      throw new AppException({
        code: ErrorCode.CARD_IMAGE_TOO_LARGE,
        message: 'A imagem é grande demais. Use uma de até 40 megapixels.',
        status: HttpStatus.PAYLOAD_TOO_LARGE,
      });
    }
  }

  // Gira pelo EXIF, reduz sem aumentar e grava em WebP. O sharp nao copia os metadados (EXIF,
  // localizacao) para a saida.
  private pipeline(input: Buffer, size: number): Sharp {
    return sharp(input, { failOn: 'error', limitInputPixels: MAX_CARD_IMAGE_PIXELS })
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: size === CARD_IMAGE_THUMB_SIZE ? 75 : 85 });
  }
}
