import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresActiveSubscription } from '../../common/auth/requires-active-subscription.guard';
import { CurrentUser, type CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { ErrorResponseDto } from '../../common/errors/error-response.dto';
import { FileUpload } from '../../common/upload/file-upload.interceptor';
import { uuidParam } from '../../common/validation/params';
import { ImportCreatedDto } from '../imports/dto/import.dto';
import { MAX_IMPORT_BYTES, importTooLarge } from '../imports/imports.service';
import {
  CreateOralSetDto,
  OralAttemptDto,
  OralImportDetailDto,
  OralSessionDto,
  OralSetDetailDto,
  OralSetSummaryDto,
  OralSpeechDto,
  StartOralSessionDto,
  SubmitOralAnswerDto,
} from './dto/oral.dto';
import { OralSpeechService } from './oral-speech.service';
import { OralService } from './oral.service';

const GRADER_DOWN = {
  status: HttpStatus.SERVICE_UNAVAILABLE,
  type: ErrorResponseDto,
  description: 'ORAL_GRADER_UNAVAILABLE: a IA de correção está fora do ar ou sem chave.',
};

@ApiTags('oral')
@ApiCookieAuth('sn_access')
@ApiResponse({ status: HttpStatus.UNAUTHORIZED, type: ErrorResponseDto })
@Controller('oral')
export class OralController {
  constructor(
    private readonly oral: OralService,
    private readonly speech: OralSpeechService,
  ) {}

  // --- Importação -----------------------------------------------------------

  @Post('imports')
  @RequiresActiveSubscription()
  @Throttle({ short: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Envia o arquivo de perguntas do Oral (PDF ou Word, formato do prompt do app).',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary', description: 'PDF ou DOCX, ate 20 MB.' },
      },
      required: ['file'],
    },
  })
  @ApiCreatedResponse({ type: ImportCreatedDto })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({ status: HttpStatus.PAYLOAD_TOO_LARGE, type: ErrorResponseDto })
  @ApiResponse({ status: HttpStatus.UNSUPPORTED_MEDIA_TYPE, type: ErrorResponseDto })
  @ApiResponse({ status: HttpStatus.TOO_MANY_REQUESTS, type: ErrorResponseDto })
  @UseInterceptors(FileUpload('file', MAX_IMPORT_BYTES, importTooLarge))
  createImport(
    @CurrentUser() user: CurrentUserInfo,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<ImportCreatedDto> {
    return this.oral.createImport(user.id, file);
  }

  @Get('imports/:id')
  @ApiOperation({ summary: 'Prévia do arquivo: perguntas lidas e as que precisam de revisão.' })
  @ApiOkResponse({ type: OralImportDetailDto })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'IMPORT_NOT_FOUND',
  })
  getImport(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) importId: string,
  ): Promise<OralImportDetailDto> {
    return this.oral.getImport(user.id, importId);
  }

  // --- Conjuntos ------------------------------------------------------------

  @Post('sets')
  @RequiresActiveSubscription()
  @ApiOperation({ summary: 'Cria o conjunto com as perguntas da prévia.' })
  @ApiCreatedResponse({ type: OralSetDetailDto })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    type: ErrorResponseDto,
    description: 'VALIDATION_ERROR ou IMPORT_NOT_READY.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'IMPORT_NOT_FOUND',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    type: ErrorResponseDto,
    description: 'IMPORT_ALREADY_USED',
  })
  createSet(
    @CurrentUser() user: CurrentUserInfo,
    @Body() dto: CreateOralSetDto,
  ): Promise<OralSetDetailDto> {
    return this.oral.createSet(user.id, dto);
  }

  @Get('sets')
  @ApiOperation({ summary: 'Conjuntos do aluno, com o domínio geral de cada um.' })
  @ApiOkResponse({ type: [OralSetSummaryDto] })
  listSets(@CurrentUser() user: CurrentUserInfo): Promise<OralSetSummaryDto[]> {
    return this.oral.listSets(user.id);
  }

  @Get('sets/:id')
  @ApiOperation({
    summary: 'Conjunto com os temas (para escolher no teste) e o domínio de cada um.',
  })
  @ApiOkResponse({ type: OralSetDetailDto })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_SET_NOT_FOUND',
  })
  getSet(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) setId: string,
  ): Promise<OralSetDetailDto> {
    return this.oral.getSet(user.id, setId);
  }

  @Delete('sets/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Apaga o conjunto, as sessões e as respostas dele.' })
  @ApiNoContentResponse()
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_SET_NOT_FOUND',
  })
  deleteSet(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) setId: string,
  ): Promise<void> {
    return this.oral.deleteSet(user.id, setId);
  }

  // --- Sessões --------------------------------------------------------------

  @Post('sessions')
  @RequiresActiveSubscription()
  @ApiOperation({
    summary: 'Começa uma rodada: um tema ou todos ("que o professor sorteie").',
    description:
      'Prioriza as perguntas nunca respondidas e depois as de nota mais baixa na última tentativa.',
  })
  @ApiCreatedResponse({ type: OralSessionDto })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    type: ErrorResponseDto,
    description: 'VALIDATION_ERROR ou ORAL_NO_QUESTIONS (tema sem perguntas).',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_SET_NOT_FOUND',
  })
  startSession(
    @CurrentUser() user: CurrentUserInfo,
    @Body() dto: StartOralSessionDto,
  ): Promise<OralSessionDto> {
    return this.oral.startSession(user.id, dto);
  }

  @Get('sessions/:id')
  @ApiOkResponse({ type: OralSessionDto })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_SESSION_NOT_FOUND',
  })
  getSession(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) sessionId: string,
  ): Promise<OralSessionDto> {
    return this.oral.getSession(user.id, sessionId);
  }

  @Post('sessions/:id/answers')
  @RequiresActiveSubscription()
  @Throttle({ short: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Responde uma pergunta da sessão; a IA corrige na hora.' })
  @ApiCreatedResponse({ type: OralAttemptDto })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    type: ErrorResponseDto,
    description: 'VALIDATION_ERROR ou ORAL_QUESTION_NOT_IN_SESSION.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_SESSION_NOT_FOUND',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    type: ErrorResponseDto,
    description: 'ORAL_ALREADY_ANSWERED',
  })
  @ApiResponse({ status: HttpStatus.TOO_MANY_REQUESTS, type: ErrorResponseDto })
  @ApiResponse(GRADER_DOWN)
  submitAnswer(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) sessionId: string,
    @Body() dto: SubmitOralAnswerDto,
    @Headers('accept-language') acceptLanguage: string | undefined,
  ): Promise<OralAttemptDto> {
    return this.oral.submitAnswer(user.id, sessionId, dto, acceptLanguage);
  }

  @Post('sessions/:id/speech')
  @HttpCode(HttpStatus.OK)
  @RequiresActiveSubscription()
  @Throttle({ short: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'A voz do professor: o MP3 de uma fala, gerado pelo Google e guardado para reusar.',
  })
  @ApiOkResponse({
    description: 'O áudio (MP3).',
    content: { 'audio/mpeg': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiNoContentResponse({
    description:
      'Sem voz da nuvem (sem credencial, cota do mês gasta ou Google fora do ar): use a voz do navegador.',
  })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_SESSION_NOT_FOUND',
  })
  @ApiResponse({ status: HttpStatus.TOO_MANY_REQUESTS, type: ErrorResponseDto })
  async speak(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) sessionId: string,
    @Body() dto: OralSpeechDto,
    @Headers('accept-language') acceptLanguage: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | undefined> {
    const audio = await this.speech.speak(user.id, sessionId, dto, acceptLanguage);
    if (!audio) {
      res.status(HttpStatus.NO_CONTENT);
      return undefined;
    }
    return new StreamableFile(audio, { type: 'audio/mpeg', length: audio.length });
  }

  @Post('attempts/:id/dispute')
  @HttpCode(HttpStatus.OK)
  @RequiresActiveSubscription()
  @Throttle({ short: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      '"Discordo da correção": o modelo de revisão corrige de novo e a nota dele passa a valer.',
  })
  @ApiOkResponse({ type: OralAttemptDto })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ErrorResponseDto })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    type: ErrorResponseDto,
    description: 'ORAL_ATTEMPT_NOT_FOUND',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    type: ErrorResponseDto,
    description: 'ORAL_ALREADY_DISPUTED',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    type: ErrorResponseDto,
    description: 'ORAL_DISPUTE_LIMIT: acabaram as revisões do dia.',
  })
  @ApiResponse(GRADER_DOWN)
  dispute(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', uuidParam()) attemptId: string,
    @Headers('accept-language') acceptLanguage: string | undefined,
  ): Promise<OralAttemptDto> {
    return this.oral.dispute(user.id, attemptId, acceptLanguage);
  }
}
