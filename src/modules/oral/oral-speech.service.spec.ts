import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env';
import type { PrismaService } from '../../prisma/prisma.service';
import { StorageObjectNotFoundError, type StorageService } from '../storage/storage.service';
import type { GoogleTtsClient } from './core/google-tts.client';
import {
  OralSpeechService,
  normalizeSpeechText,
  speechKey,
  speechVoice,
  usageMonth,
} from './oral-speech.service';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const MP3 = Buffer.from('mp3');

function setup(opts: { monthly?: number; perUser?: number; available?: boolean } = {}) {
  const usage = new Map<string, number>();
  const queryRaw = jest.fn(
    (_strings: TemplateStringsArray, scope: string, month: string, chars: number) => {
      const key = `${scope}|${month}`;
      const total = (usage.get(key) ?? 0) + chars;
      usage.set(key, total);
      return Promise.resolve([{ chars: total }]);
    },
  );
  const findFirst = jest.fn().mockResolvedValue({ user: { language: 'PT_BR' } });
  const prisma = { $queryRaw: queryRaw, oralSession: { findFirst } } as unknown as PrismaService;

  const files = new Map<string, Buffer>();
  const getObject = jest.fn((key: string) => {
    const file = files.get(key);
    return file ? Promise.resolve(file) : Promise.reject(new StorageObjectNotFoundError(key));
  });
  const putObject = jest.fn((input: { key: string; body: Buffer }) => {
    files.set(input.key, input.body);
    return Promise.resolve();
  });
  const storage = { getObject, putObject } as unknown as StorageService;

  const synthesize = jest.fn().mockResolvedValue(MP3);
  const tts = { available: opts.available ?? true, synthesize } as unknown as GoogleTtsClient;

  const values: Partial<Env> = {
    ORAL_VOICE: 'Charon',
    ORAL_VOICE_MONTHLY_CHARS: opts.monthly ?? 1000,
    ORAL_VOICE_USER_MONTHLY_CHARS: opts.perUser ?? 100,
  };
  const config = { get: (k: keyof Env) => values[k] } as unknown as ConfigService<Env, true>;

  const service = new OralSpeechService(prisma, storage, tts, config);
  const month = usageMonth(new Date());
  const used = (scope: string) => usage.get(`${scope}|${month}`) ?? 0;
  return { service, synthesize, findFirst, putObject, used, files };
}

describe('voz do professor: regras puras', () => {
  it('usa a voz do idioma, com o es-AR na voz dos Estados Unidos', () => {
    expect(speechVoice('pt-BR', 'Charon')).toEqual({
      languageCode: 'pt-BR',
      voiceName: 'pt-BR-Chirp3-HD-Charon',
    });
    expect(speechVoice('es-AR', 'Orus').voiceName).toBe('es-US-Chirp3-HD-Orus');
    expect(speechVoice('en', 'Charon').languageCode).toBe('en-US');
  });

  it('o mesmo texto na mesma voz é o mesmo arquivo; outra voz, outro arquivo', () => {
    const text = normalizeSpeechText('  Próxima   pergunta.\n');
    expect(text).toBe('Próxima pergunta.');
    expect(speechKey('pt-BR-Chirp3-HD-Charon', text)).toBe(
      speechKey('pt-BR-Chirp3-HD-Charon', 'Próxima pergunta.'),
    );
    expect(speechKey('pt-BR-Chirp3-HD-Charon', text)).not.toBe(
      speechKey('es-US-Chirp3-HD-Charon', text),
    );
    expect(speechKey('x', text)).toMatch(/^oral-speech\/[0-9a-f]{64}\.mp3$/);
  });

  it('conta o mês em UTC', () => {
    expect(usageMonth(new Date('2026-12-31T23:30:00-03:00'))).toBe('2027-01');
  });
});

