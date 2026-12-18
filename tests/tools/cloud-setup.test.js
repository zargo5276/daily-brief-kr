// gh, git, claude를 모두 가짜로 바꿔 시험한다. GitHub에 접속하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLAUDE_SECRET, SECRETS, VARIABLES, main, parseGitHubUrl, readClaudeToken } from '../../tools/cloud-setup.js';
import { ENV_SPEC } from '../../src/core/env.js';
import { now } from '../../src/core/time.js';
import { captureLog, tempDir } from '../core/helpers.js';

const WEBHOOK = 'https://discord.com/api/webhooks/123456/abcdef-secret';
const DATA_KEY = 'data-key-0123456789-abcdef';
const TOKEN = `sk-ant-oat01-${'a'.repeat(80)}`;

function setup(t, { env = {}, origin = 'https://github.com/me/my-daily-brief.git', visibility = 'PRIVATE', permission = 'ADMIN', secrets = [], variables = [], answers = [], clipboard = TOKEN, reply = {}, platform = 'win32', loggedIn = true } = {}) {
  const home = tempDir(t);
  const state = { origin, visibility, loggedIn };
  const calls = [];
  const asked = [];
  const run = async (file, args, options = {}) => {
    const line = [file, ...args].join(' ');
    calls.push({ line, input: options.input ?? '', inherit: Boolean(options.inherit) });
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '', notFound: false });
    const no = (stderr = '') => ({ code: 1, stdout: '', stderr, notFound: false });
    for (const [start, answer] of Object.entries(reply)) if (line.startsWith(start)) return answer(state, { ok, no });
    if (line.startsWith('gh auth status')) return state.loggedIn ? ok() : no();
    if (line.startsWith('gh auth login')) { state.loggedIn = true; return ok(); }
    if (line === 'git remote get-url origin') return state.origin ? ok(`${state.origin}\n`) : no();
    if (line.startsWith('git remote rename')) { state.origin = null; return ok(); }
    if (line.startsWith('gh repo view')) return ok(JSON.stringify({ nameWithOwner: parseGitHubUrl(state.origin), visibility: state.visibility, viewerPermission: permission }));
    if (line.startsWith('gh repo create')) { state.origin = `https://github.com/me/${args[2]}.git`; state.visibility = 'PRIVATE'; return ok(); }
    if (line.startsWith('gh secret list')) return ok(JSON.stringify(secrets.map((name) => ({ name }))));
    if (line.startsWith('gh variable list')) return ok(JSON.stringify(variables.map((name) => ({ name }))));
    if (line.includes('Get-Clipboard')) return ok(clipboard);
    return ok();
  };
  const log = captureLog();
  const fullEnv = { BRIEF_HOME: home, DISCORD_WEBHOOK_URL: WEBHOOK, DATA_GO_KR_KEY: DATA_KEY, ...env };
  const vaultCalls = [];
  const deps = {
    env: fullEnv, log, run, platform, repoDir: home, now: now('2026-12-17T09:00+09:00'),
    ask: async (question) => { asked.push(question); return answers.length ? answers.shift() : null; },
    findClaude: () => ({ file: 'claude', args: [] }),
    loadProfile: () => ({ ready: true, missing: false }),
    vault: async (args, options) => { vaultCalls.push({ args, key: options.env.STATE_KEY }); return 0; },
  };
  return { go: (args = [], more = {}) => main(args, { ...deps, ...more }), home, calls, asked, log, vaultCalls, env: fullEnv, sets: () => calls.filter(({ line }) => / (secret|variable) set /.test(line)) };
}

test('GitHub 주소에서 주인과 이름을 읽는다', () => {
  for (const url of ['https://github.com/me/a.b', 'https://github.com/me/a.b.git', 'git@github.com:me/a.b.git', 'ssh://git@github.com/me/a.b.git', 'https://user@github.com/me/a.b/']) assert.equal(parseGitHubUrl(url), 'me/a.b', url);
  for (const url of ['https://gitlab.com/me/a', 'https://github.com.evil.com/me/a', 'https://evil.com/github.com/me/a', '../hub.git', '', null]) assert.equal(parseGitHubUrl(url), null, String(url));
});

test('줄이 나뉘어 복사된 토큰을 잇고, 모양이 다르면 받지 않는다', () => {
  assert.equal(readClaudeToken(`  ${TOKEN.slice(0, 30)}\r\n  ${TOKEN.slice(30)} \n`), TOKEN);
  for (const text of ['', 'sk-ant-oat01-short', `sk-ant-api03-${'a'.repeat(80)}`, `내 토큰 ${TOKEN}`]) assert.equal(readClaudeToken(text), null);
});

