// 서바이벌 로테이션 플래시카드.

import { filterWords, scopeKey } from '../core/filter.js';
import { answerAt, markOf, newSession, reconcile, remaining, reorder, sameIds } from '../core/rotation.js';
import { speak } from '../media.js';
import { excludeWord, getState, mutate, toggleStar, unexcludeWord, wordById } from '../store.js';
import { emptyState, h, isTypingTarget, segmented, setChildren, toast, toggle } from '../ui.js';
import { filterBar } from './filterbar.js';

export function renderCards(root, { navigate }) {
  const history = []; // 되돌리기용: { key, session, wordId, prevMemorized }
  let flipped = false;
  let els = null;
  let view = null; // 스와이프로 보고 있는 이번 회차 queue 위치. null이면 진행 위치(session.pos)
  const swipe = { suppressClick: false, busy: false };
  const SWIPE_DISTANCE = 90; // px

  const numberOf = (id) => wordById(id)?.no ?? 0;
  const prefs = () => getState().cardPrefs;

  function loadSession() {
    const s = getState();
    const ids = filterWords(s.words, s.filter).map((word) => word.id);
    const key = scopeKey(s.filter);
    let session = s.cardSessions[key];
    if (!session) session = newSession(ids, prefs().order, numberOf);
    else if (!sameIds(session, ids)) session = reconcile(session, ids, numberOf);
    mutate((st) => { st.cardSessions[key] = session; });
    return { key, session };
  }

  function draw() {
    const s = getState();
    const { session } = loadSession();
    view = null;
    setChildren(root);

    const options = h('div', { class: 'card-options' },
      segmented([{ value: 'en', label: '영어 ➔ 뜻' }, { value: 'ko', label: '뜻 ➔ 영어' }], prefs().direction, (value) => {
        mutate((st) => { st.cardPrefs.direction = value; });
        flipped = false;
        draw();
      }, { label: '앞면 표시' }),
      segmented([{ value: 'random', label: '🔀 랜덤' }, { value: 'number', label: '🔢 번호순' }], prefs().order, (value) => {
        const current = loadSession();
        mutate((st) => {
          st.cardPrefs.order = value;
          st.cardSessions[current.key] = reorder(current.session, value, numberOf);
        });
        flipped = false;
        draw();
      }, { label: '카드 순서' }),
      toggle('넘길 때 자동 발음', prefs().autoSpeak, (value) => mutate((st) => { st.cardPrefs.autoSpeak = value; })),
    );

    if (session.ids.length === 0) {
      root.append(filterBar(draw), emptyState(
        s.words.length ? '이 범위에 단어가 없어요' : '단어장이 비어 있어요',
        s.words.length ? '범위를 바꾸거나 별표만 보기를 꺼 보세요.' : '사진으로 단어를 추가해 보세요.',
        h('button', { class: 'btn primary', text: '단어장으로', onClick: () => navigate('words') }),
      ));
      return;
    }

    const status = h('p', { class: 'card-status', attrs: { 'aria-live': 'polite' } });
    const progress = h('div', { class: 'progress' }, h('div', { class: 'bar' }));
    const front = h('div', { class: 'face front' });
    const back = h('div', { class: 'face back' });
    const inner = h('div', { class: 'flashcard-inner' }, front, back);
    const card = h('div', {
      class: 'flashcard',
      attrs: { role: 'button', tabindex: '0', 'aria-label': '카드 뒤집기' },
      onClick: () => { if (!swipe.suppressClick) flip(); },
    }, inner);
    const starBtn = h('button', { class: 'card-corner left star-btn', attrs: { type: 'button' }, onClick: (e) => { e.stopPropagation(); star(); } });
    const speakBtn = h('button', { class: 'card-corner right icon-btn', attrs: { type: 'button', 'aria-label': '발음 듣기 (R)' }, text: '🔊', onClick: (e) => { e.stopPropagation(); say(); } });
    const highlightBadge = h('span', { class: 'card-badge', text: '🖍 형광펜' });
    const markBadge = h('span', { class: 'card-mark' });
    const cardWrap = h('div', { class: 'card-wrap' }, card, starBtn, speakBtn, highlightBadge, markBadge);
    attachSwipe(cardWrap);
    const backToCurrent = h('button', { class: 'btn small back-current', text: '↩ 진행 중인 카드로', onClick: () => { view = null; fillCard({ from: 'left' }); } });

    const controls = h('div', { class: 'card-controls' },
      h('button', { class: 'btn big danger-soft', onClick: () => mark(false) }, '✗ 못 외움', h('kbd', { text: '← X' })),
      h('button', { class: 'btn icon', attrs: { 'aria-label': '되돌리기 (Z)' }, onClick: undo }, '↶'),
      h('button', { class: 'btn big success-soft', onClick: () => mark(true) }, '✓ 외움', h('kbd', { text: 'O →' })),
    );

    root.append(
      filterBar(() => { flipped = false; draw(); }),
      options,
      h('div', { class: 'row between card-status-row' }, status, backToCurrent),
      progress,
      cardWrap,
      controls,
      h('button', { class: 'btn small ghost exclude-btn', text: '🙅 이미 아는 단어 — 학습에서 빼기', attrs: { title: '단어장 ▸ 아는 단어에서 되살릴 수 있어요 (K)' }, onClick: exclude }),
      h('p', { class: 'swipe-hint muted', text: '← 밀면 다음 단어 · 밀면 이전 단어 →' }),
      h('p', { class: 'shortcut-hint muted', text: '단축키: Space 뒤집기 · ←/X 못 외움 · →/O 외움 · ,/. 이전·다음 단어 · S 별표 · R 발음 · K 아는 단어 · Z 되돌리기' }),
    );
    els = { status, progress, front, back, card, starBtn, highlightBadge, markBadge, backToCurrent };
    fillCard();
  }

  /**
   * 카드 스와이프: 왼쪽으로 밀면 다음 단어, 오른쪽으로 밀면 이전 단어. 외움/못 외움 기록은 바꾸지 않습니다.
   * 가로로 충분히 밀었거나 빠르게 튕기면 넘기고, 아니면 제자리로 돌아갑니다.
   * 세로 움직임은 스크롤로 넘기고(touch-action: pan-y), 끌고 난 뒤의 탭은 뒤집기로 치지 않습니다.
   */
  function attachSwipe(wrap) {
    let start = null;
    const settle = () => { wrap.classList.add('settling'); wrap.style.transform = ''; };
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button') || swipe.busy) return;
      start = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, dragging: false };
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!start.dragging) {
        if (Math.abs(dx) < 10) return;
        if (Math.abs(dy) > Math.abs(dx)) { start = null; return; } // 세로 스크롤
        start.dragging = true;
        wrap.classList.remove('settling');
        wrap.setPointerCapture?.(e.pointerId);
      }
      // 더 갈 카드가 없는 쪽으로는 덜 따라오게(고무줄) 합니다.
      const blocked = !canMove(dx < 0 ? 1 : -1);
      const shown = blocked ? dx / 4 : dx;
      wrap.style.transform = `translateX(${shown}px) rotate(${shown / 30}deg)`;
    });
    const end = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const { dragging, x, t } = start;
      start = null;
      if (!dragging) return;
      swipe.suppressClick = true;
      setTimeout(() => { swipe.suppressClick = false; }, 0);
      const dx = e.clientX - x;
      const velocity = Math.abs(dx) / Math.max(1, performance.now() - t);
      const committed = e.type === 'pointerup' && (Math.abs(dx) >= SWIPE_DISTANCE || (Math.abs(dx) >= 40 && velocity > 0.6));
      const delta = dx < 0 ? 1 : -1;
      if (!committed) { settle(); return; }
      if (!canMove(delta)) {
        settle();
        toast(delta > 0 ? '이번 회차의 마지막 카드예요' : '첫 카드예요');
        return;
      }
      swipe.busy = true;
      wrap.classList.add('settling');
      wrap.style.transform = `translateX(${(dx < 0 ? -1 : 1) * Math.round(window.innerWidth * 1.1)}px) rotate(${dx < 0 ? -12 : 12}deg)`;
      setTimeout(() => {
        swipe.busy = false;
        wrap.classList.remove('settling');
        wrap.style.transform = '';
        move(delta);
      }, 160);
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
  }

  function viewIndex(session) {
    const index = view ?? session.pos;
    return Math.min(Math.max(index, 0), session.queue.length - 1);
  }

  function canMove(delta) {
    const { session } = loadSession();
    const next = viewIndex(session) + delta;
    return next >= 0 && next < session.queue.length;
  }

  /** 이전(-1)/다음(+1) 카드로 넘깁니다. 진행 상황은 바꾸지 않습니다. */
  function move(delta) {
    const { session } = loadSession();
    const next = viewIndex(session) + delta;
    if (next < 0 || next >= session.queue.length) {
      toast(delta > 0 ? '이번 회차의 마지막 카드예요' : '첫 카드예요');
      return;
    }
    view = next === session.pos ? null : next;
    fillCard({ speakIfAuto: true, from: delta > 0 ? 'right' : 'left' });
  }

  function currentWord() {
    const { session } = loadSession();
    const id = session.queue[viewIndex(session)];
    return id ? wordById(id) : null;
  }

  function faceContent(word, side) {
    const showEnglish = (prefs().direction === 'en') === (side === 'front');
    if (showEnglish && side === 'front') {
      return [h('p', { class: 'card-word', text: word.word }), h('p', { class: 'card-hint muted', text: '탭해서 뜻 보기' })];
    }
    if (!showEnglish && side === 'front') {
      return [h('p', { class: 'card-meaning', text: word.meaning }), h('p', { class: 'card-hint muted', text: '탭해서 영어 보기' })];
    }
    const main = showEnglish ? h('p', { class: 'card-word', text: word.word }) : h('p', { class: 'card-meaning', text: word.meaning });
    return [
      main,
      word.pos ? h('span', { class: 'pos-badge', text: word.pos }) : null,
      word.derivatives ? h('p', { class: 'card-extra', text: `파생어 · ${word.derivatives}` }) : null,
      word.example ? h('p', { class: 'card-extra muted', text: word.example }) : null,
    ];
  }

  /** 카드 내용을 채웁니다. 다음 카드로 넘어갈 때는 애니메이션 없이 앞면으로 돌려놓은 뒤 내용을 바꿔 뒷면(뜻)이 비치지 않게 합니다. */
  function fillCard({ speakIfAuto = false, from = 'right' } = {}) {
    if (!els) return;
    const { session } = loadSession();
    const word = currentWord();
    if (!word) { draw(); return; }

    els.card.classList.add('no-anim');
    flipped = false;
    els.card.classList.remove('flipped');
    setChildren(els.front, ...faceContent(word, 'front'));
    setChildren(els.back, ...faceContent(word, 'back'));
    void els.card.offsetWidth; // 강제 리플로우로 전환 없이 즉시 적용
    els.card.classList.remove('no-anim');
    els.card.classList.remove('enter', 'enter-prev');
    void els.card.offsetWidth;
    els.card.classList.add(from === 'left' ? 'enter-prev' : 'enter');

    els.starBtn.textContent = word.starred ? '★' : '☆';
    els.starBtn.setAttribute('aria-label', word.starred ? '별표 해제 (S)' : '별표 (S)');
    els.starBtn.setAttribute('aria-pressed', String(Boolean(word.starred)));
    els.highlightBadge.hidden = !word.highlighted;

    const index = viewIndex(session);
    const cyclePart = session.cycle > 1 ? `${session.cycle}번째 바퀴 · ` : '';
    els.status.textContent = `${cyclePart}${session.round}회차 · ${index + 1} / ${session.queue.length} · 외움 ${session.known.length} · 남은 카드 ${remaining(session)}`;
    const markState = markOf(session, word.id);
    els.markBadge.hidden = !markState;
    els.markBadge.textContent = markState === 'known' ? '✓ 외움' : '✗ 못 외움';
    els.markBadge.className = `card-mark ${markState ?? ''}`;
    els.backToCurrent.hidden = index === session.pos || session.pos >= session.queue.length;
    els.progress.firstChild.style.width = `${(session.pos / session.queue.length) * 100}%`;
    els.card.setAttribute('aria-label', `${prefs().direction === 'en' ? word.word : word.meaning}. 탭하면 뒤집기`);

    if (speakIfAuto && prefs().autoSpeak) say();
  }

  function flip() {
    if (!els) return;
    flipped = !flipped;
    els.card.classList.toggle('flipped', flipped);
    const word = currentWord();
    if (word) {
      const showing = (prefs().direction === 'en') !== flipped ? word.word : `${word.meaning}${word.pos ? `, ${word.pos}` : ''}`;
      els.card.setAttribute('aria-label', `${showing}. 탭하면 뒤집기`);
    }
  }

  /** 지금 보고 있는 카드에 외움/못 외움을 기록하고, 진행 중인 다음 카드로 갑니다. */
  function mark(known) {
    const { key, session } = loadSession();
    const index = viewIndex(session);
    const id = session.queue[index];
    if (!id) return;
    history.push({ key, session, wordId: id, prevMemorized: wordById(id)?.memorized ?? null });
    if (history.length > 200) history.shift();
    const reviewing = index < session.pos;
    const result = answerAt(session, index, known, numberOf);
    mutate((st) => {
      st.cardSessions[key] = result.session;
      const word = st.words.find((w) => w.id === id);
      if (word) word.memorized = known;
    });
    view = null;
    if (result.event === 'roundComplete') {
      toast(`${result.session.round}회차 시작 · 못 외운 ${result.session.queue.length}개만 다시`);
    } else if (result.event === 'cycleComplete') {
      toast('🎉 모두 외웠어요! 1회차부터 다시 시작해요', { kind: 'success', duration: 3500 });
    } else if (reviewing) {
      toast(`${wordById(id)?.word ?? ''} → ${known ? '외움' : '못 외움'}으로 바꿨어요`);
    }
    fillCard({ speakIfAuto: true });
  }

  /** 지금 보고 있는 카드를 아는 단어로 옮겨 학습에서 뺍니다. 되돌리기(Z)로 복원할 수 있어요. */
  function exclude() {
    const { key, session } = loadSession();
    const id = session.queue[viewIndex(session)];
    if (!id) return;
    const snapshot = excludeWord(id);
    if (!snapshot) return;
    history.push({ key, session, wordId: id, prevMemorized: snapshot.memorized, excluded: snapshot });
    if (history.length > 200) history.shift();
    view = null;
    toast(`'${snapshot.word}'을(를) 아는 단어로 뺐어요 · Z/↶로 되돌리기`);
    draw();
  }

  function undo() {
    const last = history.pop();
    if (!last) { toast('되돌릴 카드가 없어요'); return; }
    if (last.excluded) unexcludeWord(last.excluded);
    mutate((st) => {
      st.cardSessions[last.key] = last.session;
      const word = st.words.find((w) => w.id === last.wordId);
      if (word) word.memorized = last.prevMemorized;
    });
    if (scopeKey(getState().filter) !== last.key || last.excluded) { draw(); return; }
    view = null;
    fillCard();
  }

  function star() {
    const word = currentWord();
    if (!word) return;
    const next = toggleStar(word.id);
    els.starBtn.textContent = next ? '★' : '☆';
    els.starBtn.setAttribute('aria-pressed', String(next));
    toast(next ? '⭐ 별표에 추가했어요' : '별표를 뺐어요');
    // '별표만' 범위에서는 카드 구성이 바뀌므로 다시 그립니다.
    if (getState().filter.starredOnly && !next) draw();
  }

  function say() {
    const word = currentWord();
    if (word) speak(word.word, getState().settings.speechRate);
  }

  function onKey(event) {
    if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    const actions = {
      ' ': flip, arrowleft: () => mark(false), x: () => mark(false), arrowright: () => mark(true), o: () => mark(true),
      ',': () => move(-1), '.': () => move(1), s: star, r: say, z: undo, k: exclude,
    };
    const action = actions[key];
    if (action && els) {
      event.preventDefault();
      action();
    }
  }

  document.addEventListener('keydown', onKey);
  draw();
  return () => document.removeEventListener('keydown', onKey);
}
