// 전체 단어장: 검색, 뜻 가리기, 외움 여부, 별표, 편집, 사진으로 추가.

import { filterWords } from '../core/filter.js';
import { extractVocabulary } from '../gemini.js';
import { fileToJpegBase64, speak } from '../media.js';
import {
  addUnit, addWords, deleteUnit, deleteWord, getState, mutate, renameUnit, toggleStar, updateWord, wordById,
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
        word ? h('button', {
          class: 'btn danger', text: '삭제',
          onClick: async () => {
            if (!(await confirmDialog(`'${word.word}'을(를) 삭제할까요?`, { confirmText: '삭제', danger: true }))) return;
            deleteWord(word.id);
            close();
            onSaved();
          },
        }) : h('span'),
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
      h('p', { class: 'muted', text: '단어 시험지·단어장 사진을 고르면 Gemini가 단어, 뜻, 품사, 파생어를 정리해요. 형광펜이 칠해진 단어는 별표가 미리 켜져요.' }),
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
  const existing = target.unitId ? new Set(s.words.filter((w) => w.unitId === target.unitId).map((w) => w.word.toLowerCase())) : new Set();
  const seen = new Set();
  const rows = items
    .filter((item) => { const key = item.word.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; })
    .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity))
    .map((item) => ({ ...item, include: !existing.has(item.word.toLowerCase()), starred: item.highlighted, duplicate: existing.has(item.word.toLowerCase()) }));

  const saveBtn = h('button', { class: 'btn primary big' });
  const update = () => {
    const n = rows.filter((row) => row.include).length;
    saveBtn.textContent = `${n}개 저장`;
    saveBtn.disabled = n === 0;
  };

  openSheet({
    title: `찾은 단어 ${rows.length}개`,
    wide: true,
    content: (close) => {
      saveBtn.addEventListener('click', () => {
        const unitId = target.unitId ?? addUnit(target.newName).id;
        const added = addWords(unitId, rows.filter((row) => row.include).map((row) => ({
          word: row.word, meaning: row.meaning, pos: row.pos, derivatives: row.derivatives, starred: row.starred, highlighted: row.highlighted,
        })));
        mutate((st) => { st.filter = { ...st.filter, unitId } ; });
        close();
        toast(`${added}개를 단어장에 넣었어요`, { kind: 'success' });
        onSaved();
      });
      update();
      return h('div', { class: 'stack' },
        h('p', { class: 'muted small', text: '체크를 풀면 빠져요. 뜻을 고칠 수 있어요. 🖍 표시는 형광펜이 칠해진 단어예요.' }),
        h('ul', { class: 'review-list' }, rows.map((row) => {
          const box = h('input', { type: 'checkbox', checked: row.include, attrs: { 'aria-label': `${row.word} 포함` }, onChange: () => { row.include = box.checked; update(); } });
          const wordInput = h('input', { class: 'input small', value: row.word, attrs: { 'aria-label': '영어' }, onInput: () => { row.word = wordInput.value; } });
          const meaningInput = h('input', { class: 'input small', value: row.meaning, attrs: { 'aria-label': '뜻' }, onInput: () => { row.meaning = meaningInput.value; } });
          return h('li', { class: 'review-row' },
            box,
            starButton(row.starred, () => { row.starred = !row.starred; return row.starred; }),
            h('div', { class: 'grow stack tight' },
              h('div', { class: 'row tight' }, wordInput, row.pos ? h('span', { class: 'pos-badge small', text: row.pos }) : null, row.highlighted ? h('span', { class: 'tag hl', text: '🖍' }) : null, row.duplicate ? h('span', { class: 'tag', text: '이미 있음' }) : null),
              meaningInput,
              row.derivatives ? h('span', { class: 'muted small', text: `파생어 · ${row.derivatives}` }) : null,
            ),
          );
        })),
        saveBtn,
      );
    },
  });
}
