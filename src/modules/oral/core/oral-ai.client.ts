import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import type { Env } from '../../../config/env';

/** Sem chave configurada, ou a API do Claude fora do ar / recusando: a correção fica indisponível. */
export class OralAiUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OralAiUnavailableError';
  }
}

export interface JsonRequest<T> {
  model: string;
  system: string;
  user: string;
  /** JSON Schema da saída (structured outputs): additionalProperties false e tudo required. */
  schema: Record<string, unknown>;
  /** Validação da resposta já em JSON. */
  validate: z.ZodType<T>;
  maxTokens: number;
  timeoutMs: number;
}

// Modelos com fallback no servidor quando o filtro de segurança recusa (refusal). O Haiku não tem.
const SERVER_FALLBACK = /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/;

// Cliente fino do Claude para o modo Oral: uma chamada que devolve JSON validado.
@Injectable()
export class OralAiClient {
  private readonly logger = new Logger(OralAiClient.name);
  private readonly client: Anthropic | null;

  constructor(config: ConfigService<Env, true>) {
    const apiKey = config.get('ANTHROPIC_API_KEY', { infer: true });
    this.client = apiKey ? new Anthropic({ apiKey }) : null;
    if (!this.client) {
      this.logger.warn('ANTHROPIC_API_KEY vazia: a correção do modo Oral fica indisponível.');
    }
  }

  get available(): boolean {
    return this.client !== null;
  }

  async json<T>(req: JsonRequest<T>): Promise<T> {
    if (!this.client) throw new OralAiUnavailableError('ANTHROPIC_API_KEY não configurada.');

    const fallback = SERVER_FALLBACK.test(req.model);
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await this.client.beta.messages.create(
        {
          model: req.model,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: [{ role: 'user', content: req.user }],
          thinking: { type: 'adaptive' },
          output_config: {
            effort: 'low',
            format: { type: 'json_schema', schema: req.schema },
          },
          // Se o filtro recusar, o próprio servidor tenta de novo num modelo adequado.
          ...(fallback
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
        },
        { timeout: req.timeoutMs },
      );
    } catch (err) {
      throw new OralAiUnavailableError('Falha ao chamar a API do Claude.', { cause: err });
    }

    if (response.stop_reason === 'refusal') {
      throw new OralAiUnavailableError(
        `Recusado pelo modelo (${response.stop_details?.category ?? 'sem categoria'}).`,
      );
    }
    if (response.stop_reason === 'max_tokens') {
      throw new OralAiUnavailableError('Resposta do modelo cortada (max_tokens).');
    }

    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      throw new OralAiUnavailableError('O modelo não devolveu JSON.', { cause: err });
    }
    const parsed = req.validate.safeParse(raw);
    if (!parsed.success) {
      throw new OralAiUnavailableError('JSON do modelo fora do formato.', { cause: parsed.error });
    }
    return parsed.data;
  }
}
