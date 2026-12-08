import { PatternPairExtractor } from './pattern-pair-extractor';

describe('PatternPairExtractor', () => {
  const extractor = new PatternPairExtractor();

  it('reconhece P:/R:', async () => {
    const text = `P: O que e um neuronio?
R: Celula do sistema nervoso.

P: O que e sinapse?
R: Conexao entre neuronios.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toEqual([
      { question: 'O que e um neuronio?', answer: 'Celula do sistema nervoso.' },
      { question: 'O que e sinapse?', answer: 'Conexao entre neuronios.' },
    ]);
  });

  it('reconhece Pergunta:/Resposta: com numero', async () => {
    const text = `Pergunta 1: Qual a funcao do coracao?
Resposta: Bombear sangue.

Pergunta 2: O que e sistole?
Resposta: Fase de contracao.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toHaveLength(2);
    expect(pairs[0]).toEqual({ question: 'Qual a funcao do coracao?', answer: 'Bombear sangue.' });
    expect(pairs[1]).toEqual({ question: 'O que e sistole?', answer: 'Fase de contracao.' });
  });

  it('reconhece Pregunta:/Respuesta: e Question:/Answer:', async () => {
    const text = `Pregunta 1: ¿Qué es una sinapsis?
Respuesta: Conexión entre neuronas.

Question: What is systole?
Answer: The contraction phase.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toEqual([
      { question: '¿Qué es una sinapsis?', answer: 'Conexión entre neuronas.' },
      { question: 'What is systole?', answer: 'The contraction phase.' },
    ]);
  });

  it('reconhece pergunta numerada com resposta logo apos', async () => {
    const text = `1) O que e uma sinapse?
Conexao entre neuronios.

2. Qual a funcao da dopamina?
Neurotransmissor do prazer.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toHaveLength(2);
    expect(pairs[0]!.question).toBe('O que e uma sinapse?');
    expect(pairs[0]!.answer).toBe('Conexao entre neuronios.');
    expect(pairs[1]!.question).toBe('Qual a funcao da dopamina?');
  });

  it('pergunta sem resposta vira par com answer null', async () => {
    const text = `P: O que e isso?
P: Outra pergunta?
R: Com resposta.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toEqual([
      { question: 'O que e isso?', answer: null },
      { question: 'Outra pergunta?', answer: 'Com resposta.' },
    ]);
  });

  it('texto sem padrao nenhum devolve vazio', async () => {
    const pairs = await extractor.extract('Isso aqui e so um paragrafo sem interrogacao no fim.');
    expect(pairs).toEqual([]);
  });

  it('heuristica: pergunta terminada em "?" seguida de texto vira par', async () => {
    const text = `O que faz a insulina?
Regula a glicose no sangue.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toEqual([
      { question: 'O que faz a insulina?', answer: 'Regula a glicose no sangue.' },
    ]);
  });

  it('respostas e perguntas que ocupam varias linhas sao unidas', async () => {
    const text = `P: O que e miocardio
e qual sua funcao?
R: Musculo do coracao
que bombeia sangue.`;
    const pairs = await extractor.extract(text);
    expect(pairs).toEqual([
      {
        question: 'O que e miocardio e qual sua funcao?',
        answer: 'Musculo do coracao que bombeia sangue.',
      },
    ]);
  });

  describe('resposta dividida em topicos numerados', () => {
    it('topicos "1)" na resposta nao viram perguntas', async () => {
      const text = `1) Quais os tipos de neuronio?
1) Sensoriais
2) Motores
3) Interneuronios
2) O que e sinapse?
Conexao entre neuronios.`;
      expect(await extractor.extract(text)).toEqual([
        {
          question: 'Quais os tipos de neuronio?',
          answer: '1) Sensoriais\n2) Motores\n3) Interneuronios',
        },
        { question: 'O que e sinapse?', answer: 'Conexao entre neuronios.' },
      ]);
    });

    it('topicos "1-" depois de R:', async () => {
      const text = `P: Quais as fases do ciclo cardiaco?
R: Duas fases:
1- Sistole
2- Diastole
P: O que e debito cardiaco?
R: FC x VS.`;
      expect(await extractor.extract(text)).toEqual([
        {
          question: 'Quais as fases do ciclo cardiaco?',
          answer: 'Duas fases:\n1- Sistole\n2- Diastole',
        },
        { question: 'O que e debito cardiaco?', answer: 'FC x VS.' },
      ]);
    });

    it('topicos "1." com a resposta ja comecando na lista (P:/R:)', async () => {
      const text = `P: Cite os sinais de choque?
R: 1. Hipotensao
2. Taquicardia
3. Oliguria`;
      expect(await extractor.extract(text)).toEqual([
        {
          question: 'Cite os sinais de choque?',
          answer: '1. Hipotensao\n2. Taquicardia\n3. Oliguria',
        },
      ]);
    });

    it('pergunta numerada sem "?" segue a sequencia das perguntas', async () => {
      const text = `1) Qual a funcao do rim?
Filtrar o sangue.
2) Cite os hormonios renais
R: 1) Renina
2) Eritropoetina
3) O que e TFG?
Taxa de filtracao glomerular.`;
      expect(await extractor.extract(text)).toEqual([
        { question: 'Qual a funcao do rim?', answer: 'Filtrar o sangue.' },
        { question: 'Cite os hormonios renais', answer: '1) Renina\n2) Eritropoetina' },
        { question: 'O que e TFG?', answer: 'Taxa de filtracao glomerular.' },
      ]);
    });

    it('numero decimal no inicio da resposta nao vira pergunta', async () => {
      const text = `1) Qual a dose de adrenalina na PCR?
1 mg a cada 3-5 min
2) Qual a potassemia normal?
3.5 a 5.0 mEq/L`;
      expect(await extractor.extract(text)).toEqual([
        { question: 'Qual a dose de adrenalina na PCR?', answer: '1 mg a cada 3-5 min' },
        { question: 'Qual a potassemia normal?', answer: '3.5 a 5.0 mEq/L' },
      ]);
    });
  });

  describe('texto como sai de PDF e Word', () => {
    it('quebra de linha do Windows (\\r\\n)', async () => {
      const text = 'P: O que e IC?\r\nR: Insuficiencia cardiaca\r\nP: Dose?\r\nR: 10 mg\r\n';
      expect(await extractor.extract(text)).toEqual([
        { question: 'O que e IC?', answer: 'Insuficiencia cardiaca' },
        { question: 'Dose?', answer: '10 mg' },
      ]);
    });

    it('marcadores em minusculas (p:/r:)', async () => {
      expect(await extractor.extract('p: o que e?\nr: isso\n')).toEqual([
        { question: 'o que e?', answer: 'isso' },
      ]);
    });

    it('mantem os acentos', async () => {
      const text = 'Pergunta: Qual é a função do miocárdio?\nResposta: Bombear o sangue.';
      expect(await extractor.extract(text)).toEqual([
        { question: 'Qual é a função do miocárdio?', answer: 'Bombear o sangue.' },
      ]);
    });

    it('numeracao com parentese: "1)"', async () => {
      const text = '1) Qual o nervo do diafragma?\nFrenico\n2) Qual a maior veia?\nCava inferior';
      expect(await extractor.extract(text)).toEqual([
        { question: 'Qual o nervo do diafragma?', answer: 'Frenico' },
        { question: 'Qual a maior veia?', answer: 'Cava inferior' },
      ]);
    });

    describe('linha quebrada no meio da frase (PDF)', () => {
      it('junta a continuacao em minuscula com espaco', async () => {
        const text = `P: Qual o mecanismo da metformina?
R: Reduz a produção hepática de glicose e diminui a glicemia de
jejum sem estimular a secreção de insulina.`;
        expect(await extractor.extract(text)).toEqual([
          {
            question: 'Qual o mecanismo da metformina?',
            answer:
              'Reduz a produção hepática de glicose e diminui a glicemia de jejum sem estimular a secreção de insulina.',
          },
        ]);
      });

      it('frase nova em maiuscula continua outro paragrafo', async () => {
        const text = `P: O que faz a metformina?
R: Reduz a produção hepática de glicose.
Também aumenta a sensibilidade à insulina.`;
        expect(await extractor.extract(text)).toEqual([
          {
            question: 'O que faz a metformina?',
            answer: 'Reduz a produção hepática de glicose.\nTambém aumenta a sensibilidade à insulina.',
          },
        ]);
      });

      it('minuscula depois de pontuacao final nao junta', async () => {
        const text = 'P: Cite as causas?\nR: Principais causas:\nhipovolemia e sepse.';
        expect(await extractor.extract(text)).toEqual([
          { question: 'Cite as causas?', answer: 'Principais causas:\nhipovolemia e sepse.' },
        ]);
      });

      it('item de lista quebrado: a continuacao volta para o item', async () => {
        const text = `P: Efeitos adversos da metformina?
R: Os mais comuns:
1) Diarreia e desconforto abdominal, que melhoram com a
dose dividida
2) Náuseas`;
        expect(await extractor.extract(text)).toEqual([
          {
            question: 'Efeitos adversos da metformina?',
            answer:
              'Os mais comuns:\n1) Diarreia e desconforto abdominal, que melhoram com a dose dividida\n2) Náuseas',
          },
        ]);
      });
    });

    it('espacos sobrando nas pontas', async () => {
      const text = '   P:   Pergunta com espaco   \n   R:   resposta   \n';
      expect(await extractor.extract(text)).toEqual([
        { question: 'Pergunta com espaco', answer: 'resposta' },
      ]);
    });
  });
});
