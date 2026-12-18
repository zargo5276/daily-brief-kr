// 보관함은 임시 폴더에 만든 git 저장소로 시험한다. 인터넷과 GitHub를 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VAULT_FILE, createRemote, gitEnv, isVaultName, main, maskLines, planMerge, seal, unseal } from '../../tools/vault.js';
import { captureLog, tempDir } from '../core/helpers.js';

const KEY = 'a-long-enough-vault-password-123';

// 올릴 저장소(hub)와 그것을 쓰는 컴퓨터 여러 대를 만든다.
function setup(t) {
  const root = tempDir(t);
  const hub = join(root, 'hub.git');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(hub);
  git(hub, 'init', '--quiet', '--bare');
  return {
    hub, git,
    computer(name) {
      const home = join(root, `${name} 컴퓨터`);
      const repoDir = join(home, 'repo');
      mkdirSync(join(home, 'data'), { recursive: true });
      mkdirSync(repoDir);
      git(repoDir, 'init', '--quiet');
      git(repoDir, 'remote', 'add', 'origin', hub);
      const env = { ...process.env, BRIEF_HOME: home, STATE_KEY: KEY, GITHUB_ACTIONS: '' };
      const place = (file) => join(home, file);
      return {
        home, repoDir, env,
        write: (file, value) => writeFileSync(place(file), typeof value === 'string' ? value : JSON.stringify(value)),
        read: (file) => JSON.parse(readFileSync(place(file), 'utf8')),
        has: (file) => existsSync(place(file)),
        remove: (file) => rmSync(place(file)),
        async vault(args, deps = {}) {
          const log = captureLog();
          const code = await main(args.split(' '), { env, log, repoDir, ...deps });
          return { code, text: log.text() };
        },
      };
    },
  };
}

test('잠근 것을 그대로 풀고, 잠글 때마다 다른 글이 된다', () => {
  const files = { 'profile.json': '{"birthYear":1998}', 'data/notify.json': '{"lastSent":"2026-12-17"}' };
  const locked = seal(files, KEY);
  assert.deepEqual(unseal(locked, KEY), files);
  assert.notDeepEqual(locked, seal(files, KEY));
  assert.ok(!locked.includes('birthYear'));
});

test('암호가 다른 것, 손상된 것, 모양이 다른 것을 나눠 알린다', () => {
  const locked = seal({ 'profile.json': '{}' }, KEY);
  assert.throws(() => unseal(locked, `${KEY}x`), /암호\(STATE_KEY\)가 다르거나/);
  for (const at of [10, 30, 45, locked.length - 1]) {
    const broken = Buffer.from(locked);
    broken[at] ^= 1;
    assert.throws(() => unseal(broken, KEY), /손상/);
  }
  assert.throws(() => unseal(Buffer.from('{"a":1}'.repeat(20)), KEY), /모양이 다릅니다/);
  assert.throws(() => unseal(Buffer.alloc(0), KEY), /모양이 다릅니다/);
});

test('모르는 이름과 폴더 밖 경로가 하나라도 있으면 풀지 않는다', () => {
  for (const name of ['../evil.json', 'data/../.env', 'data/a/b.json', 'data\\x.json', '/etc/passwd', 'C:/x.json', '.env', 'data/run.lock', 'data/con.json', 'data/vault-base.json', 'data/A.json', 'data/.json', 'src/cli.js', 'data/x.json\n', '__proto__']) {
    assert.equal(isVaultName(name), false, name);
    if (name !== '__proto__') assert.throws(() => unseal(seal({ 'profile.json': '{}', [name]: '{}' }, KEY), KEY), /모르는 파일/, name);
  }
  for (const name of ['profile.json', 'data/notify.json', 'data/kakao-token.json', 'data/models-state.json']) assert.equal(isVaultName(name), true, name);
  assert.throws(() => unseal(seal({ 'profile.json': '깨진 글' }, KEY), KEY), /깨져/);
});

