// Taxa de acerto = (Dificil + Acertei + Facil) / total de avaliacoes, em % inteiro. Null sem avaliacoes.
export interface RatingCounts {
  again: number;
  hard: number;
  good: number;
  easy: number;
}

export function accuracyPct(counts: RatingCounts): number | null {
  const right = counts.hard + counts.good + counts.easy;
  const total = counts.again + right;
  if (total === 0) return null;
  return Math.round((right * 100) / total);
}
