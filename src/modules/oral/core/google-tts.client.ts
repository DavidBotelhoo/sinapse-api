import { createSign } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env';

/** Sem credencial, ou o Google recusando / fora do ar: a voz da nuvem fica indisponível. */
export class GoogleTtsError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GoogleTtsError';
  }
}

export interface SynthesizeInput {
  text: string;
  /** "pt-BR", "es-US", "en-US". */
  languageCode: string;
  /** "pt-BR-Chirp3-HD-Charon". */
  voiceName: string;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const SYNTHESIZE_URL = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const TIMEOUT_MS = 15_000;

/** O JSON da conta de serviço, em texto puro ou em base64 (mais fácil de colar no painel). */
export function parseServiceAccount(raw: string): ServiceAccount {
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const parsed = JSON.parse(text) as Partial<ServiceAccount>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('GOOGLE_TTS_CREDENTIALS: o JSON precisa de client_email e private_key.');
  }
  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key,
    ...(parsed.token_uri ? { token_uri: parsed.token_uri } : {}),
  };
}

const base64url = (input: string | Buffer) => Buffer.from(input).toString('base64url');

/** JWT assinado (RS256) que a conta de serviço troca por um token de acesso (OAuth 2.0). */
export function serviceAccountAssertion(account: ServiceAccount, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: account.token_uri ?? TOKEN_URL,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${base64url(signer.sign(account.private_key))}`;
}

// Cliente fino do Text-to-Speech do Google: texto → MP3.
@Injectable()
export class GoogleTtsClient {
  private readonly logger = new Logger(GoogleTtsClient.name);
  private readonly apiKey: string | undefined;
  private readonly account: ServiceAccount | null;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(config: ConfigService<Env, true>) {
    this.apiKey = config.get('GOOGLE_TTS_API_KEY', { infer: true });
    const credentials = config.get('GOOGLE_TTS_CREDENTIALS', { infer: true });
    let account: ServiceAccount | null = null;
    if (credentials) {
      try {
        account = parseServiceAccount(credentials);
      } catch (err) {
        this.logger.error(`GOOGLE_TTS_CREDENTIALS inválida: ${(err as Error).message}`);
      }
    }
    this.account = account;
    if (!this.available) {
      this.logger.warn('Sem credencial do Google: a voz do professor fica com o navegador.');
    }
  }

  get available(): boolean {
    return this.account !== null || Boolean(this.apiKey);
  }

  async synthesize(input: SynthesizeInput): Promise<Buffer> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    let url = SYNTHESIZE_URL;
    if (this.account) headers.authorization = `Bearer ${await this.accessToken(this.account)}`;
    else if (this.apiKey) url = `${SYNTHESIZE_URL}?key=${encodeURIComponent(this.apiKey)}`;
    else throw new GoogleTtsError('Sem credencial do Google.');

    const body = {
      input: { text: input.text },
      voice: { languageCode: input.languageCode, name: input.voiceName },
      audioConfig: { audioEncoding: 'MP3' },
    };
    const res = await this.post(url, headers, JSON.stringify(body));
    const json = (await res.json()) as { audioContent?: string };
    if (!json.audioContent) throw new GoogleTtsError('O Google respondeu sem áudio.');
    return Buffer.from(json.audioContent, 'base64');
  }

  private async accessToken(account: ServiceAccount): Promise<string> {
    const now = Date.now();
    if (this.token && this.token.expiresAt - 60_000 > now) return this.token.value;
    const assertion = serviceAccountAssertion(account, Math.floor(now / 1000));
    const res = await this.post(
      account.token_uri ?? TOKEN_URL,
      { 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    );
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) throw new GoogleTtsError('O Google não devolveu o token de acesso.');
    this.token = { value: json.access_token, expiresAt: now + (json.expires_in ?? 3600) * 1000 };
    return json.access_token;
  }

  private async post(
    url: string,
    headers: Record<string, string>,
    body: string,
  ): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new GoogleTtsError('O Google não respondeu.', { cause: err });
    }
    if (!res.ok) {
      // A mensagem do Google ajuda a achar credencial errada ou API desligada; a chave não vai junto.
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new GoogleTtsError(`O Google respondeu ${res.status}: ${detail}`);
    }
    return res;
  }
}
