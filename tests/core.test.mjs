import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DEFAULT_FILTER, describeFilter, filterWords, scopeKey } from '../js/core/filter.js';
import { answer, answerAt, currentId, markOf, newSession, reconcile, remaining, reorder } from '../js/core/rotation.js';
import { createChoiceQuestions, createMatching, gradeChoices, gradeMatching, isCorrectPair, link, unlink } from '../js/core/quiz.js';
import { isOrderCorrect, makeBlankExercise, makeOrderExercise, splitSentences, tokenize } from '../js/core/text.js';
import { meaningsConflict, seededRandom, shuffle } from '../js/core/util.js';
import {
  GeminiError, buildRequestBody, cleanPassages, cleanQuiz, cleanVocabulary, errorFromStatus, modelChain,
  parseGenerateResponse, shouldTryNextModel,
} from '../js/core/gemini-core.js';
import { buildBackup, readBackup } from '../js/core/backup.js';
import { classifyExtracted, countByStatus, wordKey } from '../js/core/vocab.js';

const words = Array.from({ length: 10 }, (_, i) => ({
  id: `w${i + 1}`, no: i + 1, unitId: i < 5 ? 'u1' : 'u2', word: `word${i + 1}`,
  meaning: `뜻${i + 1}`, pos: i % 2 ? '동사' : '명사', starred: i % 3 === 0,
}));
const numberOf = (id) => words.find((w) => w.id === id)?.no;

describe('util', () => {
  test('shuffle keeps items and does not mutate', () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(input, seededRandom(1));
    assert.deepEqual([...out].sort(), input);
    assert.deepEqual(input, [1, 2, 3, 4, 5]);
  });
  test('meaning conflicts', () => {
    assert.ok(meaningsConflict('버리다', '버리다, 포기하다'));
    assert.ok(!meaningsConflict('눈', '눈썹'));
  });
});

describe('filter', () => {
  test('unit, range, starred', () => {
    assert.equal(filterWords(words, DEFAULT_FILTER).length, 10);
    assert.deepEqual(filterWords(words, { unitId: 'u2' }).map((w) => w.no), [6, 7, 8, 9, 10]);
    assert.deepEqual(filterWords(words, { from: '3', to: '5' }).map((w) => w.no), [3, 4, 5]);
    assert.deepEqual(filterWords(words, { from: '8', to: '' }).map((w) => w.no), [8, 9, 10]);
    assert.deepEqual(filterWords(words, { from: '5', to: '3' }).map((w) => w.no), [3, 4, 5], 'reversed range');
    assert.deepEqual(filterWords(words, { starredOnly: true }).map((w) => w.no), [1, 4, 7, 10]);
  });
  test('scope key and description', () => {
    assert.equal(scopeKey({ unitId: 'all', from: ' 1 ', to: '', starredOnly: false }), scopeKey({ unitId: 'all', from: '1', to: 'x' }));
    assert.equal(describeFilter({ unitId: 'u1', from: '1', to: '100', starredOnly: true }, [{ id: 'u1', name: '1단원' }]), '1단원 · 1~100번 · ⭐만');
    assert.equal(describeFilter(DEFAULT_FILTER), '전체 단원');
  });
});

