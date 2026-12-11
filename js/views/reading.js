// 지문 해석: 사진 → 지문 탭, 문장별 해석·끊어 읽기·어법 팁, 단어 사전, 요약·구조도, 퀴즈·오답 노트, 암기, 듣기, 인쇄.

import { isOrderCorrect, makeBlankExercise, makeOrderExercise, normalizeAnswer, splitSentences, tokenize } from '../core/text.js';
import { uid } from '../core/util.js';
import { QUIZ_TYPES, analyzePassage, extractPassages, generateQuiz, lookupWord } from '../gemini.js';
import { fileToJpegBase64, speak, speakSequence, stopSpeaking } from '../media.js';
import {
  addPassageSet, addWords, cacheLookup, deletePassageSet, findOrCreateUnit, getState, mutate, passageSetById,
  toggleStar, updatePassage,
} from '../store.js';
import { busy, confirmDialog, emptyState, h, openSheet, segmented, setChildren, speakButton, starButton, toast, toggle } from '../ui.js';

const analyzing = new Set();          // 분석 중인 passage id
const analysisErrors = new Map();     // passage id -> GeminiError
const quizTypeChoice = new Set(['topic', 'title', 'match', 'mismatch', 'blank']);
let quizCount = 3;
let memorizeMode = 'blank';
const CIRCLED = ['①', '②', '③', '④', '⑤'];

