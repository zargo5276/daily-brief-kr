// 창을 켜 두면 아침마다 소식을 만든다. 예약 작업을 만들 수 없는 컴퓨터에서 쓴다.
//
// 1분마다 지금 할 때인지만 보고, 할 때면 하루 실행을 따로 띄운다. 따로 띄우므로 한 번 크게 실패해도 창은 살아 있고,
// 그사이 고친 .env와 조건 파일도 다음 실행에 바로 쓰인다.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { existsSync } from 'node:fs';
import { readSettings } from './core/env.js';
import { readText } from './core/files.js';
import { log as defaultLog } from './core/log.js';
import { ROOT, getPaths } from './core/paths.js';
import { safeReason } from './core/redact.js';
import { now as koreaTime } from './core/time.js';
import { checkDue } from './run.js';

const MINUTE = 60_000;
export const RETRY_MINUTES = [5, 15, 60, 60];
export const MAX_TRIES = 5;

// 다음에 무엇을 할지 정한다. state: {date, tries, nextAt}
export function decide(state, { date, at, due }) {
  const today = state.date === date ? state : { date, tries: 0, nextAt: 0 };
  if (!due || today.tries >= MAX_TRIES || at < today.nextAt) return { run: false, state: today };
  return { run: true, state: today };
}

export function afterTry(state, { at }) {
  const tries = state.tries + 1;
  const minutes = RETRY_MINUTES[tries - 1] ?? RETRY_MINUTES.at(-1);
  return { ...state, tries, nextAt: at + minutes * MINUTE };
}

const runChild = () => new Promise((resolve) => {
  const child = spawn(process.execPath, [join(ROOT, 'src', 'cli.js'), 'run'], { stdio: 'inherit', windowsHide: true });
  child.on('error', () => resolve(1));
  child.on('close', (code) => resolve(code ?? 1));
});

// 창을 켠 뒤에 고친 .env도 읽는다. 창을 켤 때부터 있던 환경 변수가 앞선다.
function currentSettings(baseEnv) {
  const { envFile } = getPaths(baseEnv);
  const file = existsSync(envFile) ? parseEnv(readText(envFile)) : {};
  return readSettings({ ...file, ...baseEnv });
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const runOnce = deps.runOnce ?? runChild;
  const clock = deps.clock ?? Date.now;
  const keepGoing = deps.keepGoing ?? (() => true);
  const isDue = deps.isDue ?? (async (now) => {
    const { channelsDue } = await import('./notify/index.js');
    return checkDue({ now, settings: currentSettings(deps.env ?? process.env), channelsDue }).due;
  });

  log.info('아침 7시가 지나면 하루에 한 번 소식을 만들어 보냅니다. 이 창을 닫거나 Ctrl+C를 누르면 멈춥니다.');
  let state = { date: '', tries: 0, nextAt: 0 };
  let complaint = '';
  while (keepGoing()) {
    try {
      const now = (deps.now ?? koreaTime)();
      const at = clock();
      const decision = decide(state, { date: now.date, at, due: await isDue(now) });
      state = decision.state;
      if (decision.run) {
        await runOnce();
        state = afterTry(state, { at: clock() });
        if (!(await isDue(now))) log.info('오늘 할 일을 마쳤습니다. 내일 아침까지 기다립니다.');
        else if (state.tries >= MAX_TRIES) log.warn(`오늘 ${MAX_TRIES}번 해 보았지만 끝내지 못했습니다. 내일 다시 합니다. node src/cli.js doctor로 점검해 주세요.`);
        else log.info(`끝내지 못한 것이 있어 ${RETRY_MINUTES[state.tries - 1]}분 뒤에 다시 합니다.`);
      }
      complaint = '';
    } catch (error) {
      const reason = safeReason(error);
      if (reason !== complaint) log.warn(`지금 할 때인지 확인하지 못했습니다: ${reason}`);
      complaint = reason; // 같은 말을 1분마다 되풀이하지 않는다.
    }
    await sleep(MINUTE);
  }
  return 0;
}
