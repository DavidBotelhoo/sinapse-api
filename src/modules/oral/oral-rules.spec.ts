import { computeMastery, effectiveScore, pickOralQuestions } from './oral-rules';
import { normalizeGrading, scoreGrading } from './core/oral-grader';

// Sequência fixa no lugar do Math.random.
function sequence(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
}

describe('pickOralQuestions', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));

  it('nunca respondidas primeiro, depois da menor para a maior nota', () => {
    const scores = new Map([
      ['a', 0.9],
      ['b', 0.2],
      ['d', 0.5],
    ]);
    const picked = pickOralQuestions(ids, scores, 5, sequence([0.1, 0.2, 0.3, 0.4, 0.5]));
    expect(picked).toEqual(['c', 'e', 'b', 'd', 'a']);
  });

  it('corta no tamanho pedido', () => {
    expect(pickOralQuestions(ids, new Map(), 2)).toHaveLength(2);
    expect(pickOralQuestions(ids, new Map(), 0)).toEqual([]);
  });

  it('tamanho maior que o tema: devolve todas', () => {
    expect(pickOralQuestions(ids.slice(0, 3), new Map(), 10)).toHaveLength(3);
  });

  it('empates seguem o sorteio', () => {
    const picked = pickOralQuestions(ids.slice(0, 3), new Map(), 3, sequence([0.9, 0.1, 0.5]));
    expect(picked).toEqual(['b', 'c', 'a']);
  });
});

describe('computeMastery', () => {
  const questions = [
    { id: 'q1', topic: 'Nematódeos' },
    { id: 'q2', topic: 'Nematódeos' },
    { id: 'q3', topic: 'Protozoários' },
    { id: 'q4', topic: null },
  ];

  it('média das respondidas por tema e no conjunto, em 0..100', () => {
    const result = computeMastery(
      questions,
      new Map([
        ['q1', 1],
        ['q2', 0.5],
        ['q3', 0.25],
      ]),
    );
    expect(result).toEqual({
      questionCount: 4,
      answeredCount: 3,
      mastery: 58,
      topics: [
        { topic: 'Nematódeos', questionCount: 2, answeredCount: 2, mastery: 75 },
        { topic: 'Protozoários', questionCount: 1, answeredCount: 1, mastery: 25 },
        { topic: null, questionCount: 1, answeredCount: 0, mastery: null },
      ],
    });
  });

  it('sem respostas: domínio null', () => {
    expect(computeMastery(questions, new Map()).mastery).toBeNull();
  });
});

describe('effectiveScore', () => {
  it('vale a nota da revisão quando houve contestação', () => {
    expect(effectiveScore({ score: 0.25, reviewScore: 0.75 })).toBe(0.75);
    expect(effectiveScore({ score: 0.25, reviewScore: null })).toBe(0.25);
  });
});

describe('correção: normalizeGrading e scoreGrading', () => {
  it('ordena pela rubrica, ponto pulado conta como ausente e a nota sai do código', () => {
    const grading = normalizeGrading(
      {
        points: [
          { index: 3, status: 'partial', note: 'Faltou tratar a família.' },
          { index: 1, status: 'covered', note: 'qualquer coisa' },
        ],
        errors: ['  ', 'Disse que é transmitido por mosquito.'],
        feedback: ' Bem no diagnóstico. ',
        followUp: 'E quem mais você trataria?',
      },
      3,
    );
    expect(grading).toEqual({
      points: [
        { status: 'covered', note: null },
        { status: 'missing', note: null },
        { status: 'partial', note: 'Faltou tratar a família.' },
      ],
      errors: ['Disse que é transmitido por mosquito.'],
      feedback: 'Bem no diagnóstico.',
      followUp: 'E quem mais você trataria?',
    });
    expect(scoreGrading(grading)).toBe(0.5);
  });

  it('tudo coberto: sem repergunta e nota 1', () => {
    const grading = normalizeGrading(
      {
        points: [{ index: 1, status: 'covered', note: '' }],
        errors: [],
        feedback: 'Perfeito.',
        followUp: 'Pergunta que não deveria vir',
      },
      1,
    );
    expect(grading.followUp).toBeNull();
    expect(scoreGrading(grading)).toBe(1);
  });
});
