import { Injectable } from '@nestjs/common';
import { PairExtractor, type ExtractedPair } from './pair-extractor';

// Os marcadores dos três idiomas do app. Em inglês, só as palavras inteiras: "A:" sozinho
// confundiria com alternativas ("A: ...", "B: ...") dentro de uma resposta.
const Q_MARKERS = [
  /^P\s*:\s*/i,
  /^Pergunta\s*\d*\s*:\s*/i,
  /^Pregunta\s*\d*\s*:\s*/i,
  /^Question\s*\d*\s*:\s*/i,
];
const A_MARKERS = [
  /^R\s*:\s*/i,
  /^Resposta\s*\d*\s*:\s*/i,
  /^Respuesta\s*\d*\s*:\s*/i,
  /^Answer\s*\d*\s*:\s*/i,
];
// "1)", "2.", "3-". O lookahead evita confundir números como "2.5 mg" ou "10-20".
const NUMBERED = /^(\d{1,3})\s*[).-](?!\d)\s*/;

type Line =
  | { kind: 'Q' | 'A' | 'TEXT'; content: string }
  | { kind: 'NUM'; content: string; raw: string; n: number };

function classifyLine(raw: string): Line | null {
  const line = raw.trim();
  if (!line) return null;
  for (const re of Q_MARKERS) {
    const m = re.exec(line);
    if (m) return { kind: 'Q', content: line.slice(m[0].length).trim() };
  }
  for (const re of A_MARKERS) {
    const m = re.exec(line);
    if (m) return { kind: 'A', content: line.slice(m[0].length).trim() };
  }
  const m = NUMBERED.exec(line);
  if (m) {
    return { kind: 'NUM', content: line.slice(m[0].length).trim(), raw: line, n: Number(m[1]) };
  }
  return { kind: 'TEXT', content: line };
}

interface Buffer {
  q: string;
  a: string | null;
  collecting: 'q' | 'a';
  /** Número da pergunta quando ela veio numerada ("3) ..."); null para P:/Pergunta: (e os marcadores em espanhol e inglês). */
  qNum: number | null;
  /** Último número de item de lista visto dentro da resposta atual. */
  listNum: number | null;
}

function finalize(buf: Buffer): ExtractedPair | null {
  const question = buf.q.trim();
  if (!question) return null;
  const answer = buf.a === null ? null : buf.a.trim() || null;
  return { question, answer };
}

/** Já estamos numa resposta (ou a pergunta terminou e a próxima linha é resposta)? */
function inAnswer(cur: Buffer): boolean {
  return cur.collecting === 'a' || cur.q.endsWith('?');
}

/**
 * Uma linha numerada dentro de uma resposta pode ser a próxima pergunta ou só um
 * tópico da resposta ("1) Sensoriais / 2) Motores"). Decide pela pontuação e pela
 * sequência: continua a lista da resposta → tópico; segue a numeração das
 * perguntas → pergunta.
 */
function numberedStartsQuestion(cur: Buffer, line: { content: string; n: number }): boolean {
  if (!inAnswer(cur)) return true;
  if (line.content.endsWith('?')) return true;
  if (cur.listNum !== null && line.n === cur.listNum + 1) return false;
  return cur.qNum !== null && line.n === cur.qNum + 1;
}

// Fim de frase ou de trecho: a linha seguinte é outro parágrafo, mesmo começando em minúscula.
const ENDS_SENTENCE = /[.!?:;]$/;
const STARTS_LOWERCASE = /^\p{Ll}/u;

/**
 * O PDF quebra a linha onde a página acaba, no meio da frase ("...a glicemia de" / "jejum sem...").
 * Sem pontuação no fim e com minúscula no começo, a linha continua a anterior; o resto (frase nova,
 * item de lista "2) ...") segue como parágrafo próprio, que o card mostra separado.
 */
function continuesLine(previous: string, next: string): boolean {
  return !ENDS_SENTENCE.test(previous) && STARTS_LOWERCASE.test(next);
}

function appendAnswer(cur: Buffer, text: string): void {
  if (cur.a === null) cur.a = text;
  else if (continuesLine(cur.a, text)) cur.a = `${cur.a} ${text}`;
  else cur.a = `${cur.a}\n${text}`;
  cur.collecting = 'a';
  const m = NUMBERED.exec(text);
  if (m) cur.listNum = Number(m[1]);
}

@Injectable()
export class PatternPairExtractor extends PairExtractor {
  readonly name = 'pattern';

  extract(text: string): Promise<ExtractedPair[]> {
    const pairs: ExtractedPair[] = [];
    let cur: Buffer | null = null;

    const startQuestion = (q: string, qNum: number | null): Buffer => {
      if (cur) {
        const flushed = finalize(cur);
        if (flushed) pairs.push(flushed);
      }
      return { q, a: null, collecting: 'q', qNum, listNum: null };
    };

    const lines = text.replace(/\r\n?/g, '\n').split('\n');

    for (const raw of lines) {
      const line = classifyLine(raw);
      if (!line) continue;

      if (line.kind === 'Q') {
        cur = startQuestion(line.content, null);
        continue;
      }

      if (line.kind === 'NUM') {
        if (!cur || numberedStartsQuestion(cur, line)) {
          cur = startQuestion(line.content, line.n);
        } else {
          // Tópico da resposta: mantém a numeração original ("1) ...").
          appendAnswer(cur, line.raw);
        }
        continue;
      }

      if (line.kind === 'A') {
        if (!cur) continue;
        appendAnswer(cur, line.content);
        continue;
      }

      // TEXT
      if (!cur) {
        if (line.content.endsWith('?')) cur = startQuestion(line.content, null);
        continue;
      }
      if (cur.collecting === 'q') {
        if (cur.q.endsWith('?') && !line.content.endsWith('?')) {
          appendAnswer(cur, line.content);
        } else {
          cur.q = `${cur.q} ${line.content}`.trim();
        }
      } else {
        appendAnswer(cur, line.content);
      }
    }

    if (cur) {
      const flushed = finalize(cur);
      if (flushed) pairs.push(flushed);
    }

    return Promise.resolve(pairs);
  }
}