export function renderReading(root) {
  let stopReadAll = null;

  const nav = () => getState().readingNav;
  const setNav = (changes) => mutate((s) => { s.readingNav = { ...s.readingNav, ...changes }; });

  function draw() {
    stopSpeaking();
    stopReadAll = null;
    const set = passageSetById(nav().setId);
    if (!set) drawList();
    else drawSet(set);
  }

  // ---------- 지문 세트 목록 ----------

  function drawList() {
    const { passageSets } = getState();
    setChildren(root, 
      h('div', { class: 'row between' },
        h('p', { class: 'muted', text: '지문 사진을 올리면 해석, 끊어 읽기, 요약, 퀴즈를 만들어 줘요.' }),
      ),
      h('button', { class: 'btn primary big full', text: '📷 지문 사진 추가', onClick: openAddPassages }),
      passageSets.length === 0
        ? emptyState('아직 지문이 없어요', '교과서나 모의고사 지문을 찍어서 올려 보세요.')
        : h('ul', { class: 'set-list' }, passageSets.map((set) => h('li', {},
          h('button', {
            class: 'set-item', attrs: { type: 'button' },
            onClick: () => { setNav({ setId: set.id, passageId: set.passages[0]?.id ?? null, tab: 'text' }); draw(); },
          },
          h('strong', { text: set.name }),
          h('span', { class: 'muted small', text: `지문 ${set.passages.length}개 · ${new Date(set.createdAt).toLocaleDateString('ko-KR')}` }),
          ),
        ))),
    );
  }

  function openAddPassages() {
    const today = new Date();
    const nameInput = h('input', { class: 'input', value: `${today.getMonth() + 1}/${today.getDate()} 지문`, attrs: { 'aria-label': '지문 묶음 이름' } });
    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'input' });
    openSheet({
      title: '지문 사진 추가',
      content: (close) => h('div', { class: 'stack' },
        h('label', { class: 'field' }, h('span', { text: '이름' }), nameInput),
        h('label', { class: 'field' }, h('span', { text: '사진 (이어지는 페이지는 함께 고르세요, 최대 5장)' }), fileInput),
        h('button', {
          class: 'btn primary big', text: '지문 인식하기',
          onClick: async () => {
            const files = [...fileInput.files].slice(0, 5);
            if (files.length === 0) { toast('사진을 골라 주세요', { kind: 'error' }); return; }
            close();
            const progress = busy('지문을 읽는 중… (최대 1분 정도 걸려요)');
            try {
              const images = [];
              for (const file of files) images.push(await fileToJpegBase64(file, 2000));
              const { passages } = await extractPassages(images, { onModelChange: (m) => progress.update(`서버가 붐벼서 ${m}로 다시 시도하는 중…`) });
              if (passages.length === 0) { toast('영어 지문을 찾지 못했어요. 더 선명하게 찍어 주세요.', { kind: 'error' }); return; }
              const set = addPassageSet(nameInput.value, passages);
              setNav({ setId: set.id, passageId: set.passages[0].id, tab: 'text' });
              toast(`지문 ${passages.length}개를 찾았어요`, { kind: 'success' });
              draw();
            } catch (error) {
              toast(error?.userMessage ?? '지문을 읽지 못했어요', { kind: 'error', duration: 5000 });
            } finally {
              progress.done();
            }
          },
        }),
      ),
    });
  }

  // ---------- 지문 세트 화면 ----------

  function drawSet(set) {
    let passage = set.passages.find((p) => p.id === nav().passageId) ?? set.passages[0];
    if (!passage) { drawList(); return; }
    if (passage.id !== nav().passageId) setNav({ passageId: passage.id });

    const content = h('div', { class: 'passage-content' });
    setChildren(root, 
      h('div', { class: 'row between' },
        h('button', { class: 'btn', text: '← 목록', onClick: () => { setNav({ setId: null }); draw(); } }),
        h('div', { class: 'row tight' },
          h('button', { class: 'btn small', text: '🖨 학습지', onClick: () => openPrint(set, passage) }),
          h('button', { class: 'btn small', text: '✎', attrs: { 'aria-label': '이름 바꾸기' }, onClick: () => renameSet(set) }),
          h('button', { class: 'btn small danger', text: '🗑', attrs: { 'aria-label': '지문 묶음 삭제' }, onClick: () => removeSet(set) }),
        ),
      ),
      h('h2', { class: 'set-title', text: set.name }),
      set.passages.length > 1 ? h('div', { class: 'tabs-scroll', attrs: { role: 'tablist' } }, set.passages.map((p) => h('button', {
        class: `chip${p.id === passage.id ? ' on' : ''}`,
        attrs: { role: 'tab', 'aria-selected': String(p.id === passage.id), type: 'button' },
        text: p.label + (p.title ? ` · ${p.title}` : ''),
        onClick: () => { setNav({ passageId: p.id }); draw(); },
      }))) : null,
      segmented([
        { value: 'text', label: '본문' }, { value: 'summary', label: '요약' }, { value: 'quiz', label: '퀴즈' },
        { value: 'wrong', label: `오답${passage.wrongNotes.length ? ` ${passage.wrongNotes.length}` : ''}` }, { value: 'memorize', label: '암기' },
      ], nav().tab, (value) => { setNav({ tab: value }); draw(); }, { label: '지문 보기 방식' }),
      content,
    );

    const tab = nav().tab;
    if (tab === 'summary') drawSummary(content, set, passage);
    else if (tab === 'quiz') drawQuiz(content, set, passage);
    else if (tab === 'wrong') drawWrong(content, set, passage);
    else if (tab === 'memorize') drawMemorize(content, set, passage);
    else drawText(content, set, passage);

    if (!passage.analysis && !analyzing.has(passage.id) && !analysisErrors.has(passage.id)) runAnalysis(set, passage);
  }

  function currentPassage(set, passageId) {
    return passageSetById(set.id)?.passages.find((p) => p.id === passageId) ?? null;
  }

  async function runAnalysis(set, passage) {
    analyzing.add(passage.id);
    analysisErrors.delete(passage.id);
    if (nav().passageId === passage.id) draw();
    try {
      const { analysis } = await analyzePassage(passage.text);
      updatePassage(set.id, passage.id, (p) => { p.analysis = analysis; p.highlighted = []; });
    } catch (error) {
      analysisErrors.set(passage.id, error);
    } finally {
      analyzing.delete(passage.id);
      if (nav().passageId === passage.id && document.body.contains(root)) draw();
    }
  }

  function sentencesOf(passage) {
    return passage.analysis?.sentences ?? splitSentences(passage.text).map((en) => ({ en, ko: '', chunked: '', grammar: '' }));
  }

  function analysisNotice(set, passage) {
    if (analyzing.has(passage.id)) {
      return h('div', { class: 'notice' }, h('div', { class: 'spinner small' }), h('span', { text: '해석·끊어 읽기·요약을 만드는 중… (보통 20~40초)' }));
    }
    const error = analysisErrors.get(passage.id);
    if (error) {
      return h('div', { class: 'notice bad' },
        h('span', { text: `분석하지 못했어요: ${error.userMessage ?? ''}` }),
        error.detail ? h('code', { class: 'small', text: error.detail }) : null,
        h('button', { class: 'btn small', text: '다시 시도', onClick: () => runAnalysis(set, passage) }));
    }
    return null;
  }

  // ---------- 본문 ----------

  function drawText(container, set, passage) {
    const prefs = getState().readingPrefs;
    const sentences = sentencesOf(passage);
    const hasAnalysis = Boolean(passage.analysis);
    const revealed = new Set();
    const openTips = new Set();
    const setPref = (key, value) => { mutate((s) => { s.readingPrefs[key] = value; }); drawText(container, set, currentPassage(set, passage.id)); };

    const playBtn = h('button', { class: 'btn small', text: '▶ 전체 듣기', onClick: toggleReadAll });
    const rateSelect = h('select', { class: 'input small', attrs: { 'aria-label': '읽기 속도' }, onChange: () => mutate((s) => { s.readingPrefs.rate = Number(rateSelect.value); }) },
      [0.6, 0.8, 0.9, 1.0, 1.2].map((rate) => h('option', { value: rate, text: `${rate}배`, selected: rate === prefs.rate })));

    const list = h('div', { class: 'sentences' });
    list.addEventListener('click', (event) => {
      const wordEl = event.target.closest('.w');
      if (wordEl) openLookup(wordEl.textContent, sentences[Number(wordEl.closest('.sentence').dataset.i)].en, set, passage);
    });

    const renderSentence = (sentence, i) => {
      const highlighted = currentPassage(set, passage.id)?.highlighted.includes(i);
      const text = prefs.chunked && sentence.chunked ? sentence.chunked : sentence.en;
      const showKo = prefs.showAll || revealed.has(i);
      const showTip = (prefs.tips || openTips.has(i)) && sentence.grammar;
      const block = h('div', { class: `sentence${highlighted ? ' hl' : ''}`, dataset: { i: String(i) } },
        h('div', { class: 'sentence-head' },
          h('span', { class: 's-no', text: String(i + 1) }),
          h('div', { class: 'row tight' },
            speakButton(() => speak(sentence.en, getState().readingPrefs.rate), `${i + 1}번 문장 듣기`),
            h('button', {
              class: `icon-btn${highlighted ? ' on' : ''}`, text: '🖍', attrs: { type: 'button', 'aria-label': highlighted ? '형광펜 지우기' : '중요 문장 형광펜', 'aria-pressed': String(Boolean(highlighted)) },
              onClick: () => {
                updatePassage(set.id, passage.id, (p) => {
                  p.highlighted = p.highlighted.includes(i) ? p.highlighted.filter((x) => x !== i) : [...p.highlighted, i].sort((a, b) => a - b);
                });
                block.replaceWith(renderSentence(sentence, i));
              },
            }),
            sentence.grammar ? h('button', {
              class: `icon-btn${showTip ? ' on' : ''}`, text: '💡', attrs: { type: 'button', 'aria-label': '어법 팁', 'aria-expanded': String(Boolean(showTip)) },
              onClick: () => { if (openTips.has(i)) openTips.delete(i); else openTips.add(i); block.replaceWith(renderSentence(sentence, i)); },
            }) : null,
          ),
        ),
        h('p', { class: 's-en', attrs: { lang: 'en' } }, renderTokens(text)),
        sentence.ko ? (showKo
          ? h('p', { class: 's-ko', text: sentence.ko, onClick: () => { if (!prefs.showAll) { revealed.delete(i); block.replaceWith(renderSentence(sentence, i)); } } })
          : h('button', { class: 's-blind', attrs: { type: 'button' }, text: '해석 보기', onClick: () => { revealed.add(i); block.replaceWith(renderSentence(sentence, i)); } }))
          : null,
        showTip ? h('p', { class: 's-tip', text: `💡 ${sentence.grammar}` }) : null,
      );
      return block;
    };

    sentences.forEach((sentence, i) => list.append(renderSentence(sentence, i)));

    function toggleReadAll() {
      if (stopReadAll) { stopReadAll(); return; }
      playBtn.textContent = '■ 정지';
      const blocks = [...list.children];
      stopReadAll = () => { stopSpeaking(); finish(); };
      const finish = () => {
        blocks.forEach((b) => b.classList.remove('speaking'));
        playBtn.textContent = '▶ 전체 듣기';
        stopReadAll = null;
      };
      speakSequence(sentences.map((s) => s.en), {
        rate: getState().readingPrefs.rate,
        onIndex: (i) => {
          blocks.forEach((b) => b.classList.remove('speaking'));
          list.children[i]?.classList.add('speaking');
          list.children[i]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        },
        onDone: finish,
      });
    }

    setChildren(container, 
      analysisNotice(set, passage),
      h('div', { class: 'reading-toolbar' },
        toggle('전체 해석', prefs.showAll, (v) => setPref('showAll', v)),
        toggle('끊어 읽기', prefs.chunked && hasAnalysis, (v) => setPref('chunked', v)),
        toggle('어법 팁', prefs.tips && hasAnalysis, (v) => setPref('tips', v)),
        h('div', { class: 'row tight' }, playBtn, rateSelect),
      ),
      h('p', { class: 'muted small', text: '단어를 누르면 문맥 뜻을, 해석 칸을 누르면 그 문장 해석만 볼 수 있어요. 🖍로 중요 문장을 표시하면 암기 탭에서 연습할 수 있어요.' }),
      list,
      hasAnalysis ? h('button', {
        class: 'btn ghost', text: '해석 다시 만들기',
        onClick: async () => { if (await confirmDialog('해석·요약을 다시 만들까요?', { detail: '형광펜 표시는 지워져요.' })) runAnalysis(set, passage); },
      }) : null,
    );
  }

  function renderTokens(text) {
    return tokenize(text).map((token) => (token.isWord
      ? h('span', { class: 'w', text: token.text, attrs: { role: 'button', tabindex: '0' } })
      : renderPunctuation(token.text)));
  }

  function renderPunctuation(text) {
    if (!text.includes('/')) return text;
    return text.split('/').flatMap((part, i) => (i === 0 ? [part] : [h('span', { class: 'slash', text: '/' }), part]));
  }

  // ---------- 단어 사전 ----------

  function openLookup(word, sentence, set, passage) {
    const key = `${word.toLowerCase()}|${sentence}`;
    const body = h('div', { class: 'stack' });
    openSheet({ title: word, content: body });

    const show = (result) => {
      const words = getState().words;
      const lemma = result.lemma || word;
      const existing = words.find((w) => w.word.toLowerCase() === lemma.toLowerCase());
      const chips = (items) => h('div', { class: 'row wrap' }, items.map((item) => h('span', { class: 'chip small static', text: item })));
      setChildren(body, 
        h('div', { class: 'row' }, h('strong', { class: 'lookup-lemma', text: lemma }), speakButton(() => speak(lemma, getState().settings.speechRate)), result.pos ? h('span', { class: 'pos-badge', text: result.pos }) : null),
        h('p', { class: 'lookup-meaning', text: result.meaning || '(뜻 없음)' }),
        h('p', { class: 'muted small', text: sentence }),
        result.synonyms.length ? h('div', { class: 'field' }, h('span', { text: '유의어' }), chips(result.synonyms)) : null,
        result.antonyms.length ? h('div', { class: 'field' }, h('span', { text: '반의어' }), chips(result.antonyms)) : null,
        existing
          ? h('div', { class: 'row' }, starButton(existing.starred, () => toggleStar(existing.id)), h('span', { class: 'muted', text: `단어장 ${existing.no}번에 있어요` }))
          : h('button', {
            class: 'btn primary', text: '⭐ 별표 단어장에 추가',
            onClick: () => {
              const unit = findOrCreateUnit(`지문: ${set.name}`);
              const extras = [result.synonyms.length ? `유의어 ${result.synonyms.join(', ')}` : '', result.antonyms.length ? `반의어 ${result.antonyms.join(', ')}` : ''].filter(Boolean).join(' · ');
              addWords(unit.id, [{ word: lemma, meaning: result.meaning, pos: result.pos, derivatives: extras, example: sentence, starred: true }]);
              toast('⭐ 단어장에 넣었어요. 플래시카드에서 외울 수 있어요', { kind: 'success' });
              show(result);
            },
          }),
      );
    };

    const cached = getState().lookups[key];
    if (cached) { show(cached); return; }
    const load = async () => {
      setChildren(body, h('div', { class: 'row' }, h('div', { class: 'spinner small' }), h('span', { class: 'muted', text: '문맥에 맞는 뜻을 찾는 중…' })));
      try {
        const result = await lookupWord(word, sentence);
        cacheLookup(key, result);
        show(result);
      } catch (error) {
        setChildren(body, h('p', { class: 'bad-text', text: error?.userMessage ?? '뜻을 찾지 못했어요' }), h('button', { class: 'btn', text: '다시 시도', onClick: load }));
      }
    };
    load();
  }

  // ---------- 요약·구조도 ----------

  function drawSummary(container, set, passage) {
    const a = passage.analysis;
    if (!a) { setChildren(container, analysisNotice(set, passage) ?? emptyState('아직 분석 전이에요', '본문 탭에서 분석을 기다려 주세요.')); return; }
    const box = (title, text, cls) => h('div', { class: `flow-box ${cls}` }, h('strong', { text: title }), h('p', { text }));
    setChildren(container, 
      h('section', { class: 'panel stack' },
        h('h3', { text: '핵심 주제' }),
        h('p', { class: 'topic-ko', text: a.topic.ko }),
        h('p', { class: 'muted', attrs: { lang: 'en' }, text: a.topic.en }),
      ),
      h('section', { class: 'panel stack' },
        h('h3', { text: '3줄 요약' }),
        h('ol', { class: 'summary' }, a.summaryKo.map((line) => h('li', { text: line }))),
        h('ol', { class: 'summary en', attrs: { lang: 'en' } }, a.summaryEn.map((line) => h('li', { text: line }))),
      ),
      h('section', { class: 'panel stack' },
        h('h3', { text: '논리 구조도' }),
        h('div', { class: 'flow' },
          box('도입', a.structure.intro, 'intro'), h('span', { class: 'flow-arrow', text: '➔', attrs: { 'aria-hidden': 'true' } }),
          box('전개', a.structure.development, 'dev'), h('span', { class: 'flow-arrow', text: '➔', attrs: { 'aria-hidden': 'true' } }),
          box('결론', a.structure.conclusion, 'end'),
        ),
      ),
    );
  }

  // ---------- 퀴즈 ----------

  function drawQuiz(container, set, passage) {
    const quizzes = passage.quizzes;
    let viewIndex = quizzes.length - 1;

    const typeChips = (group) => h('div', { class: 'row wrap' }, QUIZ_TYPES.filter((t) => t.group === group).map((type) => {
      const chip = h('button', {
        class: `chip small${quizTypeChoice.has(type.id) ? ' on' : ''}`, text: type.label,
        attrs: { type: 'button', 'aria-pressed': String(quizTypeChoice.has(type.id)) },
        onClick: () => {
          if (quizTypeChoice.has(type.id)) quizTypeChoice.delete(type.id); else quizTypeChoice.add(type.id);
          chip.classList.toggle('on');
          chip.setAttribute('aria-pressed', String(quizTypeChoice.has(type.id)));
        },
      });
      return chip;
    }));

    const generator = h('details', { class: 'panel', open: quizzes.length === 0 },
      h('summary', { text: '문제 유형 고르기' }),
      h('div', { class: 'stack' },
        h('span', { class: 'muted small', text: '기본 내용 파악' }), typeChips('basic'),
        h('span', { class: 'muted small', text: '내신 변형' }), typeChips('variant'),
        h('div', { class: 'field' }, h('span', { text: '문제 수' }), segmented([1, 3, 5].map((n) => ({ value: n, label: `${n}문제` })), quizCount, (v) => { quizCount = v; drawQuiz(container, set, currentPassage(set, passage.id)); })),
      ),
    );

    const generate = async () => {
      if (quizTypeChoice.size === 0) { toast('문제 유형을 하나 이상 골라 주세요', { kind: 'error' }); return; }
      const progress = busy('새 문제를 만드는 중… (20~40초)');
      try {
        const avoid = passage.quizzes.flatMap((quiz) => quiz.questions.map((q) => `${q.type}: ${q.options[q.answer]}`));
        const { questions } = await generateQuiz(passage.text, [...quizTypeChoice], quizCount, avoid, { onModelChange: (m) => progress.update(`서버가 붐벼서 ${m}로 다시 시도하는 중…`) });
        updatePassage(set.id, passage.id, (p) => {
          p.quizzes.push({ id: uid('q'), createdAt: Date.now(), questions, answers: questions.map(() => null), graded: false });
          if (p.quizzes.length > 30) p.quizzes.shift();
        });
        drawQuiz(container, set, currentPassage(set, passage.id));
      } catch (error) {
        toast(error?.userMessage ?? '문제를 만들지 못했어요', { kind: 'error', duration: 5000 });
      } finally {
        progress.done();
      }
    };

    const quizView = h('div', { class: 'stack' });
    const renderQuiz = () => {
      const quiz = currentPassage(set, passage.id).quizzes[viewIndex];
      if (!quiz) { setChildren(quizView, emptyState('아직 만든 문제가 없어요', '유형을 고르고 "새 문제 만들기"를 눌러 보세요.')); return; }
      const score = quiz.graded ? quiz.questions.filter((q, i) => quiz.answers[i] === q.answer).length : null;
      setChildren(quizView, 
        quizzes.length > 1 ? h('div', { class: 'row between' },
          h('button', { class: 'btn small', text: '← 이전 세트', disabled: viewIndex === 0, onClick: () => { viewIndex -= 1; renderQuiz(); } }),
          h('span', { class: 'muted small', text: `${viewIndex + 1} / ${quizzes.length} 세트` }),
          h('button', { class: 'btn small', text: '다음 세트 →', disabled: viewIndex === quizzes.length - 1, onClick: () => { viewIndex += 1; renderQuiz(); } }),
        ) : null,
        score !== null ? h('p', { class: 'score-inline', text: `점수 ${score} / ${quiz.questions.length}` }) : null,
        quiz.questions.map((question, qi) => questionCard(question, qi, {
          chosen: quiz.answers[qi],
          graded: quiz.graded,
          onChoose: (oi) => { updatePassage(set.id, passage.id, (p) => { p.quizzes[viewIndex].answers[qi] = oi; }); renderQuiz(); },
        })),
        !quiz.graded ? h('button', {
          class: 'btn primary big full', text: '채점하기',
          onClick: async () => {
            const unanswered = quiz.answers.filter((a) => a === null).length;
            if (unanswered && !(await confirmDialog(`${unanswered}문제를 풀지 않았어요. 채점할까요?`, { confirmText: '채점하기' }))) return;
            updatePassage(set.id, passage.id, (p) => {
              const q = p.quizzes[viewIndex];
              q.graded = true;
              q.questions.forEach((question, i) => {
                if (q.answers[i] !== question.answer && !p.wrongNotes.some((n) => n.instruction === question.instruction && n.options[n.answer] === question.options[question.answer])) {
                  p.wrongNotes.push({ ...question, id: uid('wn'), addedAt: Date.now() });
                }
              });
            });
            const p = currentPassage(set, passage.id);
            const wrong = p.quizzes[viewIndex].questions.filter((q, i) => p.quizzes[viewIndex].answers[i] !== q.answer).length;
            toast(wrong ? `틀린 ${wrong}문제를 오답 노트에 넣었어요` : '🎉 모두 맞혔어요!', { kind: wrong ? 'info' : 'success' });
            drawSet(passageSetById(set.id));
          },
        }) : null,
      );
    };

    setChildren(container, 
      generator,
      h('button', { class: 'btn primary full', text: '✨ 새 문제 만들기', onClick: generate }),
      quizView,
    );
    renderQuiz();
  }

  function questionCard(question, index, { chosen, graded, onChoose, immediate = false }) {
    const showResult = graded || (immediate && chosen !== null);
    return h('article', { class: 'question' },
      h('div', { class: 'row tight' }, h('span', { class: 'q-no', text: `${index + 1}` }), h('span', { class: 'tag', text: question.type })),
      h('p', { class: 'q-instruction', text: question.instruction }),
      question.passage ? h('div', { class: 'q-passage', attrs: { lang: 'en' }, text: question.passage }) : null,
      h('div', { class: 'options' }, question.options.map((option, oi) => {
        let state = '';
        if (showResult && oi === question.answer) state = ' correct';
        else if (showResult && oi === chosen) state = ' incorrect';
        else if (oi === chosen) state = ' chosen';
        return h('button', {
          class: `option${state}`, disabled: showResult && !immediate ? true : (immediate && chosen !== null),
          attrs: { type: 'button', lang: 'en', 'aria-pressed': String(oi === chosen) },
          onClick: () => onChoose(oi),
        }, h('span', { class: 'option-mark', text: CIRCLED[oi] }), h('span', { text: option }));
      })),
      showResult ? h('div', { class: `explanation ${chosen === question.answer ? 'ok' : 'bad'}` },
        h('strong', { text: chosen === question.answer ? '정답이에요' : `정답 ${CIRCLED[question.answer]}` }),
        h('p', { text: question.explanation })) : null,
    );
  }

  // ---------- 오답 노트 ----------

  function drawWrong(container, set, passage) {
    const notes = passage.wrongNotes;
    if (notes.length === 0) {
      setChildren(container, emptyState('오답 노트가 비어 있어요', '퀴즈에서 틀린 문제가 여기에 모여요.'));
      return;
    }
    const chosen = new Map();
    const draw = () => {
      const current = currentPassage(set, passage.id).wrongNotes;
      setChildren(container, 
        h('p', { class: 'muted', text: `틀린 문제 ${current.length}개 · 다시 풀어 맞히면 노트에서 뺄 수 있어요.` }),
        current.map((note, i) => h('div', { class: 'stack' },
          questionCard(note, i, { chosen: chosen.get(note.id) ?? null, graded: false, immediate: true, onChoose: (oi) => { chosen.set(note.id, oi); draw(); } }),
          chosen.has(note.id) ? h('div', { class: 'row end' },
            h('button', { class: 'btn small', text: '다시 풀기', onClick: () => { chosen.delete(note.id); draw(); } }),
            chosen.get(note.id) === note.answer ? h('button', {
              class: 'btn small primary', text: '오답 노트에서 빼기',
              onClick: () => { updatePassage(set.id, passage.id, (p) => { p.wrongNotes = p.wrongNotes.filter((n) => n.id !== note.id); }); chosen.delete(note.id); drawSet(passageSetById(set.id)); },
            }) : null,
          ) : null,
        )),
      );
    };
    draw();
  }

  // ---------- 암기 (형광펜 문장) ----------

  function drawMemorize(container, set, passage) {
    const sentences = sentencesOf(passage);
    const picked = passage.highlighted.filter((i) => sentences[i]);
    if (picked.length === 0) {
      setChildren(container, emptyState('형광펜 문장이 없어요', '본문 탭에서 서술형에 나올 만한 문장 옆 🖍 버튼을 눌러 주세요.',
        h('button', { class: 'btn', text: '본문으로', onClick: () => { setNav({ tab: 'text' }); draw(); } })));
      return;
    }
    const cards = h('div', { class: 'stack' });
    setChildren(container, 
      segmented([{ value: 'blank', label: '빈칸 채우기' }, { value: 'order', label: '단어 배열' }], memorizeMode, (v) => { memorizeMode = v; drawMemorize(container, set, passage); }, { label: '암기 방식' }),
      cards,
    );
    for (const i of picked) cards.append(memorizeMode === 'blank' ? blankCard(sentences[i], i) : orderCard(sentences[i], i));
  }

  function blankCard(sentence, index) {
    const card = h('article', { class: 'question' });
    const build = () => {
      const tokens = makeBlankExercise(sentence.en);
      const inputs = [];
      const line = h('p', { class: 's-en blank-line', attrs: { lang: 'en' } }, tokens.map((token) => {
        if (!token.blank) return token.text;
        const input = h('input', { class: 'blank-input', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': '빈칸' } });
        input.style.width = `${Math.max(token.text.length, 3) + 1}ch`;
        inputs.push({ input, answer: token.text });
        return input;
      }));
      const result = h('p', { class: 'muted small', attrs: { 'aria-live': 'polite' } });
      setChildren(card, 
        h('div', { class: 'row between' }, h('span', { class: 'q-no', text: `${index + 1}` }), speakButton(() => speak(sentence.en, getState().readingPrefs.rate))),
        line,
        sentence.ko ? h('p', { class: 's-ko', text: sentence.ko }) : null,
        result,
        h('div', { class: 'row end' },
          h('button', { class: 'btn small', text: '새 빈칸', onClick: build }),
          h('button', { class: 'btn small', text: '정답 보기', onClick: () => inputs.forEach(({ input, answer }) => { input.value = answer; input.classList.remove('bad'); input.classList.add('shown'); }) }),
          h('button', {
            class: 'btn small primary', text: '확인',
            onClick: () => {
              let ok = 0;
              for (const { input, answer } of inputs) {
                const right = normalizeAnswer(input.value) === normalizeAnswer(answer);
                input.classList.toggle('ok', right);
                input.classList.toggle('bad', !right);
                if (right) ok += 1;
              }
              result.textContent = ok === inputs.length ? '🎉 모두 맞혔어요!' : `${inputs.length}개 중 ${ok}개 맞혔어요`;
            },
          }),
        ),
      );
    };
    build();
    return card;
  }

  function orderCard(sentence, index) {
    const card = h('article', { class: 'question' });
    const build = () => {
      const exercise = makeOrderExercise(sentence.en);
      const chosen = [];
      const answerArea = h('div', { class: 'order-answer', attrs: { 'aria-label': '내가 만든 문장' } });
      const pool = h('div', { class: 'order-pool' });
      const result = h('p', { class: 'muted small', attrs: { 'aria-live': 'polite' } });
      const render = () => {
        setChildren(answerArea, ...chosen.map((piece, i) => h('button', { class: 'chip', text: piece.text, attrs: { type: 'button', lang: 'en' }, onClick: () => { chosen.splice(i, 1); render(); } })));
        setChildren(pool, ...exercise.pieces.filter((piece) => !chosen.includes(piece)).map((piece) => h('button', { class: 'chip', text: piece.text, attrs: { type: 'button', lang: 'en' }, onClick: () => { chosen.push(piece); render(); } })));
        if (chosen.length === 0) answerArea.append(h('span', { class: 'muted small', text: '아래 단어를 순서대로 누르세요' }));
      };
      setChildren(card, 
        h('div', { class: 'row between' }, h('span', { class: 'q-no', text: `${index + 1}` }), speakButton(() => speak(sentence.en, getState().readingPrefs.rate))),
        sentence.ko ? h('p', { class: 's-ko', text: sentence.ko }) : null,
        answerArea, pool, result,
        h('div', { class: 'row end' },
          h('button', { class: 'btn small', text: '다시', onClick: build }),
          h('button', {
            class: 'btn small primary', text: '확인',
            onClick: () => {
              const ok = isOrderCorrect(exercise.answer, chosen.map((piece) => piece.text));
              result.textContent = ok ? '🎉 정답이에요!' : `아직 달라요. 정답: ${sentence.en}`;
              answerArea.classList.toggle('ok', ok);
              answerArea.classList.toggle('bad', !ok);
            },
          }),
        ),
      );
      render();
    };
    build();
    return card;
  }

  // ---------- 세트 관리 ----------

  function renameSet(set) {
    const input = h('input', { class: 'input', value: set.name });
    openSheet({
      title: '이름 바꾸기',
      content: (close) => h('div', { class: 'stack' }, input, h('button', {
        class: 'btn primary', text: '저장',
        onClick: () => { mutate((s) => { const target = s.passageSets.find((x) => x.id === set.id); if (target && input.value.trim()) target.name = input.value.trim(); }); close(); draw(); },
      })),
    });
  }

  async function removeSet(set) {
    if (!(await confirmDialog(`'${set.name}'을(를) 삭제할까요?`, { confirmText: '삭제', danger: true, detail: '해석, 퀴즈, 오답 노트가 함께 지워져요. 단어장에 넣은 단어는 남아요.' }))) return;
    deletePassageSet(set.id);
    draw();
  }

  // ---------- 학습지 인쇄 ----------

  function openPrint(set, passage) {
    const options = { translation: true, words: true, quiz: true, answers: true };
    openSheet({
      title: '학습지 인쇄',
      content: (close) => h('div', { class: 'stack' },
        h('p', { class: 'muted', text: '인쇄 창에서 "PDF로 저장"을 고르면 파일로 저장할 수 있어요.' }),
        toggle('한 줄 해석본', options.translation, (v) => { options.translation = v; }),
        toggle('단어 정리', options.words, (v) => { options.words = v; }),
        toggle('퀴즈', options.quiz, (v) => { options.quiz = v; }),
        toggle('정답·해설 (맨 뒤)', options.answers, (v) => { options.answers = v; }),
        h('button', { class: 'btn primary big', text: '🖨 인쇄 / PDF 저장', onClick: () => { close(); printSheet(set, currentPassage(set, passage.id), options); } }),
      ),
    });
  }

  function printSheet(set, passage, options) {
    const target = document.getElementById('print-root');
    const sentences = sentencesOf(passage);
    const sentenceSet = new Set(sentences.map((s) => s.en));
    const lookups = Object.entries(getState().lookups)
      .filter(([key]) => sentenceSet.has(key.slice(key.indexOf('|') + 1)))
      .map(([, value]) => value);
    const unitWords = getState().words.filter((w) => w.example && sentenceSet.has(w.example));
    const vocab = new Map();
    for (const w of unitWords) vocab.set(w.word.toLowerCase(), { word: w.word, pos: w.pos, meaning: w.meaning });
    for (const l of lookups) if (!vocab.has(l.lemma.toLowerCase())) vocab.set(l.lemma.toLowerCase(), { word: l.lemma, pos: l.pos, meaning: l.meaning });
    const questions = passage.quizzes.flatMap((quiz) => quiz.questions);

    setChildren(target, 
      h('header', { class: 'print-head' }, h('h1', { text: `${set.name} — ${passage.label}${passage.title ? ` · ${passage.title}` : ''}` }), h('p', { text: '이름: ____________   날짜: ____________' })),
      options.translation ? h('section', {}, h('h2', { text: '한 줄 해석' }), h('ol', { class: 'print-lines' }, sentences.map((s) => h('li', {}, h('p', { class: 'en', text: s.en }), s.ko ? h('p', { class: 'ko', text: s.ko }) : null)))) : null,
      options.words && vocab.size ? h('section', {}, h('h2', { text: '단어 정리' }), h('table', { class: 'print-vocab' },
        h('thead', {}, h('tr', {}, h('th', { text: '단어' }), h('th', { text: '품사' }), h('th', { text: '뜻' }))),
        h('tbody', {}, [...vocab.values()].map((v) => h('tr', {}, h('td', { text: v.word }), h('td', { text: v.pos }), h('td', { text: v.meaning })))))) : null,
      options.quiz && questions.length ? h('section', {}, h('h2', { text: '문제' }), questions.map((q, i) => h('div', { class: 'print-q' },
        h('p', { class: 'q', text: `${i + 1}. ${q.instruction}` }),
        q.passage ? h('p', { class: 'q-passage', text: q.passage }) : null,
        h('ol', { class: 'print-options' }, q.options.map((o, oi) => h('li', { text: `${CIRCLED[oi]} ${o}` })))))) : null,
      options.quiz && options.answers && questions.length ? h('section', { class: 'print-answers' }, h('h2', { text: '정답·해설' }), questions.map((q, i) => h('p', { text: `${i + 1}. ${CIRCLED[q.answer]}  ${q.explanation}` }))) : null,
    );
    const cleanup = () => { setChildren(target); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => window.print(), 50);
  }

  draw();
  return () => { stopSpeaking(); };
}
