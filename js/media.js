// 사진 줄이기와 발음(TTS).

/** 사진 파일을 긴 변 maxEdge 이하 JPEG(base64, 머리말 없이)로 만듭니다. 회전 정보(EXIF)를 반영합니다. */
export async function fileToJpegBase64(file, maxEdge = 1600, quality = 0.82) {
  const source = await decodeImage(file);
  const width = source.width;
  const height = source.height;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

async function decodeImage(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch { /* 아래 방법으로 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- TTS ----------

let voice = null;
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

// iOS: 목록에 있어도 내려받지 않은 고음질(enhanced/premium) 음성이나 특수 음성을 고르면
// 소리 없이 끝나므로, 기본 탑재 음성만 고르고 없으면 voice를 지정하지 않습니다(lang만).
function pickVoice() {
  if (!synth) return;
  const voices = synth.getVoices().filter((v) => /^en[-_]US/i.test(v.lang) && !/enhanced|premium/i.test(v.name));
  voice = voices.find((v) => /^(Samantha|Google US English)$/i.test(v.name))
    ?? voices.find((v) => v.default)
    ?? null;
}

if (synth) {
  pickVoice();
  synth.addEventListener?.('voiceschanged', pickVoice);
}

export function canSpeak() {
  return Boolean(synth);
}

// iOS Safari는 기본적으로 무음 스위치를 켜면 음성 합성도 꺼집니다.
// 'playback'으로 바꾸면 무음 모드에서도 발음이 나옵니다(Safari 16.4+).
function preferPlaybackAudio() {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback';
  } catch { /* 지원하지 않는 브라우저 */ }
}

// Safari는 재생이 끝나기 전에 utterance가 GC되면 소리가 끊기므로 참조를 잡아 둡니다.
let current = null;

function utterance(text, rate) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  if (voice) u.voice = voice;
  u.rate = rate;
  current = u;
  return u;
}

/** 이전 재생을 멈추고 run()을 실행합니다. Safari는 cancel 직후 바로 speak하면 무시될 때가 있어 잠깐 기다립니다. */
function restart(run) {
  preferPlaybackAudio();
  if (synth.paused) synth.resume();
  if (synth.speaking || synth.pending) {
    synth.cancel();
    setTimeout(run, 80);
  } else {
    run();
  }
}

let sequenceToken = 0;

/** 재생 중인 것을 멈추고 새로 읽습니다. */
export function speak(text, rate = 0.9) {
  if (!synth || !text) return;
  sequenceToken += 1;
  const token = sequenceToken;
  restart(() => { if (token === sequenceToken) synth.speak(utterance(text, rate)); });
}

export function stopSpeaking() {
  sequenceToken += 1;
  synth?.cancel();
}

/** 여러 문장을 차례로 읽습니다. onIndex(i)는 읽기 시작할 때, onDone()은 끝나거나 멈췄을 때. */
export function speakSequence(texts, { rate = 0.9, onIndex, onDone } = {}) {
  if (!synth) { onDone?.(); return; }
  sequenceToken += 1;
  const token = sequenceToken;
  let index = 0;
  const next = () => {
    if (token !== sequenceToken || index >= texts.length) { onDone?.(); return; }
    onIndex?.(index);
    const u = utterance(texts[index], rate);
    u.onend = () => { index += 1; next(); };
    u.onerror = () => { if (token === sequenceToken) { index += 1; next(); } else onDone?.(); };
    synth.speak(u);
  };
  restart(next);
}
