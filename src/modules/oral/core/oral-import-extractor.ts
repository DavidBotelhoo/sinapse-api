import { Injectable, Logger } from '@nestjs/common';
import { parseOralFile, type ParsedOralQuestion } from './oral-file-parser';
import { OralRubricWriter } from './oral-rubric-writer';
import type { OralImportItem } from './oral.types';

/** Perguntas por chamada à IA ao completar rubricas. */
export const RUBRIC_BATCH = 15;
/** Teto de perguntas completadas pela IA num arquivo (o resto fica para o aluno escrever). */
export const MAX_AI_COMPLETIONS = 300;

// Texto do arquivo → perguntas do Oral. O que veio sem resposta ou sem pontos a IA completa e
// marca como aiGenerated; se a IA falhar, a pergunta segue incompleta e a prévia pede para
// o aluno preencher.
@Injectable()
export class OralImportExtractor {
  private readonly logger = new Logger(OralImportExtractor.name);

  constructor(private readonly writer: OralRubricWriter) {}

  async extract(text: string): Promise<OralImportItem[]> {
    const parsed = parseOralFile(text);
    const items: OralImportItem[] = parsed.map((q) => ({
      topic: q.topic,
      question: q.question,
      answer: q.answer ?? '',
      points: q.points,
      aiGenerated: false,
    }));

    const incomplete = parsed
      .map((q, index) => ({ q, index }))
      .filter(({ q }) => needsRubric(q))
      .slice(0, MAX_AI_COMPLETIONS);
    if (incomplete.length === 0 || !this.writer.available) return items;

    for (let start = 0; start < incomplete.length; start += RUBRIC_BATCH) {
      const batch = incomplete.slice(start, start + RUBRIC_BATCH);
      try {
        const results = await this.writer.write(
          batch.map(({ q }) => ({ question: q.question, answer: q.answer })),
        );
        batch.forEach(({ index }, i) => {
          const r = results[i];
          const item = items[index];
          if (!r || !item) return;
          item.answer = r.answer;
          item.points = r.points;
          item.aiGenerated = true;
        });
      } catch (err) {
        // Sem IA nesse lote: as perguntas ficam para o aluno completar na prévia.
        this.logger.warn({ err, start }, 'Falha ao completar rubricas do Oral com a IA.');
      }
    }
    return items;
  }
}

function needsRubric(q: ParsedOralQuestion): boolean {
  return q.answer === null || q.points.length === 0;
}

/** Pergunta que o aluno precisa olhar na prévia: incompleta ou escrita pela IA. */
export function needsReview(item: OralImportItem): boolean {
  return item.aiGenerated || item.answer.trim().length === 0 || item.points.length === 0;
}
