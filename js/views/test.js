// 단어 시험: 랜덤 매칭과 4지선다.

import { filterWords } from '../core/filter.js';
import { createChoiceQuestions, createMatching, gradeChoices, gradeMatching, isCorrectPair, link, unlink } from '../core/quiz.js';
import { speak } from '../media.js';
import { getState, mutate, starWords, wordById } from '../store.js';
import { confirmDialog, emptyState, h, segmented, setChildren, speakButton, toast, toggle } from '../ui.js';
import { filterBar } from './filterbar.js';

const PAIR_COLORS = ['#e76f51', '#2a9d8f', '#e9c46a', '#8e7dbe', '#f4a261', '#3a86ff', '#ef476f', '#06d6a0', '#8d6e63', '#118ab2'];

export function renderTest(root, ctx) {
  let tab = 'match';
  let cleanup = null;

  function draw() {
    cleanup?.();
    cleanup = null;
    setChildren(root);
    const body = h('div');
    root.append(
      segmented([{ value: 'match', label: '🔗 단어 매칭' }, { value: 'choice', label: '✏️ 4지선다' }], tab, (value) => { tab = value; draw(); }, { label: '시험 종류' }),
      body,
    );
    cleanup = tab === 'match' ? matchSetup(body, ctx) : choiceSetup(body, ctx);
  }

  draw();
  return () => cleanup?.();
}

// ---------- 결과 공통: 골라서 별표 추가 ----------

function resultList(rows, { onRetry }) {
  const checked = new Set(rows.filter((row) => !row.correct).map((row) => row.id));
  const starButtonEl = h('button', { class: 'btn primary', onClick: addStars });
  const updateButton = () => {
    starButtonEl.textContent = `⭐ 선택한 단어 별표 추가 (${checked.size})`;
    starButtonEl.disabled = checked.size === 0;
  };

  function addStars() {
    starWords([...checked]);
    toast(`⭐ ${checked.size}개를 별표 단어장에 넣었어요`, { kind: 'success' });
  }

  const correctCount = rows.filter((row) => row.correct).length;
  const list = h('ul', { class: 'result-list' }, rows.map((row) => {
    const box = h('input', { type: 'checkbox', checked: checked.has(row.id), attrs: { 'aria-label': `${row.word} 선택` } });
    box.addEventListener('change', () => {
      if (box.checked) checked.add(row.id); else checked.delete(row.id);
      updateButton();
    });
    return h('li', { class: row.correct ? 'ok' : 'bad' },
      h('label', { class: 'result-row' },
        box,
        h('span', { class: 'mark', text: row.correct ? '✓' : '✗', attrs: { 'aria-label': row.correct ? '정답' : '오답' } }),
        h('span', { class: 'result-word' }, h('strong', { text: row.word }), h('span', { class: 'muted', text: ` ${row.meaning}` })),
        row.note ? h('span', { class: 'result-note', text: row.note }) : null,
      ),
    );
  }));
  updateButton();

  return h('div', { class: 'stack' },
    h('div', { class: 'score' },
      h('p', { class: 'score-big', text: `${correctCount} / ${rows.length}` }),
      h('p', { class: 'muted', text: `${rows.length}문제 중 ${correctCount}문제를 맞혔어요. 틀린 단어는 미리 선택해 두었어요.` }),
    ),
    h('div', { class: 'row wrap' }, starButtonEl, h('button', { class: 'btn', text: '다시 하기', onClick: onRetry })),
    list,
  );
}

// ---------- 랜덤 매칭 ----------

