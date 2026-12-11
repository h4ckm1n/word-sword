// 서바이벌 로테이션 플래시카드.

import { filterWords, scopeKey } from '../core/filter.js';
import { answer, currentId, newSession, reconcile, remaining, reorder, sameIds } from '../core/rotation.js';
import { speak } from '../media.js';
import { getState, mutate, toggleStar, wordById } from '../store.js';
import { emptyState, h, isTypingTarget, segmented, setChildren, toast, toggle } from '../ui.js';
import { filterBar } from './filterbar.js';

export function renderCards(root, { navigate }) {
  const history = []; // 되돌리기용: { key, session, wordId, prevMemorized }
  let flipped = false;
  let els = null;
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
    const stampKnown = h('span', { class: 'swipe-stamp known', text: '✓ 외움', attrs: { 'aria-hidden': 'true' } });
    const stampAgain = h('span', { class: 'swipe-stamp again', text: '✗ 못 외움', attrs: { 'aria-hidden': 'true' } });
    const cardWrap = h('div', { class: 'card-wrap' }, card, starBtn, speakBtn, highlightBadge, stampKnown, stampAgain);
    attachSwipe(cardWrap, stampKnown, stampAgain);

    const controls = h('div', { class: 'card-controls' },
      h('button', { class: 'btn big danger-soft', onClick: () => mark(false) }, '✗ 못 외움', h('kbd', { text: '← X' })),
      h('button', { class: 'btn icon', attrs: { 'aria-label': '되돌리기 (Z)' }, onClick: undo }, '↶'),
      h('button', { class: 'btn big success-soft', onClick: () => mark(true) }, '✓ 외움', h('kbd', { text: 'O →' })),
    );

    root.append(
      filterBar(() => { flipped = false; draw(); }),
      options,
      status,
      progress,
      cardWrap,
      controls,
      h('p', { class: 'swipe-hint muted', text: '← 밀면 못 외움 · 밀면 외움 →' }),
      h('p', { class: 'shortcut-hint muted', text: '단축키: Space 뒤집기 · ←/X 못 외움 · →/O 외움 · S 별표 · R 발음 · Z 되돌리기' }),
    );
    els = { status, progress, front, back, card, starBtn, highlightBadge };
    fillCard();
  }

  /**
   * 카드 스와이프: 오른쪽 = 외움, 왼쪽 = 못 외움 (→ / ← 단축키와 같은 방향).
   * 가로로 충분히 밀었거나 빠르게 튕기면 넘기고, 아니면 제자리로 돌아갑니다.
   * 세로 움직임은 스크롤로 넘기고(touch-action: pan-y), 끌고 난 뒤의 탭은 뒤집기로 치지 않습니다.
   */
  function attachSwipe(wrap, stampKnown, stampAgain) {
    let start = null;
    const reset = (animate) => {
      wrap.classList.toggle('settling', animate);
      wrap.style.transform = '';
      stampKnown.style.opacity = '0';
      stampAgain.style.opacity = '0';
    };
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
      wrap.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
      const strength = Math.min(1, Math.abs(dx) / SWIPE_DISTANCE);
      stampKnown.style.opacity = dx > 0 ? String(strength) : '0';
      stampAgain.style.opacity = dx < 0 ? String(strength) : '0';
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
      if (e.type === 'pointerup' && (Math.abs(dx) >= SWIPE_DISTANCE || (Math.abs(dx) >= 40 && velocity > 0.6))) {
        const known = dx > 0;
        swipe.busy = true;
        wrap.classList.add('settling');
        wrap.style.transform = `translateX(${(known ? 1 : -1) * Math.round(window.innerWidth * 1.1)}px) rotate(${known ? 18 : -18}deg)`;
        setTimeout(() => {
          swipe.busy = false;
          wrap.classList.remove('settling');
          reset(false);
          mark(known);
        }, 180);
      } else {
        reset(true);
      }
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
  }

  function currentWord() {
    const { session } = loadSession();
    const id = currentId(session);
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
  function fillCard({ speakIfAuto = false } = {}) {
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
    els.card.classList.remove('enter');
    void els.card.offsetWidth;
    els.card.classList.add('enter');

    els.starBtn.textContent = word.starred ? '★' : '☆';
    els.starBtn.setAttribute('aria-label', word.starred ? '별표 해제 (S)' : '별표 (S)');
    els.starBtn.setAttribute('aria-pressed', String(Boolean(word.starred)));
    els.highlightBadge.hidden = !word.highlighted;

    const position = session.pos + 1;
    const cyclePart = session.cycle > 1 ? `${session.cycle}번째 바퀴 · ` : '';
    els.status.textContent = `${cyclePart}${session.round}회차 · ${position} / ${session.queue.length} · 외움 ${session.known.length} · 남은 카드 ${remaining(session)}`;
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

  function mark(known) {
    const { key, session } = loadSession();
    const id = currentId(session);
    if (!id) return;
    history.push({ key, session, wordId: id, prevMemorized: wordById(id)?.memorized ?? null });
    if (history.length > 200) history.shift();
    const result = answer(session, known, numberOf);
    mutate((st) => {
      st.cardSessions[key] = result.session;
      const word = st.words.find((w) => w.id === id);
      if (word) word.memorized = known;
    });
    if (result.event === 'roundComplete') {
      toast(`${result.session.round}회차 시작 · 못 외운 ${result.session.queue.length}개만 다시`);
    } else if (result.event === 'cycleComplete') {
      toast('🎉 모두 외웠어요! 1회차부터 다시 시작해요', { kind: 'success', duration: 3500 });
    }
    fillCard({ speakIfAuto: true });
  }

  function undo() {
    const last = history.pop();
    if (!last) { toast('되돌릴 카드가 없어요'); return; }
    mutate((st) => {
      st.cardSessions[last.key] = last.session;
      const word = st.words.find((w) => w.id === last.wordId);
      if (word) word.memorized = last.prevMemorized;
    });
    if (scopeKey(getState().filter) !== last.key) { draw(); return; }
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
      s: star, r: say, z: undo,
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
