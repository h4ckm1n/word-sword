// 사진에서 뽑은 단어를 단어장·아는 단어 목록과 비교해 분류합니다 (순수 함수).

/** 비교용 키: 소문자, 앞뒤 공백 제거, 공백 하나로. */
export function wordKey(word) {
  return String(word ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * 뽑은 단어를 분류합니다.
 * - status 'new': 단어장에도 아는 단어 목록에도 없음 → 기본으로 학습 대상(include)
 * - status 'existing': 이미 단어장(어느 단원이든)에 있음 → 기본 제외
 * - status 'known': 아는 단어로 등록됨 → 기본 제외
 * 같은 단어가 여러 번 나오면 첫 번째만 남기고, 사진의 번호가 있으면 번호순, 없으면 나온 순서를 유지합니다.
 */
export function classifyExtracted(items, { existingKeys = new Set(), knownKeys = new Set() } = {}) {
  const seen = new Set();
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      const key = wordKey(item.word);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => ((a.item.number ?? Infinity) - (b.item.number ?? Infinity)) || (a.index - b.index))
    .map(({ item }) => {
      const key = wordKey(item.word);
      const status = existingKeys.has(key) ? 'existing' : knownKeys.has(key) ? 'known' : 'new';
      return { ...item, key, status, include: status === 'new', known: false, starred: Boolean(item.highlighted) };
    });
}

/** 상태별 개수 */
export function countByStatus(rows) {
  const counts = { new: 0, existing: 0, known: 0, basic: 0 };
  for (const row of rows) {
    counts[row.status] += 1;
    if (row.status === 'new' && row.level === 'basic') counts.basic += 1;
  }
  return counts;
}
