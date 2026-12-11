import type { AppLocale } from '../../../common/i18n/locale';
import { OralLanguage } from '../../../generated/prisma/enums';

const LOCALE: Record<OralLanguage, AppLocale> = {
  PT_BR: 'pt-BR',
  ES_AR: 'es-AR',
  EN: 'en',
};

export function oralLocale(language: OralLanguage): AppLocale {
  return LOCALE[language];
}

// Palavras curtas e frequentes que só um dos três idiomas usa. As que existem em dois ("no",
// "como", "para", "do", "as", "o") ficam de fora: não dizem nada.
const WORDS: Record<OralLanguage, ReadonlySet<string>> = {
  PT_BR: new Set(
    (
      'os um uma umas uns em da dos das na nas ao aos à às com não é são e ou mais você qual quais ' +
      'quando pelo pela pelos pelas seu sua seus suas isso esse essa estão tem têm foi ' +
      'também até já só quem onde porque há num numa dele dela'
    ).split(' '),
  ),
  ES_AR: new Set(
    (
      'el los las un una unas unos en del al con y es son más usted vos cuál cuáles qué cómo ' +
      'cuándo dónde quién su sus lo le les ese esa están tiene tienen fue hay también ' +
      'hasta ya sólo pero según sin la'
    ).split(' '),
  ),
  EN: new Set(
    (
      'the of and is are what which how when where who why to in on with for from by an it its ' +
      'this that does did was were be or not between you your their there has have can'
    ).split(' '),
  ),
};

// Marcas que não aparecem nos outros dois: valem mais que uma palavra solta.
const MARKS: ReadonlyArray<[OralLanguage, RegExp]> = [
  ['PT_BR', /[ãõçêôâ]/g],
  ['ES_AR', /[ñ¿¡]|ción(?!\p{L})|ciones(?!\p{L})/gu],
];
const MARK_WEIGHT = 2;

/**
 * O idioma de um conjunto de perguntas, pelas palavras comuns e pelos acentos, sem IA. `null`
 * quando não dá para dizer (texto vazio, só siglas ou empate): aí vale o idioma do app.
 */
export function detectOralLanguage(texts: Iterable<string>): OralLanguage | null {
  const score: Record<OralLanguage, number> = { PT_BR: 0, ES_AR: 0, EN: 0 };
  const languages = Object.values(OralLanguage);
  for (const raw of texts) {
    const text = raw.normalize('NFC').toLowerCase();
    for (const word of text.match(/\p{L}+/gu) ?? []) {
      for (const language of languages) if (WORDS[language].has(word)) score[language] += 1;
    }
    for (const [language, mark] of MARKS) {
      score[language] += (text.match(mark)?.length ?? 0) * MARK_WEIGHT;
    }
  }
  const [first, second] = languages
    .map((language) => ({ language, score: score[language] }))
    .sort((a, b) => b.score - a.score);
  if (!first || first.score === 0 || first.score === second?.score) return null;
  return first.language;
}
