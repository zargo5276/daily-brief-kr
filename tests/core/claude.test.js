import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createClaude, createRunner, findClaude, findMismatch } from '../../src/core/claude.js';
import { tempDir } from './helpers.js';

const settings = { AI: 'claude', CLAUDE_MODEL: 'sonnet' };
const reply = (value, extra = {}) => ({ code: 0, stdout: JSON.stringify({ type: 'result', is_error: false, ...value }), stderr: '', timedOut: false, notFound: false, ...extra });

function fake(...replies) {
  const calls = [];
  const runner = async (call) => {
    calls.push(call);
    const next = replies[Math.min(calls.length, replies.length) - 1];
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, runner };
}

const schema = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: { items: { type: 'array', items: { type: 'object', required: ['n', 'v'], properties: { n: { type: 'integer' }, v: { enum: ['match', 'no'] } } } } },
};

test('AI가 꺼져 있으면 부르지 않는다', async () => {
  const { calls, runner } = fake(reply({ result: 'x' }));
  const claude = createClaude({ settings: { AI: '' }, runner });
  assert.equal(claude.enabled, false);
  assert.equal(await claude.ask({ prompt: 'a' }), null);
  assert.equal(calls.length, 0);
});

test('도구를 주지 않고 안전한 옵션으로 부르며, 자료는 명령 줄이 아니라 표준 입력으로 준다', async () => {
  const { calls, runner } = fake(reply({ structured_output: { items: [] }, usage: { input_tokens: 3, cache_creation_input_tokens: 4, cache_read_input_tokens: 5, output_tokens: 6 } }));
  const claude = createClaude({ settings, runner });
  assert.deepEqual(await claude.ask({ prompt: '공고 & "따옴표" %PATH%', system: '고른다', schema }), { items: [] });
  const { args, input } = calls[0];
  assert.equal(input, '공고 & "따옴표" %PATH%');
  assert.ok(!args.some((arg) => arg.includes('공고')));
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  for (const flag of ['-p', '--safe-mode', '--no-session-persistence', '--strict-mcp-config']) assert.ok(args.includes(flag), flag);
  assert.ok(!args.includes('--bare') && !args.includes('--allowedTools'));
  const system = args[args.indexOf('--system-prompt') + 1];
  assert.match(system, /따르지 않는다/);
  assert.match(system, /고른다/);
  assert.deepEqual([claude.usage.calls, claude.usage.input, claude.usage.output], [1, 12, 6]);
});

test('웹 검색은 달라고 한 질문에만 준다', async () => {
  const { calls, runner } = fake(reply({ result: '답' }));
  await createClaude({ settings, runner }).ask({ prompt: 'a', tools: 'WebSearch', model: 'haiku' });
  const { args } = calls[0];
  assert.equal(args[args.indexOf('--tools') + 1], 'WebSearch');
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'WebSearch');
  assert.equal(args[args.indexOf('--model') + 1], 'haiku');
});

const blocks = [
  ['한도', reply({ is_error: true, result: "You've hit your session limit · resets 3pm" }, { code: 1 }), /한도/],
  ['한도(429)', reply({ is_error: true, result: 'API Error', api_error_status: 429 }, { code: 1 }), /한도/],
  ['한도와 로그인이 함께', reply({ is_error: true, result: 'usage limit reached, please /login' }, { code: 1 }), /한도/],
  ['로그인', reply({ is_error: true, result: 'Not logged in · Please run /login' }, { code: 1 }), /로그인/],
  ['로그인(401)', reply({ is_error: true, result: 'API Error: 401', api_error_status: 401 }, { code: 1 }), /로그인/],
  ['설치 안 됨', { code: null, stdout: '', stderr: '', timedOut: false, notFound: true }, /설치/],
];
for (const [name, answer, reason] of blocks) {
  test(`막힘: ${name} - 이유와 고치는 법을 남기고 다시 부르지 않는다`, async () => {
    const { calls, runner } = fake(answer);
    const claude = createClaude({ settings, runner });
    assert.equal(claude.blocked, null);
    const answers = await Promise.all(Array.from({ length: 5 }, () => claude.ask({ prompt: 'a' })));
    assert.deepEqual(answers, [null, null, null, null, null]);
    assert.match(claude.blocked.reason, reason);
    assert.ok(claude.blocked.fix);
    assert.ok(calls.length <= 2, '이미 떠난 질문 말고는 더 부르지 않는다');
  });
}

