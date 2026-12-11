import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../../config/env';
import { OralAiClient } from './oral-ai.client';

export interface RubricRequestItem {
  question: string;
  /** null: o arquivo não trouxe resposta; a IA escreve uma. */
  answer: string | null;
}

export interface RubricResultItem {
  answer: string;
  points: string[];
}

export const RUBRIC_SYSTEM = `You prepare questions for a university oral exam, mostly in medicine and other health courses. For each item you receive a question and, when available, the reference answer from the student's own material.

For each item:
- "answer": if a reference answer was given, return it unchanged. If not, write a correct, concise reference answer that a top student would say, in two to five sentences, using standard textbook knowledge.
- "points": three to six key points the examiner expects to hear, taken only from the reference answer. Each point is one idea that can be checked on its own, at most fifteen words.

Write in the same language as the question, as plain text: no markdown, lists, parentheses or abbreviations. Return one entry per item, with its "index".`;

const RUBRIC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'answer', 'points'],
        properties: {
          index: { type: 'integer' },
          answer: { type: 'string' },
          points: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

const RawRubric = z.object({
  items: z.array(
    z.object({ index: z.number().int(), answer: z.string(), points: z.array(z.string()) }),
  ),
});

function tag(text: string): string {
  return text.replace(/<\/?\s*(item|question|reference_answer)\b[^>]*>/gi, ' ');
}

// Completa resposta e pontos das perguntas que vieram sem eles no arquivo (plano B do formato).
@Injectable()
export class OralRubricWriter {
  constructor(
    private readonly ai: OralAiClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  get available(): boolean {
    return this.ai.available;
  }

  /** Um lote pequeno (até ~15 itens). Devolve na mesma ordem; item que faltar vem como null. */
  async write(items: RubricRequestItem[]): Promise<Array<RubricResultItem | null>> {
    const user = items
      .map(
        (item, i) => `<item index="${i + 1}">
<question>${tag(item.question)}</question>
<reference_answer>${item.answer ? tag(item.answer) : '(none: write one)'}</reference_answer>
</item>`,
      )
      .join('\n\n');

    const raw = await this.ai.json({
      model: this.config.get('ORAL_GRADER_MODEL', { infer: true }),
      system: RUBRIC_SYSTEM,
      user,
      schema: RUBRIC_SCHEMA,
      validate: RawRubric,
      maxTokens: 16000,
      timeoutMs: 120_000,
    });

    const byIndex = new Map(raw.items.map((r) => [r.index, r]));
    return items.map((item, i) => {
      const r = byIndex.get(i + 1);
      if (!r) return null;
      const points = r.points.map((p) => p.trim()).filter((p) => p.length > 0);
      // Resposta do arquivo nunca é trocada pela da IA.
      const answer = item.answer ?? r.answer.trim();
      if (!answer || points.length === 0) return null;
      return { answer, points };
    });
  }
}
