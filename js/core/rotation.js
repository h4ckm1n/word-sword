// 서바이벌 로테이션 플래시카드 엔진 (순수 함수, 상태는 불변 객체).
//
// - 한 회차(round)의 카드를 모두 넘기면 '못 외움' 카드만 다음 회차로 이어집니다.
// - 모든 카드를 외우면 사이클(cycle)이 끝나고 전체 카드로 1회차부터 다시 시작합니다.

import { shuffle } from './util.js';

/** order: 'random' | 'number' */
export function orderIds(ids, order, numberOf, rng = Math.random) {
  if (order === 'number') {
    return [...ids].sort((a, b) => (numberOf(a) ?? 0) - (numberOf(b) ?? 0));
  }
  return shuffle(ids, rng);
}

export function newSession(ids, order, numberOf, rng = Math.random) {
  return {
    ids: [...ids],
    order,
    cycle: 1,
    round: 1,
    queue: orderIds(ids, order, numberOf, rng),
    pos: 0,
    again: [],
    known: [],
  };
}

export function currentId(session) {
  return session.queue[session.pos] ?? null;
}

export function remaining(session) {
  return Math.max(session.queue.length - session.pos, 0);
}

/**
 * 현재 카드에 답합니다.
 * @returns {{ session, event: null | 'roundComplete' | 'cycleComplete' }}
 */
export function answer(session, known, numberOf, rng = Math.random) {
  const id = currentId(session);
  if (id === null) return { session, event: null };

  const next = {
    ...session,
    pos: session.pos + 1,
    again: known ? session.again : [...session.again, id],
    known: known ? [...session.known, id] : session.known,
  };
  if (next.pos < next.queue.length) return { session: next, event: null };

  if (next.again.length === 0) {
    const fresh = newSession(next.ids, session.order, numberOf, rng);
    return { session: { ...fresh, cycle: session.cycle + 1 }, event: 'cycleComplete' };
  }
  return {
    session: {
      ...next,
      round: session.round + 1,
      queue: orderIds(next.again, session.order, numberOf, rng),
      pos: 0,
      again: [],
      known: [],
    },
    event: 'roundComplete',
  };
}

/** 남은 카드 순서만 바꿉니다 (이미 넘긴 카드는 그대로). */
export function reorder(session, order, numberOf, rng = Math.random) {
  const done = session.queue.slice(0, session.pos);
  const rest = orderIds(session.queue.slice(session.pos), order, numberOf, rng);
  return { ...session, order, queue: [...done, ...rest] };
}

/**
 * 단어가 추가·삭제되었을 때 진행 상황을 맞춥니다.
 * 지워진 카드는 빼고, 새 카드는 이번 회차 끝에 붙입니다.
 */
export function reconcile(session, ids, numberOf, rng = Math.random) {
  const alive = new Set(ids);
  const known = new Set(session.ids);
  const added = ids.filter((id) => !known.has(id));
  const removedBeforePos = session.queue.slice(0, session.pos).filter((id) => !alive.has(id)).length;

  const queue = session.queue.filter((id) => alive.has(id));
  const next = {
    ...session,
    ids: [...session.ids.filter((id) => alive.has(id)), ...added],
    queue: [...queue, ...added],
    pos: session.pos - removedBeforePos,
    again: session.again.filter((id) => alive.has(id)),
    known: session.known.filter((id) => alive.has(id)),
  };
  if (next.ids.length === 0) return newSession([], session.order, numberOf, rng);
  if (next.pos >= next.queue.length) {
    // 남은 카드가 없으면 회차를 마무리합니다.
    if (next.again.length === 0) return { ...newSession(next.ids, session.order, numberOf, rng), cycle: session.cycle + 1 };
    return { ...next, round: session.round + 1, queue: orderIds(next.again, session.order, numberOf, rng), pos: 0, again: [], known: [] };
  }
  return next;
}

export function sameIds(session, ids) {
  if (!session || session.ids.length !== ids.length) return false;
  const set = new Set(session.ids);
  return ids.every((id) => set.has(id));
}
