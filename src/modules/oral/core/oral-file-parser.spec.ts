import { parseOralFile } from './oral-file-parser';

describe('parseOralFile', () => {
  it('lê tema, pergunta, resposta e pontos no formato do prompt', () => {
    const text = `
Tema: Nematódeos intestinais

P: Uma criança chega com coceira anal que piora à noite. O que você pensa?
R: O quadro sugere oxiúrose, causada pelo Enterobius vermicularis.
O diagnóstico é feito pela fita adesiva.
Pontos:
- Hipótese de oxiúrose por Enterobius vermicularis
- Diagnóstico pela fita adesiva
- Tratar toda a família

P: Qual é a complicação mais temida do Ascaris numa criança?
R: A obstrução intestinal por novelo de vermes.
Pontos:
- Obstrução intestinal por novelo de vermes
`;
    expect(parseOralFile(text)).toEqual([
      {
        topic: 'Nematódeos intestinais',
        question: 'Uma criança chega com coceira anal que piora à noite. O que você pensa?',
        answer:
          'O quadro sugere oxiúrose, causada pelo Enterobius vermicularis.\nO diagnóstico é feito pela fita adesiva.',
        points: [
          'Hipótese de oxiúrose por Enterobius vermicularis',
          'Diagnóstico pela fita adesiva',
          'Tratar toda a família',
        ],
      },
      {
        topic: 'Nematódeos intestinais',
        question: 'Qual é a complicação mais temida do Ascaris numa criança?',
        answer: 'A obstrução intestinal por novelo de vermes.',
        points: ['Obstrução intestinal por novelo de vermes'],
      },
    ]);
  });

  it('o tema vale até o próximo "Tema:"; antes do primeiro, fica sem tema', () => {
    const text = `P: Sem tema?
R: Sim.
Tema: A
P: Do A?
R: Sim.
Tema: B
P: Do B?
R: Sim.`;
    expect(parseOralFile(text).map((q) => q.topic)).toEqual([null, 'A', 'B']);
  });

  it('aceita os marcadores em espanhol e inglês', () => {
    const es = `Tema: Cestodos
Pregunta: ¿Cómo se contagia la teniasis?
Respuesta: Comiendo carne mal cocida.
Puntos clave:
- Carne de cerdo o vaca mal cocida`;
    const en = `Topic: Cestodes
Question: How is taeniasis acquired?
Answer: Eating undercooked meat.
Key points:
- Undercooked pork or beef`;
    expect(parseOralFile(es)[0]).toMatchObject({
      topic: 'Cestodos',
      answer: 'Comiendo carne mal cocida.',
      points: ['Carne de cerdo o vaca mal cocida'],
    });
    expect(parseOralFile(en)[0]).toMatchObject({
      topic: 'Cestodes',
      points: ['Undercooked pork or beef'],
    });
  });

  it('resposta e pontos podem faltar (a IA completa depois)', () => {
    const text = `P: Só a pergunta?
P: Pergunta com resposta e sem pontos?
R: Resposta.`;
    expect(parseOralFile(text)).toEqual([
      { topic: null, question: 'Só a pergunta?', answer: null, points: [] },
      {
        topic: null,
        question: 'Pergunta com resposta e sem pontos?',
        answer: 'Resposta.',
        points: [],
      },
    ]);
  });

  it('junta linhas quebradas pelo PDF na pergunta, na resposta e nos pontos', () => {
    const text = `P: Uma criança chega com coceira anal que
piora à noite. O que você pensa?
R: O quadro sugere oxiúrose, causada pelo
enterobius.
Pontos:
- Diagnóstico pela fita
adesiva de Graham
- Tratar a família`;
    const [q] = parseOralFile(text);
    if (!q) throw new Error('sem pergunta');
    expect(q.question).toBe(
      'Uma criança chega com coceira anal que piora à noite. O que você pensa?',
    );
    expect(q.answer).toBe('O quadro sugere oxiúrose, causada pelo enterobius.');
    expect(q.points).toEqual(['Diagnóstico pela fita adesiva de Graham', 'Tratar a família']);
  });

  it('aceita pontos numerados, com "•" e na mesma linha de "Pontos:"', () => {
    const text = `P: Pergunta?
R: Resposta.
Pontos: - Primeiro
2) Segundo
• Terceiro`;
    expect(parseOralFile(text)[0]?.points).toEqual(['Primeiro', 'Segundo', 'Terceiro']);
  });

  it('ignora o que vem antes da primeira pergunta', () => {
    const text = `Aqui estão as perguntas para o seu oral!

P: Pergunta?
R: Resposta.`;
    expect(parseOralFile(text)).toHaveLength(1);
  });

  it('arquivo sem nenhuma pergunta: lista vazia', () => {
    expect(parseOralFile('Um texto qualquer\nsem marcadores.')).toEqual([]);
  });
});
