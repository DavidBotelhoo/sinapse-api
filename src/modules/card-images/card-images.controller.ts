import { Controller, HttpStatus, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequiresActiveSubscription } from '../../common/auth/requires-active-subscription.guard';
import { CurrentUser, type CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { ErrorResponseDto } from '../../common/errors/error-response.dto';
import { FileUpload } from '../../common/upload/file-upload.interceptor';
import { CardImagesService, MAX_CARD_IMAGE_BYTES, cardImageTooLarge } from './card-images.service';
import { CardImageDto } from './dto/card-image.dto';

@ApiCookieAuth('sn_access')
@ApiTags('cards')
@Controller('card-images')
export class CardImagesController {
  constructor(private readonly images: CardImagesService) {}

  @Post()
  @RequiresActiveSubscription()
  @Throttle({ short: { limit: 30, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'JPG, PNG ou WebP, ate 10 MB e 40 megapixels.',
        },
      },
      required: ['file'],
    },
  })
  @ApiCreatedResponse({
    type: CardImageDto,
    description:
      'Imagem solta: passe o id em questionImageId/answerImageId ao criar ou editar um card. ' +
      'Sem card em 24 h, ela e apagada.',
  })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({ status: HttpStatus.UNAUTHORIZED, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    type: ErrorResponseDto,
    description: 'SUBSCRIPTION_REQUIRED',
  })
  @ApiResponse({
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    type: ErrorResponseDto,
    description: 'CARD_IMAGE_TOO_LARGE',
  })
  @ApiResponse({
    status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    type: ErrorResponseDto,
    description: 'CARD_IMAGE_FORMAT',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    type: ErrorResponseDto,
    description: 'TOO_MANY_REQUESTS: ate 30 envios por minuto.',
  })
  @UseInterceptors(FileUpload('file', MAX_CARD_IMAGE_BYTES, cardImageTooLarge))
  async upload(
    @CurrentUser() user: CurrentUserInfo,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<CardImageDto> {
    return this.images.upload(user.id, file);
  }
}