test('한쪽만 바뀐 파일은 바뀐 쪽을 쓰고, 양쪽이 바뀐 중요한 파일은 멈춘다', () => {
  const hash = (files) => {
    const { createHash } = process.getBuiltinModule('node:crypto');
    return { files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, createHash('sha256').update(text).digest('hex')])) };
  };
  const old = { 'profile.json': '1', 'data/notify.json': '1', 'data/latest.json': '1' };
  const base = hash(old);
  const plan = (local, remote, more) => planMerge({ local: { ...old, ...local }, remote: { ...old, ...remote }, base, ...more });
  assert.deepEqual(plan({ 'profile.json': '2' }, { 'data/notify.json': '2' }), { take: ['data/notify.json'], conflicts: [] });
  assert.deepEqual(plan({ 'profile.json': '2' }, { 'profile.json': '3' }), { take: [], conflicts: ['profile.json'] });
  assert.deepEqual(plan({ 'profile.json': '2' }, { 'profile.json': '2' }), { take: [], conflicts: [] });
  assert.deepEqual(plan({ 'profile.json': '2' }, { 'profile.json': '3' }, { prefer: 'mine' }), { take: [], conflicts: [] });
  assert.deepEqual(plan({ 'profile.json': '2' }, { 'profile.json': '3' }, { prefer: 'theirs' }), { take: ['profile.json'], conflicts: [] });
  assert.deepEqual(plan({ 'data/latest.json': '2' }, { 'data/latest.json': '3' }), { take: ['data/latest.json'], conflicts: [] });
  assert.deepEqual(planMerge({ local: { 'profile.json': '2' }, remote: { 'profile.json': '3' }, base: null }).conflicts, ['profile.json']);
  assert.deepEqual(planMerge({ local: {}, remote: old, base }).take, Object.keys(old));
});

