// 화면과 무관한 작은 도우미. Node 테스트에서도 그대로 불러 씁니다.

/** Fisher–Yates 섞기. 원본을 바꾸지 않고 새 배열을 돌려줍니다. */
export function shuffle(items, rng = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** 재현 가능한 난수 (테스트용 mulberry32). */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function uid(prefix = 'id') {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${random}`;
}

/** 뜻 문자열을 쉼표·세미콜론·슬래시 기준 조각으로 나눕니다. */
export function meaningParts(meaning) {
  return new Set(
    String(meaning ?? '')
      .split(/[,;/·、，]/)
      .map((part) => part.trim())
      .filter(Boolean),
  );
}

/** 두 뜻이 같거나 일부가 겹치면 true (예: "버리다" / "버리다, 포기하다"). */
export function meaningsConflict(a, b) {
  const left = meaningParts(a);
  const right = meaningParts(b);
  if (left.size === 0 || right.size === 0) return String(a).trim() === String(b).trim();
  for (const part of left) if (right.has(part)) return true;
  return false;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}
