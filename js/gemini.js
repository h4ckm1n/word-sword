// Gemini API 호출. 키는 URL이 아니라 x-goog-api-key 헤더로 보냅니다.
// 과부하·서버 오류는 잠시 뒤 다시 보내고, 그래도 안 되면 다음 모델로 넘어갑니다.

import {
  API_BASE, GeminiError, RETRYABLE, SCHEMAS, buildRequestBody, cleanPassages, cleanQuiz, cleanVocabulary,
  errorFromStatus, modelChain, parseGenerateResponse, shouldTryNextModel,
} from './core/gemini-core.js';
import { getApiKey, getState } from './store.js';

const RETRY_DELAYS_MS = [1000, 3000];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(model, key, body) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new GeminiError('network');
    }
    if (response.ok) {
      try {
        return await response.json();
      } catch {
        throw new GeminiError('badResponse');
      }
    }
    const text = await response.text().catch(() => '');
    if (RETRYABLE.has(response.status) && attempt < RETRY_DELAYS_MS.length) {
      await wait(RETRY_DELAYS_MS[attempt]);
      continue;
    }
    throw errorFromStatus(response.status, text);
  }
}

/**
 * @returns {Promise<{ result: any, model: string }>}
 */
export async function callGemini({ parts, schema, temperature = 0.2, onModelChange }) {
  const key = await getApiKey();
  if (!key) throw new GeminiError('noKey');
  const { model, autoFallback } = getState().settings;
  const body = buildRequestBody({ parts, schema, temperature });
  let lastError = null;
  for (const [index, candidate] of modelChain(model, autoFallback).entries()) {
    if (index > 0) onModelChange?.(candidate);
    try {
      const json = await post(candidate, key, body);
      return { result: parseGenerateResponse(json), model: candidate };
    } catch (error) {
      lastError = error;
      if (!shouldTryNextModel(error)) throw error;
    }
  }
  throw lastError;
}

export async function checkConnection(key, model) {
  let response;
  try {
    response = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}`, {
      headers: { 'x-goog-api-key': key },
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new GeminiError('network');
  }
  if (!response.ok) throw errorFromStatus(response.status, await response.text().catch(() => ''));
}

const image = (base64) => ({ inlineData: { mimeType: 'image/jpeg', data: base64 } });

// ---------- 기능별 요청 ----------

export async function extractVocabulary(imageBase64, options = {}) {
  const prompt = `이 사진은 영어 단어 시험지·단어장이거나 영어 지문(교과서, 독해 지문 등)입니다. 학습자는 한국 초등학교 5학년입니다.

1) kind: 단어와 뜻이 줄마다 정리된 단어장·시험지면 "list", 문장으로 된 글이면 "passage".
2) sourceText: 사진의 영어 본문(또는 단어 목록)을 처음부터 끝까지 빠짐없이 그대로 옮겨 적으세요. 제목도 포함하고, 줄 끝 하이픈은 이어 붙이세요.
3) words: sourceText를 첫 문장부터 마지막 문장까지 한 단어씩 차례로 훑으며 뽑으세요.
   - list면: 목록의 모든 단어를 순서대로.
   - passage면: 한국 초등학교 5학년이 뜻을 모를 만한 단어와 숙어를 하나도 빠뜨리지 말고 모두 뽑으세요.
     · 초등 3~4학년 교과서에 나오는 아주 쉬운 단어(예: people, world, horse, girl, make, long, head, name, easy, high, time, new, many)만 빼세요.
     · 조금이라도 모를 가능성이 있으면 넣으세요. 형광펜·밑줄이 없는 단어도 똑같이 뽑습니다(표시는 highlighted로만 알려 주세요).
     · 예를 들어 "A hobbyhorse is a long stick that looks like a broom handle." 에서는 hobbyhorse, stick, look like, broom, handle 을 뽑습니다.
     · 관사·대명사·전치사·접속사·be동사·조동사, 숫자, 고유명사(사람·나라·도시 이름)는 빼세요.
     · 변화형은 원형으로(horses→horse, learned→learn, personalities→personality), 숙어·구동사(look like, give up, take part in)는 한 항목으로.
     · 본문에 나온 순서대로, 같은 단어는 한 번만.

