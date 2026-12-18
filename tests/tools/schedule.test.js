// 예약 명령을 모두 가짜로 바꿔 시험한다. 실제 예약은 만들거나 지우지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cronLine, editCrontab, launchdPlist, main, scheduleState, steadyNode, windowsTask } from '../../tools/schedule.js';
import { now } from '../../src/core/time.js';
import { captureLog, tempDir } from '../core/helpers.js';

const at = now('2026-12-17T09:00+09:00');
const reply = (code, stdout = '', stderr = '') => ({ code, stdout, stderr, notFound: false });

// 예약 프로그램을 흉내 낸다. state.saved가 등록된 내용이다.
function fakeRun(state) {
  return async (file, args, { input = '' } = {}) => {
    state.calls.push([file.split(/[\\/]/).pop(), ...args].join(' '));
    if (file.endsWith('schtasks.exe')) {
      if (args[0] === '/Create') state.saved = readFileSync(args[args.indexOf('/XML') + 1], 'utf16le');
      if (args[0] === '/Delete') state.saved = null;
      return state.saved || args[0] === '/Delete' ? reply(0, state.saved ?? '') : reply(1, '', 'not found');
    }
    if (file === 'crontab') {
      if (args[0] === '-l') return state.broken ? reply(1, '', 'permission denied') : state.saved === null ? reply(1, '', 'no crontab for me') : reply(0, state.saved);
      state.saved = args[0] === '-r' ? null : input;
    }
    if (file === 'launchctl' && args[0] === 'bootstrap') state.loaded = true;
    if (file === 'launchctl' && args[0] === 'bootout') state.loaded = false;
    return reply(file === 'launchctl' && args[0] === 'print' && !state.loaded ? 1 : 0);
  };
}

function setup(t, platform, root, state = { saved: null }) {
  state.calls = [];
  const log = captureLog();
  const home = tempDir(t);
  const deps = { platform, root, node: platform === 'win32' ? 'C:\\Program Files\\nodejs\\node.exe' : '/usr/bin/node', log, now: at, env: { BRIEF_HOME: home, USERDOMAIN: 'PC' }, homeDir: home, run: fakeRun(state) };
  return { go: (...args) => main(args, deps), deps, state, log, home };
}

const ROOTS = { win32: 'C:\\내 폴더 & <1>\\daily-brief', darwin: "/Users/me/내 폴더 & it's/daily", linux: "/home/me/내 100% it's/daily" };

for (const [platform, root] of Object.entries(ROOTS)) {
  test(`${platform}: 켜고, 확인하고, 다시 켜고, 끈다`, async (t) => {
    const computer = setup(t, platform, root);
    assert.equal(await computer.go('status'), 0);
    assert.match(computer.log.text(), /예약되어 있지 않습니다/);
    assert.equal(await computer.go('on'), 0);
    assert.equal(await computer.go('on'), 0);
    assert.doesNotMatch(computer.log.text(), /다른 폴더/);
    computer.log.lines.length = 0;
    await computer.go('status');
    assert.match(computer.log.text(), /\[정상\] 예약되어 있습니다/);
    const moved = await scheduleState({ ...computer.deps, root: `${root}-2` });
    assert.deepEqual([moved.on, moved.here], [true, false]);
    assert.equal(await computer.go('off'), 0);
    assert.equal((await scheduleState(computer.deps)).on, false);
    assert.equal(await computer.go('off'), 0);
  });

  test(`${platform}: --dry-run은 보여 주기만 한다`, async (t) => {
    const computer = setup(t, platform, root);
    assert.equal(await computer.go('on', '--dry-run'), 0);
    assert.equal(await computer.go('off', '--dry-run'), 0);
    assert.deepEqual(computer.state.calls, []);
    assert.match(computer.log.text(), /아무것도 바꾸지 않습니다/);
    assert.match(computer.log.text(), /src\/cli\.js|run-hidden/);
    assert.equal(existsSync(join(computer.home, 'Library')), false);
  });
}