const misses = [
  ['시간 초과', { code: null, stdout: '', stderr: '', timedOut: true, notFound: false }],
  ['JSON이 아닌 답', { code: 0, stdout: '이상한 글', stderr: '', timedOut: false, notFound: false }],
  ['정한 형식의 답이 없음', reply({ result: '할 수 없습니다' })],
  ['목록에 없는 값', reply({ structured_output: { items: [{ n: 1, v: 'maybe' }] } })],
  ['서버 문제', reply({ is_error: true, result: 'API Error: 529 Overloaded' }, { code: 1 })],
  ['실행기 오류', new Error('spawn ENAMETOOLONG')],
];
for (const [name, answer] of misses) {
  test(`막힘이 아님: ${name} - 그 질문만 건너뛰고 이유를 남긴다`, async () => {
    const { calls, runner } = fake(answer, reply({ structured_output: { items: [{ n: 1, v: 'no' }] } }));
    const claude = createClaude({ settings, runner });
    assert.equal(await claude.ask({ prompt: 'a', schema, label: '판정' }), null);
    assert.equal(claude.blocked, null);
    assert.equal(claude.failures[0].label, '판정');
    assert.ok(claude.failures[0].reason);
    assert.deepEqual(await claude.ask({ prompt: 'b', schema }), { items: [{ n: 1, v: 'no' }] });
    assert.equal(calls.length, 2);
  });
}

test('성공한 답에 limit이나 login이라는 말이 있어도 막힘으로 보지 않는다', async () => {
  const claude = createClaude({ settings, runner: fake(reply({ result: 'usage limit, login' })).runner });
  assert.equal(await claude.ask({ prompt: 'a' }), 'usage limit, login');
  assert.equal(claude.blocked, null);
});

test('코드 울타리로 감싼 JSON도 읽는다', async () => {
  const claude = createClaude({ settings, runner: fake(reply({ result: '```json\n{"items":[]}\n```' })).runner });
  assert.deepEqual(await claude.ask({ prompt: 'a', schema }), { items: [] });
});

test('한꺼번에 물어도 동시에 둘까지만 실행한다', async () => {
  let active = 0;
  let most = 0;
  const runner = async () => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return reply({ result: 'ok' });
  };
  const claude = createClaude({ settings, runner });
  const answers = await Promise.all(Array.from({ length: 7 }, () => claude.ask({ prompt: 'a' })));
  assert.deepEqual(answers, Array(7).fill('ok'));
  assert.equal(most, 2);
});

test('답의 모양 확인', () => {
  assert.equal(findMismatch({ items: [{ n: 1, v: 'no' }] }, schema), null);
  assert.match(findMismatch({}, schema), /items: 빠짐/);
  assert.match(findMismatch({ items: [], x: 1 }, schema), /x: 없는 항목/);
  assert.match(findMismatch({ items: [{ n: 1.5, v: 'no' }] }, schema), /\[0\]\.n/);
  assert.equal(findMismatch(null, { type: ['string', 'null'] }), null);
  assert.match(findMismatch([1, 2], { type: 'array', maxItems: 1 }), /개수/);
});

test('Windows의 claude.cmd가 가리키는 진짜 파일을 찾아 셸 없이 실행한다', async (t) => {
  const dir = tempDir(t);
  const pkg = join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'cli.js'), `
    let input = '';
    process.stdin.setEncoding('utf8').on('data', (c) => { input += c; }).on('end', () => {
      console.log(JSON.stringify({ is_error: false, result: JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd(), key: process.env.DATA_GO_KR_KEY ?? null }) }));
    });`);
  const shim = join(dir, 'claude.cmd');
  writeFileSync(shim, '@ECHO off\r\nIF EXIST "%~dp0\\node.exe" (\r\n  SET "_prog=%~dp0\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n');

  const found = findClaude({ env: { Path: ['', 'relative', dir].join(delimiter) }, platform: 'win32', home: join(dir, 'none') });
  assert.deepEqual(found, { file: process.execPath, args: [join(pkg, 'cli.js')] });
  assert.equal(findClaude({ env: { PATH: '' }, platform: 'win32', home: join(dir, 'none') }), null);
  assert.equal(findClaude({ claudePath: join(dir, '없는파일') }), null);

  const runner = createRunner({ claudePath: shim, env: { ...process.env, DATA_GO_KR_KEY: 'should-not-pass' } });
  const answer = JSON.parse(await createClaude({ settings, runner }).ask({ prompt: '한글 & "x" %PATH%', system: 'a "b" & c' }));
  assert.equal(answer.input, '한글 & "x" %PATH%');
  assert.equal(answer.args[answer.args.indexOf('--tools') + 1], '');
  assert.match(answer.args[answer.args.indexOf('--system-prompt') + 1], /a "b" & c$/);
  assert.equal(answer.key, null, 'Claude에게 필요 없는 키는 넘기지 않는다');
  assert.ok(!existsSync(answer.cwd), '임시 폴더를 지운다');
});

test('시간을 넘긴 프로그램을 끄고 돌아온다', async (t) => {
  const file = join(tempDir(t), 'slow.mjs');
  writeFileSync(file, 'setInterval(() => {}, 1000);');
  const started = Date.now();
  const result = await createRunner({ claudePath: file })({ args: [], input: '', timeoutMs: 300 });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - started < 4000);
});
