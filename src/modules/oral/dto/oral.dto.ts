import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
import { ImportStatus, OralAnswerMode, OralLanguage } from '../../../generated/prisma/enums';
import { MAX_SESSION_SIZE, MAX_SPEECH_CHARS } from '../oral-rules';

/** Perguntas por conjunto criado de uma vez. */
export const MAX_SET_QUESTIONS = 1000;
export const MAX_SET_IMPORTS = 10;
export const MAX_POINTS = 10;

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const trimOrNull = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t.length > 0 ? t : null;
};

const trimEach = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? (value as unknown[])
        .map((v): unknown => (typeof v === 'string' ? v.trim() : v))
        .filter((v) => v !== '')
    : value;

// ---------------------------------------------------------------------------
// Importação (prévia do arquivo)
// ---------------------------------------------------------------------------

export class OralImportQuestionDto {
  @ApiProperty({ nullable: true, type: String }) topic!: string | null;
  @ApiProperty() question!: string;
  @ApiProperty({ description: 'Vazia se o arquivo não trouxe e a IA não completou.' })
  answer!: string;
  @ApiProperty({ type: [String], description: 'Pontos-chave da rubrica (pode vir vazio).' })
  points!: string[];
  @ApiProperty({ description: 'Resposta ou pontos escritos pela IA.' })
  aiGenerated!: boolean;
  @ApiProperty({ description: 'Destacar na prévia: incompleta ou escrita pela IA.' })
  needsReview!: boolean;
}

export class OralImportDetailDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ImportStatus }) status!: ImportStatus;
  @ApiProperty({ example: 50, description: '0..100.' }) progress!: number;
  @ApiProperty() suggestedName!: string;
  @ApiProperty({ nullable: true, type: Number }) questionsFound!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Perguntas para revisar.' })
  needsReviewCount!: number | null;
  @ApiProperty({
    enum: OralLanguage,
    enumName: 'OralLanguage',
    nullable: true,
    description: 'Idioma detectado nas perguntas; null se não deu para saber.',
  })
  language!: OralLanguage | null;
  @ApiProperty({ type: [OralImportQuestionDto] }) questions!: OralImportQuestionDto[];
  @ApiProperty({ nullable: true, type: String }) error!: string | null;
}

// ---------------------------------------------------------------------------
// Conjuntos
// ---------------------------------------------------------------------------

export class CreateOralQuestionDto {
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Tema; vazio = sem tema.' })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Tema inválido.' })
  @MaxLength(120, { message: 'O tema pode ter até 120 caracteres.' })
  topic?: string | null;

  @ApiProperty()
  @Transform(trim)
  @IsString({ message: 'Informe a pergunta.' })
  @MinLength(1, { message: 'Informe a pergunta.' })
  @MaxLength(2000)
  question!: string;

  @ApiProperty({ description: 'Resposta de referência.' })
  @Transform(trim)
  @IsString({ message: 'Informe a resposta.' })
  @MinLength(1, { message: 'Informe a resposta.' })
  @MaxLength(8000)
  answer!: string;

  @ApiProperty({ type: [String], description: `De 1 a ${MAX_POINTS} pontos-chave.` })
  @Transform(trimEach)
  @IsArray({ message: 'Informe os pontos-chave.' })
  @ArrayMinSize(1, { message: 'Informe ao menos um ponto-chave.' })
  @ArrayMaxSize(MAX_POINTS, { message: `Use no máximo ${MAX_POINTS} pontos-chave.` })
  @IsString({ each: true })
  @MaxLength(300, { each: true, message: 'Cada ponto pode ter até 300 caracteres.' })
  points!: string[];

  @ApiPropertyOptional({ description: 'Veio da IA e o aluno não mexeu.' })
  @IsOptional()
  @IsBoolean()
  aiGenerated?: boolean;
}

export class CreateOralSetDto {
  @ApiProperty({ example: 'Microbiologia: final oral' })
  @Transform(trim)
  @IsString({ message: 'Informe o nome.' })
  @MinLength(1, { message: 'Informe o nome.' })
  @MaxLength(120, { message: 'O nome pode ter até 120 caracteres.' })
  title!: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Arquivos de POST /oral/imports usados na montagem. Viram CONSUMED.',
  })
  @IsOptional()
  @IsArray({ message: 'Importação inválida.' })
  @ArrayMaxSize(MAX_SET_IMPORTS, { message: `Use no máximo ${MAX_SET_IMPORTS} arquivos.` })
  @IsUUID('4', { each: true, message: 'Importação inválida.' })
  importIds?: string[];

  @ApiPropertyOptional({
    enum: OralLanguage,
    enumName: 'OralLanguage',
    description: 'Idioma das perguntas (a voz e o comentário do professor). Ausente: detectado.',
  })
  @IsOptional()
  @IsEnum(OralLanguage, { message: 'Idioma inválido.' })
  language?: OralLanguage;

  @ApiProperty({ type: [CreateOralQuestionDto], description: 'As perguntas, na ordem.' })
  @IsArray({ message: 'Adicione ao menos uma pergunta.' })
  @ArrayMinSize(1, { message: 'Adicione ao menos uma pergunta.' })
  @ArrayMaxSize(MAX_SET_QUESTIONS, {
    message: `Use no máximo ${MAX_SET_QUESTIONS} perguntas.`,
  })
  @ValidateNested({ each: true })
  @Type(() => CreateOralQuestionDto)
  questions!: CreateOralQuestionDto[];
}

