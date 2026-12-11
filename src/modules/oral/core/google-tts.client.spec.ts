import { createVerify, generateKeyPairSync } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env';
import {
  GoogleTtsClient,
  GoogleTtsError,
  parseServiceAccount,
  serviceAccountAssertion,
} from './google-tts.client';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const ACCOUNT_JSON = JSON.stringify({
  type: 'service_account',
  client_email: 'voz@projeto.iam.gserviceaccount.com',
  private_key: PEM,
});

function client(values: Partial<Env>) {
  const config = { get: (k: keyof Env) => values[k] } as unknown as ConfigService<Env, true>;
  return new GoogleTtsClient(config);
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('GoogleTtsClient', () => {
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('lê a conta de serviço em JSON puro ou em base64', () => {
    const plain = parseServiceAccount(ACCOUNT_JSON);
    expect(plain.client_email).toBe('voz@projeto.iam.gserviceaccount.com');
    expect(parseServiceAccount(Buffer.from(ACCOUNT_JSON).toString('base64'))).toEqual(plain);
    expect(() => parseServiceAccount('{"client_email":"x"}')).toThrow(/private_key/);
  });

  it('assina o JWT da conta de serviço com RS256', () => {
    const jwt = serviceAccountAssertion(parseServiceAccount(ACCOUNT_JSON), 1_800_000_000);
    const [header = '', claims = '', signature = ''] = jwt.split('.');
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      iss: 'voz@projeto.iam.gserviceaccount.com',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
  });

  it('sem credencial fica indisponível', async () => {
    const c = client({});
    expect(c.available).toBe(false);
    await expect(
      c.synthesize({ text: 'Oi', languageCode: 'pt-BR', voiceName: 'pt-BR-Chirp3-HD-Charon' }),
    ).rejects.toBeInstanceOf(GoogleTtsError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('com chave de API, pede MP3 da voz e devolve o áudio', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ audioContent: Buffer.from('mp3').toString('base64') }),
    );
    const audio = await client({ GOOGLE_TTS_API_KEY: 'chave' }).synthesize({
      text: 'Oi',
      languageCode: 'pt-BR',
      voiceName: 'pt-BR-Chirp3-HD-Charon',
    });

    expect(audio.toString()).toBe('mp3');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://texttospeech.googleapis.com/v1/text:synthesize?key=chave');
    expect(JSON.parse(init.body as string)).toEqual({
      input: { text: 'Oi' },
      voice: { languageCode: 'pt-BR', name: 'pt-BR-Chirp3-HD-Charon' },
      audioConfig: { audioEncoding: 'MP3' },
    });
  });

  it('com conta de serviço, troca o JWT por um token e o reaproveita', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: 'token-1', expires_in: 3600 }))
      .mockImplementation(() =>
        Promise.resolve(jsonResponse({ audioContent: Buffer.from('mp3').toString('base64') })),
      );
    const c = client({ GOOGLE_TTS_CREDENTIALS: ACCOUNT_JSON, GOOGLE_TTS_API_KEY: 'ignorada' });
    const input = { text: 'Oi', languageCode: 'pt-BR', voiceName: 'pt-BR-Chirp3-HD-Charon' };

    await c.synthesize(input);
    await c.synthesize(input);

    const urls = fetchMock.mock.calls.map(([u]) => u);
    expect(urls).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://texttospeech.googleapis.com/v1/text:synthesize',
      'https://texttospeech.googleapis.com/v1/text:synthesize',
    ]);
    const headers = fetchMock.mock.calls[1]![1].headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer token-1');
  });

  it('erro do Google vira GoogleTtsError com o status', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'API desligada' } }, 403));
    await expect(
      client({ GOOGLE_TTS_API_KEY: 'chave' }).synthesize({
        text: 'Oi',
        languageCode: 'pt-BR',
        voiceName: 'pt-BR-Chirp3-HD-Charon',
      }),
    ).rejects.toThrow(/403/);
  });
});
