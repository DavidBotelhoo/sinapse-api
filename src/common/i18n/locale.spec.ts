import { negotiateLocale, userLocale } from './locale';

describe('idioma da pessoa', () => {
  it.each([
    ['pt-BR,pt;q=0.9', 'pt-BR'],
    ['pt-PT', 'pt-BR'],
    ['es-MX,es;q=0.9,en;q=0.8', 'es-AR'],
    ['en-GB,en;q=0.9', 'en'],
    ['fr-FR,de;q=0.8', 'es-AR'],
    ['fr-FR,en;q=0.5,pt;q=0.7', 'pt-BR'],
    ['', 'es-AR'],
    [undefined, 'es-AR'],
  ])('Accept-Language %p → %s', (header, expected) => {
    expect(negotiateLocale(header)).toBe(expected);
  });

  it('a escolha da conta vale mais que o dispositivo', () => {
    expect(userLocale('EN', 'pt-BR')).toBe('en');
    expect(userLocale('PT_BR', 'es-AR')).toBe('pt-BR');
  });

  it('"Padrão (do sistema)" segue o dispositivo', () => {
    expect(userLocale('SYSTEM', 'en-US')).toBe('en');
    expect(userLocale('SYSTEM', undefined)).toBe('es-AR');
  });
});
