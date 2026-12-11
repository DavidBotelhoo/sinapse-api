import type { AppLocale } from '../../../common/i18n/locale';

/** Uma pergunta do Oral como sai do arquivo, já completa (ou marcada para revisar). */
// `type` (e não `interface`) para caber no Json do Prisma (InputJsonValue).
export type OralImportItem = {
  topic: string | null;
  question: string;
  /** Vazio quando o arquivo não trouxe e a IA não conseguiu completar. */
  answer: string;
  /** Vazio quando o arquivo não trouxe e a IA não conseguiu completar. */
  points: string[];
  /** Resposta ou pontos escritos pela IA: o aluno deve revisar. */
  aiGenerated: boolean;
};

export type OralPointStatus = 'covered' | 'partial' | 'missing';

/** A correção de uma resposta, na ordem dos pontos da rubrica. */
export type OralGrading = {
  points: Array<{ status: OralPointStatus; note: string | null }>;
  errors: string[];
  feedback: string;
  followUp: string | null;
};

export interface OralGradeInput {
  /** O idioma em que o professor comenta (o das perguntas). A resposta pode vir em outro. */
  locale: AppLocale;
  question: string;
  answer: string;
  points: string[];
  transcript: string;
}

/** Correção inicial (modelo rápido) ou revisão pedida pelo aluno (modelo mais forte). */
export type OralGraderTier = 'grader' | 'review';

export interface OralGradeResult {
  grading: OralGrading;
  /** 0..1: coberto vale 1, parcial 0,5, ausente 0. */
  score: number;
  model: string;
}
