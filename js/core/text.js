// 지문 텍스트 도우미: 문장 나누기, 클릭용 토큰, 빈칸·배열 암기 문제.

import { shuffle } from './util.js';

const STOPWORDS = new Set(
  ('a an the and or but nor so yet for of to in on at by with from into onto over under about above below ' +
    'is am are was were be been being do does did have has had will would shall should can could may might must ' +
    'i you he she it we they me him her us them my your his its our their this that these those there here ' +
    'not no as if than then when while which who whom whose what where why how all any some such each every ' +
    'very just also only even more most much many own same other too').split(' '),
);

/** 분석 결과가 없을 때 쓰는 간단한 문장 나누기. */
export function splitSentences(text) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const matches = normalized.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) ?? [normalized];
  return matches.map((sentence) => sentence.trim()).filter(Boolean);
}

/** 단어를 클릭할 수 있게 문장을 단어/그 외 조각으로 나눕니다. */
export function tokenize(sentence) {
  const tokens = [];
  const regex = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
  let last = 0;
  let match;
  while ((match = regex.exec(sentence)) !== null) {
    if (match.index > last) tokens.push({ text: sentence.slice(last, match.index), isWord: false });
    tokens.push({ text: match[0], isWord: true });
    last = match.index + match[0].length;
  }
  if (last < sentence.length) tokens.push({ text: sentence.slice(last), isWord: false });
  return tokens;
}

export function isContentWord(word) {
  const lower = word.toLowerCase();
  return lower.length >= 4 && !STOPWORDS.has(lower);
}

/**
 * 빈칸 문제: 내용어 중 ratio만큼(최소 1개) 빈칸으로 만듭니다.
 * @returns tokens: [{ text, isWord, blank }]
 */
export function makeBlankExercise(sentence, rng = Math.random, ratio = 0.35) {
  const tokens = tokenize(sentence).map((token) => ({ ...token, blank: false }));
  const candidates = tokens
    .map((token, index) => ({ token, index }))
    .filter(({ token }) => token.isWord && isContentWord(token.text));
  const pool = candidates.length > 0 ? candidates : tokens.map((token, index) => ({ token, index })).filter(({ token }) => token.isWord);
  const blankCount = Math.max(1, Math.round(pool.length * ratio));
  for (const { index } of shuffle(pool, rng).slice(0, blankCount)) tokens[index].blank = true;
  return tokens;
}

export function normalizeAnswer(text) {
  return String(text ?? '').trim().toLowerCase().replace(/[’]/g, "'");
}

/** 단어 배열 문제: 문장 부호는 앞 단어에 붙여 조각을 만들고 섞습니다. */
export function makeOrderExercise(sentence, rng = Math.random) {
  const pieces = String(sentence).trim().split(/\s+/).filter(Boolean);
  const indexed = pieces.map((text, index) => ({ id: index, text }));
  let shuffled = shuffle(indexed, rng);
  // 이미 정답 순서면 한 번 더 섞습니다 (조각이 2개 이상일 때).
  if (pieces.length > 1 && shuffled.every((piece, index) => piece.id === index)) {
    shuffled = [...shuffled.slice(1), shuffled[0]];
  }
  return { answer: pieces, pieces: shuffled };
}

export function isOrderCorrect(answerPieces, chosenTexts) {
  return answerPieces.length === chosenTexts.length && answerPieces.every((piece, index) => piece === chosenTexts[index]);
}
