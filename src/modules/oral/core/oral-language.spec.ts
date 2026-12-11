import { detectOralLanguage, oralLocale } from './oral-language';

describe('detectOralLanguage', () => {
  it.each([
    ['PT_BR', 'Quais são os sintomas da oxiúrose e como se faz o diagnóstico?'],
    ['ES_AR', '¿Cuáles son los síntomas de la oxiuriasis y cómo se hace el diagnóstico?'],
    ['EN', 'What are the symptoms of pinworm infection and how is it diagnosed?'],
    ['PT_BR', 'Qual a diferença entre memória RAM e armazenamento?'],
    ['ES_AR', 'Diferencia entre memoria RAM y almacenamiento'],
    ['ES_AR', 'Que es la celula y cuales son sus partes'],
    ['PT_BR', 'O que e uma celula e quais as suas partes'],
  ])('%s: %s', (expected, text) => {
    expect(detectOralLanguage([text])).toBe(expected);
  });

  it('decide pelo conjunto, mesmo com uma pergunta em outro idioma', () => {
    expect(
      detectOralLanguage([
        '¿Qué es la mitosis?',
        'O que é a meiose?',
        '¿Cuáles son las fases del ciclo celular?',
        '¿Dónde se sintetizan las proteínas?',
      ]),
    ).toBe('ES_AR');
  });

  it('reconhece acentos escritos com o sinal separado (texto de PDF)', () => {
    expect(detectOralLanguage(['Função do coração'.normalize('NFD')])).toBe('PT_BR');
  });

  it('não arrisca sem pistas', () => {
    expect(detectOralLanguage([])).toBeNull();
    expect(detectOralLanguage(['DNA', 'RNA?', 'HIV 1'])).toBeNull();
  });

  it('cada idioma vira o idioma do app', () => {
    expect(oralLocale('PT_BR')).toBe('pt-BR');
    expect(oralLocale('ES_AR')).toBe('es-AR');
    expect(oralLocale('EN')).toBe('en');
  });
});
