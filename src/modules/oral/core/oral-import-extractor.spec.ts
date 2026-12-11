import { OralImportExtractor, needsReview } from './oral-import-extractor';
import type { OralRubricWriter, RubricRequestItem } from './oral-rubric-writer';

const FILE = `Tema: Nematódeos
P: Completa?
R: Resposta.
Pontos:
- Ponto
P: Sem pontos?
R: Resposta do arquivo.
P: Sem nada?`;

type WriteFn = (
  items: RubricRequestItem[],
) => Promise<Array<{ answer: string; points: string[] } | null>>;

function writer(impl: WriteFn, available = true): { w: OralRubricWriter; write: jest.Mock } {
  const write = jest.fn(impl);
  return { w: { available, write } as unknown as OralRubricWriter, write };
}

describe('OralImportExtractor', () => {
  it('a IA completa só as incompletas e elas ficam marcadas para revisar', async () => {
    const { w, write } = writer((items) =>
      Promise.resolve(
        items.map((i) => ({ answer: i.answer ?? 'Resposta da IA.', points: ['Ponto da IA'] })),
      ),
    );
    const items = await new OralImportExtractor(w).extract(FILE);

    expect(write).toHaveBeenCalledWith([
      { question: 'Sem pontos?', answer: 'Resposta do arquivo.' },
      { question: 'Sem nada?', answer: null },
    ]);
    expect(items).toEqual([
      {
        topic: 'Nematódeos',
        question: 'Completa?',
        answer: 'Resposta.',
        points: ['Ponto'],
        aiGenerated: false,
      },
      {
        topic: 'Nematódeos',
        question: 'Sem pontos?',
        answer: 'Resposta do arquivo.',
        points: ['Ponto da IA'],
        aiGenerated: true,
      },
      {
        topic: 'Nematódeos',
        question: 'Sem nada?',
        answer: 'Resposta da IA.',
        points: ['Ponto da IA'],
        aiGenerated: true,
      },
    ]);
    expect(items.map(needsReview)).toEqual([false, true, true]);
  });

  it('IA falhando: as perguntas seguem incompletas, sem derrubar a leitura', async () => {
    const { w } = writer(() => Promise.reject(new Error('fora do ar')));
    const items = await new OralImportExtractor(w).extract(FILE);
    expect(items[2]).toEqual({
      topic: 'Nematódeos',
      question: 'Sem nada?',
      answer: '',
      points: [],
      aiGenerated: false,
    });
    expect(items.map(needsReview)).toEqual([false, true, true]);
  });

  it('sem chave da IA: nem tenta', async () => {
    const { w, write } = writer(() => Promise.resolve([]), false);
    await new OralImportExtractor(w).extract(FILE);
    expect(write).not.toHaveBeenCalled();
  });
});
