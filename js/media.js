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

function pickVoice() {
  if (!synth) return;
  const voices = synth.getVoices().filter((v) => /^en[-_]US/i.test(v.lang));
  voice = voices.find((v) => /enhanced|premium/i.test(v.name))
    ?? voices.find((v) => /Samantha|Ava|Allison|Google US English/i.test(v.name))
    ?? voices.find((v) => v.localService)
    ?? voices[0]
    ?? null;
}

if (synth) {
  pickVoice();
  synth.addEventListener?.('voiceschanged', pickVoice);
}

export function canSpeak() {
  return Boolean(synth);
}

function utterance(text, rate) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  if (voice) u.voice = voice;
  u.rate = rate;
  return u;
}

let sequenceToken = 0;

/** 재생 중인 것을 멈추고 새로 읽습니다. */
export function speak(text, rate = 0.9) {
  if (!synth || !text) return;
  sequenceToken += 1;
  synth.cancel();
  synth.speak(utterance(text, rate));
}

export function stopSpeaking() {
  sequenceToken += 1;
  synth?.cancel();
}

/** 여러 문장을 차례로 읽습니다. onIndex(i)는 읽기 시작할 때, onDone()은 끝나거나 멈췄을 때. */
export function speakSequence(texts, { rate = 0.9, onIndex, onDone } = {}) {
  if (!synth) { onDone?.(); return; }
  synth.cancel();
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
  next();
}
