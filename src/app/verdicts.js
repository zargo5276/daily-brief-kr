// 넣은 값이 마지막으로 통했는지 적어 둔다. 거절된 키를 "켜짐"이라고 하지 않기 위해서다.
// 값은 적지 않고 지문만 적는다. 지문이 다르면 값이 바뀐 것이므로 전의 결과를 쓰지 않는다.
//
//   ok        통했다
//   rejected  상대가 이 값을 받아들이지 않았다. 값을 바꿔야 한다
//   unknown   인터넷이 끊겼거나 서버에 문제가 있어 알 수 없다. 값이 틀렸다는 뜻이 아니다
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { getPaths } from '../core/paths.js';
import { openStore } from '../core/store.js';

const store = () => openStore('checks', {});
const printOf = (key, value) => createHash('sha256').update(`${key}\n${value}`).digest('hex').slice(0, 32);

export const modifiedAt = (file) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

function recordOf(key, value) {
  const record = store().get()[key];
  return value && record?.print === printOf(key, value) ? record : null;
}

export function recordCheck(key, value, { result, text = '', fix = '' }) {
  if (!value) return;
  // 확인하지 못했다고 해서 전에 안 것이 바뀌지는 않는다.
  if (result === 'unknown' && recordOf(key, value)) return;
  store().set({ ...store().get(), [key]: { print: printOf(key, value), result, text, fix, at: Date.now() } });
}

export function forgetCheck(key) {
  const { [key]: gone, ...rest } = store().get();
  if (gone) store().set(rest);
}

const GOV = '정부 지원금 자료(보조금24)';
export const benefitIssue = (latest) => (Array.isArray(latest?.issues) ? latest.issues : []).find(({ name }) => name === GOV || name === '지원금') ?? null;
export const isKeyRejected = (issue) => /\((?:401|403)\)/.test(issue?.reason ?? '');

export const KEY_REFUSED = {
  text: '공공데이터포털이 이 키를 받아들이지 않았습니다.',
  fix: '"일반 인증키(Decoding)"를 처음부터 끝까지 다시 복사해 넣어 주세요. 오늘 받은 키라면 쓸 수 있게 되기까지 시간이 걸리니, 조금 뒤에 "연결 확인"을 눌러 주세요.',
};

// 마지막으로 만들 때 이 키가 통했는지. 예약된 실행처럼 이 화면 밖에서 만든 것도 알 수 있다.
function verdictOfRun(latest) {
  if (latest?.benefits?.status === 'ok') return { result: 'ok' };
  return latest?.benefits?.status === 'failed' && isKeyRejected(benefitIssue(latest)) ? { result: 'rejected', ...KEY_REFUSED } : null;
}

export function readVerdict(key, settings, latest) {
  const value = settings[key];
  if (!value) return null;
  const record = recordOf(key, value);
  const run = key === 'DATA_GO_KR_KEY' ? verdictOfRun(latest) : null;
  // 지금 값을 넣은 뒤에 만든 것이어야 이 값에 대한 결과다.
  const since = record?.at ?? modifiedAt(getPaths().envFile);
  return run && modifiedAt(openStore('latest', {}).file) > since ? run : record;
}

// 이 화면에서 만든 뒤에 적어 둔다. 나중에 .env의 다른 줄을 고쳐도 결과가 남는다.
export function recordRun({ settings, latest, usedAi }) {
  const run = verdictOfRun(latest);
  if (run) recordCheck('DATA_GO_KR_KEY', settings.DATA_GO_KR_KEY, run);
  if (!usedAi) return;
  const blocked = latest?.issues?.find(({ name, reason }) => name === 'AI' && /설치되어|찾지 못|로그인/.test(reason));
  if (blocked) recordCheck('AI', settings.AI, { result: 'rejected', text: blocked.reason, fix: blocked.fix });
  else if (recordOf('AI', settings.AI)?.result === 'rejected') forgetCheck('AI');
}
