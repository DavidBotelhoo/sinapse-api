import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-code';
import { type AppLocale, userLocale } from '../../common/i18n/locale';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageObjectNotFoundError, StorageService } from '../storage/storage.service';
import { GoogleTtsClient } from './core/google-tts.client';
import { oralLocale } from './core/oral-language';
import type { OralSpeechDto } from './dto/oral.dto';

// O Chirp 3 HD não tem espanhol da Argentina: o es-AR do app fala com a voz dos Estados Unidos.
const VOICE_LANGUAGE: Record<AppLocale, string> = {
  'pt-BR': 'pt-BR',
  'es-AR': 'es-US',
  en: 'en-US',
};

export function speechVoice(locale: AppLocale, voice: string) {
  const languageCode = VOICE_LANGUAGE[locale];
  return { languageCode, voiceName: `${languageCode}-Chirp3-HD-${voice}` };
}

/** Espaços repetidos não mudam a fala: o mesmo texto vira o mesmo arquivo. */
export function normalizeSpeechText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Onde fica o MP3 de um texto numa voz: o mesmo texto na mesma voz nunca é gerado duas vezes. */
export function speechKey(voiceName: string, text: string): string {
  const hash = createHash('sha256').update(`${voiceName}\n${text}`).digest('hex');
  return `oral-speech/${hash}.mp3`;
}

/** O mês da cota, em UTC: "2026-12". */
export function usageMonth(date: Date): string {
  return date.toISOString().slice(0, 7);
}

const GLOBAL_SCOPE = 'all';

/**
 * A voz do professor pela nuvem. O áudio de cada texto é gerado uma vez e guardado no storage;
 * só o que ainda não existe gasta cota do Google. Sem credencial, com a cota do mês gasta (a geral
 * ou a do aluno) ou com o Google fora do ar, devolve null e o web usa a voz do navegador.
 */
@Injectable()
export class OralSpeechService {
  private readonly logger = new Logger(OralSpeechService.name);
  private readonly voice: string;
  private readonly monthlyCap: number;
  private readonly userCap: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly tts: GoogleTtsClient,
    config: ConfigService<Env, true>,
  ) {
    this.voice = config.get('ORAL_VOICE', { infer: true });
    this.monthlyCap = config.get('ORAL_VOICE_MONTHLY_CHARS', { infer: true });
    this.userCap = config.get('ORAL_VOICE_USER_MONTHLY_CHARS', { infer: true });
  }

  async speak(
    userId: string,
    sessionId: string,
    line: OralSpeechDto,
    acceptLanguage: string | undefined,
  ): Promise<Buffer | null> {
    const session = await this.prisma.oralSession.findFirst({
      where: { id: sessionId, userId },
      select: { user: { select: { language: true } } },
    });
    if (!session) {
      throw new AppException({
        code: ErrorCode.ORAL_SESSION_NOT_FOUND,
        message: 'Sessão não encontrada.',
        status: HttpStatus.NOT_FOUND,
      });
    }

    const text = normalizeSpeechText(line.text);
    if (!text) return null;
    const { languageCode, voiceName } = speechVoice(
      line.language ? oralLocale(line.language) : userLocale(session.user.language, acceptLanguage),
      this.voice,
    );
    const key = speechKey(voiceName, text);

    try {
      return await this.storage.getObject(key);
    } catch (err) {
      if (!(err instanceof StorageObjectNotFoundError)) {
        this.logger.warn(`Storage falhou ao ler ${key}: ${(err as Error).message}`);
        return null;
      }
    }

    if (!this.tts.available || this.monthlyCap === 0) return null;
    const month = usageMonth(new Date());
    if (!(await this.reserve(userId, month, text.length))) return null;

    let audio: Buffer;
    try {
      audio = await this.tts.synthesize({ text, languageCode, voiceName });
    } catch (err) {
      await this.release(userId, month, text.length);
      this.logger.warn(`Voz do Google indisponível: ${(err as Error).message}`);
      return null;
    }

    try {
      await this.storage.putObject({ key, body: audio, contentType: 'audio/mpeg' });
    } catch (err) {
      // O áudio já foi pago: entrega assim mesmo; da próxima vez gera de novo.
      this.logger.warn(`Storage falhou ao guardar ${key}: ${(err as Error).message}`);
    }
    return audio;
  }

  /** Soma `chars` ao contador (cria no primeiro uso do mês) e devolve o total, numa instrução só. */
  private async add(scope: string, month: string, chars: number): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ chars: number }[]>`
      INSERT INTO "OralSpeechUsage" ("scope", "month", "chars", "updatedAt")
      VALUES (${scope}, ${month}, ${chars}, NOW())
      ON CONFLICT ("scope", "month")
      DO UPDATE SET "chars" = "OralSpeechUsage"."chars" + EXCLUDED."chars", "updatedAt" = NOW()
      RETURNING "chars"`;
    return Number(rows[0]?.chars ?? 0);
  }

  /** Reserva antes de chamar o Google; passou de um dos tetos, desfaz e recusa. */
  private async reserve(userId: string, month: string, chars: number): Promise<boolean> {
    if (this.userCap > 0 && (await this.add(userId, month, chars)) > this.userCap) {
      await this.add(userId, month, -chars);
      return false;
    }
    if ((await this.add(GLOBAL_SCOPE, month, chars)) > this.monthlyCap) {
      await this.release(userId, month, chars);
      return false;
    }
    return true;
  }

  private async release(userId: string, month: string, chars: number): Promise<void> {
    await this.add(GLOBAL_SCOPE, month, -chars);
    if (this.userCap > 0) await this.add(userId, month, -chars);
  }
}