describe('survival rotation', () => {
  const ids = ['w1', 'w2', 'w3'];
  test('number order', () => {
    const s = newSession(['w3', 'w1', 'w2'], 'number', numberOf);
    assert.deepEqual(s.queue, ['w1', 'w2', 'w3']);
  });
  test('only unknown cards go to next round, all known restarts cycle', () => {
    let s = newSession(ids, 'number', numberOf);
    let r = answer(s, true, numberOf); s = r.session;     // w1 외움
    r = answer(s, false, numberOf); s = r.session;        // w2 못 외움
    r = answer(s, false, numberOf); s = r.session;        // w3 못 외움 → 회차 끝
    assert.equal(r.event, 'roundComplete');
    assert.equal(s.round, 2);
    assert.deepEqual(s.queue, ['w2', 'w3']);
    r = answer(s, true, numberOf); s = r.session;
    r = answer(s, false, numberOf); s = r.session;
    assert.equal(s.round, 3);
    assert.deepEqual(s.queue, ['w3']);
    r = answer(s, true, numberOf); s = r.session;
    assert.equal(r.event, 'cycleComplete');
    assert.equal(s.cycle, 2);
    assert.equal(s.round, 1);
    assert.deepEqual(s.queue, ['w1', 'w2', 'w3']);
  });
  test('remaining and current', () => {
    let s = newSession(ids, 'number', numberOf);
    assert.equal(currentId(s), 'w1');
    assert.equal(remaining(s), 3);
    s = answer(s, true, numberOf).session;
    assert.equal(currentId(s), 'w2');
    assert.equal(remaining(s), 2);
  });
  test('reorder keeps done part', () => {
    let s = newSession(['w1', 'w2', 'w3', 'w4', 'w5'], 'random', numberOf, seededRandom(3));
    s = answer(s, true, numberOf).session;
    const first = s.queue[0];
    s = reorder(s, 'number', numberOf);
    assert.equal(s.queue[0], first);
    const rest = s.queue.slice(1);
    assert.deepEqual(rest, [...rest].sort((a, b) => numberOf(a) - numberOf(b)));
  });
  test('reconcile removes deleted and appends new cards', () => {
    let s = newSession(ids, 'number', numberOf);
    s = answer(s, true, numberOf).session; // w1 done
    s = reconcile(s, ['w1', 'w3', 'w4'], numberOf);
    assert.deepEqual(s.queue, ['w1', 'w3', 'w4']);
    assert.equal(currentId(s), 'w3');
    s = reconcile(s, ['w3', 'w4'], numberOf);
    assert.equal(currentId(s), 'w3', 'removing a done card keeps position');
  });
  test('answerAt on a card ahead pulls it to the current position', () => {
    let s = newSession(['w1', 'w2', 'w3', 'w4'], 'number', numberOf);
    s = answerAt(s, 2, false, numberOf).session;       // w3를 먼저 못 외움
    assert.deepEqual(s.queue, ['w3', 'w1', 'w2', 'w4']);
    assert.equal(s.pos, 1);
    assert.equal(currentId(s), 'w1');
    assert.equal(markOf(s, 'w3'), 'again');
    assert.equal(markOf(s, 'w1'), null);
  });
  test('answerAt on an answered card only changes its mark', () => {
    let s = newSession(['w1', 'w2', 'w3'], 'number', numberOf);
    s = answer(s, false, numberOf).session;              // w1 못 외움
    s = answer(s, true, numberOf).session;               // w2 외움
    s = answerAt(s, 0, true, numberOf).session;          // 다시 보고 w1 외움으로
    assert.equal(s.pos, 2);
    assert.deepEqual(s.known, ['w2', 'w1']);
    assert.deepEqual(s.again, []);
    const r = answer(s, true, numberOf);                 // w3 외움 → 모두 외움
    assert.equal(r.event, 'cycleComplete');
  });
  test('answerAt at the last unanswered card completes the round', () => {
    let s = newSession(['w1', 'w2'], 'number', numberOf);
    s = answer(s, false, numberOf).session;
    const r = answerAt(s, 1, true, numberOf);
    assert.equal(r.event, 'roundComplete');
    assert.deepEqual(r.session.queue, ['w1']);
  });
  test('reconcile to empty', () => {
    const s = reconcile(newSession(ids, 'number', numberOf), [], numberOf);
    assert.equal(currentId(s), null);
  });
});

describe('matching', () => {
  test('creates shuffled sides of requested size', () => {
    const board = createMatching(words, 4, seededRandom(2));
    assert.equal(board.left.length, 4);
    assert.deepEqual(new Set(board.left.map((i) => i.id)), new Set(board.right.map((i) => i.id)));
  });
  test('link replaces previous links on either side', () => {
    let links = link({}, 'a', 'x');
    links = link(links, 'b', 'x');
    assert.deepEqual(links, { b: 'x' });
    links = link(links, 'b', 'y');
    assert.deepEqual(links, { b: 'y' });
    assert.deepEqual(unlink(links, 'b'), {});
  });
  test('grading counts unlinked as wrong and accepts identical meanings', () => {
    const board = {
      left: [{ id: 'a', text: 'big' }, { id: 'b', text: 'large' }, { id: 'c', text: 'cat' }],
      right: [{ id: 'a', text: '큰' }, { id: 'b', text: '큰' }, { id: 'c', text: '고양이' }],
    };
    assert.ok(isCorrectPair(board, 'a', 'b'));
    const result = gradeMatching(board, { a: 'b', b: 'a' });
    assert.deepEqual(result.correct, ['a', 'b']);
    assert.deepEqual(result.wrong, ['c']);
  });
});

