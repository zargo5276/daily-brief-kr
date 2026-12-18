// 이 컴퓨터에서 키, 조건, 기록, 만든 페이지를 지운다. 여럿이 쓰는 컴퓨터에서 쓰고 난 뒤에 실행한다.
//
//   node src/cli.js clean             지울 것을 보여 주고 확인받은 뒤 지운다
//   node src/cli.js clean --dry-run   지울 것만 보인다
//   node src/cli.js clean --yes       묻지 않고 지운다
//
// 프로그램과 견본(.env.example, profile.example.json)은 남긴다.
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { acquireLock } from '../src/core/lock.js';
import { log as defaultLog } from '../src/core/log.js';
import { ROOT, getPaths } from '../src/core/paths.js';
import { ToolError, askInTerminal, finish } from './lib/common.js';
import { scheduleState } from './schedule.js';

const ABOUT = {
  envFile: '키와 채널 주소',
  profileFile: '내 조건(나이, 지역, 소득)',
  dataDir: '기록, 판정 결과, 카카오톡 토큰',
  outDir: '만든 페이지',
  outboxDir: '글로 남긴 알림',
};
// 쓰다가 꺼져 남은 임시 파일과 직접 떠 둔 사본에도 키와 조건이 들어 있다.
const LEFTOVER = /^\.?(?:\.env|profile\.json)(?:\..+\.tmp|\.(?:bak|old|backup)|~)$/;

function look(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function countFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((count, item) => count + (item.isDirectory() ? countFiles(join(dir, item.name)) : 1), 0);
}

export function listTargets(paths) {
  const targets = [];
  for (const [key, about] of Object.entries(ABOUT)) {
    const info = look(paths[key]);
    if (!info) continue;
    const folder = info.isDirectory();
    targets.push({ path: paths[key], name: basename(paths[key]) + (folder ? '/' : ''), about: folder ? `${about}, 파일 ${countFiles(paths[key])}개` : about });
  }
  if (look(paths.home)) {
    for (const name of readdirSync(paths.home)) if (LEFTOVER.test(name)) targets.push({ path: join(paths.home, name), name, about: '키나 조건의 사본' });
  }
  return targets;
}

// 예약을 남기고 키만 지우면 시간마다 실패하는 작업이 남는다.
async function findSchedule({ paths, state, log }) {
  if (!state && paths.home !== ROOT) return null; // 다른 자리(BRIEF_HOME)의 자료를 지울 때는 예약을 건드리지 않는다.
  try {
    const found = await (state ?? scheduleState)();
    return found.on && found.here ? found : null;
  } catch {
    log.warn('매일 실행을 예약했는지 확인하지 못했습니다. 예약했다면 node src/cli.js schedule off 를 따로 실행해 주세요.');
    return null;
  }
}

function removeAll(targets) {
  const left = [];
  for (const { path, name } of targets) {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // 지워졌는지는 아래에서 본다.
    }
    if (look(path)) left.push(name);
  }
  return left;
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const ask = deps.ask ?? askInTerminal;
  const env = deps.env ?? process.env;
  return finish(async () => {
    let options;
    try {
      options = parseArgs({ args, options: { 'dry-run': { type: 'boolean', default: false }, yes: { type: 'boolean', default: false } } }).values;
    } catch {
      throw new ToolError('모르는 옵션입니다.', '사용법: node src/cli.js clean [--dry-run] [--yes]', 2);
    }
    const paths = getPaths(env);
    const targets = listTargets(paths);
    const schedule = await findSchedule({ paths, state: deps.schedule, log });

    if (!targets.length && !schedule) log.ok('지울 것이 없습니다.');
    else {
      log.info(`지울 것 (${paths.home})`);
      for (const { name, about } of targets) log.info(`  ${name.padEnd(14)} ${about}`);
      if (schedule) log.info(`  매일 실행 예약  ${schedule.place}`);
      log.info('휴지통으로 가지 않고 바로 지워집니다. 되돌릴 수 없습니다.');
      if (env.STATE_KEY?.trim()) log.warn('.env에 보관함 암호(STATE_KEY)가 있습니다. 다른 곳에 적어 두지 않고 지우면 GitHub에 잠가 둔 기록을 다른 컴퓨터에서 풀 수 없습니다.');
      if (options['dry-run']) return 0;

      if (!options.yes) {
        const answer = await ask('지우려면 yes를 적고 Enter를 누르세요: ');
        if (answer === null) throw new ToolError('물어볼 수 없는 곳이라 지우지 않았습니다.', '확인 없이 지우려면 --yes를 붙여 주세요.', 2);
        if (answer.toLowerCase() !== 'yes') {
          log.info('지우지 않았습니다.');
          return 0;
        }
      }
      const unlock = look(paths.dataDir) ? acquireLock(join(paths.dataDir, 'run.lock')) : () => {};
      if (!unlock) throw new ToolError('지금 소식을 만드는 중이라 지우지 않았습니다.', '끝난 뒤 다시 해 주세요.');
      let left;
      try {
        if (schedule) await schedule.remove();
        left = removeAll(targets);
      } finally {
        unlock();
      }
      if (left.length) throw new ToolError(`지우지 못한 것이 있습니다: ${left.join(', ')}`, '그 파일을 연 프로그램을 닫고 다시 실행해 주세요.');
      log.ok(`${targets.length + (schedule ? 1 : 0)}가지를 지웠습니다.`);
    }
    if (!options['dry-run']) log.info('이 프로그램이 지우지 않는 것: 브라우저에 남은 로그인, 내려받은 키 파일, Claude Code 로그인(claude를 켜고 /logout), GitHub 로그인(gh auth logout).');
    return 0;
  }, log);
}
