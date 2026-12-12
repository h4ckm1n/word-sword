// 전체 단어장: 검색, 뜻 가리기, 외움 여부, 별표, 편집, 사진으로 추가.

import { filterWords } from '../core/filter.js';
import { extractVocabulary } from '../gemini.js';
import { fileToJpegBase64, speak } from '../media.js';
import { classifyExtracted, countByStatus, wordKey } from '../core/vocab.js';
import {
  addKnownWords, addUnit, addWords, deleteUnit, deleteWord, excludeWord, getState, mutate, removeKnownWord, renameUnit,
  restoreKnownWord, toggleStar, updateWord, wordById,
} from '../store.js';
import { busy, confirmDialog, emptyState, h, openSheet, setChildren, speakButton, starButton, toast, toggle } from '../ui.js';
import { filterBar } from './filterbar.js';

export function renderWords(root) {
  let query = '';
  let hideMeanings = false;
  const revealed = new Set();
  let listEl = null;
  let countEl = null;

  function draw() {
    const s = getState();
    const search = h('input', {
      class: 'input search', type: 'search', placeholder: '영어·한글 검색', value: query,
      attrs: { 'aria-label': '단어 검색' },
      onInput: () => { query = search.value; drawList(); },
    });
    countEl = h('p', { class: 'muted small' });
    listEl = h('ul', { class: 'word-list' });

    setChildren(root, 
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', text: '📷 사진으로 추가', onClick: () => openImport(draw) }),
        h('button', { class: 'btn', text: '+ 직접 추가', onClick: () => openEditor(null, draw) }),
        h('button', { class: 'btn', text: '단원 관리', disabled: s.units.length === 0, onClick: () => openUnits(draw) }),
        h('button', { class: 'btn', text: `🙅 아는 단어 ${s.knownWords.length}`, onClick: () => openKnownWords(draw) }),
      ),
      filterBar(draw),
      h('div', { class: 'row' }, search, toggle('뜻 가리기', hideMeanings, (value) => { hideMeanings = value; revealed.clear(); drawList(); })),
      countEl,
      listEl,
    );
    drawList();
  }

  function drawList() {
    const s = getState();
    const unitName = new Map(s.units.map((unit) => [unit.id, unit.name]));
    const q = query.trim().toLowerCase();
    const words = filterWords(s.words, s.filter).filter((word) => !q
      || word.word.toLowerCase().includes(q) || word.meaning.toLowerCase().includes(q));
    const memorizedCount = words.filter((word) => word.memorized === true).length;
    countEl.textContent = `${words.length}개 · 외움 ${memorizedCount} · 못 외움 ${words.filter((w) => w.memorized === false).length} · ⭐ ${words.filter((w) => w.starred).length}`;

    if (s.words.length === 0) {
      setChildren(listEl, emptyState('단어장이 비어 있어요', '단어 시험지나 단어장 사진을 찍어 올리면 단어와 뜻을 자동으로 정리해요.',
        h('button', { class: 'btn primary', text: '📷 사진으로 추가', onClick: () => openImport(draw) })));
      return;
    }
    if (words.length === 0) {
      setChildren(listEl, emptyState('찾는 단어가 없어요', '검색어나 학습 범위를 바꿔 보세요.'));
      return;
    }

    setChildren(listEl, ...words.map((word) => {
      const hidden = hideMeanings && !revealed.has(word.id);
      const meaning = h('button', {
        class: `meaning${hidden ? ' hidden-meaning' : ''}`,
        attrs: { type: 'button', 'aria-label': hidden ? `${word.word} 뜻 보기` : word.meaning },
        text: hidden ? '뜻 보기' : word.meaning,
        onClick: (event) => {
          event.stopPropagation();
          if (!hideMeanings) return;
          if (revealed.has(word.id)) revealed.delete(word.id); else revealed.add(word.id);
          drawList();
        },
      });
      const memo = word.memorized === true ? h('span', { class: 'tag ok', text: '외움' })
        : word.memorized === false ? h('span', { class: 'tag bad', text: '못 외움' }) : null;
      return h('li', { class: 'word-row' },
        h('span', { class: 'no', text: String(word.no) }),
        starButton(word.starred, () => { const next = toggleStar(word.id); if (getState().filter.starredOnly) drawList(); return next; }),
        h('div', { class: 'word-main' },
          h('div', { class: 'row tight' },
            h('button', { class: 'word-text', attrs: { type: 'button' }, text: word.word, onClick: () => openEditor(word.id, draw) }),
            word.pos ? h('span', { class: 'pos-badge small', text: word.pos }) : null,
            word.highlighted ? h('span', { class: 'tag hl', text: '🖍' }) : null,
            memo,
          ),
          meaning,
          h('span', { class: 'unit-name muted small', text: unitName.get(word.unitId) ?? '' }),
        ),
        speakButton(() => speak(word.word, getState().settings.speechRate), `${word.word} 발음 듣기`),
      );
    }));
  }

  draw();
}

