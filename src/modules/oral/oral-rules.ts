// Regras puras do modo Oral: sorteio das perguntas de uma sessão e domínio por tema.

/** Perguntas por sessão quando o aluno não escolhe. */
export const DEFAULT_SESSION_SIZE = 5;
export const MAX_SESSION_SIZE = 20;

export interface OralCandidate {
  id: string;
}

/**
 * Sorteia as perguntas da sessão, priorizando o que o aluno menos domina:
 * 1. as nunca respondidas, em ordem aleatória;
 * 2. as respondidas, da menor para a maior nota da última tentativa (empate: aleatório).
 * `lastScores`: nota (0..1) da última tentativa de cada pergunta respondida.
 */
export function pickOralQuestions(
  candidates: OralCandidate[],
  lastScores: ReadonlyMap<string, number>,
  size: number,
  random: () => number = Math.random,
): string[] {
  const keyed = candidates.map((c) => ({ id: c.id, score: lastScores.get(c.id), tie: random() }));
  keyed.sort((a, b) => {
    if (a.score === undefined && b.score !== undefined) return -1;
    if (a.score !== undefined && b.score === undefined) return 1;
    if (a.score !== undefined && b.score !== undefined && a.score !== b.score) {
      return a.score - b.score;
    }
    return a.tie - b.tie;
  });
  return keyed.slice(0, Math.max(0, size)).map((k) => k.id);
}

export interface MasteryQuestion {
  id: string;
  topic: string | null;
}

export interface TopicMastery {
  topic: string | null;
  questionCount: number;
  answeredCount: number;
  /** 0..100: média da última tentativa das perguntas respondidas; null sem nenhuma resposta. */
  mastery: number | null;
}

export interface SetMastery {
  questionCount: number;
  answeredCount: number;
  mastery: number | null;
  /** Na ordem em que os temas aparecem no conjunto. */
  topics: TopicMastery[];
}

function average(scores: number[]): number | null {
  if (scores.length === 0) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100);
}

/**
 * Domínio do conjunto e de cada tema. Conta só a última tentativa de cada pergunta (o aluno
 * melhora e a nota acompanha). Pergunta nunca respondida não entra na média: a tela mostra
 * "N de M respondidas" ao lado.
 */
export function computeMastery(
  questions: MasteryQuestion[],
  lastScores: ReadonlyMap<string, number>,
): SetMastery {
  const byTopic = new Map<string | null, { count: number; scores: number[] }>();
  const all: number[] = [];
  for (const q of questions) {
    let group = byTopic.get(q.topic);
    if (!group) {
      group = { count: 0, scores: [] };
      byTopic.set(q.topic, group);
    }
    group.count += 1;
    const score = lastScores.get(q.id);
    if (score !== undefined) {
      group.scores.push(score);
      all.push(score);
    }
  }
  return {
    questionCount: questions.length,
    answeredCount: all.length,
    mastery: average(all),
    topics: [...byTopic.entries()].map(([topic, g]) => ({
      topic,
      questionCount: g.count,
      answeredCount: g.scores.length,
      mastery: average(g.scores),
    })),
  };
}

/** Nota que vale para uma tentativa: a da revisão, se o aluno contestou. */
export function effectiveScore(attempt: { score: number; reviewScore: number | null }): number {
  return attempt.reviewScore ?? attempt.score;
}

/** Maior fala do professor gerada de uma vez (a pergunta, o comentário ou uma frase dele). */
export const MAX_SPEECH_CHARS = 600;