describe('choice questions', () => {
  test('four distinct non-conflicting options with one answer', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const { questions, error } = createChoiceQuestions(words, 10, seededRandom(seed));
      assert.equal(error, null);
      assert.equal(questions.length, 10);
      for (const q of questions) {
        assert.equal(q.options.length, 4);
        assert.equal(new Set(q.options).size, 4);
        assert.equal(q.options[q.answer], words.find((w) => w.id === q.wordId).meaning);
      }
    }
  });
  test('needs at least four distinct meanings', () => {
    assert.equal(createChoiceQuestions(words.slice(0, 3), 3).error, 'notEnoughWords');
  });
  test('grading', () => {
    const { questions } = createChoiceQuestions(words, 3, seededRandom(1));
    const answers = [questions[0].answer, (questions[1].answer + 1) % 4, null];
    const result = gradeChoices(questions, answers);
    assert.deepEqual(result.correct, [questions[0].wordId]);
    assert.deepEqual(result.wrong, [questions[1].wordId, questions[2].wordId]);
  });
});

describe('text', () => {
  test('split sentences', () => {
    assert.deepEqual(splitSentences('Hi there. How are you? "Fine!" he said'), ['Hi there.', 'How are you?', '"Fine!"', 'he said']);
  });
  test('tokenize keeps everything', () => {
    const tokens = tokenize("It's a well-known fact, isn't it?");
    assert.equal(tokens.map((t) => t.text).join(''), "It's a well-known fact, isn't it?");
    assert.deepEqual(tokens.filter((t) => t.isWord).map((t) => t.text), ["It's", 'a', 'well-known', 'fact', "isn't", 'it']);
  });
  test('blank exercise blanks content words', () => {
    const tokens = makeBlankExercise('The reluctant traveler abandoned the ancient castle.', seededRandom(4));
    const blanks = tokens.filter((t) => t.blank);
    assert.ok(blanks.length >= 1);
    assert.ok(blanks.every((t) => t.text.length >= 4 && t.text.toLowerCase() !== 'the'));
  });
  test('order exercise is shuffled and checkable', () => {
    const ex = makeOrderExercise('I love learning new words', seededRandom(1));
    assert.notDeepEqual(ex.pieces.map((p) => p.text), ex.answer);
    assert.ok(isOrderCorrect(ex.answer, ['I', 'love', 'learning', 'new', 'words']));
    assert.ok(!isOrderCorrect(ex.answer, ['love', 'I', 'learning', 'new', 'words']));
  });
});

describe('gemini core', () => {
  test('error mapping', () => {
    assert.equal(errorFromStatus(400, '{"error":{"message":"API key not valid"}}').kind, 'invalidKey');
    assert.equal(errorFromStatus(403).kind, 'invalidKey');
    assert.equal(errorFromStatus(404).kind, 'modelNotFound');
    assert.equal(errorFromStatus(429).kind, 'quota');
    const overloaded = errorFromStatus(503, '{"error":{"status":"UNAVAILABLE","message":"high demand"}}');
    assert.equal(overloaded.kind, 'overloaded');
    assert.equal(overloaded.detail, 'UNAVAILABLE: high demand');
    assert.equal(errorFromStatus(500).kind, 'server');
    assert.equal(errorFromStatus(400, 'x').kind, 'rejected');
    assert.ok(shouldTryNextModel(overloaded));
    assert.ok(!shouldTryNextModel(new GeminiError('invalidKey')));
  });
  test('model chain', () => {
    assert.deepEqual(modelChain('gemini-3.8-flash'), ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']);
    assert.deepEqual(modelChain('unknown', false), ['gemini-3.6-flash']);
  });
  test('request body', () => {
    const body = buildRequestBody({ parts: [{ text: 'hi' }], schema: { type: 'OBJECT' } });
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.contents[0].parts[0].text, 'hi');
  });
  test('parse response skips thoughts and handles fences', () => {
    const json = { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '{"a":1}' }] } }] };
    assert.deepEqual(parseGenerateResponse(json), { a: 1 });
    const fenced = { candidates: [{ content: { parts: [{ text: '```json\n{"b":2}\n```' }] } }] };
    assert.deepEqual(parseGenerateResponse(fenced), { b: 2 });
    assert.throws(() => parseGenerateResponse({ promptFeedback: { blockReason: 'SAFETY' } }), (e) => e.kind === 'blocked');
    assert.throws(() => parseGenerateResponse({ candidates: [{ content: { parts: [{ text: 'nope' }] } }] }), (e) => e.kind === 'badResponse');
  });
  test('clean vocabulary', () => {
    const cleaned = cleanVocabulary({ words: [
      { number: 3, word: ' Abandon ', meaning: '버리다.', partOfSpeech: '동사', derivatives: 'abandonment', highlighted: true },
      { word: 'abandon', meaning: '버리다' },
      { word: '123', meaning: '숫자' },
      { word: 'glacier', meaning: 'glacier' },
      { word: 'give up', meaning: '포기하다', number: 0 },
    ] });
    assert.deepEqual(cleaned.map((w) => w.word), ['Abandon', 'give up']);
    assert.equal(cleaned[0].meaning, '버리다');
    assert.equal(cleaned[0].highlighted, true);
    assert.equal(cleaned[0].number, 3);
    assert.equal(cleaned[1].number, null);
  });
  test('clean passages and quiz', () => {
    assert.deepEqual(cleanPassages({ passages: [{ label: '', title: 'T', text: 'An English passage.' }, { label: 'x', text: '한글만' }] }).map((p) => p.label), ['지문 1']);
    const quiz = cleanQuiz({ questions: [
      { type: '주제', instruction: '글의 주제는?', passage: '', options: ['a', 'b', 'c', 'd', 'e'], answer: 3, explanation: '설명' },
      { type: '제목', instruction: '제목?', options: ['a', 'b'], answer: 1 },
    ] });
    assert.equal(quiz.length, 1);
    assert.equal(quiz[0].answer, 2, '1-based answer converted to 0-based');
  });
});

