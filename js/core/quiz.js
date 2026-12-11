// 단어 시험 로직: 랜덤 매칭과 4지선다.

import { meaningsConflict, shuffle } from './util.js';

// ---------- 랜덤 매칭 ----------

/** 범위에서 count개를 뽑아 왼쪽(영어)·오른쪽(뜻)을 각각 섞습니다. */
export function createMatching(words, count, rng = Math.random) {
  const usable = words.filter((word) => word.word && word.meaning);
  const picks = shuffle(usable, rng).slice(0, count);
  return {
    left: picks.map((word) => ({ id: word.id, text: word.word })),
    right: shuffle(picks, rng).map((word) => ({ id: word.id, text: word.meaning })),
  };
}

/** 뜻이 같은 단어가 여럿이어도 정답으로 인정하도록 글자로 비교합니다. */
export function isCorrectPair(board, leftId, rightId) {
  if (leftId === rightId) return true;
  const expected = board.right.find((item) => item.id === leftId)?.text;
  const chosen = board.right.find((item) => item.id === rightId)?.text;
  return expected !== undefined && expected === chosen;
}

/**
 * 연결 추가. links는 { leftId: rightId } 객체이며, 한쪽이 이미 연결되어 있으면 그 연결을 끊고 새로 잇습니다.
 */
export function link(links, leftId, rightId) {
  const next = {};
  for (const [left, right] of Object.entries(links)) {
    if (left !== leftId && right !== rightId) next[left] = right;
  }
  next[leftId] = rightId;
  return next;
}

export function unlink(links, leftId) {
  const next = { ...links };
  delete next[leftId];
  return next;
}

/** 일괄 채점: 연결 안 한 단어도 오답으로 셉니다. */
export function gradeMatching(board, links) {
  const correct = [];
  const wrong = [];
  for (const item of board.left) {
    const rightId = links[item.id];
    if (rightId !== undefined && isCorrectPair(board, item.id, rightId)) correct.push(item.id);
    else wrong.push(item.id);
  }
  return { correct, wrong };
}

// ---------- 4지선다 ----------

/**
 * 단어마다 정답 뜻 1개 + 오답 뜻 3개. 오답은 같은 품사 → 다른 단어 순으로 고르고,
 * 정답과 겹치거나 서로 겹치는 뜻은 쓰지 않습니다.
 * @returns {{ questions: Array, error: null | 'notEnoughWords' }}
 */
export function createChoiceQuestions(allWords, count, rng = Math.random, optionCount = 4) {
  const usable = allWords.filter((word) => word.word && word.meaning);
  const distinctMeanings = new Set(usable.map((word) => word.meaning.trim()));
  if (usable.length === 0 || distinctMeanings.size < optionCount) {
    return { questions: [], error: 'notEnoughWords' };
  }

  const picks = shuffle(usable, rng).slice(0, count);
  const questions = picks.map((word) => {
    const others = usable.filter((other) => other.id !== word.id);
    const samePos = others.filter((other) => word.pos && other.pos === word.pos);
    const tiers = [shuffle(samePos, rng), shuffle(others, rng)];
    const distractors = [];
    for (const tier of tiers) {
      for (const candidate of tier) {
        if (distractors.length >= optionCount - 1) break;
        if (meaningsConflict(candidate.meaning, word.meaning)) continue;
        if (distractors.some((chosen) => meaningsConflict(chosen, candidate.meaning))) continue;
        distractors.push(candidate.meaning);
      }
    }
    const options = shuffle([...distractors, word.meaning], rng);
    return { wordId: word.id, word: word.word, answer: options.indexOf(word.meaning), options };
  });
  return { questions, error: null };
}

/** answers: 문항 순서대로 고른 보기 번호(또는 null) */
export function gradeChoices(questions, answers) {
  const correct = [];
  const wrong = [];
  questions.forEach((question, index) => {
    if (answers[index] === question.answer) correct.push(question.wordId);
    else wrong.push(question.wordId);
  });
  return { correct, wrong };
}
