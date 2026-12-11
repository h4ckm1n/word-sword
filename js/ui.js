// 화면 도우미. 사용자·AI가 만든 글자는 항상 textContent로 넣어 HTML로 해석되지 않게 합니다.

/**
 * h('button', { class: 'btn', onClick: fn, attrs: { 'aria-label': '...' } }, '글자', child)
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'style') Object.assign(el.style, value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'attrs') for (const [name, attr] of Object.entries(value)) { if (attr !== false && attr != null) el.setAttribute(name, attr === true ? '' : attr); }
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  append(el, children);
  return el;
}

/** replaceChildren과 같지만 h()처럼 null을 건너뛰고 배열을 펼칩니다. */
export function setChildren(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

// ---------- 알림 ----------

let toastTimer = null;
export function toast(message, { kind = 'info', duration = 2600 } = {}) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

// ---------- 시트(모달) ----------

/**
 * 아래에서 올라오는 시트. content는 Node 또는 (close) => Node.
 * @returns {{ close: Function, dialog: HTMLDialogElement }}
 */
export function openSheet({ title, content, onClose, wide = false }) {
  const dialog = h('dialog', { class: `sheet${wide ? ' wide' : ''}` });
  const close = () => {
    if (dialog.open) dialog.close();
  };
  dialog.addEventListener('close', () => {
    onClose?.();
    dialog.remove();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  const body = typeof content === 'function' ? content(close) : content;
  dialog.append(
    h('div', { class: 'sheet-head' },
      h('h2', { text: title }),
      h('button', { class: 'icon-btn', attrs: { 'aria-label': '닫기' }, onClick: close, text: '✕' }),
    ),
    h('div', { class: 'sheet-body' }, body),
  );
  document.body.append(dialog);
  dialog.showModal();
  return { close, dialog };
}

export function confirmDialog(message, { confirmText = '확인', danger = false, detail = '' } = {}) {
  return new Promise((resolve) => {
    let result = false;
    openSheet({
      title: message,
      onClose: () => resolve(result),
      content: (close) => h('div', { class: 'stack' },
        detail ? h('p', { class: 'muted', text: detail }) : null,
        h('div', { class: 'row end' },
          h('button', { class: 'btn', text: '취소', onClick: close }),
          h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, text: confirmText, onClick: () => { result = true; close(); } }),
        ),
      ),
    });
  });
}

// ---------- 진행 표시 ----------

/** 화면 전체를 덮는 진행 표시. 반환된 객체로 문구를 바꾸거나 닫습니다. */
export function busy(text) {
  const label = h('p', { text });
  const overlay = h('div', { class: 'busy', attrs: { role: 'alert', 'aria-live': 'assertive' } }, h('div', { class: 'spinner' }), label);
  document.body.append(overlay);
  return {
    update: (next) => { label.textContent = next; },
    done: () => overlay.remove(),
  };
}

// ---------- 공용 컨트롤 ----------

/** 세그먼트 컨트롤. options: [{ value, label }] */
export function segmented(options, value, onChange, { label = '' } = {}) {
  const group = h('div', { class: 'seg', attrs: { role: 'radiogroup', 'aria-label': label || null } });
  for (const option of options) {
    const selected = option.value === value;
    group.append(h('button', {
      class: selected ? 'on' : '',
      text: option.label,
      attrs: { role: 'radio', 'aria-checked': String(selected), type: 'button' },
      onClick: () => { if (!selected) onChange(option.value); },
    }));
  }
  return group;
}

export function toggle(labelText, checked, onChange, { id } = {}) {
  const input = h('input', { type: 'checkbox', checked, id, onChange: () => onChange(input.checked) });
  return h('label', { class: 'toggle' }, input, h('span', { class: 'track', attrs: { 'aria-hidden': 'true' } }), h('span', { text: labelText }));
}

export function starButton(starred, onToggle, { size = '' } = {}) {
  const button = h('button', {
    class: `star-btn ${size}`,
    attrs: { 'aria-label': starred ? '별표 해제' : '별표', 'aria-pressed': String(starred), type: 'button' },
    text: starred ? '★' : '☆',
    onClick: (event) => {
      event.stopPropagation();
      const next = onToggle();
      button.textContent = next ? '★' : '☆';
      button.setAttribute('aria-pressed', String(next));
      button.setAttribute('aria-label', next ? '별표 해제' : '별표');
    },
  });
  return button;
}

export function speakButton(onSpeak, label = '발음 듣기') {
  return h('button', {
    class: 'icon-btn speak',
    attrs: { 'aria-label': label, type: 'button' },
    text: '🔊',
    onClick: (event) => { event.stopPropagation(); onSpeak(); },
  });
}

export function emptyState(title, description, ...actions) {
  return h('div', { class: 'empty' }, h('p', { class: 'empty-title', text: title }), description ? h('p', { class: 'muted', text: description }) : null, h('div', { class: 'row center' }, actions));
}

export function isTypingTarget(target) {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}
