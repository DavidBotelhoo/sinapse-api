import type { LanguagePreference } from '../../generated/prisma/enums';

// Os idiomas do app, os mesmos do web (sinapse-web, src/i18n/config.ts). A regra também é a
// mesma: vale a escolha da conta; com "Padrão (do sistema)", o idioma do dispositivo, lido do
// Accept-Language; nenhum dos três, espanhol.
export type AppLocale = 'pt-BR' | 'es-AR' | 'en';

export const FALLBACK_LOCALE: AppLocale = 'es-AR';

const BY_PREFERENCE: Record<Exclude<LanguagePreference, 'SYSTEM'>, AppLocale> = {
  PT_BR: 'pt-BR',
  ES_AR: 'es-AR',
  EN: 'en',
};

export function localeFromPreference(preference: LanguagePreference): AppLocale | null {
  return preference === 'SYSTEM' ? null : BY_PREFERENCE[preference];
}

/** "es-MX,es;q=0.9,en;q=0.8" → "es-AR". Qualquer variante de pt, es ou en; nenhuma, espanhol. */
export function negotiateLocale(acceptLanguage: string | null | undefined): AppLocale {
  if (!acceptLanguage) return FALLBACK_LOCALE;
  const ranked = acceptLanguage
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const weight = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim().toLowerCase(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.tag && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);

  for (const { tag } of ranked) {
    const language = tag.split('-')[0];
    if (language === 'pt') return 'pt-BR';
    if (language === 'es') return 'es-AR';
    if (language === 'en') return 'en';
  }
  return FALLBACK_LOCALE;
}

/** O idioma de uma pessoa: o da conta ou, com "Padrão (do sistema)", o do dispositivo. */
export function userLocale(
  preference: LanguagePreference,
  acceptLanguage: string | null | undefined,
): AppLocale {
  return localeFromPreference(preference) ?? negotiateLocale(acceptLanguage);
}