// ---------- 단어 편집 ----------

function openEditor(wordId, onSaved) {
  const s = getState();
  const word = wordId ? wordById(wordId) : null;
  const field = (label, value, attrs = {}) => {
    const input = h('input', { class: 'input', value: value ?? '', ...attrs });
    return { input, el: h('label', { class: 'field' }, h('span', { text: label }), input) };
  };
  const en = field('영어', word?.word, { autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
  const ko = field('뜻', word?.meaning);
  const pos = field('품사', word?.pos, { placeholder: '예: 동, 명/동' });
  const der = field('파생어', word?.derivatives);
  const unitSelect = h('select', { class: 'input' },
    s.units.map((unit) => h('option', { value: unit.id, text: unit.name, selected: unit.id === (word?.unitId ?? s.filter.unitId) })),
    h('option', { value: '__new', text: '+ 새 단원' }),
  );

  openSheet({
    title: word ? `단어 편집 · ${word.no}번` : '단어 추가',
    content: (close) => h('div', { class: 'stack' },
      en.el, ko.el, pos.el, der.el,
      h('label', { class: 'field' }, h('span', { text: '단원' }), unitSelect),
      h('div', { class: 'row between' },
        word ? h('div', { class: 'row tight' },
          h('button', {
            class: 'btn danger', text: '삭제',
            onClick: async () => {
              if (!(await confirmDialog(`'${word.word}'을(를) 삭제할까요?`, { confirmText: '삭제', danger: true }))) return;
              deleteWord(word.id);
              close();
              onSaved();
            },
          }),
          h('button', {
            class: 'btn', text: '🙅 아는 단어',
            attrs: { title: '학습에서 빼고, 다음 사진 분석 때도 자동으로 빼요' },
            onClick: () => {
              const snapshot = excludeWord(word.id);
              close();
              onSaved();
              if (snapshot) toast(`'${snapshot.word}'을(를) 아는 단어로 뺐어요 · 단어장 ▸ 아는 단어에서 되살릴 수 있어요`);
            },
          }),
        ) : h('span'),
        h('button', {
          class: 'btn primary', text: '저장',
          onClick: () => {
            const values = { word: en.input.value.trim(), meaning: ko.input.value.trim(), pos: pos.input.value.trim(), derivatives: der.input.value.trim() };
            if (!values.word || !values.meaning) { toast('영어와 뜻을 입력해 주세요', { kind: 'error' }); return; }
            let unitId = unitSelect.value;
            if (unitId === '__new' || !unitId) unitId = addUnit(prompt('새 단원 이름') || '내 단어').id;
            if (word) updateWord(word.id, { ...values, unitId });
            else if (addWords(unitId, [values]) === 0) { toast('같은 단원에 이미 있는 단어예요', { kind: 'error' }); return; }
            close();
            onSaved();
          },
        }),
      ),
    ),
  });
}

// ---------- 단원 관리 ----------

function openUnits(onChanged) {
  const draw = (container, close) => {
    const s = getState();
    setChildren(container, ...s.units.map((unit) => {
      const count = s.words.filter((w) => w.unitId === unit.id).length;
      const name = h('input', { class: 'input', value: unit.name, attrs: { 'aria-label': '단원 이름' } });
      return h('div', { class: 'row' },
        name,
        h('span', { class: 'muted small nowrap', text: `${count}개` }),
        h('button', { class: 'btn small', text: '이름 저장', onClick: () => { renameUnit(unit.id, name.value); toast('이름을 바꿨어요'); onChanged(); } }),
        h('button', {
          class: 'btn small danger', text: '삭제',
          onClick: async () => {
            if (!(await confirmDialog(`'${unit.name}' 단원을 삭제할까요?`, { confirmText: '삭제', danger: true, detail: `단원 안의 단어 ${count}개도 함께 지워져요.` }))) return;
            deleteUnit(unit.id);
            onChanged();
            if (getState().units.length === 0) close(); else draw(container, close);
          },
        }),
      );
    }));
  };
  openSheet({ title: '단원 관리', content: (close) => { const box = h('div', { class: 'stack' }); draw(box, close); return box; } });
}

// ---------- 아는 단어 ----------

function openKnownWords(onChanged) {
  openSheet({
    title: '아는 단어',
    content: () => {
      const box = h('div', { class: 'stack' });
      const draw = () => {
        const list = [...getState().knownWords].sort((a, b) => b.addedAt - a.addedAt);
        setChildren(box,
          h('p', { class: 'muted small', text: '학습에서 뺀 단어예요. 사진에서 단어를 뽑을 때 이 단어들은 기본으로 빠져요. "다시 학습"을 누르면 단어장으로 돌아가요.' }),
          list.length === 0 ? emptyState('아직 없어요', '카드에서 🙅 아는 단어를 누르거나, 사진 분석 결과에서 아는 단어를 고르면 여기에 모여요.')
            : h('ul', { class: 'review-list' }, list.map((entry) => h('li', { class: 'review-row' },
              h('div', { class: 'grow stack tight' },
                h('div', { class: 'row tight' }, h('strong', { text: entry.word }), entry.pos ? h('span', { class: 'pos-badge small', text: entry.pos }) : null),
                entry.meaning ? h('span', { class: 'muted small', text: entry.meaning }) : null,
              ),
              h('button', {
                class: 'btn small', text: '다시 학습',
                onClick: () => { const added = restoreKnownWord(entry.key); toast(added ? `'${entry.word}'을(를) 단어장에 되살렸어요` : `'${entry.word}'을(를) 아는 단어에서 뺐어요`); draw(); onChanged(); },
              }),
              h('button', {
                class: 'icon-btn', text: '✕', attrs: { 'aria-label': `${entry.word} 목록에서 지우기`, title: '목록에서만 지우기' },
                onClick: () => { removeKnownWord(entry.key); draw(); onChanged(); },
              }),
            ))),
        );
      };
      draw();
      return box;
    },
  });
}

// ---------- 사진으로 추가 ----------

function openImport(onSaved) {
  const s = getState();
  const today = new Date();
  const defaultName = `${today.getMonth() + 1}/${today.getDate()} 단어`;
  const unitSelect = h('select', { class: 'input' },
    h('option', { value: '__new', text: '+ 새 단원' }),
    s.units.map((unit) => h('option', { value: unit.id, text: unit.name })),
  );
  const nameInput = h('input', { class: 'input', value: defaultName, attrs: { 'aria-label': '새 단원 이름' } });
  unitSelect.addEventListener('change', () => { nameInput.hidden = unitSelect.value !== '__new'; });
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'input' });

  openSheet({
    title: '사진으로 단어 추가',
    content: (close) => h('div', { class: 'stack' },
      h('p', { class: 'muted', text: '단어장·시험지·영어 지문 사진을 고르면 Gemini가 단어, 뜻, 품사, 파생어를 정리해요. 지문이면 형광펜과 상관없이 본문의 단어를 모두 뽑고, 단어장에 없는 단어를 학습 대상으로 골라 둬요. 형광펜 칠한 단어는 별표가 켜져요.' }),
      h('label', { class: 'field' }, h('span', { text: '넣을 단원' }), unitSelect, nameInput),
      h('label', { class: 'field' }, h('span', { text: '사진 (여러 장 가능)' }), fileInput),
      h('button', {
        class: 'btn primary big', text: '분석하기',
        onClick: async () => {
          const files = [...fileInput.files];
          if (files.length === 0) { toast('사진을 골라 주세요', { kind: 'error' }); return; }
          const target = unitSelect.value === '__new' ? { newName: nameInput.value.trim() || defaultName } : { unitId: unitSelect.value };
          close();
          await analyzeFiles(files, target, onSaved);
        },
      }),
    ),
  });
}

