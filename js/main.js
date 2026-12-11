// 앱 시작과 화면 이동(해시 라우팅).

import { initStore, saveNow } from './store.js';
import { h, setChildren, toast } from './ui.js';
import { renderCards } from './views/cards.js';
import { renderReading } from './views/reading.js';
import { renderSettings } from './views/settings.js';
import { renderTest } from './views/test.js';
import { renderWords } from './views/words.js';

const ROUTES = {
  cards: { title: '플래시카드', icon: '🃏', label: '카드', render: renderCards },
  test: { title: '단어 시험', icon: '✏️', label: '시험', render: renderTest },
  words: { title: '단어장', icon: '📚', label: '단어장', render: renderWords },
  reading: { title: '지문 해석', icon: '📖', label: '지문', render: renderReading },
  settings: { title: '설정', icon: '⚙️', label: '설정', render: renderSettings },
};

let cleanup = null;

function currentRoute() {
  const name = location.hash.replace(/^#\/?/, '').split('/')[0];
  return ROUTES[name] ? name : 'cards';
}

function navigate(name) {
  location.hash = `#/${name}`;
}

function render() {
  const name = currentRoute();
  const route = ROUTES[name];
  cleanup?.();
  cleanup = null;
  document.getElementById('page-title').textContent = route.title;
  document.title = `${route.title} · Word Sword`;
  for (const link of document.querySelectorAll('.tabbar a')) {
    const active = link.dataset.route === name;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  const view = document.getElementById('view');
  setChildren(view);
  view.scrollTop = 0;
  window.scrollTo(0, 0);
  const result = route.render(view, { navigate });
  if (typeof result === 'function') cleanup = result;
}

function buildTabbar() {
  const nav = document.querySelector('.tabbar');
  setChildren(nav, ...Object.entries(ROUTES).map(([name, route]) => h('a', { href: `#/${name}`, dataset: { route: name } },
    h('span', { class: 'tab-icon', attrs: { 'aria-hidden': 'true' }, text: route.icon }),
    h('span', { text: route.label }),
  )));
}

async function start() {
  const { persistent } = await initStore({ onSaveError: () => toast('저장하지 못했어요. 저장 공간을 확인해 주세요.', { kind: 'error' }) });
  if (!persistent) toast('이 브라우저에서는 저장이 되지 않아요 (사생활 보호 모드?)', { kind: 'error', duration: 5000 });
  // 브라우저가 저장 공간을 정리할 때 지우지 않도록 요청합니다.
  navigator.storage?.persist?.().catch(() => {});
  buildTabbar();
  window.addEventListener('hashchange', render);
  window.addEventListener('pagehide', () => { saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  render();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
