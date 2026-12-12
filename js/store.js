// 앱 상태와 저장. 모든 학습 데이터는 이 기기 브라우저의 IndexedDB에 자동 저장됩니다.
// API 키는 학습 데이터와 따로 저장하고, 백업 파일에도 넣지 않습니다.

import { DEFAULT_FILTER } from './core/filter.js';
import { DEFAULT_MODEL } from './core/gemini-core.js';
import { wordKey } from './core/vocab.js';
import { uid } from './core/util.js';

const DB_NAME = 'wordsword';
const STORE_NAME = 'kv';
const STATE_KEY = 'state';
const API_KEY_KEY = 'geminiApiKey';
const SAVE_DELAY_MS = 300;
const MAX_LOOKUPS = 800;

export function defaultState() {
  return {
    version: 1,
    settings: { model: DEFAULT_MODEL, autoFallback: true, speechRate: 0.9 },
    units: [],
    words: [],
    nextNo: 1,
    filter: { ...DEFAULT_FILTER },
    cardPrefs: { direction: 'en', order: 'random', autoSpeak: false },
    cardSessions: {},
    testPrefs: { matchCount: 20, matchMode: 'instant', showLines: true, choiceCount: 20 },
    passageSets: [],
    readingPrefs: { showAll: false, chunked: false, tips: false, rate: 0.9 },
    readingNav: { setId: null, passageId: null, tab: 'text' },
    lookups: {},
    // 아는 단어: 학습에서 뺀 단어. 다음 사진 분석 때 기본으로 제외하고, 되살릴 수 있게 내용을 남겨 둡니다.
    knownWords: [],
  };
}

// ---------- IndexedDB ----------

let dbPromise = null;
let memoryOnly = false;
const memory = new Map();

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

