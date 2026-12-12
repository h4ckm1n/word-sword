// Gemini 요청/응답의 순수 로직 (네트워크 없이 테스트 가능).

export const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** 2026-11 Google 모델 목록 기준 정식(Stable) 모델. */
export const MODELS = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
export const DEFAULT_MODEL = 'gemini-3.6-flash';

export const RETRYABLE = new Set([500, 502, 503, 504]);

export class GeminiError extends Error {
  /**
   * @param {'noKey'|'invalidKey'|'modelNotFound'|'quota'|'overloaded'|'server'|'rejected'|'blocked'|'network'|'badResponse'} kind
   */
  constructor(kind, { status = null, detail = null } = {}) {
    super(kind);
    this.name = 'GeminiError';
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }

  get userMessage() {
    switch (this.kind) {
      case 'noKey': return '설정에서 Gemini API 키를 먼저 저장해 주세요.';
      case 'invalidKey': return 'API 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.';
      case 'modelNotFound': return '선택한 Gemini 모델을 쓸 수 없어요. 설정에서 다른 모델을 골라 주세요.';
      case 'quota': return 'Gemini 사용량 한도를 넘었어요. 잠시 후 다시 시도해 주세요.';
      case 'overloaded': return 'Gemini 서버가 붐벼요. 잠시 후 다시 시도해 주세요.';
      case 'server': return `Gemini 서버에 문제가 있어요 (오류 ${this.status}).`;
      case 'rejected': return `Gemini가 요청을 거부했어요 (오류 ${this.status}).`;
      case 'blocked': return 'Gemini가 이 내용을 처리하지 않았어요.';
      case 'network': return '인터넷 연결을 확인해 주세요.';
      default: return 'Gemini 응답을 읽지 못했어요. 다시 시도해 주세요.';
    }
  }
}

/** 오류 응답 본문에서 "STATUS: message"를 꺼냅니다 (최대 300자). */
export function errorDetail(bodyText) {
  try {
    const error = JSON.parse(bodyText)?.error;
    const parts = [error?.status, error?.message].filter((part) => typeof part === 'string' && part);
    return parts.length ? parts.join(': ').slice(0, 300) : null;
  } catch {
    return null;
  }
}

export function errorFromStatus(status, bodyText = '') {
  const detail = errorDetail(bodyText);
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(bodyText)) return new GeminiError('invalidKey', { status, detail });
  if (status === 401 || status === 403) return new GeminiError('invalidKey', { status, detail });
  if (status === 404) return new GeminiError('modelNotFound', { status, detail });
  if (status === 429) return new GeminiError('quota', { status, detail });
  if (status === 503) return new GeminiError('overloaded', { status, detail });
  if (status >= 500) return new GeminiError('server', { status, detail });
  return new GeminiError('rejected', { status, detail });
}

/** 다음 모델로 넘어가 볼 만한 오류인지 (과부하·서버 오류·모델 없음). */
export function shouldTryNextModel(error) {
  return error instanceof GeminiError && ['overloaded', 'server', 'modelNotFound'].includes(error.kind);
}

/** 고른 모델을 먼저, 나머지를 그 뒤에. */
export function modelChain(selected, autoFallback = true) {
  const first = MODELS.includes(selected) ? selected : DEFAULT_MODEL;
  return autoFallback ? [first, ...MODELS.filter((model) => model !== first)] : [first];
}

export function buildRequestBody({ parts, schema, temperature = 0.2 }) {
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature,
    },
  };
}

/** generateContent 응답에서 JSON 답을 꺼냅니다. 생각(thought) 파트는 무시합니다. */
export function parseGenerateResponse(json) {
  if (json?.promptFeedback?.blockReason) throw new GeminiError('blocked', { detail: json.promptFeedback.blockReason });
  const candidate = json?.candidates?.[0];
  if (!candidate) throw new GeminiError('badResponse');
  const text = (candidate.content?.parts ?? [])
    .filter((part) => part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
  if (!text) throw new GeminiError(candidate.finishReason === 'SAFETY' ? 'blocked' : 'badResponse', { detail: candidate.finishReason ?? null });
  try {
    return JSON.parse(text);
  } catch {
    // 코드 블록으로 감싸 온 경우를 한 번 더 시도합니다.
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) {
      try {
        return JSON.parse(fenced[1]);
      } catch { /* 아래에서 처리 */ }
    }
    throw new GeminiError('badResponse', { detail: 'JSON parse failed' });
  }
}