describe('backup', () => {
  test('never includes api key and validates', () => {
    const state = { units: [], words: [], nextNo: 1, apiKey: 'secret', settings: { apiKey: 'secret' } };
    const backup = buildBackup(state, new Date('2026-12-11T00:00:00Z'));
    assert.ok(!JSON.stringify(backup).includes('secret'));
    assert.deepEqual(readBackup(backup).data.words, []);
    assert.ok(readBackup({ format: 'other' }).error);
    assert.ok(readBackup({ format: 'wordsword-backup', version: 1, data: { words: 'x', units: [] } }).error);
  });
});

describe('extracted vocabulary classification', () => {
  const items = [
    { number: null, word: 'People', meaning: '사람들', level: 'basic', highlighted: false },
    { number: null, word: 'broom', meaning: '빗자루', level: 'core', highlighted: true },
    { number: null, word: 'pastime', meaning: '취미', level: 'core', highlighted: true },
    { number: null, word: 'take  part in', meaning: '참가하다', level: 'core', highlighted: false },
    { number: null, word: 'broom', meaning: '빗자루', level: 'core', highlighted: false },
  ];
  test('new words are study targets; existing and known are not; duplicates dropped; order kept', () => {
    const rows = classifyExtracted(items, { existingKeys: new Set(['pastime']), knownKeys: new Set(['people']) });
    assert.deepEqual(rows.map((r) => [r.word, r.status, r.include]), [
      ['People', 'known', false], ['broom', 'new', true], ['pastime', 'existing', false], ['take  part in', 'new', true],
    ]);
    assert.equal(rows[1].starred, true, 'highlighted → starred');
    assert.equal(rows[3].key, 'take part in');
    assert.deepEqual(countByStatus(rows), { new: 2, existing: 1, known: 1, basic: 0 });
  });
  test('numbered word lists sort by number', () => {
    const rows = classifyExtracted([{ number: 2, word: 'b', meaning: '나' }, { number: 1, word: 'a', meaning: '가' }]);
    assert.deepEqual(rows.map((r) => r.word), ['a', 'b']);
  });
  test('wordKey normalizes', () => {
    assert.equal(wordKey('  Give   Up '), 'give up');
  });
  test('cleanVocabulary keeps example and level', () => {
    const [w] = cleanVocabulary({ words: [{ word: 'skill', meaning: '기술', example: 'It takes great skill.', level: 'weird' }] });
    assert.equal(w.example, 'It takes great skill.');
    assert.equal(w.level, 'core');
  });
  test('backup keeps known words', () => {
    const backup = buildBackup({ units: [], words: [], knownWords: [{ key: 'people', word: 'people' }] });
    assert.equal(readBackup(backup).data.knownWords.length, 1);
  });
});