async function kv(mode, action) {
  if (memoryOnly) return action(null);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const request = action(tx.objectStore(STORE_NAME));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function kvGet(key) {
  if (memoryOnly) return memory.get(key);
  return kv('readonly', (store) => store.get(key));
}

async function kvSet(key, value) {
  if (memoryOnly) { memory.set(key, value); return; }
  await kv('readwrite', (store) => store.put(value, key));
}

async function kvDelete(key) {
  if (memoryOnly) { memory.delete(key); return; }
  await kv('readwrite', (store) => store.delete(key));
}

// ---------- 상태 ----------

let state = defaultState();
let saveTimer = null;
let saveErrorHandler = () => {};

function mergeDefaults(saved) {
  const base = defaultState();
  if (!saved || typeof saved !== 'object') return base;
  const merged = { ...base, ...saved };
  for (const key of ['settings', 'filter', 'cardPrefs', 'testPrefs', 'readingPrefs', 'readingNav']) {
    merged[key] = { ...base[key], ...(saved[key] ?? {}) };
  }
  return merged;
}

/** @returns {{ persistent: boolean }} IndexedDB를 못 쓰면(사생활 보호 모드 등) 메모리에만 둡니다. */
export async function initStore({ onSaveError } = {}) {
  if (onSaveError) saveErrorHandler = onSaveError;
  try {
    state = mergeDefaults(await kvGet(STATE_KEY));
  } catch {
    memoryOnly = true;
    state = defaultState();
  }
  return { persistent: !memoryOnly };
}

export function getState() {
  return state;
}

/** 상태를 바꾸고 잠시 뒤 자동 저장합니다. */
export function mutate(mutator) {
  mutator(state);
  scheduleSave();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
}

export async function saveNow() {
  clearTimeout(saveTimer);
  try {
    await kvSet(STATE_KEY, JSON.parse(JSON.stringify(state)));
  } catch (error) {
    saveErrorHandler(error);
  }
}

export async function replaceData(data) {
  state = mergeDefaults({ ...defaultState(), ...data, settings: state.settings });
  await saveNow();
}

export async function resetAll() {
  state = defaultState();
  await saveNow();
  await kvDelete(API_KEY_KEY);
}

export function isMemoryOnly() {
  return memoryOnly;
}

// ---------- API 키 ----------

export async function getApiKey() {
  const key = await kvGet(API_KEY_KEY);
  return typeof key === 'string' && key ? key : null;
}

export async function setApiKey(key) {
  await kvSet(API_KEY_KEY, key.trim());
}

export async function deleteApiKey() {
  await kvDelete(API_KEY_KEY);
}

// ---------- 단원·단어 ----------

export function wordById(id) {
  return state.words.find((word) => word.id === id) ?? null;
}

export function addUnit(name) {
  const unit = { id: uid('u'), name: name.trim() || '이름 없는 단원', createdAt: Date.now() };
  mutate((s) => s.units.push(unit));
  return unit;
}

export function findOrCreateUnit(name) {
  return state.units.find((unit) => unit.name === name) ?? addUnit(name);
}

/**
 * 단어를 단원에 추가합니다. 같은 단원에 같은 단어(대소문자 무시)가 있으면 건너뜁니다.
 * @returns 추가된 단어 수
 */
export function addWords(unitId, items) {
  let added = 0;
  mutate((s) => {
    const existing = new Set(s.words.filter((w) => w.unitId === unitId).map((w) => w.word.toLowerCase()));
    for (const item of items) {
      const key = item.word.trim().toLowerCase();
      if (!key || existing.has(key)) continue;
      existing.add(key);
      s.words.push({
        id: uid('w'),
        no: s.nextNo,
        unitId,
        word: item.word.trim(),
        meaning: item.meaning.trim(),
        pos: item.pos?.trim() ?? '',
        derivatives: item.derivatives?.trim() ?? '',
        example: item.example?.trim() ?? '',
        starred: Boolean(item.starred),
        highlighted: Boolean(item.highlighted),
        memorized: null,
        createdAt: Date.now(),
      });
      s.nextNo += 1;
      added += 1;
    }
  });
  return added;
}

export function updateWord(id, changes) {
  mutate((s) => {
    const word = s.words.find((w) => w.id === id);
    if (word) Object.assign(word, changes);
  });
}

export function toggleStar(id) {
  const word = wordById(id);
  if (word) updateWord(id, { starred: !word.starred });
  return wordById(id)?.starred ?? false;
}

export function starWords(ids) {
  const set = new Set(ids);
  mutate((s) => s.words.forEach((word) => { if (set.has(word.id)) word.starred = true; }));
}

/** 아는 단어로 등록합니다(이미 있으면 내용만 갱신). items: { word, meaning, pos, derivatives, example, unitId, starred, highlighted } */
export function addKnownWords(items) {
  mutate((s) => {
    for (const item of items) {
      const key = wordKey(item.word);
      if (!key) continue;
      const entry = {
        key, word: item.word.trim(), meaning: item.meaning ?? '', pos: item.pos ?? '', derivatives: item.derivatives ?? '',
        example: item.example ?? '', unitId: item.unitId ?? null, starred: Boolean(item.starred), highlighted: Boolean(item.highlighted),
        addedAt: Date.now(),
      };
      const index = s.knownWords.findIndex((k) => k.key === key);
      if (index >= 0) s.knownWords[index] = entry; else s.knownWords.push(entry);
    }
  });
}

/** 단어장의 단어를 아는 단어로 옮깁니다(학습에서 빠짐). 되돌리기용으로 원래 단어를 돌려줍니다. */
export function excludeWord(id) {
  const word = state.words.find((w) => w.id === id);
  if (!word) return null;
  const snapshot = structuredClone(word);
  addKnownWords([word]);
  mutate((s) => { s.words = s.words.filter((w) => w.id !== id); });
  return snapshot;
}

/** excludeWord를 되돌립니다(같은 id·번호로 복원). */
export function unexcludeWord(snapshot) {
  mutate((s) => {
    s.knownWords = s.knownWords.filter((k) => k.key !== wordKey(snapshot.word));
    if (!s.words.some((w) => w.id === snapshot.id)) s.words.push(snapshot);
  });
}

/** 아는 단어를 다시 학습 대상으로: 목록에서 빼고, 단어장에 없으면 원래 단원(없으면 '다시 학습')에 넣습니다. */
export function restoreKnownWord(key) {
  const entry = state.knownWords.find((k) => k.key === key);
  if (!entry) return false;
  mutate((s) => { s.knownWords = s.knownWords.filter((k) => k.key !== key); });
  if (state.words.some((w) => wordKey(w.word) === key) || !entry.meaning) return false;
  const unitId = state.units.some((u) => u.id === entry.unitId) ? entry.unitId : findOrCreateUnit('다시 학습').id;
  return addWords(unitId, [entry]) > 0;
}

export function removeKnownWord(key) {
  mutate((s) => { s.knownWords = s.knownWords.filter((k) => k.key !== key); });
}

export function deleteWord(id) {
  mutate((s) => { s.words = s.words.filter((word) => word.id !== id); });
}

export function renameUnit(id, name) {
  mutate((s) => {
    const unit = s.units.find((u) => u.id === id);
    if (unit && name.trim()) unit.name = name.trim();
  });
}

export function deleteUnit(id) {
  mutate((s) => {
    s.units = s.units.filter((unit) => unit.id !== id);
    s.words = s.words.filter((word) => word.unitId !== id);
    if (s.filter.unitId === id) s.filter.unitId = 'all';
  });
}

// ---------- 지문 ----------

export function passageSetById(id) {
  return state.passageSets.find((set) => set.id === id) ?? null;
}

export function addPassageSet(name, passages) {
  const set = {
    id: uid('ps'),
    name: name.trim() || '지문',
    createdAt: Date.now(),
    passages: passages.map((passage) => ({
      id: uid('p'),
      label: passage.label,
      title: passage.title,
      text: passage.text,
      analysis: null,
      highlighted: [],
      quizzes: [],
      wrongNotes: [],
    })),
  };
  mutate((s) => s.passageSets.unshift(set));
  return set;
}

export function updatePassage(setId, passageId, mutator) {
  mutate((s) => {
    const passage = s.passageSets.find((set) => set.id === setId)?.passages.find((p) => p.id === passageId);
    if (passage) mutator(passage);
  });
}

export function deletePassageSet(id) {
  mutate((s) => {
    s.passageSets = s.passageSets.filter((set) => set.id !== id);
    if (s.readingNav.setId === id) s.readingNav = { setId: null, passageId: null, tab: 'text' };
  });
}

export function cacheLookup(key, value) {
  mutate((s) => {
    s.lookups[key] = value;
    const keys = Object.keys(s.lookups);
    if (keys.length > MAX_LOOKUPS) delete s.lookups[keys[0]];
  });
}
