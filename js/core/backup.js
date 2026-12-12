// 백업 파일 만들기/검사. API 키는 절대 넣지 않습니다.

export const BACKUP_FORMAT = 'wordsword-backup';
export const BACKUP_VERSION = 1;

const DATA_KEYS = ['units', 'words', 'nextNo', 'passageSets', 'cardSessions', 'cardPrefs', 'filter', 'lookups', 'testPrefs', 'knownWords'];

export function buildBackup(state, now = new Date()) {
  const data = {};
  for (const key of DATA_KEYS) data[key] = state[key];
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

/** 올바른 백업이면 데이터 부분을, 아니면 오류 문구를 돌려줍니다. */
export function readBackup(json) {
  if (!json || json.format !== BACKUP_FORMAT || typeof json.data !== 'object' || json.data === null) {
    return { error: 'Word Sword 백업 파일이 아니에요.' };
  }
  if (json.version > BACKUP_VERSION) return { error: '더 새 버전 앱에서 만든 백업이에요. 앱을 새로고침해 주세요.' };
  const { data } = json;
  if (!Array.isArray(data.words) || !Array.isArray(data.units)) return { error: '백업 파일이 손상되었어요.' };
  const clean = {};
  for (const key of DATA_KEYS) if (data[key] !== undefined) clean[key] = data[key];
  if ('apiKey' in clean) delete clean.apiKey;
  return { data: clean };
}
