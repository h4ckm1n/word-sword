// 학습 범위 선택 막대: 단원 · 번호 구간 · 별표만.

import { DEFAULT_FILTER, describeFilter, filterWords } from '../core/filter.js';
import { getState, mutate } from '../store.js';
import { h, openSheet, toggle } from '../ui.js';

export function filterBar(onChange) {
  const s = getState();
  const count = filterWords(s.words, s.filter).length;

  const starChip = h('button', {
    class: `chip${s.filter.starredOnly ? ' on' : ''}`,
    attrs: { 'aria-pressed': String(s.filter.starredOnly), type: 'button' },
    text: '⭐ 별표만',
    onClick: () => {
      mutate((st) => { st.filter.starredOnly = !st.filter.starredOnly; });
      onChange();
    },
  });

  return h('div', { class: 'filterbar' },
    h('button', {
      class: 'chip filter-chip',
      attrs: { type: 'button', 'aria-label': `학습 범위: ${describeFilter(s.filter, s.units)}, ${count}개. 바꾸기` },
      onClick: () => openFilterSheet(onChange),
    }, '🎯 ', h('span', { text: describeFilter(s.filter, s.units) }), h('span', { class: 'count', text: ` · ${count}개` }), ' ▾'),
    starChip,
  );
}

function openFilterSheet(onChange) {
  const s = getState();
  const draft = { ...s.filter };

  const unitSelect = h('select', { class: 'input', attrs: { 'aria-label': '단원' }, onChange: () => { draft.unitId = unitSelect.value; } },
    h('option', { value: 'all', text: '전체 단원' }),
    s.units.map((unit) => h('option', { value: unit.id, text: `${unit.name} (${s.words.filter((w) => w.unitId === unit.id).length})`, selected: unit.id === draft.unitId })),
  );
  const fromInput = h('input', { class: 'input', type: 'number', inputMode: 'numeric', min: 1, placeholder: '처음', value: draft.from, attrs: { 'aria-label': '시작 번호' } });
  const toInput = h('input', { class: 'input', type: 'number', inputMode: 'numeric', min: 1, placeholder: '끝', value: draft.to, attrs: { 'aria-label': '끝 번호' } });
  const lastNo = s.words.reduce((max, word) => Math.max(max, word.no), 0);

  openSheet({
    title: '학습 범위',
    content: (close) => h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', { text: '단원' }), unitSelect),
      h('div', { class: 'field' },
        h('span', { text: `번호 구간 (단어 번호 1~${lastNo || 0})` }),
        h('div', { class: 'row' }, fromInput, h('span', { text: '~' }), toInput),
        h('div', { class: 'row wrap' },
          [[1, 50], [1, 100], [101, 200]].map(([from, to]) => h('button', {
            class: 'chip small', type: 'button', text: `${from}~${to}`,
            onClick: () => { fromInput.value = from; toInput.value = to; },
          })),
        ),
      ),
      toggle('별표(하이라이트) 단어만', draft.starredOnly, (value) => { draft.starredOnly = value; }),
      h('div', { class: 'row end' },
        h('button', { class: 'btn', text: '초기화', onClick: () => { applyFilter({ ...DEFAULT_FILTER }); close(); } }),
        h('button', { class: 'btn primary', text: '적용', onClick: () => { applyFilter({ ...draft, from: fromInput.value, to: toInput.value }); close(); } }),
      ),
    ),
  });

  function applyFilter(filter) {
    mutate((st) => { st.filter = filter; });
    onChange();
  }
}