test('옮길 값의 이름이 설정 목록과 맞고, 비밀 값은 빠짐없이 비밀 칸으로 간다', () => {
  const known = new Map(ENV_SPEC.map(({ key, secret }) => [key, secret]));
  for (const key of SECRETS) assert.equal(known.get(key), true, key);
  for (const key of VARIABLES) assert.equal(known.get(key), false, key);
  assert.deepEqual(ENV_SPEC.filter(({ key, secret }) => secret && !SECRETS.includes(key)), []);
});

test('공개 저장소이면 이유를 알리고 아무것도 보내지 않는다', async (t) => {
  for (const visibility of ['PUBLIC', 'INTERNAL', undefined]) {
    const cloud = setup(t, { visibility: visibility ?? 'SOMETHING', answers: ['n'] });
    assert.equal(await cloud.go(), 2);
    assert.match(cloud.log.text(), /드러날 수 있어 아무것도 보내지 않았습니다/);
    assert.deepEqual(cloud.sets(), []);
    assert.equal(cloud.vaultCalls.length, 0);
    assert.equal(existsSync(join(cloud.home, '.env')), false);
  }
});

test('저장소의 상태를 확인하지 못해도, 쓸 권한이 없어도 보내지 않는다', async (t) => {
  const unknown = setup(t, { reply: { 'gh repo view': (_, { no }) => no('network') } });
  assert.equal(await unknown.go(), 1);
  const reader = setup(t, { permission: 'READ' });
  assert.equal(await reader.go(), 2);
  for (const cloud of [unknown, reader]) assert.deepEqual(cloud.sets(), []);
});

test('값은 표준 입력으로만 넘기고 인자와 화면에는 나오지 않는다', async (t) => {
  const cloud = setup(t, { env: { AI: 'claude', CLAUDE_MODEL: 'sonnet' }, answers: ['y', ''] });
  assert.equal(await cloud.go(), 0);
  const sent = Object.fromEntries(cloud.sets().map(({ line, input }) => [line, input]));
  assert.equal(sent['gh secret set DISCORD_WEBHOOK_URL --repo me/my-daily-brief'], WEBHOOK);
  assert.equal(sent['gh secret set DATA_GO_KR_KEY --repo me/my-daily-brief'], DATA_KEY);
  assert.equal(sent['gh variable set CLAUDE_MODEL --repo me/my-daily-brief'], 'sonnet');
  assert.equal(sent[`gh secret set ${CLAUDE_SECRET} --repo me/my-daily-brief`], TOKEN);
  const key = sent['gh secret set STATE_KEY --repo me/my-daily-brief'];
  assert.equal(Buffer.from(key, 'base64url').length, 32);
  assert.match(readFileSync(join(cloud.home, '.env'), 'utf8'), new RegExp(`^STATE_KEY=${key}$`, 'm'));
  assert.deepEqual(cloud.vaultCalls, [{ args: ['push'], key }]);
  const shown = [cloud.log.text(), ...cloud.calls.map(({ line }) => line), ...cloud.asked].join('\n');
  for (const value of [WEBHOOK, DATA_KEY, TOKEN, key]) assert.ok(!shown.includes(value));
  assert.ok(cloud.calls.some(({ line }) => line.includes('Clipboard]::Clear')));
  assert.match(cloud.log.text(), /2027-12-17 전에/);
});

test('--dry-run은 아무것도 만들거나 보내지 않는다', async (t) => {
  const cloud = setup(t, { env: { AI: 'claude' } });
  assert.equal(await cloud.go(['--dry-run']), 0);
  assert.deepEqual(cloud.sets(), []);
  assert.deepEqual(cloud.asked, []);
  assert.equal(cloud.vaultCalls.length, 0);
  assert.equal(existsSync(join(cloud.home, '.env')), false);
  assert.ok(!cloud.calls.some(({ line }) => /setup-token|repo create/.test(line)));
});

test('묻고 나서 넣는다. 답하지 않으면 넣지 않는다', async (t) => {
  const cloud = setup(t, { answers: ['n'] });
  assert.equal(await cloud.go(), 1);
  assert.deepEqual(cloud.sets(), []);
});

