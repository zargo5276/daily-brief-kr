// 임시 폴더에 만든 가짜 자료만 지운다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listTargets, main } from '../../tools/clean.js';
import { getPaths } from '../../src/core/paths.js';
import { captureLog, tempDir } from '../core/helpers.js';

const KEEP = ['.env.example', 'README.md', 'profile.example.json', 'src'];

function setup(t) {
  const home = tempDir(t);
  for (const dir of ['data', 'site-out/private', 'outbox', 'src']) mkdirSync(join(home, dir), { recursive: true });
  for (const file of ['.env', '..env.12-ab.tmp', '.env.bak', 'profile.json', '.profile.json.12-ab.tmp', 'data/kakao-token.json', 'data/judgments.json', 'site-out/private/index.html', 'outbox/a.txt', 'src/cli.js', ...KEEP.slice(0, 3)]) writeFileSync(join(home, file), 'x');
  const log = captureLog();
  const env = { BRIEF_HOME: home };
  return { home, log, env, go: (args = [], deps = {}) => main(args, { env, log, ask: async () => 'yes', ...deps }), left: () => readdirSync(home).sort() };
}

test('키, 조건, 기록, 페이지와 사본을 지우고 프로그램과 견본은 남긴다', async (t) => {
  const computer = setup(t);
  assert.equal(await computer.go(), 0);
  assert.deepEqual(computer.left(), KEEP);
  assert.match(computer.log.text(), /카카오톡 토큰, 파일 2개/);
  assert.equal(await computer.go(), 0);
  assert.match(computer.log.text(), /지울 것이 없습니다/);
});

test('yes라고 답하지 않으면 지우지 않는다', async (t) => {
  const computer = setup(t);
  const before = computer.left();
  for (const [answer, code] of [['', 0], ['y', 0], ['no', 0], [null, 2]]) assert.equal(await computer.go([], { ask: async () => answer }), code);
  assert.equal(await computer.go(['--dry-run'], { ask: async () => assert.fail('묻지 않아야 한다') }), 0);
  assert.equal(await computer.go(['--force']), 2);
  assert.deepEqual(computer.left(), before);
});

test('--yes는 묻지 않고 지운다', async (t) => {
  const computer = setup(t);
  assert.equal(await computer.go(['--yes'], { ask: async () => assert.fail('묻지 않아야 한다') }), 0);
  assert.deepEqual(computer.left(), KEEP);
});

test('소식을 만드는 중이면 지우지 않는다', async (t) => {
  const computer = setup(t);
  writeFileSync(join(computer.home, 'data', 'run.lock'), String(process.pid));
  assert.equal(await computer.go(), 1);
  assert.ok(existsSync(join(computer.home, '.env')));
});

test('보관함 암호가 있으면 먼저 알린다. 값은 보이지 않는다', async (t) => {
  const computer = setup(t);
  computer.env.STATE_KEY = 'vault-password-123456';
  await computer.go(['--dry-run']);
  assert.match(computer.log.text(), /보관함 암호/);
  assert.ok(!computer.log.text().includes(computer.env.STATE_KEY));
});

test('이 폴더를 가리키는 예약도 함께 지운다', async (t) => {
  const computer = setup(t);
  let removed = 0;
  const schedule = (here) => async () => ({ on: true, here, place: '시험', remove: async () => { removed += 1; } });
  await computer.go(['--yes'], { schedule: schedule(false) });
  assert.equal(removed, 0);
  await computer.go(['--yes'], { schedule: schedule(true) });
  assert.equal(removed, 1);
});

test('다른 곳을 가리키는 연결은 연결만 지우고 그 안의 파일은 건드리지 않는다', async (t) => {
  const outside = tempDir(t);
  writeFileSync(join(outside, 'mine.txt'), 'x');
  const home = tempDir(t);
  symlinkSync(outside, join(home, 'outbox'), 'junction');
  assert.equal(listTargets(getPaths({ BRIEF_HOME: home })).length, 1);
  assert.equal(await main(['--yes'], { env: { BRIEF_HOME: home }, log: captureLog() }), 0);
  assert.deepEqual(readdirSync(home), []);
  assert.deepEqual(readdirSync(outside), ['mine.txt']);
});
