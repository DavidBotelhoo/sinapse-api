import { accuracyPct } from './accuracy';

describe('taxa de acerto', () => {
  it('(Dificil + Acertei + Facil) / total', () => {
    expect(accuracyPct({ again: 1, hard: 1, good: 2, easy: 0 })).toBe(75);
    expect(accuracyPct({ again: 4, hard: 6, good: 8, easy: 2 })).toBe(80);
  });

  it('Facil conta como acerto', () => {
    expect(accuracyPct({ again: 1, hard: 0, good: 0, easy: 3 })).toBe(75);
  });

  it('arredonda para inteiro', () => {
    expect(accuracyPct({ again: 1, hard: 0, good: 2, easy: 0 })).toBe(67);
  });

  it('extremos', () => {
    expect(accuracyPct({ again: 3, hard: 0, good: 0, easy: 0 })).toBe(0);
    expect(accuracyPct({ again: 0, hard: 2, good: 5, easy: 1 })).toBe(100);
  });

  it('sem avaliacoes = null', () => {
    expect(accuracyPct({ again: 0, hard: 0, good: 0, easy: 0 })).toBeNull();
  });
});