function matchSetup(root, ctx) {
  let teardown = null;

  function drawSetup() {
    teardown?.();
    teardown = null;
    const s = getState();
    const scoped = filterWords(s.words, s.filter);
    const prefs = s.testPrefs;
    setChildren(root, 
      filterBar(drawSetup),
      h('div', { class: 'panel stack' },
        h('p', { class: 'muted', text: '학습 범위에서 단어를 무작위로 뽑아 영어와 뜻을 이어요.' }),
        h('div', { class: 'field' }, h('span', { text: '문제 수' }),
          segmented([20, 30, 50, 100].map((n) => ({ value: n, label: `${n}개` })), prefs.matchCount, (value) => { mutate((st) => { st.testPrefs.matchCount = value; }); drawSetup(); })),
        h('div', { class: 'field' }, h('span', { text: '채점 방식' }),
          segmented([{ value: 'instant', label: '즉시 판별' }, { value: 'batch', label: '일괄 채점' }], prefs.matchMode, (value) => { mutate((st) => { st.testPrefs.matchMode = value; }); drawSetup(); }),
          h('p', { class: 'muted small', text: prefs.matchMode === 'instant' ? '이을 때마다 바로 정답인지 알려 줘요.' : '끝까지 이은 뒤 한 번에 채점해요.' })),
        toggle('연결선 표시', prefs.showLines, (value) => mutate((st) => { st.testPrefs.showLines = value; })),
        scoped.length < 2
          ? emptyState('단어가 부족해요', '이 범위에 단어가 2개 이상 있어야 해요.')
          : h('button', { class: 'btn primary big', text: `시작 (${Math.min(prefs.matchCount, scoped.length)}개)`, onClick: () => start(scoped) }),
      ),
    );
  }

  function start(scoped) {
    const prefs = getState().testPrefs;
    const board = createMatching(scoped, prefs.matchCount);
    teardown = playMatching(root, board, prefs, { onExit: drawSetup });
  }

  drawSetup();
  return () => teardown?.();
}