각 항목 규칙:
- number: 사진에 단어 번호가 적혀 있으면 그 번호, 없으면 0 (지문 줄 번호는 단어 번호가 아님).
- word: 영어 단어나 숙어 (원형).
- meaning: 한국어 뜻. 단어 목록에 뜻이 적혀 있으면 그대로, 지문이면 그 문맥에 맞는 뜻을 먼저 (쉼표로 최대 3개, 짧게).
- partOfSpeech: 한국어 품사 약어 (명, 동, 형, 부, 전, 접, 숙어 중 하나 이상, 예: "동", "명/동").
- derivatives: 사진에 파생어가 적혀 있으면 그대로, 없으면 대표 파생어 1~2개를 "단어(품사) 뜻" 형식으로. 없으면 빈 문자열.
- example: 지문이면 그 단어가 나온 원문 문장 하나 그대로, 단어 목록이면 사진의 예문(없으면 빈 문자열).
- level: basic = 초등 5~6학년 수준, core = 중학 수준, advanced = 고등 이상.
- highlighted: 그 단어(또는 그 줄)에 형광펜이 칠해져 있거나 밑줄·동그라미 등으로 표시되어 있으면 true, 아니면 false.`;
  const { result, model } = await callGemini({ parts: [image(imageBase64), { text: prompt }], schema: SCHEMAS.vocabulary, ...options });
  return { words: cleanVocabulary(result), model };
}

export async function extractPassages(imagesBase64, options = {}) {
  const prompt = `이 사진들은 영어 독해 지문입니다 (여러 장이면 이어지는 페이지일 수 있습니다). 영어 본문을 정확히 옮겨 주세요.
규칙:
- 지문마다 하나씩 나누세요. 문제 번호(예: 18번)나 제목이 있으면 label에 짧게, 제목은 title에 쓰세요. 없으면 빈 문자열.
- text에는 영어 본문만 쓰세요. 한국어 발문, 선택지 번호 목록, 페이지 번호, 머리글은 빼세요.
- 본문 안의 빈칸·밑줄·(A)(B) 같은 표시는 그대로 두세요.
- 줄 끝 하이픈으로 끊긴 단어는 이어 붙이고, 문단은 빈 줄(\\n\\n)로 구분하세요.`;
  const parts = [...imagesBase64.map(image), { text: prompt }];
  const { result, model } = await callGemini({ parts, schema: SCHEMAS.passages, ...options });
  return { passages: cleanPassages(result), model };
}

export async function analyzePassage(text, options = {}) {
  const prompt = `다음 영어 지문을 고등학생 내신·수능 학습용으로 분석해 주세요.
규칙:
- sentences: 지문을 문장 단위로 나눠 순서대로. en은 원문 문장 그대로(고치지 말 것).
  - ko: 자연스러운 한국어 해석.
  - chunked: 같은 문장에 의미 단위 끊어 읽기 표시 " / "를 넣은 것 (주어/동사/수식어구 경계). 단어는 바꾸지 마세요.
  - grammar: 그 문장의 핵심 어법 한 줄 팁 (관계사, 분사구문, 도치, 가정법 등). 특별한 어법이 없으면 빈 문자열.
- topic: 글의 핵심 주제 (ko 한국어, en 영어 한 문장).
- summaryKo, summaryEn: 지문 3줄 요약 (각 3개 문장).
- structure: 글의 논리 흐름을 한국어로 — intro(도입), development(전개), conclusion(결론) 각각 한두 문장.

지문:
${text}`;
  const { result, model } = await callGemini({ parts: [{ text: prompt }], schema: SCHEMAS.analysis, ...options });
  const sentences = (result.sentences ?? [])
    .map((s) => ({ en: String(s.en ?? '').trim(), ko: String(s.ko ?? '').trim(), chunked: String(s.chunked ?? '').trim(), grammar: String(s.grammar ?? '').trim() }))
    .filter((s) => s.en);
  if (sentences.length === 0) throw new GeminiError('badResponse');
  return {
    analysis: {
      sentences,
      topic: { ko: result.topic?.ko ?? '', en: result.topic?.en ?? '' },
      summaryKo: (result.summaryKo ?? []).slice(0, 3),
      summaryEn: (result.summaryEn ?? []).slice(0, 3),
      structure: { intro: result.structure?.intro ?? '', development: result.structure?.development ?? '', conclusion: result.structure?.conclusion ?? '' },
      model,
      createdAt: Date.now(),
    },
    model,
  };
}

export async function lookupWord(word, sentence, options = {}) {
  const prompt = `영어 문장 속 단어의 뜻을 알려 주세요.
