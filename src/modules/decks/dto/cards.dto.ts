import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { CardImageDto } from '../../card-images/dto/card-image.dto';
import type { CardStatus } from '../card-status.service';

/** Pergunta: texto ou imagem (ou os dois). A regra fica no service, que ve as duas. */
export const QUESTION_REQUIRED_MESSAGE = 'Informe a pergunta ou adicione uma imagem.';

const IMAGE_ID_DESCRIPTION =
  'Id de POST /card-images. Imagem que esta no lugar sai do card e, solta, e apagada em 24 h.';

export enum CardsFilter {
  ALL = 'all',
  DUE = 'due',
  NEW = 'new',
  MASTERED = 'mastered',
}

export class ListCardsQueryDto {
  @ApiPropertyOptional({ enum: CardsFilter, default: CardsFilter.ALL })
  @IsOptional()
  @IsEnum(CardsFilter, { message: 'Filtro inválido.' })
  status: CardsFilter = CardsFilter.ALL;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  @Transform(({ value }: { value: unknown }) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : undefined;
  })
  limit: number = 50;
}

export class CardItemDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 1 }) position!: number;
  @ApiProperty() question!: string;
  @ApiProperty() answer!: string;
  @ApiProperty({ type: CardImageDto, nullable: true }) questionImage!: CardImageDto | null;
  @ApiProperty({ type: CardImageDto, nullable: true }) answerImage!: CardImageDto | null;
  @ApiProperty({ enum: ['NEW', 'DUE_TODAY', 'OVERDUE', 'SCHEDULED', 'MASTERED'] })
  status!: CardStatus;
  @ApiProperty({ nullable: true, description: 'So quando SCHEDULED.' })
  dueInDays!: number | null;
}

export class CardListCountsDto {
  @ApiProperty() all!: number;
  @ApiProperty() due!: number;
  @ApiProperty() new!: number;
  @ApiProperty() mastered!: number;
}

export class CardListResponseDto {
  @ApiProperty({ type: CardItemDto, isArray: true }) items!: CardItemDto[];
  @ApiProperty({ nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: CardListCountsDto }) counts!: CardListCountsDto;
}

export class CreateCardDto {
  @ApiProperty({ description: 'Pode ficar vazia se houver questionImageId.' })
  @IsString({ message: 'Informe a pergunta.' })
  @MaxLength(4000)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  question!: string;

  @ApiProperty()
  @IsString({ message: 'Informe a resposta.' })
  @MaxLength(8000)
  answer!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: IMAGE_ID_DESCRIPTION })
  @IsOptional()
  @IsUUID('4', { message: 'Imagem inválida.' })
  questionImageId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: IMAGE_ID_DESCRIPTION })
  @IsOptional()
  @IsUUID('4', { message: 'Imagem inválida.' })
  answerImageId?: string | null;
}

export class UpdateCardDto {
  @ApiPropertyOptional({ description: 'Pode ficar vazia se o card tiver imagem na pergunta.' })
  @IsOptional()
  @IsString({ message: 'Informe a pergunta.' })
  @MaxLength(4000)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  question?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'Informe a resposta.' })
  @MaxLength(8000)
  answer?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: `${IMAGE_ID_DESCRIPTION} null tira a imagem; ausente, nao muda.`,
  })
  @IsOptional()
  @IsUUID('4', { message: 'Imagem inválida.' })
  questionImageId?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: `${IMAGE_ID_DESCRIPTION} null tira a imagem; ausente, nao muda.`,
  })
  @IsOptional()
  @IsUUID('4', { message: 'Imagem inválida.' })
  answerImageId?: string | null;
}

export class AppendImportDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4', { message: 'Importação inválida.' })
  importId!: string;
}
