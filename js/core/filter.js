// 학습 범위 필터: 단원, 번호 구간, 별표만.

export const DEFAULT_FILTER = Object.freeze({ unitId: 'all', from: '', to: '', starredOnly: false });

function toNumber(value) {
  const n = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) ? n : null;
}

/** 필터에 맞는 단어를 번호순으로 돌려줍니다. */
export function filterWords(words, filter = DEFAULT_FILTER) {
  const from = toNumber(filter.from);
  const to = toNumber(filter.to);
  const low = from !== null && to !== null ? Math.min(from, to) : from;
  const high = from !== null && to !== null ? Math.max(from, to) : to;

  return words
    .filter((word) => {
      if (filter.unitId && filter.unitId !== 'all' && word.unitId !== filter.unitId) return false;
      if (low !== null && word.no < low) return false;
      if (high !== null && word.no > high) return false;
      if (filter.starredOnly && !word.starred) return false;
      return true;
    })
    .sort((a, b) => a.no - b.no);
}

/** 플래시카드 진행 상황을 범위별로 따로 저장하기 위한 키. */
export function scopeKey(filter = DEFAULT_FILTER) {
  const from = toNumber(filter.from);
  const to = toNumber(filter.to);
  return JSON.stringify([filter.unitId || 'all', from, to, Boolean(filter.starredOnly)]);
}

/** 사람이 읽는 범위 설명. 예: "1단원 · 1~100번 · ⭐만" */
export function describeFilter(filter = DEFAULT_FILTER, units = []) {
  const parts = [];
  if (filter.unitId && filter.unitId !== 'all') {
    parts.push(units.find((unit) => unit.id === filter.unitId)?.name ?? '삭제된 단원');
  } else {
    parts.push('전체 단원');
  }
  const from = toNumber(filter.from);
  const to = toNumber(filter.to);
  if (from !== null || to !== null) parts.push(`${from ?? '처음'}~${to ?? '끝'}번`);
  if (filter.starredOnly) parts.push('⭐만');
  return parts.join(' · ');
}