// ---------- 스키마 (OpenAPI 부분집합) ----------

const S = (type, extra = {}) => ({ type, ...extra });
const obj = (properties, required = Object.keys(properties)) => ({
  type: 'OBJECT', properties, required, propertyOrdering: Object.keys(properties),
});
const arr = (items) => ({ type: 'ARRAY', items });

export const SCHEMAS = {
  // kind·sourceText를 words보다 먼저 쓰게 해서(propertyOrdering) 본문 전체를 옮겨 적은 뒤 단어를 빠짐없이 고르게 합니다.
  vocabulary: obj({
    kind: S('STRING', { enum: ['list', 'passage'] }),
    sourceText: S('STRING'),
    words: arr(obj({
      number: S('INTEGER'),
      word: S('STRING'),
      meaning: S('STRING'),
      partOfSpeech: S('STRING'),
      derivatives: S('STRING'),
      example: S('STRING'),
      level: S('STRING', { enum: ['basic', 'core', 'advanced'] }),
      highlighted: S('BOOLEAN'),
    })),
  }),
  passages: obj({
    passages: arr(obj({ label: S('STRING'), title: S('STRING'), text: S('STRING') })),
  }),
  analysis: obj({
    sentences: arr(obj({ en: S('STRING'), ko: S('STRING'), chunked: S('STRING'), grammar: S('STRING') })),
    topic: obj({ ko: S('STRING'), en: S('STRING') }),
    summaryKo: arr(S('STRING')),
    summaryEn: arr(S('STRING')),
    structure: obj({ intro: S('STRING'), development: S('STRING'), conclusion: S('STRING') }),
  }),
  lookup: obj({
    lemma: S('STRING'),
    meaning: S('STRING'),
    partOfSpeech: S('STRING'),
    synonyms: arr(S('STRING')),
    antonyms: arr(S('STRING')),
  }),
  quiz: obj({
    questions: arr(obj({
      type: S('STRING'),
      instruction: S('STRING'),
      passage: S('STRING'),
      options: arr(S('STRING')),
      answer: S('INTEGER'),
      explanation: S('STRING'),
    })),
  }),
};

// ---------- 결과 정리 ----------

const WORD_RE = /^[A-Za-z]+(?:[ '’-][A-Za-z]+)*$/;
const HANGUL_RE = /[가-힣ㄱ-ㆎ]/;

/** 단어장 추출 결과를 정리합니다: 영어 형식·한글 뜻 확인, 대소문자 무시 중복 제거. */
export function cleanVocabulary(raw) {
  const seen = new Set();
  const result = [];
  for (const item of raw?.words ?? []) {
    const word = String(item.word ?? '').trim();
    const meaning = String(item.meaning ?? '').trim().replace(/[.。]$/, '');
    const key = word.toLowerCase();
    if (!WORD_RE.test(word) || !HANGUL_RE.test(meaning) || seen.has(key)) continue;
    seen.add(key);
    result.push({
      number: Number.isInteger(item.number) && item.number > 0 ? item.number : null,
      word,
      meaning,
      pos: String(item.partOfSpeech ?? '').trim(),
      derivatives: String(item.derivatives ?? '').trim(),
      example: String(item.example ?? '').trim(),
      level: ['basic', 'core', 'advanced'].includes(item.level) ? item.level : 'core',
      highlighted: item.highlighted === true,
    });
  }
  return result;
}

export function cleanPassages(raw) {
  return (raw?.passages ?? [])
    .map((passage, index) => ({
      label: String(passage.label ?? '').trim() || `지문 ${index + 1}`,
      title: String(passage.title ?? '').trim(),
      text: String(passage.text ?? '').trim(),
    }))
    .filter((passage) => /[A-Za-z]{3,}/.test(passage.text));
}

export function cleanQuiz(raw) {
  return (raw?.questions ?? [])
    .map((question) => {
      const options = (question.options ?? []).map((option) => String(option).trim()).slice(0, 5);
      // answer는 1~5로 요청하지만 0~4로 오는 경우도 받아 줍니다.
      let answer = Number(question.answer);
      if (answer >= 1 && answer <= 5) answer -= 1;
      return {
        type: String(question.type ?? '').trim(),
        instruction: String(question.instruction ?? '').trim(),
        passage: String(question.passage ?? '').trim(),
        options,
        answer,
        explanation: String(question.explanation ?? '').trim(),
      };
    })
    .filter((question) => question.options.length === 5 && question.answer >= 0 && question.answer < 5 && question.instruction);
}
