// 설정: Gemini API 키·모델, 발음 속도, 백업·복원, 데이터 초기화.

import { buildBackup, readBackup } from '../core/backup.js';
import { MODELS } from '../core/gemini-core.js';
import { checkConnection } from '../gemini.js';
import { canSpeak, speak } from '../media.js';
import { deleteApiKey, getApiKey, getState, isMemoryOnly, mutate, replaceData, resetAll, setApiKey } from '../store.js';
import { confirmDialog, h, setChildren, toast, toggle } from '../ui.js';

export function renderSettings(root) {
  async function draw() {
    const s = getState();
    const hasKey = Boolean(await getApiKey());
    const keyInput = h('input', {
      class: 'input', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
      placeholder: hasKey ? '새 키로 바꾸기' : 'API 키 붙여넣기', attrs: { 'aria-label': 'Gemini API 키' },
    });
    const status = h('p', { class: 'small', attrs: { 'aria-live': 'polite' } });

    const test = async () => {
      const key = await getApiKey();
      if (!key) return;
      status.textContent = '연결 확인 중…';
      status.className = 'small muted';
      try {
        await checkConnection(key, getState().settings.model);
        status.textContent = '✓ 연결됨';
        status.className = 'small ok-text';
      } catch (error) {
        status.textContent = `${error.userMessage ?? '연결하지 못했어요'}${error.detail ? ` (${error.detail})` : ''}`;
        status.className = 'small bad-text';
      }
    };

    const modelSelect = h('select', { class: 'input', attrs: { 'aria-label': '모델' }, onChange: () => { mutate((st) => { st.settings.model = modelSelect.value; }); status.textContent = ''; } },
      MODELS.map((model) => h('option', { value: model, text: model, selected: model === s.settings.model })));

    const rate = h('input', {
      type: 'range', min: '0.5', max: '1.3', step: '0.1', value: String(s.settings.speechRate), attrs: { 'aria-label': '발음 속도' },
      onInput: () => { rateLabel.textContent = `${rate.value}배`; },
      onChange: () => mutate((st) => { st.settings.speechRate = Number(rate.value); }),
    });
    const rateLabel = h('span', { class: 'muted', text: `${s.settings.speechRate}배` });

    const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onChange: importBackup });

    setChildren(root, 
      h('section', { class: 'panel stack' },
        h('h3', { text: 'Gemini API 키' }),
        h('p', { class: 'row tight' }, h('span', { text: '상태: ' }), h('strong', { class: hasKey ? 'ok-text' : 'muted', text: hasKey ? '저장됨' : '없음' })),
        h('div', { class: 'row' }, keyInput, h('button', {
          class: 'btn primary', text: '저장',
          onClick: async () => {
            const value = keyInput.value.trim();
            if (!value) return;
            await setApiKey(value);
            keyInput.value = '';
            toast('키를 저장했어요');
            await draw();
            root.querySelector('[data-test-btn]')?.click();
          },
        })),
        h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener noreferrer', text: 'Google AI Studio에서 키 받기 ↗' }),
        h('p', { class: 'muted small', text: '키는 이 기기 브라우저 저장소에만 보관하고 Google(generativelanguage.googleapis.com)로만 보내요. 이 사이트 서버나 백업 파일에는 들어가지 않아요. 페이지는 이 앱 파일 외의 스크립트를 실행하지 못하게 막아 두었어요. 그래도 공용 기기에서는 쓴 뒤 키를 지워 주세요.' }),
        hasKey ? h('div', { class: 'row' },
          h('button', { class: 'btn', text: '연결 확인', dataset: { testBtn: '' }, onClick: test }),
          h('button', {
            class: 'btn danger', text: '키 삭제',
            onClick: async () => { if (await confirmDialog('API 키를 삭제할까요?', { confirmText: '삭제', danger: true })) { await deleteApiKey(); toast('키를 지웠어요'); draw(); } },
          }),
        ) : null,
        status,
      ),
      h('section', { class: 'panel stack' },
        h('h3', { text: '모델' }),
        modelSelect,
        toggle('붐비면 다른 모델로 자동 전환', s.settings.autoFallback, (v) => mutate((st) => { st.settings.autoFallback = v; })),
        h('p', { class: 'muted small', text: '서버가 붐빌 때(503) 잠시 뒤 다시 보내고, 그래도 안 되면 목록의 다음 모델로 보내요. 사진과 지문은 Google 서버로 전송되며, 무료 등급에서는 Google 서비스 개선에 쓰일 수 있어요.' }),
      ),
      h('section', { class: 'panel stack' },
        h('h3', { text: '발음' }),
        canSpeak() ? h('div', { class: 'row' }, rate, rateLabel, h('button', { class: 'btn small', text: '🔊 들어보기', onClick: () => speak('Vocabulary is the key to reading.', Number(rate.value)) }))
          : h('p', { class: 'muted', text: '이 브라우저는 발음 듣기를 지원하지 않아요.' }),
        canSpeak() ? h('p', { class: 'muted small', text: '소리가 안 나면 볼륨 버튼으로 미디어 음량을 올려 보세요. iOS 16.4 이전 버전에서는 무음 모드를 끄면 들려요.' }) : null,
      ),
      h('section', { class: 'panel stack' },
        h('h3', { text: '백업' }),
        h('p', { class: 'muted small', text: `단어 ${s.words.length}개 · 지문 묶음 ${s.passageSets.length}개가 이 기기에 저장되어 있어요. Safari 방문 기록을 지우면 함께 지워질 수 있으니 가끔 백업해 두세요. 백업 파일에는 API 키가 들어가지 않아요.` }),
        isMemoryOnly() ? h('p', { class: 'bad-text small', text: '⚠ 이 브라우저(사생활 보호 모드 등)에서는 저장이 되지 않아요. 앱을 닫으면 지워져요.' }) : null,
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', text: '⬇ 백업 파일 받기', onClick: exportBackup }),
          h('button', { class: 'btn', text: '⬆ 백업에서 복원', onClick: () => fileInput.click() }),
          fileInput,
        ),
      ),
      h('section', { class: 'panel stack' },
        h('h3', { text: '초기화' }),
        h('button', {
          class: 'btn danger', text: '모든 데이터 지우기',
          onClick: async () => {
            if (!(await confirmDialog('모든 데이터를 지울까요?', { confirmText: '모두 지우기', danger: true, detail: '단어장, 진행 상황, 지문, API 키가 모두 지워지고 되돌릴 수 없어요.' }))) return;
            await resetAll();
            toast('모두 지웠어요');
            draw();
          },
        }),
      ),
      h('p', { class: 'muted small center', text: 'Word Sword 웹 · 데이터는 이 기기에만 저장돼요' }),
    );
  }

  function exportBackup() {
    const backup = buildBackup(getState());
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `wordsword-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast('백업 파일을 읽지 못했어요', { kind: 'error' });
      return;
    }
    const { data, error } = readBackup(parsed);
    if (error) { toast(error, { kind: 'error' }); return; }
    if (!(await confirmDialog('백업으로 덮어쓸까요?', { confirmText: '복원', danger: true, detail: `지금 데이터가 백업(단어 ${data.words.length}개)으로 바뀌어요. API 키는 그대로예요.` }))) return;
    await replaceData(data);
    toast('복원했어요', { kind: 'success' });
    draw();
  }

  draw();
}