문장: ${sentence}
단어: ${word}
규칙:
- lemma: 단어의 원형 (소문자, 숙어의 일부면 단어 원형만).
- meaning: 이 문장 문맥에 맞는 한국어 뜻 (짧게, 쉼표로 최대 2개).
- partOfSpeech: 한국어 품사 약어 (명, 동, 형, 부, 전, 접).
- synonyms: 문맥에 맞는 영어 유의어 최대 4개. antonyms: 영어 반의어 최대 3개 (없으면 빈 배열).`;
  const { result } = await callGemini({ parts: [{ text: prompt }], schema: SCHEMAS.lookup, ...options });
  return {
    lemma: String(result.lemma ?? word).trim() || word,
    meaning: String(result.meaning ?? '').trim(),
    pos: String(result.partOfSpeech ?? '').trim(),
    synonyms: (result.synonyms ?? []).map(String).slice(0, 4),
    antonyms: (result.antonyms ?? []).map(String).slice(0, 3),
  };
}

export const QUIZ_TYPES = [
  { id: 'topic', label: '주제', group: 'basic', guide: '글의 주제로 가장 적절한 것' },
  { id: 'title', label: '제목', group: 'basic', guide: '글의 제목으로 가장 적절한 것' },
  { id: 'match', label: '내용 일치', group: 'basic', guide: '글의 내용과 일치하는 것' },
  { id: 'mismatch', label: '내용 불일치', group: 'basic', guide: '글의 내용과 일치하지 않는 것' },
  { id: 'blank', label: '빈칸 추론', group: 'basic', guide: '핵심 어구를 빈칸으로 바꾼 지문(passage)을 주고 빈칸에 들어갈 말' },
  { id: 'order', label: '순서 배열', group: 'variant', guide: '첫 부분을 주고 나머지를 (A)(B)(C)로 나눈 passage, 보기는 "(A)-(C)-(B)" 형식' },
  { id: 'insertion', label: '문장 삽입', group: 'variant', guide: '빼낸 문장을 instruction 끝에 적고, passage에 ( ① )~( ⑤ ) 위치 표시, 보기는 "①"~"⑤"' },
  { id: 'grammar', label: '어법 양자택일', group: 'variant', guide: 'passage에 (A)[a / b], (B)[a / b], (C)[a / b] 어법 선택지를 넣고, 보기는 "(A) a - (B) b - (C) a" 조합 5개' },
  { id: 'vocab', label: '어휘 양자택일', group: 'variant', guide: 'passage에 (A)[a / b] 형태 어휘 선택지 3개를 넣고, 보기는 조합 5개' },
  { id: 'summary', label: '요약문 빈칸', group: 'variant', guide: '지문 요약문을 영어 한 문장으로 쓰고 (A), (B) 빈칸을 뚫어 passage에 넣고, 보기는 "(A) word - (B) word" 5개' },
];

export async function generateQuiz(text, typeIds, count, avoid = [], options = {}) {
  const types = QUIZ_TYPES.filter((type) => typeIds.includes(type.id));
  const typeGuide = types.map((type) => `- ${type.label}: ${type.guide}`).join('\n');
  const avoidText = avoid.length ? `\n이미 낸 문제와 겹치지 않게 새로 만드세요. 이미 낸 문제:\n${avoid.slice(-15).map((q) => `- ${q}`).join('\n')}` : '';
  const prompt = `다음 영어 지문으로 한국 고등학교 내신·수능형 객관식 문제 ${count}개를 만들어 주세요.
출제 유형 (골고루 섞어서):
${typeGuide}
규칙:
- type: 위 유형 이름 그대로 (예: "${types[0]?.label ?? '주제'}").
- instruction: 한국어 발문 (예: "다음 글의 주제로 가장 적절한 것은?").
- passage: 원문과 다른 지문이 필요한 유형(빈칸, 순서, 삽입, 어법, 어휘, 요약)만 그 지문을 쓰고, 원문 그대로 풀면 되는 유형은 빈 문자열.
- options: 정확히 5개, 영어로 (순서·삽입·양자택일 유형은 위에 적은 형식). 번호 기호는 붙이지 마세요.
- answer: 정답 번호 1~5. 정답 위치는 문제마다 고르게 섞으세요.
- explanation: 한국어 해설 (정답 근거와 대표 오답이 틀린 이유).${avoidText}

지문:
${text}`;
  const { result, model } = await callGemini({ parts: [{ text: prompt }], schema: SCHEMAS.quiz, temperature: 0.9, ...options });
  const questions = cleanQuiz(result);
  if (questions.length === 0) throw new GeminiError('badResponse');
  return { questions, model };
}