describe('OralSpeechService', () => {
  it('a fala com idioma usa a voz dele, não a do app', async () => {
    const { service, synthesize } = setup();
    const line = { text: '¿Qué es Internet?', language: 'ES_AR' as const };
    await service.speak(USER, SESSION, line, 'pt-BR');
    expect(synthesize).toHaveBeenCalledWith({
      text: line.text,
      languageCode: 'es-US',
      voiceName: 'es-US-Chirp3-HD-Charon',
    });
  });

  it('gera, guarda e conta os caracteres; a segunda vez vem do storage sem gastar cota', async () => {
    const { service, synthesize, putObject, used } = setup();

    await expect(
      service.speak(USER, SESSION, { text: 'Olá, pode sentar.' }, 'pt-BR'),
    ).resolves.toBe(MP3);
    expect(synthesize).toHaveBeenCalledWith({
      text: 'Olá, pode sentar.',
      languageCode: 'pt-BR',
      voiceName: 'pt-BR-Chirp3-HD-Charon',
    });
    expect(putObject).toHaveBeenCalledWith(expect.objectContaining({ contentType: 'audio/mpeg' }));
    expect(used('all')).toBe(17);
    expect(used(USER)).toBe(17);

    await expect(
      service.speak(USER, SESSION, { text: 'Olá,  pode sentar. ' }, 'pt-BR'),
    ).resolves.toBe(MP3);
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect(used('all')).toBe(17);
  });

  it('sessão de outra pessoa responde 404', async () => {
    const { service, findFirst } = setup();
    findFirst.mockResolvedValueOnce(null);
    const err = (await service
      .speak(USER, SESSION, { text: 'Oi' }, undefined)
      .catch((e: unknown) => e)) as {
      getStatus: () => number;
      getResponse: () => unknown;
    };
    expect(err.getStatus()).toBe(404);
    expect(err.getResponse()).toMatchObject({ error: { code: 'ORAL_SESSION_NOT_FOUND' } });
  });

  it('passou do teto do aluno: devolve null, não chama o Google e desfaz a reserva', async () => {
    const { service, synthesize, used } = setup({ perUser: 10 });
    await expect(
      service.speak(USER, SESSION, { text: 'Uma frase com mais de dez letras.' }, 'pt-BR'),
    ).resolves.toBeNull();
    expect(synthesize).not.toHaveBeenCalled();
    expect(used(USER)).toBe(0);
    expect(used('all')).toBe(0);
  });

  it('passou do teto do mês: devolve null e desfaz as duas reservas', async () => {
    const { service, synthesize, used } = setup({ monthly: 10, perUser: 1000 });
    await expect(
      service.speak(USER, SESSION, { text: 'Uma frase com mais de dez letras.' }, 'pt-BR'),
    ).resolves.toBeNull();
    expect(synthesize).not.toHaveBeenCalled();
    expect(used('all')).toBe(0);
    expect(used(USER)).toBe(0);
  });

  it('com o teto do mês em 0, ou sem credencial, nem tenta', async () => {
    for (const opts of [{ monthly: 0 }, { available: false }]) {
      const { service, synthesize, used } = setup(opts);
      await expect(service.speak(USER, SESSION, { text: 'Oi' }, 'pt-BR')).resolves.toBeNull();
      expect(synthesize).not.toHaveBeenCalled();
      expect(used('all')).toBe(0);
    }
  });

  it('o Google falhou: devolve null e devolve a cota reservada', async () => {
    const { service, synthesize, used, files } = setup();
    synthesize.mockRejectedValueOnce(new Error('503'));
    await expect(service.speak(USER, SESSION, { text: 'Oi' }, 'pt-BR')).resolves.toBeNull();
    expect(used('all')).toBe(0);
    expect(used(USER)).toBe(0);
    expect(files.size).toBe(0);
  });

  it('sem teto por aluno (0), só o total do mês conta', async () => {
    const { service, used } = setup({ perUser: 0 });
    await service.speak(USER, SESSION, { text: 'Oi' }, 'pt-BR');
    expect(used('all')).toBe(2);
    expect(used(USER)).toBe(0);
  });
});