export class OralTopicMasteryDto {
  @ApiProperty({ nullable: true, type: String, description: 'null = perguntas sem tema.' })
  topic!: string | null;
  @ApiProperty() questionCount!: number;
  @ApiProperty() answeredCount!: number;
  @ApiProperty({ nullable: true, type: Number, description: '0..100; null sem respostas.' })
  mastery!: number | null;
}

export class OralSetSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() questionCount!: number;
  @ApiProperty() answeredCount!: number;
  @ApiProperty({ nullable: true, type: Number, description: '0..100; null sem respostas.' })
  mastery!: number | null;
  @ApiProperty() createdAt!: Date;
}

export class OralSetDetailDto extends OralSetSummaryDto {
  @ApiProperty({
    type: [OralTopicMasteryDto],
    description: 'Na ordem do arquivo. Um só item com topic null: o arquivo não tinha temas.',
  })
  topics!: OralTopicMasteryDto[];
}

// ---------------------------------------------------------------------------
// Sessões e respostas
// ---------------------------------------------------------------------------

export class StartOralSessionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4', { message: 'Conjunto inválido.' })
  setId!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Tema escolhido. Ausente ou null: "que o professor sorteie" (todos os temas).',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Tema inválido.' })
  topic?: string | null;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_SESSION_SIZE, default: 5 })
  @IsOptional()
  @IsInt({ message: 'Use um número inteiro.' })
  @Min(1)
  @Max(MAX_SESSION_SIZE, { message: `Use no máximo ${MAX_SESSION_SIZE} perguntas.` })
  size?: number;
}

export class SubmitOralAnswerDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4', { message: 'Pergunta inválida.' })
  questionId!: string;

  @ApiProperty({ description: 'O que o aluno disse (transcrito) ou escreveu.' })
  @Transform(trim)
  @IsString({ message: 'Responda a pergunta.' })
  @MinLength(1, { message: 'Responda a pergunta.' })
  @MaxLength(8000, { message: 'A resposta pode ter até 8000 caracteres.' })
  transcript!: string;

  @ApiProperty({ enum: OralAnswerMode })
  @IsEnum(OralAnswerMode, { message: 'Modo inválido.' })
  mode!: OralAnswerMode;
}

export class OralSpeechDto {
  @ApiProperty({
    description: 'O que o professor vai dizer: a pergunta, o comentário ou uma frase dele.',
    maxLength: MAX_SPEECH_CHARS,
  })
  @Transform(trim)
  @IsString({ message: 'Informe o texto.' })
  @MinLength(1, { message: 'Informe o texto.' })
  @MaxLength(MAX_SPEECH_CHARS, { message: `O texto pode ter até ${MAX_SPEECH_CHARS} caracteres.` })
  text!: string;

  @ApiPropertyOptional({
    enum: OralLanguage,
    enumName: 'OralLanguage',
    description: 'Idioma da fala (escolhe a voz). Ausente: o idioma do app.',
  })
  @IsOptional()
  @IsEnum(OralLanguage, { message: 'Idioma inválido.' })
  language?: OralLanguage;
}

export class OralAttemptPointDto {
  @ApiProperty({ description: 'O ponto-chave da rubrica.' }) text!: string;
  @ApiProperty({ enum: ['covered', 'partial', 'missing'] }) status!:
    'covered' | 'partial' | 'missing';
  @ApiProperty({ nullable: true, type: String, description: 'O que faltou ou estava errado.' })
  note!: string | null;
}

export class OralAttemptDto {
  @ApiProperty() id!: string;
  @ApiProperty() questionId!: string;
  @ApiProperty({ enum: OralAnswerMode }) mode!: OralAnswerMode;
  @ApiProperty() transcript!: string;
  @ApiProperty({ description: '0..100. Com revisão, a nota da revisão.' }) score!: number;
  @ApiProperty({
    type: [OralAttemptPointDto],
    description: 'Com revisão, a correção da revisão.',
  })
  points!: OralAttemptPointDto[];
  @ApiProperty({ type: [String], description: 'Afirmações erradas do aluno.' })
  errors!: string[];
  @ApiProperty({ description: 'Fala do professor (para ler em voz alta).' }) feedback!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Repergunta do professor.' })
  followUp!: string | null;
  @ApiProperty({ description: 'Resposta de referência, mostrada depois da correção.' })
  referenceAnswer!: string;
  @ApiProperty({ description: 'O aluno contestou e a correção foi refeita.' })
  reviewed!: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Nota da primeira correção (0..100), quando houve revisão.',
  })
  originalScore!: number | null;
  @ApiProperty() createdAt!: Date;
}

export class OralSessionQuestionDto {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) topic!: string | null;
  @ApiProperty({ description: 'A pergunta, como o professor fala.' }) question!: string;
  @ApiProperty({ type: OralAttemptDto, nullable: true }) attempt!: OralAttemptDto | null;
}

export class OralSessionDto {
  @ApiProperty() id!: string;
  @ApiProperty() setId!: string;
  @ApiProperty() setTitle!: string;
  @ApiProperty({ nullable: true, type: String, description: 'null = todos os temas.' })
  topic!: string | null;
  @ApiProperty({
    enum: OralLanguage,
    enumName: 'OralLanguage',
    nullable: true,
    description:
      'Idioma das perguntas e do comentário do professor; null: use o idioma do app (não deu para saber).',
  })
  language!: OralLanguage | null;
  @ApiProperty({ type: [OralSessionQuestionDto], description: 'Na ordem sorteada.' })
  questions!: OralSessionQuestionDto[];
  @ApiProperty({ nullable: true, type: Date }) finishedAt!: Date | null;
  @ApiProperty({ description: 'Contestações que o aluno ainda pode fazer hoje.' })
  disputesLeftToday!: number;
}
