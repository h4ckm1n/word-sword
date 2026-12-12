# Word Sword 웹

사진으로 만드는 영어 단어장(서바이벌 플래시카드·단어 시험)과 지문 해석 웹앱입니다.
빌드 도구 없이 HTML·CSS·JavaScript 모듈만으로 동작하며, GitHub Pages 같은 정적 호스팅에 그대로 올리면 됩니다.

## 기능

- **서바이벌 플래시카드**: 영어➔뜻 / 뜻➔영어, 외움·못 외움 회차 로테이션, 되돌리기, 랜덤·번호순, 자동 발음
- **사진으로 단어장 만들기**: 단어장 사진은 목록 그대로, 지문 사진은 형광펜과 상관없이 본문 단어를 모두 뽑아 단어장에 없는 새 단어만 학습 대상으로. 아는 단어는 빼 두면 다음 사진에서도 자동 제외(단어장 ▸ 아는 단어에서 되살리기)
- **별표(⭐)**: 사진에서 형광펜 칠한 단어는 별표가 기본으로 켜짐, 어디서든 별표 편집, 별표만 학습
- **단어 시험**: 랜덤 매칭(즉시 판별 / 일괄 채점, 색·연결선), 4지선다(전체 단어장), 결과에서 골라 별표 추가
- **범위 필터·단어장**: 단원·번호 구간·별표만, 검색, 뜻 가리기, 외움 여부
- **지문 해석**: 사진 인식 → 지문 탭, 문장별·전체 해석, 끊어 읽기, 어법 팁, 단어 클릭 사전(문맥 뜻·유의어·반의어), 3줄 요약·구조도, 내신형 퀴즈(기본·변형 유형), 오답 노트, 형광펜 문장 암기(빈칸·배열), 듣기(배속), 학습지 인쇄
- **스와이프**(카드 화면): 왼쪽으로 밀면 다음 단어, 오른쪽은 이전 단어 (외움 기록과 별개). 보고 있는 카드에 외움·못 외움을 누르면 그 카드에 기록
- **단축키**(카드 화면): Space 뒤집기, ←/X 못 외움, →/O 외움, ,/. 이전·다음 단어, S 별표, R 발음, Z 되돌리기

## 데이터와 보안

- 모든 학습 데이터는 **이 기기 브라우저의 IndexedDB**에 자동 저장됩니다. 서버는 없습니다.
- Gemini API 키는 학습 데이터와 따로 저장하고, **백업 파일에 넣지 않습니다.** 요청 시 URL이 아닌 `x-goog-api-key` 헤더로만 보냅니다.
- `index.html`의 Content-Security-Policy가 이 사이트 파일 외의 스크립트 실행과 Gemini 외 서버 연결을 막습니다. 외부 CDN·라이브러리를 쓰지 않습니다.
- 사진·지문은 Gemini(Google) 서버로 전송됩니다. 무료 등급에서는 Google 서비스 개선에 쓰일 수 있습니다.
- iPhone에서는 Safari "공유 → 홈 화면에 추가"로 설치해 쓰세요. 홈 화면 웹앱은 Safari의 7일 미사용 데이터 정리 대상에서 빠집니다.

## Gemini

- 모델: `gemini-3.6-flash`(기본), `gemini-3.8-flash`, `gemini-3.5-flash-lite` — 2026-11 Google 모델 목록 기준 정식 모델
- 500/502/503/504는 1초·3초 뒤 다시 보내고, 그래도 실패하면 다음 모델로 넘어갑니다(설정에서 끌 수 있음).
- 모델이 폐기되면 `js/core/gemini-core.js`의 `MODELS`를 고칩니다.

## 구조

```
index.html, manifest.webmanifest, sw.js, css/app.css, icons/
js/
  main.js            해시 라우팅, 시작
  store.js           상태·IndexedDB 저장, API 키
  ui.js              DOM 도우미(h, setChildren), 시트, 토스트
  gemini.js          Gemini 호출(재시도·모델 전환)과 기능별 프롬프트
  media.js           사진 줄이기, 발음(TTS)
  core/              화면과 무관한 순수 로직 (Node로 테스트)
    rotation.js      서바이벌 로테이션
    filter.js        범위 필터
    quiz.js          매칭·4지선다
    text.js          문장·토큰·빈칸·배열
    gemini-core.js   스키마, 응답 해석, 오류 분류
    backup.js        백업
    vocab.js         뽑은 단어 분류(새 단어·이미 있음·아는 단어)
  views/             화면 (cards, test, words, reading, settings, filterbar)
tests/
  core.test.mjs      순수 로직 단위 테스트
  e2e.mjs            Chrome 헤드리스 전체 흐름 테스트 (Gemini는 가짜 응답)
```

## 개발

```bash
npm install                      # playwright-core (브라우저는 설치된 Chrome 사용)
npm test                         # 단위 테스트
node tests/e2e.mjs               # 전체 흐름 (라이트), --dark, --shots <폴더>
python3 -m http.server 8000      # 로컬 실행: http://localhost:8000
```

- 사용자·AI가 만든 글자는 항상 `textContent`로 넣습니다(`h()`의 `text`, 자식 문자열). `innerHTML`을 쓰지 않습니다.
- 자식을 바꿀 때는 `el.replaceChildren` 대신 `setChildren(el, ...)`을 씁니다(null 건너뛰기·배열 펼치기).
- 파일을 추가하면 `sw.js`의 `SHELL` 목록에 넣고, 배포할 때마다 `CACHE` 버전을 올립니다.
