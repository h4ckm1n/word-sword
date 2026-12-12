// 실제 Chrome(헤드리스, 아이폰 크기)으로 앱 전체 흐름을 확인합니다. Gemini 응답은 가짜로 대체합니다.
// 실행: node tests/e2e.mjs [--shots 폴더]

import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shotsArg = process.argv.indexOf('--shots');
const SHOTS = shotsArg > 0 ? resolve(process.argv[shotsArg + 1]) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(ROOT, path === '/' ? 'index.html' : path);
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}/`;

// ---------- 가짜 Gemini ----------

const VOCAB = { words: [
  { number: 1, word: 'abandon', meaning: '버리다, 포기하다', partOfSpeech: '동', derivatives: 'abandonment(명) 포기', highlighted: true },
  { number: 2, word: 'reluctant', meaning: '꺼리는', partOfSpeech: '형', derivatives: 'reluctance(명) 꺼림', highlighted: false },
  { number: 3, word: 'consequence', meaning: '결과', partOfSpeech: '명', derivatives: '', highlighted: false },
  { number: 4, word: 'glacier', meaning: '빙하', partOfSpeech: '명', derivatives: 'glacial(형) 빙하의', highlighted: true },
  { number: 5, word: 'meticulous', meaning: '꼼꼼한', partOfSpeech: '형', derivatives: '', highlighted: false },
  { number: 6, word: 'scarce', meaning: '부족한, 드문', partOfSpeech: '형', derivatives: 'scarcity(명) 부족', highlighted: false },
] };
// 두 번째부터의 단어 추출은 지문 사진 결과 (형광펜과 상관없이 본문 단어 전체)
const PASSAGE_VOCAB = { words: [
  { number: 0, word: 'people', meaning: '사람들', partOfSpeech: '명', derivatives: '', example: 'People around the world enjoy riding horses.', level: 'basic', highlighted: false },
  { number: 0, word: 'hobbyhorse', meaning: '막대 말 장난감', partOfSpeech: '명', derivatives: '', example: 'They make and ride hobbyhorses.', level: 'core', highlighted: false },
  { number: 0, word: 'abandon', meaning: '버리다', partOfSpeech: '동', derivatives: '', example: '', level: 'core', highlighted: false },
  { number: 0, word: 'participate', meaning: '참가하다', partOfSpeech: '동', derivatives: 'participant(명) 참가자', example: 'More than 10,000 people regularly participate in hobbyhorse events.', level: 'core', highlighted: true },
  { number: 0, word: 'documentary', meaning: '다큐멘터리', partOfSpeech: '명/형', derivatives: '', example: '', level: 'core', highlighted: true },
] };
let vocabCalls = 0;
const PASSAGE_TEXT = 'Many people believe that talent is fixed. However, research shows that effort changes the brain. Students who practice deliberately improve faster than those who do not.';
const PASSAGES = { passages: [
  { label: '18번', title: 'Growth', text: PASSAGE_TEXT },
  { label: '19번', title: '', text: 'Glaciers are melting quickly. Scientists warn that sea levels will rise.' },
] };
const ANALYSIS = {
  sentences: [
    { en: 'Many people believe that talent is fixed.', ko: '많은 사람들은 재능이 고정되어 있다고 믿는다.', chunked: 'Many people believe / that talent is fixed.', grammar: 'that 명사절이 believe의 목적어' },
    { en: 'However, research shows that effort changes the brain.', ko: '그러나 연구는 노력이 뇌를 바꾼다는 것을 보여준다.', chunked: 'However, / research shows / that effort changes the brain.', grammar: '' },
    { en: 'Students who practice deliberately improve faster than those who do not.', ko: '의도적으로 연습하는 학생들은 그렇지 않은 학생들보다 더 빨리 향상된다.', chunked: 'Students / who practice deliberately / improve faster / than those who do not.', grammar: '주격 관계대명사 who' },
  ],
  topic: { ko: '노력이 능력을 바꾼다', en: 'Effort can change ability.' },
  summaryKo: ['재능은 고정되어 있다는 믿음이 있다.', '연구는 노력이 뇌를 바꾼다고 보여준다.', '의도적 연습이 빠른 향상을 낳는다.'],
  summaryEn: ['People think talent is fixed.', 'Research shows effort changes the brain.', 'Deliberate practice leads to faster improvement.'],
  structure: { intro: '통념 제시', development: '연구 결과로 반박', conclusion: '의도적 연습의 효과' },
};
const LOOKUP = { lemma: 'deliberately', meaning: '의도적으로', partOfSpeech: '부', synonyms: ['intentionally', 'purposely'], antonyms: ['accidentally'] };
const QUIZ = { questions: [
  { type: '주제', instruction: '다음 글의 주제로 가장 적절한 것은?', passage: '', options: ['fixed talent', 'effort changes ability', 'brain size', 'school rules', 'sleep habits'], answer: 2, explanation: '노력이 뇌를 바꾼다는 내용이다.' },
  { type: '빈칸 추론', instruction: '빈칸에 들어갈 말로 가장 적절한 것은?', passage: 'Research shows that ____ changes the brain.', options: ['luck', 'effort', 'money', 'age', 'weather'], answer: 2, explanation: 'effort가 뇌를 바꾼다.' },
] };

const geminiCalls = [];
let overloadRemaining = 0; // 이만큼 POST에 503을 돌려줌

function respond(json) {
  return { status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] }, finishReason: 'STOP' }] }) };
}

async function mockGemini(route) {
  const request = route.request();
  const url = new URL(request.url());
  const headers = request.headers();
  if (request.method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST' } });
    return;
  }
  assert.ok(!url.search.includes('key='), 'API 키가 URL에 있으면 안 됨');
  const model = url.pathname.split('/models/')[1]?.split(':')[0];
  geminiCalls.push({ model, method: request.method(), key: headers['x-goog-api-key'] });
  if (request.method() === 'GET') { await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"name":"models/x"}' }); return; }
  if (request.method() === 'POST' && overloadRemaining > 0) {
    overloadRemaining -= 1;
    await route.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"code":503,"status":"UNAVAILABLE","message":"This model is currently experiencing high demand."}}' });
    return;
  }
  const body = JSON.parse(request.postData());
  const text = body.contents[0].parts.at(-1).text;
  if (text.includes('단어 시험지')) { vocabCalls += 1; await route.fulfill(respond(vocabCalls === 1 ? VOCAB : PASSAGE_VOCAB)); }
  else if (text.includes('독해 지문')) await route.fulfill(respond(PASSAGES));
  else if (text.includes('분석해')) await route.fulfill(respond(ANALYSIS));
  else if (text.includes('문장 속 단어')) await route.fulfill(respond(LOOKUP));
  else if (text.includes('객관식 문제')) await route.fulfill(respond(QUIZ));
  else await route.fulfill({ status: 400, body: '{}' });
}

// ---------- 실행 ----------

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: 'ko-KR', colorScheme: process.argv.includes('--dark') ? 'dark' : 'light' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (msg) => {
  // 일부러 돌려준 503(과부하 시험)은 브라우저가 자원 오류로 기록하므로 제외합니다.
  if (msg.type() === 'error' && !msg.text().includes('status of 503')) errors.push(`console: ${msg.text()}`);
});
page.on('dialog', (dialog) => dialog.accept('새 단원'));
await page.route('https://generativelanguage.googleapis.com/**', mockGemini);

const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const go = async (route) => { await page.click(`.tabbar a[data-route="${route}"]`); await page.waitForTimeout(150); };
const toastText = () => page.locator('#toast').textContent();
let step = '';
const steps = [];
async function run(name, fn) {
  step = name;
  await fn();
  steps.push(name);
  console.log(`✔ ${name}`);
}

try {
  await page.goto(BASE);
  await page.waitForSelector('.tabbar a');

  await run('빈 상태로 시작', async () => {
    assert.equal(await page.textContent('#page-title'), '플래시카드');
    await page.waitForSelector('text=단어장이 비어 있어요');
    await shot('01-empty');
  });

  await run('설정에서 API 키 저장·연결 확인 (키는 헤더로만)', async () => {
    await go('settings');
    await page.fill('input[type=password]', '  test-key-123  ');
    await page.click('button:has-text("저장")');
    await page.waitForSelector('text=✓ 연결됨');
    assert.equal(geminiCalls.at(-1).key, 'test-key-123');
    await shot('02-settings');
  });

  await run('사진으로 단어 추가 → 검토 → 저장 (형광펜은 별표)', async () => {
    await go('words');
    await page.click('button:has-text("사진으로 추가")');
    await page.setInputFiles('dialog input[type=file]', join(ROOT, 'icons/icon-512.png'));
    await page.click('dialog button:has-text("분석하기")');
    await page.waitForSelector('text=찾은 단어 6개');
    await shot('03-review');
    await page.click('dialog button:has-text("6개 저장")');
    await page.waitForSelector('.word-row');
    assert.equal(await page.locator('.word-row').count(), 6);
    const starred = await page.locator('.word-row .star-btn[aria-pressed="true"]').count();
    assert.equal(starred, 2, '형광펜 단어 2개가 별표');
    await shot('04-words');
  });

  await run('단어장: 검색과 뜻 가리기', async () => {
    await page.fill('input[type=search]', '빙하');
    assert.equal(await page.locator('.word-row').count(), 1);
    await page.fill('input[type=search]', '');
    await page.click('label.toggle:has-text("뜻 가리기")');
    assert.equal(await page.locator('.hidden-meaning').count(), 6);
    await page.locator('.hidden-meaning').first().click();
    assert.equal(await page.locator('.hidden-meaning').count(), 5);
  });

  await run('플래시카드: 번호순, 뒤집기, 넘길 때 앞면(영어) 유지', async () => {
    await go('cards');
    await page.click('.seg button:has-text("번호순")');
    await page.waitForSelector('.card-word:has-text("abandon")');
    await page.click('.flashcard');
    assert.ok(await page.locator('.flashcard.flipped').count() === 1);
    await page.waitForTimeout(500);
    await shot('05-card-back');
    await page.click('.card-controls .success-soft');
    assert.equal(await page.locator('.flashcard.flipped').count(), 0, '다음 카드는 앞면');
    assert.equal(await page.locator('.face.front .card-word').textContent(), 'reluctant');
    await shot('06-card-front');
  });

  await run('서바이벌: 못 외움만 2회차로, 되돌리기, 단축키', async () => {
    await page.keyboard.press('x');              // reluctant 못 외움
    await page.keyboard.press('ArrowRight');     // consequence 외움
    await page.keyboard.press('z');              // 되돌리기 → consequence
    assert.equal(await page.locator('.face.front .card-word').textContent(), 'consequence');
    await page.keyboard.press('o');              // consequence 외움
    await page.keyboard.press('x');              // glacier 못 외움
    await page.keyboard.press('o');              // meticulous
    await page.keyboard.press('o');              // scarce → 회차 끝
    await page.waitForSelector('.card-status:has-text("2회차")');
    assert.match(await page.textContent('.card-status'), /2회차 · 1 \/ 2/);
    assert.match(await toastText(), /2회차 시작/);
    await page.keyboard.press('s');              // 별표 토글
    await page.keyboard.press('o');
    await page.keyboard.press('o');              // 모두 외움 → 처음부터
    await page.waitForSelector('.card-status:has-text("2번째 바퀴")');
    assert.match(await toastText(), /모두 외웠어요/);
  });

  await run('플래시카드: 스와이프는 넘기기만, 외움 기록은 보고 있는 카드에', async () => {
    const box = await page.locator('.flashcard').boundingBox();
    const cy = box.y + box.height / 2;
    const left = box.x + 40; const right = box.x + box.width - 40;
    const drag = async (from, to) => {
      await page.mouse.move(from, cy); await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) await page.mouse.move(from + ((to - from) * i) / 8, cy);
      await page.mouse.up();
      await page.waitForTimeout(300);
    };
    const front = () => page.locator('.face.front').textContent();
    const status = () => page.textContent('.card-status');
    const before = await status();
    const first = await front();
    assert.match(before, /1 \/ 6 · 외움 0 · 남은 카드 6/);

    await drag(left, right);                                   // 오른쪽(이전) — 첫 카드라 그대로
    assert.equal(await front(), first);
    assert.match(await toastText(), /첫 카드/);
    await drag(box.x + box.width / 2, box.x + box.width / 2 - 40); // 짧게: 그대로, 뒤집히지 않음
    assert.equal(await front(), first);
    assert.equal(await page.locator('.flashcard.flipped').count(), 0);

    await drag(right, left);                                   // 왼쪽(다음)
    const second = await front();
    assert.notEqual(second, first);
    assert.match(await status(), /2 \/ 6 · 외움 0 · 남은 카드 6/, '넘기기만 하고 기록하지 않음');
    assert.ok(await page.locator('.back-current').isVisible());
    await drag(left, right);                                   // 다시 이전
    assert.equal(await front(), first);
    assert.equal(await page.locator('.back-current').isVisible(), false);

    await drag(right, left);
    await page.keyboard.press('o');                            // 보고 있던 두 번째 카드를 외움
    assert.match(await status(), /2 \/ 6 · 외움 1 · 남은 카드 5/);
    assert.equal(await front(), first, '진행 중인 카드로 돌아옴');
    await drag(left, right);                                   // 방금 외운 카드 다시 보기
    assert.equal(await front(), second);
    assert.equal(await page.locator('.card-mark').textContent(), '✓ 외움');
    await page.keyboard.press('x');                            // 못 외움으로 바꾸기
    assert.match(await toastText(), /못 외움으로 바꿨어요/);
    assert.match(await status(), /2 \/ 6 · 외움 0 · 남은 카드 5/);
    await page.keyboard.press('z'); await page.keyboard.press('z');
    assert.equal(await status(), before);
    assert.equal(await front(), first);
  });

  await run('플래시카드: 뜻 ➔ 영어 방향, 별표만 범위', async () => {
    await page.click('.seg button:has-text("뜻 ➔ 영어")');
    assert.ok(await page.locator('.face.front .card-meaning').count() === 1);
    await page.click('.seg button:has-text("영어 ➔ 뜻")');
    await page.click('.filterbar button:has-text("별표만")');
    await page.waitForSelector('.card-status');
    assert.match(await page.textContent('.filter-chip'), /⭐만 · \d개/);
    await page.click('.filterbar button:has-text("별표만")');
  });

  await run('범위 필터: 번호 구간', async () => {
    await page.click('.filter-chip');
    await page.fill('dialog input[aria-label="시작 번호"]', '2');
    await page.fill('dialog input[aria-label="끝 번호"]', '4');
    await page.click('dialog button:has-text("적용")');
    assert.match(await page.textContent('.filter-chip'), /2~4번 · 3개/);
    await page.click('.filter-chip');
    await page.click('dialog button:has-text("초기화")');
  });

  await run('단어 매칭: 즉시 판별 + 결과에서 별표', async () => {
    await go('test');
    await page.click('button:has-text("시작")');
    await page.waitForSelector('.match-board');
    await shot('07-match');
    // 첫 왼쪽 칸을 일부러 틀리게 한 번 잇기
    const leftItems = page.locator('.match-col').first().locator('.match-item');
    const rightItems = page.locator('.match-col').nth(1).locator('.match-item');
    const n = await leftItems.count();
    const meaningOf = Object.fromEntries(VOCAB.words.map((w) => [w.word, w.meaning]));
    const firstWord = await leftItems.nth(0).textContent();
    const wrongRight = rightItems.filter({ hasNotText: meaningOf[firstWord] }).first();
    await leftItems.nth(0).click();
    await wrongRight.click();
    for (let i = 0; i < n; i += 1) {
      const word = await leftItems.nth(i).textContent();
      await leftItems.nth(i).click();
      await rightItems.filter({ hasText: meaningOf[word] }).first().click();
    }
    await shot('08-match-done');
    await page.waitForSelector('.score-big');
    assert.equal(await page.locator('.result-list .bad').count(), 1);
    await page.click('button:has-text("선택한 단어 별표 추가 (1)")');
    assert.match(await toastText(), /1개를 별표/);
  });

  await run('단어 매칭: 일괄 채점 + 연결선', async () => {
    await page.click('button:has-text("다시 하기")');
    await page.click('.seg button:has-text("일괄 채점")');
    await page.click('button:has-text("시작")');
    const leftItems = page.locator('.match-col').first().locator('.match-item');
    const rightItems = page.locator('.match-col').nth(1).locator('.match-item');
    await leftItems.nth(0).click();
    await rightItems.nth(0).click();
    await leftItems.nth(1).click();
    await rightItems.nth(1).click();
    assert.equal(await page.locator('.match-lines line').count(), 2);
    assert.equal(await page.locator('.match-item.linked').count(), 4);
    await shot('09-match-batch');
    await page.click('button:has-text("채점하기")');
    await page.click('dialog button:has-text("채점하기")');
    await page.waitForSelector('.match-item.graded-bad');
    await page.click('button:has-text("결과 보기")');
    await page.waitForSelector('.score-big');
  });

  await run('4지선다: 전체 단어장에서 출제, 끝나고 채점', async () => {
    await page.click('.seg button:has-text("4지선다")');
    await page.click('.seg button:has-text("10개")');
    await page.click('button:has-text("시작")');
    await page.waitForSelector('.q-word');
    await shot('10-choice');
    for (let i = 0; i < 6; i += 1) await page.locator('.options .option').first().click();
    await page.click('button.primary:has-text("채점하기")').catch(() => {});
    if (await page.locator('dialog[open]').count()) await page.click('dialog button:has-text("채점하기")');
    await page.waitForSelector('.score-big');
    assert.match(await page.textContent('.score-big'), /\d+ \/ 6/);
  });

  await run('지문: 사진 인식 → 탭 생성 → 자동 분석', async () => {
    await go('reading');
    await page.click('button:has-text("지문 사진 추가")');
    await page.setInputFiles('dialog input[type=file]', join(ROOT, 'icons/icon-512.png'));
    await page.click('dialog button:has-text("지문 인식하기")');
    await page.waitForSelector('.tabs-scroll .chip:has-text("18번")');
    assert.equal(await page.locator('.tabs-scroll .chip').count(), 2);
    await page.waitForSelector('.sentence .s-blind');
    assert.equal(await page.locator('.sentence').count(), 3);
    await shot('11-reading');
  });

  await run('지문: 개별 해석, 전체 해석, 끊어 읽기, 어법 팁, 형광펜', async () => {
    await page.locator('.s-blind').first().click();
    assert.equal(await page.locator('.s-ko').count(), 1);
    await page.click('label.toggle:has-text("전체 해석")');
    assert.equal(await page.locator('.s-ko').count(), 3);
    await page.click('label.toggle:has-text("끊어 읽기")');
    assert.ok(await page.locator('.slash').count() >= 3);
    await page.click('label.toggle:has-text("어법 팁")');
    assert.equal(await page.locator('.s-tip').count(), 2);
    await page.locator('.sentence').nth(2).locator('button[aria-label="중요 문장 형광펜"]').click();
    assert.equal(await page.locator('.sentence.hl').count(), 1);
    await shot('12-reading-tools');
  });

  await run('지문: 단어 클릭 사전 → 별표 단어장 연동', async () => {
    await page.locator('.w', { hasText: 'deliberately' }).first().click();
    await page.waitForSelector('dialog .lookup-meaning:has-text("의도적으로")');
    assert.ok(await page.locator('dialog .chip:has-text("intentionally")').count());
    await shot('13-lookup');
    await page.click('dialog button:has-text("별표 단어장에 추가")');
    await page.waitForSelector('dialog :text("단어장 7번에 있어요")');
    await page.keyboard.press('Escape');
  });

  await run('지문: 요약·구조도', async () => {
    await page.click('.seg button:has-text("요약")');
    await page.waitForSelector('.flow-box.intro');
    assert.equal(await page.locator('.summary li').count(), 6);
    await shot('14-summary');
  });

  await run('지문: 퀴즈 생성 → 채점 → 오답 노트', async () => {
    await page.click('.seg button:has-text("퀴즈")');
    await page.click('button:has-text("새 문제 만들기")');
    await page.waitForSelector('article.question');
    assert.equal(await page.locator('article.question').count(), 2);
    await page.locator('article.question').nth(0).locator('.option').nth(1).click(); // 정답
    await page.locator('article.question').nth(1).locator('.option').nth(0).click(); // 오답
    await shot('15-quiz');
    await page.click('button:has-text("채점하기")');
    await page.waitForSelector('.explanation');
    await page.waitForSelector('.seg button:has-text("오답 1")');
    await page.click('.seg button:has-text("오답 1")');
    await page.locator('article.question .option').nth(1).click();
    await page.click('button:has-text("오답 노트에서 빼기")');
    await page.waitForSelector('text=오답 노트가 비어 있어요');
  });

  await run('지문: 형광펜 문장 암기 (빈칸, 배열)', async () => {
    await page.click('.seg button:has-text("암기")');
    await page.waitForSelector('.blank-input');
    const inputs = page.locator('.blank-input');
    await page.click('button:has-text("정답 보기")');
    await page.click('button:has-text("확인")');
    assert.equal(await page.locator('.blank-input.ok').count(), await inputs.count());
    await page.click('.seg button:has-text("단어 배열")');
    const words = ANALYSIS.sentences[2].en.split(' ');
    for (const word of words) await page.locator('.order-pool .chip', { hasText: word }).first().click();
    await page.click('button:has-text("확인")');
    await page.waitForSelector('.order-answer.ok');
    await shot('16-memorize');
  });

  await run('지문: 두 번째 탭, 학습지 인쇄 내용', async () => {
    await page.click('.tabs-scroll .chip:has-text("19번")');
    await page.click('.seg button:has-text("본문")');
    await page.waitForSelector('.sentence');
    await page.click('.tabs-scroll .chip:has-text("18번")');
    await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
    await page.click('button:has-text("학습지")');
    await page.click('dialog button:has-text("인쇄")');
    await page.waitForFunction(() => window.__printed === true);
    const printed = await page.textContent('#print-root');
    assert.match(printed, /한 줄 해석/);
    assert.match(printed, /deliberately/);
    assert.match(printed, /정답·해설/);
  });

  await run('Gemini 과부하(503)면 다음 모델로 전환', async () => {
    overloadRemaining = 3;
    const before = geminiCalls.length;
    await page.click('.seg button:has-text("퀴즈")');
    await page.click('button:has-text("새 문제 만들기")');
    await page.waitForSelector('.row.between:has-text("2 / 2 세트")', { timeout: 20000 });
    const calls = geminiCalls.slice(before).filter((c) => c.method === 'POST').map((c) => c.model);
    assert.deepEqual(calls, ['gemini-3.6-flash', 'gemini-3.6-flash', 'gemini-3.6-flash', 'gemini-3.8-flash']);
    assert.equal(overloadRemaining, 0);
  });

  await run('새로고침해도 진행 상황 유지', async () => {
    await page.waitForTimeout(500);
    await page.reload();
    await go('words');
    assert.equal(await page.locator('.word-row').count(), 7);
    await go('reading');
    // 마지막으로 보던 지문 묶음과 탭(퀴즈)을 기억합니다.
    await page.waitForSelector('.tabs-scroll .chip.on:has-text("18번")');
    assert.equal(await page.textContent('.seg button.on'), '퀴즈');
  });

  await run('지문 사진 단어: 새 단어만 학습 대상, 아는 단어는 다음에도 제외', async () => {
    const importPhoto = async () => {
      await go('words');
      await page.click('button:has-text("사진으로 추가")');
      await page.setInputFiles('dialog input[type=file]', join(ROOT, 'icons/icon-512.png'));
      await page.click('dialog button:has-text("분석하기")');
      await page.waitForSelector('text=찾은 단어 5개');
    };
    await importPhoto();
    assert.ok(await page.locator('dialog >> text=새 단어 4 · 이미 단어장 1 · 아는 단어 0').count());
    assert.equal(await page.locator('dialog .review-section[open] .review-row').count(), 4, '새 단어만 펼쳐 보임');
    await page.click('dialog button:has-text("기초 단어 1개 아는 단어로")');
    await page.waitForTimeout(300);
    await shot('20-review-passage');
    await page.click('dialog button:has-text("학습 단어 3개 저장 · 아는 단어 1개")');
    await page.waitForSelector('button:has-text("🙅 아는 단어 1")');
    assert.match(await page.textContent('.muted.small'), /^3개/, '선택한 단원에 3개');
    assert.equal(await page.locator('.word-row .star-btn[aria-pressed="true"]').count(), 2, '형광펜 단어는 별표');

    await importPhoto();                                     // 같은 지문을 다시: 모두 이미 있음/아는 단어
    assert.ok(await page.locator('dialog >> text=새 단어 0 · 이미 단어장 4 · 아는 단어 1').count());
    await page.keyboard.press('Escape');

    await go('cards');                                       // 카드에서 아는 단어로 빼기 → 되돌리기
    const before = await page.textContent('.card-status');
    await page.keyboard.press('k');
    assert.match(await toastText(), /아는 단어로 뺐어요/);
    assert.notEqual(await page.textContent('.card-status'), before);
    await page.keyboard.press('z');
    assert.equal(await page.textContent('.card-status'), before);
    await go('words');
    await page.waitForSelector('button:has-text("🙅 아는 단어 1")');

    await page.click('button:has-text("🙅 아는 단어 1")');   // 다시 학습
    await page.click('dialog button:has-text("다시 학습")');
    await page.keyboard.press('Escape');
    await page.waitForSelector('button:has-text("🙅 아는 단어 0")');
  });

  await run('콘솔 오류 없음', async () => {
    assert.deepEqual(errors, []);
  });
  console.log(`\n모든 단계 통과 (${steps.length}개)`);
} catch (error) {
  console.error(`\n✘ 실패한 단계: ${step}\n`, error);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'failure.png') }).catch(() => {});
  if (errors.length) console.error('브라우저 오류:', errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