test('Windows 작업은 한국 시각으로 적고, 특별한 글자가 든 경로를 지킨다', () => {
  const task = windowsTask({ root: 'C:\\a & b', node: 'C:\\n\\node.exe', user: 'PC\\나', date: '2026-12-17' });
  assert.match(task, /<StartBoundary>2026-12-17T07:05:00\+09:00</);
  assert.match(task, /<WorkingDirectory>C:\\a &amp; b</);
  assert.match(task, /&quot;C:\\a &amp; b\\tools\\lib\\run-hidden\.jscript&quot; &quot;C:\\n\\node\.exe&quot;/);
  assert.match(task, /<StartWhenAvailable>true</);
  assert.match(task, /<RunLevel>LeastPrivilege</);
});

test('맥의 목록은 특별한 글자를 바꾸고 로그인할 때도 부른다', () => {
  const list = launchdPlist({ root: '/Users/me/a & b', node: '/usr/bin/node' });
  assert.match(list, /<string>\/Users\/me\/a &amp; b\/src\/cli\.js<\/string>/);
  assert.match(list, /<key>RunAtLoad<\/key>\s*<true\/>/);
});

test('cron은 다른 예약을 그대로 두고 이 프로그램의 줄만 바꾼다', () => {
  const line = cronLine({ root: "/home/me/100% it's", node: '/usr/bin/node' });
  assert.equal(line, "5 * * * * '/usr/bin/node' '/home/me/100\\% it'\\''s/src/cli.js' schedule run >/dev/null 2>&1 # daily-brief-kr");
  const before = '# 내 예약\n\n0 3 * * * backup\n';
  const added = editCrontab(before, line);
  assert.equal(added, `${before}${line}\n`);
  assert.equal(editCrontab(added, line), added);
  assert.equal(editCrontab(added, null), before);
  assert.equal(editCrontab(`${line}\n`, null), '');
});

test('cron 목록을 읽지 못하면 고치지 않는다', async (t) => {
  const computer = setup(t, 'linux', ROOTS.linux, { saved: '0 3 * * * backup\n', broken: true });
  assert.equal(await computer.go('on'), 1);
  assert.equal(computer.state.saved, '0 3 * * * backup\n');
  assert.deepEqual(computer.state.calls, ['crontab -l']);
});

test('등록이 거절되면 다른 방법을 알리고 실패로 끝난다', async (t) => {
  const computer = setup(t, 'win32', ROOTS.win32);
  const real = computer.deps.run;
  computer.deps.run = async (file, args, options) => (args[0] === '/Create' ? reply(1, '', '오류: 액세스가 거부되었습니다.') : real(file, args, options));
  assert.equal(await computer.go('on'), 1);
  assert.match(computer.log.text(), /액세스가 거부[\s\S]*keep-open/);
});

test('예약된 실행은 끝 코드를 이어 주고, 한 줄짜리 답은 기록에 쌓지 않는다', async (t) => {
  const computer = setup(t, 'win32', ROOTS.win32);
  const file = join(computer.home, 'data', 'schedule.log');
  computer.deps.run = async () => reply(0, '오늘 소식은 이미 보냈습니다.\n');
  assert.equal(await computer.go('run'), 0);
  assert.equal(existsSync(file), false);
  computer.deps.run = async (exe, args) => {
    assert.equal(exe, process.execPath);
    assert.equal(args.at(-1), 'run');
    return reply(1, '소식을 만듭니다.\n', '[오류] 멈췄습니다\n');
  };
  assert.equal(await computer.go('run'), 1);
  assert.match(readFileSync(file, 'utf8'), /끝 코드 1\)\n소식을 만듭니다\.\n\[오류\] 멈췄습니다/);
  computer.deps.run = fakeRun(computer.state);
  computer.log.lines.length = 0;
  await computer.go('status');
  assert.match(computer.log.text(), /실패\(끝 코드 1\)/);
});

test('모르는 명령은 쓰는 법을 알린다', async (t) => {
  const computer = setup(t, 'linux', ROOTS.linux);
  assert.equal(await computer.go('start'), 2);
  assert.equal(await computer.go('on', '--now'), 2);
  assert.deepEqual(computer.state.calls, []);
});

test('node의 자리: Windows는 그대로, 그 밖에는 PATH에서 같은 것을 찾는다', (t) => {
  assert.equal(steadyNode({ execPath: 'C:\\node.exe', platform: 'win32' }), 'C:\\node.exe');
  mkdirSync(join(tempDir(t), 'bin'));
  assert.equal(steadyNode({ execPath: process.execPath, env: { PATH: '/nowhere' }, platform: 'linux' }), process.execPath);
});
