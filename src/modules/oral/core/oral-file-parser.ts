// Lê o arquivo do modo Oral no formato do prompt que o app entrega (nos três idiomas):
//
//   Tema: Nematódeos intestinais
//
//   P: Uma criança chega com coceira anal que piora à noite. O que você pensa?
//   R: O quadro sugere oxiúrose...
//   continuação da resposta
//   Pontos:
//   - Hipótese de oxiúrose
//   - Diagnóstico pela fita adesiva
//
// "Tema:" vale para as perguntas seguintes até o próximo "Tema:". Resposta e pontos podem
// faltar: quem chama completa com a IA (e marca a pergunta para revisar).

export type ParsedOralQuestion = {
  topic: string | null;
  question: string;
  answer: string | null;
  points: string[];
};

const TOPIC = /^(?:Tema|Tópico|Topico|Topic)\s*:\s*/i;
const QUESTION = /^(?:P|Pergunta|Pregunta|Question)\s*\d*\s*:\s*/i;
const ANSWER = /^(?:R|Resposta|Respuesta|Answer)\s*\d*\s*:\s*/i;
const POINTS = /^(?:Pontos(?:[\s-]chave)?|Puntos(?:\s+clave)?|(?:Key\s+)?points)\s*:\s*/i;
// "- item", "• item", "* item", "– item", "1) item", "2. item"
const BULLET = /^(?:[-•*–—]|\d{1,2}\s*[).])\s+/;

// PDF quebra a linha no meio da frase: sem pontuação no fim e com minúscula no começo, a
// linha continua a anterior (mesma regra da importação de flashcards).
const ENDS_SENTENCE = /[.!?:;]$/;
const STARTS_LOWERCASE = /^\p{Ll}/u;

function continuesLine(previous: string, next: string): boolean {
  return !ENDS_SENTENCE.test(previous) && STARTS_LOWERCASE.test(next);
}

type Section = 'question' | 'answer' | 'points';

interface Current {
  topic: string | null;
  question: string;
  answer: string | null;
  points: string[];
  section: Section;
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function parseOralFile(text: string): ParsedOralQuestion[] {
  const out: ParsedOralQuestion[] = [];
  let topic: string | null = null;
  let cur: Current | null = null;

  const flush = (): void => {
    if (!cur) return;
    const question = clean(cur.question);
    if (question) {
      const answer = cur.answer?.trim() ?? '';
      out.push({
        topic: cur.topic,
        question,
        answer: answer.length > 0 ? answer : null,
        points: cur.points.map(clean).filter((p) => p.length > 0),
      });
    }
    cur = null;
  };

  const appendAnswer = (c: Current, line: string): void => {
    if (c.answer === null || c.answer.length === 0) c.answer = line;
    else if (continuesLine(c.answer, line)) c.answer = `${c.answer} ${line}`;
    else c.answer = `${c.answer}\n${line}`;
  };

  const addPoint = (c: Current, line: string): void => {
    const bullet = BULLET.exec(line);
    if (bullet) {
      c.points.push(line.slice(bullet[0].length));
      return;
    }
    const last = c.points.length - 1;
    const previous = c.points[last];
    // Sem marcador: continua o ponto anterior quebrado pelo PDF, ou é um ponto novo.
    if (previous !== undefined && continuesLine(previous, line)) {
      c.points[last] = `${previous} ${line}`;
    } else {
      c.points.push(line);
    }
  };

  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    let m = TOPIC.exec(line);
    if (m) {
      flush();
      const name = clean(line.slice(m[0].length));
      topic = name.length > 0 ? name : null;
      continue;
    }

    m = QUESTION.exec(line);
    if (m) {
      flush();
      cur = {
        topic,
        question: line.slice(m[0].length),
        answer: null,
        points: [],
        section: 'question',
      };
      continue;
    }

    // Antes da primeira pergunta (título, introdução da IA): ignora.
    if (!cur) continue;
    const c: Current = cur;

    m = ANSWER.exec(line);
    if (m) {
      c.section = 'answer';
      const rest = line.slice(m[0].length).trim();
      if (rest) appendAnswer(c, rest);
      continue;
    }

    m = POINTS.exec(line);
    if (m) {
      c.section = 'points';
      const rest = line.slice(m[0].length).trim();
      if (rest) addPoint(c, rest);
      continue;
    }

    if (c.section === 'question') c.question = `${c.question} ${line}`;
    else if (c.section === 'answer') appendAnswer(c, line);
    else addPoint(c, line);
  }

  flush();
  return out;
}