function playMatching(root, board, prefs, { onExit }) {
  const instant = prefs.matchMode === 'instant';
  let links = {};
  const locked = new Set(); // 즉시 판별에서 맞힌 왼쪽 id
  const mistakes = new Set(); // 한 번이라도 틀린 왼쪽 id
  const colorOf = new Map();
  let selected = null; // { side, id }
  let graded = null;

  const progress = h('p', { class: 'muted', attrs: { 'aria-live': 'polite' } });
  const gradeBtn = h('button', { class: 'btn primary', text: '채점하기', hidden: instant, onClick: () => (graded ? showResults() : grade()) });
  const leftCol = h('div', { class: 'match-col' });
  const rightCol = h('div', { class: 'match-col' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('match-lines');
  svg.setAttribute('aria-hidden', 'true');
  const boardEl = h('div', { class: 'match-board' }, leftCol, rightCol);
  boardEl.prepend(svg);

  const itemEls = new Map(); // `${side}:${id}` -> element

  function makeItem(side, item) {
    const el = h('button', { class: 'match-item', attrs: { type: 'button' }, text: item.text, onClick: () => choose(side, item.id) });
    itemEls.set(`${side}:${item.id}`, el);
    return el;
  }
  board.left.forEach((item) => leftCol.append(makeItem('L', item)));
  board.right.forEach((item) => rightCol.append(makeItem('R', item)));

  setChildren(root, 
    h('div', { class: 'row between sticky-bar' },
      h('button', { class: 'btn', text: '그만하기', onClick: async () => { if (await confirmDialog('시험을 그만할까요?', { confirmText: '그만하기', danger: true })) onExit(); } }),
      progress,
      gradeBtn,
    ),
    boardEl,
  );

  function nextColor() {
    const used = new Set(colorOf.values());
    return PAIR_COLORS.find((color) => !used.has(color)) ?? PAIR_COLORS[colorOf.size % PAIR_COLORS.length];
  }

  function rightLinkedTo(rightId) {
    return Object.keys(links).find((left) => links[left] === rightId) ?? null;
  }

  function choose(side, id) {
    if (graded) return;
    if (side === 'L' && locked.has(id)) return;
    if (side === 'R' && locked.has(rightLinkedTo(id))) return;

    // 일괄 채점: 이미 이어진 칸을 누르면 연결을 끊고 그 칸을 선택합니다.
    if (!instant && !selected) {
      const leftId = side === 'L' ? (links[id] !== undefined ? id : null) : rightLinkedTo(id);
      if (leftId) {
        links = unlink(links, leftId);
        colorOf.delete(leftId);
      }
    }

    if (!selected || selected.side === side) {
      selected = selected?.side === side && selected.id === id ? null : { side, id };
      render();
      return;
    }
    const leftId = side === 'L' ? id : selected.id;
    const rightId = side === 'R' ? id : selected.id;
    selected = null;

    if (instant) {
      if (isCorrectPair(board, leftId, rightId)) {
        links = link(links, leftId, rightId);
        locked.add(leftId);
        colorOf.set(leftId, nextColor());
      } else {
        mistakes.add(leftId);
        flashWrong([`L:${leftId}`, `R:${rightId}`]);
      }
    } else {
      const previousRightOwner = rightLinkedTo(rightId);
      if (previousRightOwner) colorOf.delete(previousRightOwner);
      links = link(links, leftId, rightId);
      colorOf.set(leftId, colorOf.get(leftId) ?? nextColor());
    }
    render();
    if (instant && locked.size === board.left.length) setTimeout(showResults, 500);
  }

  function flashWrong(keys) {
    for (const key of keys) {
      const el = itemEls.get(key);
      el?.classList.add('wrong-flash');
      setTimeout(() => el?.classList.remove('wrong-flash'), 600);
    }
  }

  function render() {
    for (const [key, el] of itemEls) {
      const [side, id] = key.split(':');
      const leftId = side === 'L' ? id : rightLinkedTo(id);
      const linked = leftId !== null && links[leftId] !== undefined;
      el.classList.toggle('selected', selected?.side === side && selected.id === id);
      el.classList.toggle('linked', linked);
      el.style.setProperty('--pair', linked ? colorOf.get(leftId) ?? '#888' : 'transparent');
      if (graded && side === 'L') {
        const ok = graded.correct.includes(id);
        el.classList.toggle('graded-ok', ok);
        el.classList.toggle('graded-bad', !ok);
      }
      el.setAttribute('aria-pressed', String(selected?.side === side && selected.id === id));
    }
    const count = Object.keys(links).length;
    progress.textContent = instant
      ? `맞힘 ${locked.size} / ${board.left.length} · 틀림 ${mistakes.size}`
      : `연결 ${count} / ${board.left.length}`;
    drawLines();
  }

  function drawLines() {
    setChildren(svg);
    if (!prefs.showLines) return;
    const box = boardEl.getBoundingClientRect();
    svg.setAttribute('width', String(box.width));
    svg.setAttribute('height', String(box.height));
    for (const [leftId, rightId] of Object.entries(links)) {
      const a = itemEls.get(`L:${leftId}`)?.getBoundingClientRect();
      const b = itemEls.get(`R:${rightId}`)?.getBoundingClientRect();
      if (!a || !b) continue;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(a.right - box.left));
      line.setAttribute('y1', String(a.top + a.height / 2 - box.top));
      line.setAttribute('x2', String(b.left - box.left));
      line.setAttribute('y2', String(b.top + b.height / 2 - box.top));
      let color = colorOf.get(leftId) ?? '#888';
      if (graded) color = graded.correct.includes(leftId) ? 'var(--ok)' : 'var(--bad)';
      line.setAttribute('stroke', color);
      svg.append(line);
    }
  }

  async function grade() {
    const unlinked = board.left.length - Object.keys(links).length;
    if (unlinked > 0 && !(await confirmDialog(`${unlinked}개를 잇지 않았어요. 채점할까요?`, { confirmText: '채점하기', detail: '잇지 않은 단어는 오답으로 처리돼요.' }))) return;
    graded = gradeMatching(board, links);
    // 틀린 단어 아래에 정답 뜻을 보여 줍니다.
    for (const id of graded.wrong) {
      const el = itemEls.get(`L:${id}`);
      el?.append(h('span', { class: 'answer-hint', text: `→ ${board.right.find((item) => item.id === id)?.text ?? ''}` }));
    }
    gradeBtn.textContent = '결과 보기';
    render();
    toast(`${graded.correct.length} / ${board.left.length} 맞혔어요`);
  }

  function showResults() {
    const wrongIds = new Set(graded ? graded.wrong : [...mistakes]);
    const rows = board.left.map((item) => {
      const word = wordById(item.id);
      const correct = !wrongIds.has(item.id);
      return { id: item.id, word: item.text, meaning: word?.meaning ?? '', correct, note: instant && !correct ? '한 번 이상 틀림' : '' };
    });
    setChildren(root, resultList(rows, { onRetry: onExit }));
  }

  const onResize = () => drawLines();
  window.addEventListener('resize', onResize);
  render();
  return () => window.removeEventListener('resize', onResize);
}

// ---------- 4지선다 ----------

function choiceSetup(root) {
  function drawSetup() {
    const s = getState();
    const total = s.words.length;
    const prefs = s.testPrefs;
    setChildren(root, h('div', { class: 'panel stack' },
      h('p', { class: 'muted', text: `전체 단어장(${total}개)에서 출제해요. 모든 문제를 푼 뒤 한 번에 채점해요.` }),
      h('div', { class: 'field' }, h('span', { text: '문제 수' }),
        segmented([10, 20, 30, 50].map((n) => ({ value: n, label: `${n}개` })), prefs.choiceCount, (value) => { mutate((st) => { st.testPrefs.choiceCount = value; }); drawSetup(); })),
      h('button', { class: 'btn primary big', text: `시작 (${Math.min(prefs.choiceCount, total)}문제)`, disabled: total === 0, onClick: start }),
    ));
  }

  function start() {
    const { questions, error } = createChoiceQuestions(getState().words, getState().testPrefs.choiceCount);
    if (error) {
      toast('서로 다른 뜻을 가진 단어가 4개 이상 있어야 해요', { kind: 'error' });
      return;
    }
    playChoice(root, questions, { onExit: drawSetup });
  }

  drawSetup();
  return null;
}

function playChoice(root, questions, { onExit }) {
  const answers = new Array(questions.length).fill(null);
  let index = 0;
  const marks = ['①', '②', '③', '④'];

  function draw() {
    const question = questions[index];
    const answeredCount = answers.filter((a) => a !== null).length;
    setChildren(root, 
      h('div', { class: 'row between' },
        h('button', { class: 'btn', text: '그만하기', onClick: async () => { if (await confirmDialog('시험을 그만할까요?', { confirmText: '그만하기', danger: true })) onExit(); } }),
        h('p', { class: 'muted', text: `${index + 1} / ${questions.length} · 답함 ${answeredCount}` }),
      ),
      h('div', { class: 'progress' }, h('div', { class: 'bar', style: { width: `${(answeredCount / questions.length) * 100}%` } })),
      h('div', { class: 'question-card' },
        h('div', { class: 'row center' }, h('p', { class: 'q-word', text: question.word }), speakButton(() => speak(question.word, getState().settings.speechRate))),
        h('p', { class: 'muted center', text: '알맞은 뜻을 고르세요' }),
      ),
      h('div', { class: 'options' }, question.options.map((option, i) => h('button', {
        class: `option${answers[index] === i ? ' chosen' : ''}`,
        attrs: { type: 'button', 'aria-pressed': String(answers[index] === i) },
        onClick: () => { answers[index] = i; if (index < questions.length - 1) { index += 1; } draw(); },
      }, h('span', { class: 'option-mark', text: marks[i] }), h('span', { text: option })))),
      h('div', { class: 'row between' },
        h('button', { class: 'btn', text: '← 이전', disabled: index === 0, onClick: () => { index -= 1; draw(); } }),
        index < questions.length - 1
          ? h('button', { class: 'btn', text: '다음 →', onClick: () => { index += 1; draw(); } })
          : h('button', { class: 'btn primary', text: '채점하기', onClick: finish }),
      ),
      h('button', { class: 'btn ghost full', text: '채점하기', onClick: finish, hidden: index === questions.length - 1 }),
    );
  }

  async function finish() {
    const unanswered = answers.filter((a) => a === null).length;
    if (unanswered > 0 && !(await confirmDialog(`${unanswered}문제를 풀지 않았어요. 채점할까요?`, { confirmText: '채점하기', detail: '풀지 않은 문제는 오답으로 처리돼요.' }))) return;
    const { wrong } = gradeChoices(questions, answers);
    const wrongSet = new Set(wrong);
    const rows = questions.map((question, i) => ({
      id: question.wordId,
      word: question.word,
      meaning: question.options[question.answer],
      correct: !wrongSet.has(question.wordId),
      note: wrongSet.has(question.wordId) ? `내 답: ${answers[i] === null ? '(안 품)' : question.options[answers[i]]}` : '',
    }));
    setChildren(root, resultList(rows, { onRetry: onExit }));
  }

  draw();
}
