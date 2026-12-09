import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DeckVisibility } from '../../../generated/prisma/enums';

/** Cards por deck criado de uma vez. Cobre PDFs grandes sem deixar o corpo sem limite. */
export const MAX_DECK_CARDS = 3000;
/** Arquivos importados num mesmo deck novo. */
export const MAX_DECK_IMPORTS = 10;

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

// Um card como ficou na tela de criar deck: escrito a mao ou vindo de um arquivo (e talvez
// editado). Resposta vazia continua valendo, como nos pares do arquivo sem resposta.
export class CreateDeckCardDto {
  @ApiProperty({ description: 'Pode ficar vazia se houver questionImageId.' })
  @IsString({ message: 'Informe a pergunta.' })
  @Transform(trim)
  @MaxLength(4000)
  question!: string;

  @ApiProperty()
  @IsString({ message: 'Informe a resposta.' })
  @Transform(trim)
  @MaxLength(8000)
  answer!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Id de POST /card-images.' })
  @IsOptional()
  @IsUUID('4', { message: 'Imagem inválida.' })
  questionImageId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Id de POST /card-images.' })
  @IsOptional()
  @IsUUID('4', { message: 'Imagem inválida.' })
  answerImageId?: string | null;
}

export class CreateDeckDto {
  @ApiPropertyOptional({
    deprecated: true,
    description: 'Um arquivo so, com os cards dele. Use importIds e cards.',
  })
  @IsOptional()
  @IsUUID('4', { message: 'Importação inválida.' })
  importId?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Arquivos usados para montar os cards. Viram CONSUMED junto com o deck; o conteudo vem de cards.',
  })
  @IsOptional()
  @IsArray({ message: 'Importação inválida.' })
  @ArrayMaxSize(MAX_DECK_IMPORTS, { message: `Use no máximo ${MAX_DECK_IMPORTS} arquivos.` })
  @IsUUID('4', { each: true, message: 'Importação inválida.' })
  importIds?: string[];

  @ApiPropertyOptional({
    type: [CreateDeckCardDto],
    description:
      'Os cards do deck, na ordem. Sem cards, o deck sai dos pares dos arquivos como vieram.',
  })
  @IsOptional()
  @IsArray({ message: 'Adicione ao menos um card.' })
  @ArrayMinSize(1, { message: 'Adicione ao menos um card.' })
  @ArrayMaxSize(MAX_DECK_CARDS, { message: `Use no máximo ${MAX_DECK_CARDS} cards por vez.` })
  @ValidateNested({ each: true })
  @Type(() => CreateDeckCardDto)
  cards?: CreateDeckCardDto[];

  @ApiProperty({ example: 'Cardio — Insuficiencia cardiaca' })
  @IsString({ message: 'Informe um nome.' })
  @MinLength(1, { message: 'Informe um nome.' })
  @MaxLength(120, { message: 'Use no máximo 120 caracteres.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;

  @ApiProperty({ example: 3 })
  @IsInt({ message: 'Ano inválido.' })
  @Min(1, { message: 'Ano inválido.' })
  @Max(12, { message: 'Ano inválido.' })
  year!: number;

  @ApiProperty({ type: [String] })
  @IsArray({ message: 'Escolha ao menos uma matéria.' })
  @ArrayMinSize(1, { message: 'Escolha ao menos uma matéria.' })
  @ArrayMaxSize(10, { message: 'Muitas matérias.' })
  @IsUUID('4', { each: true, message: 'Matéria inválida.' })
  subjectIds!: string[];

  @ApiProperty({ enum: DeckVisibility, default: DeckVisibility.PRIVATE })
  @IsEnum(DeckVisibility, { message: 'Visibilidade inválida.' })
  visibility: DeckVisibility = DeckVisibility.PRIVATE;
}