test('한 컴퓨터가 올린 것을 다른 컴퓨터가 받는다. 가지에는 잠근 파일 하나, 커밋 하나만 남는다', async (t) => {
  const { hub, git, computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', { birthYear: 1998 });
  pc.write('data/notify.json', { lastSent: '2026-12-16' });
  pc.write('data/schedule.json', { at: 'x' });
  pc.write('.env', 'DISCORD_WEBHOOK_URL=secret');
  assert.equal((await pc.vault('push')).code, 0);
  pc.write('data/notify.json', { lastSent: '2026-12-17' });
  assert.equal((await pc.vault('push')).code, 0);
  assert.equal(git(hub, 'ls-tree', '-r', '--name-only', 'state'), VAULT_FILE);
  assert.equal(git(hub, 'rev-list', '--count', 'state'), '1');
  assert.match(git(hub, 'log', '-1', '--format=%an %ae %cn', 'state'), /^daily-brief-kr daily-brief-kr@users\.noreply\.github\.com daily-brief-kr$/);

  const cloud = computer('구름');
  assert.equal((await cloud.vault('pull')).code, 0);
  assert.deepEqual(cloud.read('profile.json'), { birthYear: 1998 });
  assert.deepEqual(cloud.read('data/notify.json'), { lastSent: '2026-12-17' });
  assert.equal(cloud.has('data/schedule.json'), false);
  assert.equal(cloud.has('.env'), false);
  assert.equal(cloud.has('data/run.lock'), false);

  const again = await cloud.vault('push');
  assert.match(again.text, /바뀐 것이 없어/);
});

test('가지가 정말 없으면 처음으로 보고, 물어보지 못했으면 멈춘다', async (t) => {
  const { hub, computer } = setup(t);
  const pc = computer('집');
  const first = await pc.vault('pull');
  assert.equal(first.code, 0);
  assert.match(first.text, /처음 실행/);

  pc.write('profile.json', {});
  renameSync(hub, `${hub}.gone`);
  for (const command of ['pull', 'push']) {
    const failed = await pc.vault(command);
    assert.equal(failed.code, 1, command);
    assert.match(failed.text, /확인하지 못했습니다/);
    assert.doesNotMatch(failed.text, /처음 실행/);
  }
});

test('받은 뒤로 GitHub가 바뀌었으면 합쳐서 올린다', async (t) => {
  const { computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', { birthYear: 1998 });
  pc.write('data/notify.json', { lastSent: '2026-12-16' });
  await pc.vault('push');
  const cloud = computer('구름');
  await cloud.vault('pull');
  cloud.write('data/notify.json', { lastSent: '2026-12-17' });
  await cloud.vault('push');

  // 그사이 집에서는 조건만 고쳤다.
  pc.write('profile.json', { birthYear: 1999 });
  const pushed = await pc.vault('push');
  assert.equal(pushed.code, 0);
  assert.match(pushed.text, /1개를 먼저 받아 합쳤습니다/);
  assert.deepEqual(pc.read('data/notify.json'), { lastSent: '2026-12-17' });
  await cloud.vault('pull');
  assert.deepEqual(cloud.read('profile.json'), { birthYear: 1999 });
});

test('양쪽에서 같은 조건을 고쳤으면 아무것도 바꾸지 않고 멈추고, 고르면 그쪽을 쓴다', async (t) => {
  const { hub, git, computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', { v: 1 });
  await pc.vault('push');
  const other = computer('회사');
  await other.vault('pull');
  other.write('profile.json', { v: 2 });
  other.write('data/latest.json', { v: 2 });
  await other.vault('push');
  pc.write('profile.json', { v: 3 });
  const before = git(hub, 'rev-parse', 'state');
  for (const command of ['push', 'pull']) {
    const stopped = await pc.vault(command);
    assert.equal(stopped.code, 1);
    assert.match(stopped.text, /내 조건\(profile\.json\)/);
  }
  assert.equal(git(hub, 'rev-parse', 'state'), before);
  assert.deepEqual(pc.read('profile.json'), { v: 3 });
  assert.equal(pc.has('data/latest.json'), false);

  assert.equal((await pc.vault('push --mine')).code, 0);
  await other.vault('pull');
  assert.deepEqual(other.read('profile.json'), { v: 3 });
  assert.deepEqual(pc.read('data/latest.json'), { v: 2 });
});

test('기록이 없는 새 컴퓨터가 빈 기록으로 덮지 않는다', async (t) => {
  const { computer } = setup(t);
  const pc = computer('집');
  pc.write('data/notify.json', { lastSent: '2026-12-17' });
  await pc.vault('push');
  const fresh = computer('새');
  assert.equal((await fresh.vault('push')).code, 0);
  assert.deepEqual(fresh.read('data/notify.json'), { lastSent: '2026-12-17' });
});

test('확인하고 올리는 사이에 바뀌어도 git이 거절하고, 다시 합쳐 올린다', async (t) => {
  const { computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', { v: 1 });
  await pc.vault('push');
  const other = computer('회사');
  await other.vault('pull');
  other.write('data/marks.json', { a: 1 });
  pc.write('profile.json', { v: 2 });

  const real = createRemote({ repoDir: pc.repoDir, env: pc.env });
  let raced = false;
  const remote = {
    ...real,
    async replace(...args) {
      if (!raced) {
        raced = true;
        assert.equal((await other.vault('push')).code, 0);
      }
      return real.replace(...args);
    },
  };
  assert.equal((await pc.vault('push', { remote })).code, 0);
  assert.deepEqual(pc.read('data/marks.json'), { a: 1 });
  await other.vault('pull');
  assert.deepEqual(other.read('profile.json'), { v: 2 });
});

test('암호가 틀리면 올리지도 받지도 않는다', async (t) => {
  const { hub, git, computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', { v: 1 });
  await pc.vault('push');
  const before = git(hub, 'rev-parse', 'state');
  const other = computer('회사');
  other.env.STATE_KEY = 'another-long-enough-password';
  other.write('profile.json', { v: 9 });
  assert.equal((await other.vault('pull')).code, 1);
  assert.equal((await other.vault('push')).code, 1);
  assert.deepEqual(other.read('profile.json'), { v: 9 });
  assert.equal(git(hub, 'rev-parse', 'state'), before);
});

test('깨진 조건 파일, 실행 중, 암호 없음, 저장소 없음을 알리고 멈춘다', async (t) => {
  const { computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', '{ "a": 1, }');
  assert.match((await pc.vault('push')).text, /쉼표나 따옴표/);
  pc.write('profile.json', {});
  pc.write('data/run.lock', String(process.pid));
  assert.match((await pc.vault('push')).text, /만드는 중/);
  pc.remove('data/run.lock');
  assert.equal((await pc.vault('push', { repoDir: pc.home })).code, 2);
  assert.equal((await pc.vault('push', { repoDir: join(pc.home, 'data') })).code, 2);
  assert.equal((await pc.vault('sync')).code, 2);
  assert.equal((await pc.vault('push --nope')).code, 2);
  pc.env.STATE_KEY = '';
  assert.equal((await pc.vault('push')).code, 2);
});

test('GitHub에서 받으면 조건과 토큰을 가리는 줄을 먼저 낸다', async (t) => {
  const { computer } = setup(t);
  const pc = computer('집');
  pc.write('profile.json', { _설명: '안내', birthYear: 1998, regions: ['청주시'], notes: '첫 줄\n둘째 줄', finder: { sido: '충청북도', size: 1, income: 180 } });
  pc.write('data/kakao-token.json', { refreshToken: 'kakao-refresh' });
  await pc.vault('push');
  const cloud = computer('구름');
  cloud.env.GITHUB_ACTIONS = 'true';
  const lines = [];
  assert.equal((await cloud.vault('pull', { print: (line) => lines.push(line) })).code, 0);
  for (const word of ['1998', '청주시', '청주', '첫 줄', '둘째 줄', '충청북도', '180', 'kakao-refresh']) assert.ok(lines.includes(`::add-mask::${word}`), word);
  assert.ok(!lines.some((line) => line.endsWith('안내') || line.endsWith('::1')));
  assert.deepEqual(maskLines({}), []);
});

test('토큰과 키를 git의 인자로 넘기지 않는다', async () => {
  const env = gitEnv({ VAULT_TOKEN: 'ghs_token', DATA_GO_KR_KEY: 'key', STATE_KEY: KEY, PATH: 'x' });
  assert.equal(env.VAULT_TOKEN, undefined);
  assert.equal(env.STATE_KEY, undefined);
  assert.equal(env.DATA_GO_KR_KEY, undefined);
  assert.equal(env.GIT_CONFIG_COUNT, '1');
  assert.match(env.GIT_CONFIG_VALUE_0, /^AUTHORIZATION: basic /);
  const seen = [];
  const remote = createRemote({ env: { VAULT_TOKEN: 'ghs_token' }, run: async (file, args) => { seen.push(args.join(' ')); return { code: 0, stdout: '', stderr: '' }; } });
  assert.equal(await remote.head(), null);
  assert.ok(!seen.join(' ').includes('ghs_token'));
});

test('지난 소식은 양쪽에서 따로 쌓였어도 멈추지 않고 날짜로 합친다', async (t) => {
  const { computer } = setup(t);
  const kept = (...dates) => ({ version: 1, days: dates.map((date) => ({ version: 1, mode: 'private', demo: false, date })) });
  const pc = computer('집');
  pc.write('profile.json', { v: 1 });
  pc.write('data/days-private.json', kept('2026-12-15'));
  await pc.vault('push');
  const cloud = computer('구름');
  await cloud.vault('pull');
  cloud.write('data/days-private.json', kept('2026-12-17', '2026-12-15'));
  await cloud.vault('push');
  pc.write('data/days-private.json', kept('2026-12-16', '2026-12-15'));
  assert.equal((await pc.vault('push')).code, 0);
  assert.deepEqual(pc.read('data/days-private.json').days.map((day) => day.date), ['2026-12-17', '2026-12-16', '2026-12-15']);
  await cloud.vault('pull');
  assert.equal(cloud.read('data/days-private.json').days.length, 3);
});