async function analyzeFiles(files, target, onSaved) {
  const progress = busy('사진을 준비하는 중…');
  const collected = [];
  const failures = [];
  try {
    for (const [index, file] of files.entries()) {
      progress.update(`사진 ${index + 1}/${files.length} 분석 중… (최대 1분 정도 걸려요)`);
      try {
        const base64 = await fileToJpegBase64(file);
        const { words } = await extractVocabulary(base64, {
          onModelChange: (model) => progress.update(`서버가 붐벼서 ${model}로 다시 시도하는 중…`),
        });
        collected.push(...words);
      } catch (error) {
        failures.push(error);
        if (error?.kind === 'noKey' || error?.kind === 'invalidKey') break;
      }
    }
  } finally {
    progress.done();
  }
  if (collected.length === 0) {
    const error = failures[0];
    toast(error?.userMessage ?? '단어를 찾지 못했어요. 더 선명하게 찍어 주세요.', { kind: 'error', duration: 5000 });
    return;
  }
  if (failures.length) toast(`사진 ${failures.length}장은 분석하지 못했어요: ${failures[0].userMessage ?? ''}`, { kind: 'error', duration: 5000 });
  openReview(collected, target, onSaved);
}

function openReview(items, target, onSaved) {
  const s = getState();
  const rows = classifyExtracted(items, {
    existingKeys: new Set(s.words.map((w) => wordKey(w.word))),
    knownKeys: new Set(s.knownWords.map((k) => k.key)),
  });
  const counts = countByStatus(rows);
  const saveBtn = h('button', { class: 'btn primary big' });
  const rowEls = new Map(); // row → { li, box, knownBtn }

  const update = () => {
    const include = rows.filter((row) => row.include).length;
    const known = rows.filter((row) => row.known).length;
    saveBtn.textContent = known ? `학습 단어 ${include}개 저장 · 아는 단어 ${known}개` : `학습 단어 ${include}개 저장`;
    saveBtn.disabled = include === 0 && known === 0;
    for (const [row, els] of rowEls) {
      els.box.checked = row.include;
      els.li.classList.toggle('is-known', row.known);
      els.li.classList.toggle('is-off', !row.include && !row.known);
      if (els.knownBtn) { els.knownBtn.setAttribute('aria-pressed', String(row.known)); els.knownBtn.textContent = row.known ? '✓ 아는 단어' : '아는 단어'; }
    }
  };
  const setInclude = (row, include) => { row.include = include; if (include) row.known = false; };
  const setKnown = (row, known) => { row.known = known; if (known) row.include = false; };

  const rowEl = (row) => {
    const box = h('input', { type: 'checkbox', checked: row.include, attrs: { 'aria-label': `${row.word} 학습 대상` }, onChange: () => { setInclude(row, box.checked); update(); } });
    const wordInput = h('input', { class: 'input small', value: row.word, attrs: { 'aria-label': '영어' }, onInput: () => { row.word = wordInput.value; } });
    const meaningInput = h('input', { class: 'input small', value: row.meaning, attrs: { 'aria-label': '뜻' }, onInput: () => { row.meaning = meaningInput.value; } });
    const knownBtn = row.status === 'new' ? h('button', {
      class: 'btn small known-btn', text: '아는 단어', attrs: { type: 'button', 'aria-pressed': 'false', title: '학습에서 빼고 다음에도 자동으로 빼요' },
      onClick: () => { setKnown(row, !row.known); update(); },
    }) : null;
    const li = h('li', { class: 'review-row' },
      box,
      starButton(row.starred, () => { row.starred = !row.starred; return row.starred; }),
      h('div', { class: 'grow stack tight' },
        h('div', { class: 'row tight' },
          wordInput,
          row.pos ? h('span', { class: 'pos-badge small', text: row.pos }) : null,
          row.level === 'basic' ? h('span', { class: 'tag', text: '초등' }) : null,
          row.highlighted ? h('span', { class: 'tag hl', text: '🖍' }) : null,
        ),
        meaningInput,
        row.derivatives ? h('span', { class: 'muted small', text: `파생어 · ${row.derivatives}` }) : null,
      ),
      knownBtn,
    );
    rowEls.set(row, { li, box, knownBtn });
    return li;
  };

  const section = (title, list, { open = true, note } = {}) => {
    if (list.length === 0) return null;
    const body = [note ? h('p', { class: 'muted small', text: note }) : null, h('ul', { class: 'review-list' }, list.map(rowEl))];
    return h('details', { class: 'review-section', open }, h('summary', { text: `${title} ${list.length}개` }), ...body);
  };

  const newRows = rows.filter((row) => row.status === 'new');
  const basicRows = newRows.filter((row) => row.level === 'basic');
  const quick = h('div', { class: 'row wrap tight' },
    basicRows.length ? h('button', { class: 'btn small', text: `초등 수준 ${basicRows.length}개 아는 단어로`, onClick: () => { basicRows.forEach((row) => setKnown(row, true)); update(); } }) : null,
    newRows.length ? h('button', { class: 'btn small', text: '새 단어 모두 학습', onClick: () => { newRows.forEach((row) => setInclude(row, true)); update(); } }) : null,
    newRows.length ? h('button', { class: 'btn small', text: '모두 해제', onClick: () => { rows.forEach((row) => { row.include = false; row.known = false; }); update(); } }) : null,
  );

  openSheet({
    title: `찾은 단어 ${rows.length}개`,
    wide: true,
    content: (close) => {
      saveBtn.addEventListener('click', () => {
        const chosen = rows.filter((row) => row.include && row.word.trim() && row.meaning.trim());
        let added = 0;
        if (chosen.length) {
          const unitId = target.unitId ?? addUnit(target.newName).id;
          added = addWords(unitId, chosen.map((row) => ({
            word: row.word, meaning: row.meaning, pos: row.pos, derivatives: row.derivatives, example: row.example, starred: row.starred, highlighted: row.highlighted,
          })));
          chosen.filter((row) => row.status === 'known').forEach((row) => removeKnownWord(row.key));
          mutate((st) => { st.filter = { ...st.filter, unitId }; });
        }
        const known = rows.filter((row) => row.known);
        if (known.length) addKnownWords(known.map((row) => ({ ...row, starred: false })));
        close();
        toast([added ? `${added}개를 학습 단어로 넣었어요` : '', known.length ? `아는 단어 ${known.length}개는 다음에도 빼요` : ''].filter(Boolean).join(' · ') || '저장할 단어가 없어요', { kind: 'success' });
        onSaved();
      });
      const content = h('div', { class: 'stack' },
        h('p', { class: 'small', text: `새 단어 ${counts.new} · 이미 단어장 ${counts.existing} · 아는 단어 ${counts.known}` }),
        h('p', { class: 'muted small', text: '단어장에 없는 새 단어는 학습 대상으로 체크해 두었어요. 이미 아는 단어는 "아는 단어"를 누르면 빠지고, 다음 사진에서도 자동으로 빠져요. 뜻은 눌러서 고칠 수 있어요.' }),
        quick,
        section('새 단어', newRows),
        section('이미 단어장에 있는 단어', rows.filter((row) => row.status === 'existing'), { open: false, note: '체크하면 선택한 단원에도 넣어요.' }),
        section('아는 단어로 등록된 단어', rows.filter((row) => row.status === 'known'), { open: false, note: '체크하면 다시 학습 대상이 돼요.' }),
        saveBtn,
      );
      update();
      return content;
    },
  });
}