test('다시 실행하면 보관함 암호를 새로 만들지 않고, 비운 값이 남아 있으면 알린다', async (t) => {
  const STATE_KEY = 'existing-vault-password-1234';
  const cloud = setup(t, { env: { STATE_KEY, AI: 'claude' }, secrets: ['STATE_KEY', 'KAKAO_REST_API_KEY', CLAUDE_SECRET], answers: ['y'] });
  assert.equal(await cloud.go(), 0);
  assert.equal(cloud.sets().find(({ line }) => line.includes('STATE_KEY')).input, STATE_KEY);
  assert.match(cloud.log.text(), /KAKAO_REST_API_KEY: \.env에는 비어 있지만 GitHub에는 남아 있습니다\. 끄려면 gh secret delete KAKAO_REST_API_KEY --repo me\/my-daily-brief/);
  assert.ok(!cloud.calls.some(({ line }) => line.includes('setup-token')));
});

test('다른 컴퓨터가 만든 보관함이 있으면 암호를 새로 만들지 않는다', async (t) => {
  const cloud = setup(t, { secrets: ['STATE_KEY'], answers: ['y'] });
  assert.equal(await cloud.go(), 2);
  assert.deepEqual(cloud.sets(), []);
  assert.equal(existsSync(join(cloud.home, '.env')), false);
});

test('모양이 틀린 값은 넣지 않고, 알림을 받을 곳이 없으면 멈춘다', async (t) => {
  const wrong = setup(t, { env: { AA_API_KEY: 'a b' }, answers: ['y'] });
  assert.equal(await wrong.go(), 0);
  assert.ok(!wrong.sets().some(({ line }) => line.includes('AA_API_KEY')));
  const silent = setup(t, { env: { DISCORD_WEBHOOK_URL: '' } });
  assert.equal(await silent.go(), 2);
  assert.match(silent.log.text(), /알림을 받을 곳이 없습니다/);
});

test('저장소가 없으면 물어본 뒤 비공개로 만든다. 공개 저장소를 내려받은 폴더면 origin의 이름을 바꾼다', async (t) => {
  const cloud = setup(t, { visibility: 'PUBLIC', origin: 'https://github.com/someone/daily-brief-kr', answers: ['y', '', 'y'] });
  assert.equal(await cloud.go(), 0);
  const lines = cloud.calls.map(({ line }) => line);
  const create = lines.find((line) => line.startsWith('gh repo create'));
  assert.match(create, /^gh repo create my-daily-brief --private --source .+ --remote origin --push$/);
  assert.ok(lines.indexOf('git remote rename origin upstream') < lines.indexOf(create));
  assert.ok(cloud.sets().every(({ line }) => line.endsWith('--repo me/my-daily-brief')));
});

test('비밀 파일이 커밋에 들어 있으면 저장소를 만들지 않는다', async (t) => {
  const cloud = setup(t, { origin: null, answers: ['y', ''], reply: { 'git ls-files': (_, { ok }) => ok('.env\n') } });
  assert.equal(await cloud.go(), 1);
  assert.match(cloud.log.text(), /커밋에 들어 있어/);
  assert.ok(!cloud.calls.some(({ line }) => line.startsWith('gh repo create')));
});

test('토큰을 잘못 복사하면 다섯 번까지 다시 받고, 맥과 Windows가 아니면 gh에 직접 붙여 넣게 한다', async (t) => {
  const wrong = setup(t, { clipboard: 'hello', answers: ['', '', '', '', '', ''] });
  assert.equal(await wrong.go(['--claude-token']), 1);
  assert.equal(wrong.asked.length, 5);
  assert.match(wrong.log.text(), /모양이 아닙니다\(5자\)/);
  assert.deepEqual(wrong.sets(), []);
  const linux = setup(t, { platform: 'linux' });
  assert.equal(await linux.go(['--claude-token']), 0);
  assert.ok(linux.sets()[0].inherit);
});

test('도구가 없거나 로그인하지 않았으면 방법을 알린다', async (t) => {
  const noTool = setup(t, { reply: { 'gh --version': () => ({ code: null, stdout: '', stderr: '', notFound: true }) } });
  assert.equal(await noTool.go(), 2);
  assert.match(noTool.log.text(), /cli\.github\.com/);
  const out = setup(t, { loggedIn: false, answers: ['n'] });
  assert.equal(await out.go(), 2);
  const inside = setup(t, { loggedIn: false, answers: ['y', 'y'] });
  assert.equal(await inside.go(), 0);
});

test('기록을 올리지 못하면 실패로 끝난다', async (t) => {
  const cloud = setup(t, { answers: ['y'] });
  writeFileSync(join(cloud.home, 'profile.json'), '{}');
  assert.equal(await cloud.go([], { vault: async () => 1 }), 1);
  assert.match(cloud.log.text(), /기록을 올리지 못했습니다/);
});
