import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_SPEC } from '../src/core/env.js';
import { ROOT } from '../src/core/paths.js';
import { tempDir } from './core/helpers.js';

function cli(t, args, { env = {}, home = tempDir(t) } = {}) {
  const clean = { ...process.env, BRIEF_HOME: home, GITHUB_ACTIONS: '' };
  for (const { key } of ENV_SPEC) delete clean[key];
  const result = spawnSync(process.execPath, [join(ROOT, 'src', 'cli.js'), ...args], { encoding: 'utf8', env: { ...clean, ...env }, cwd: home, timeout: 60_000 });
  return { code: result.status, text: result.stdout + result.stderr, home };
}

test('명령 없이 부르면 명령 목록을 보여 준다', (t) => {
  const { code, text } = cli(t, []);
  assert.equal(code, 0);
  for (const name of ['demo', 'run', 'open', 'doctor', 'watch', 'model', 'kakao-login', 'cloud-setup', 'live-setup', 'live', 'vault', 'schedule', 'clean', 'eval']) assert.match(text, new RegExp(`^  ${name} `, 'm'));
});

test('모르는 명령과 옵션은 2로 끝난다', (t) => {
  assert.equal(cli(t, ['nope']).code, 2);
  assert.equal(cli(t, ['constructor']).code, 2);
  const option = cli(t, ['run', '--nope']);
  assert.equal(option.code, 2);
  assert.match(option.text, /--no-send/);
});

test('다른 폴더에서 빈 자리로 doctor를 실행해도 끝까지 나온다', (t) => {
  const { code, text } = cli(t, ['doctor']);
  assert.equal(code, 0, text);
  assert.match(text, /지금 되는 것/);
});

test('.env의 비밀 값이 doctor의 화면에 나오지 않는다', (t) => {
  const home = tempDir(t);
  writeFileSync(join(home, '.env'), 'DATA_GO_KR_KEY=hidden-value-0123456789\nDISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/1/hidden-value\nSTATE_KEY=hidden-short\n');
  const { code, text } = cli(t, ['doctor'], { home });
  assert.equal(code, 2);
  assert.ok(!text.includes('hidden-value') && !text.includes('hidden-short'), text);
});

test('7시 전에 run을 부르면 0으로 끝난다', (t) => {
  const { code, text } = cli(t, ['run'], { env: { BRIEF_NOW: '2026-12-17T06:59' } });
  assert.equal(code, 0, text);
  assert.match(text, /7시 전/);
});

test('model은 .env를 고친다', (t) => {
  const { code, home } = cli(t, ['model', 'haiku']);
  assert.equal(code, 0);
  assert.match(readFileSync(join(home, '.env'), 'utf8'), /^CLAUDE_MODEL=haiku$/m);
});

test('잘못된 BRIEF_NOW는 이유를 알리고 1로 끝난다', (t) => {
  const { code, text } = cli(t, ['run'], { env: { BRIEF_NOW: '언젠가' } });
  assert.equal(code, 1);
  assert.match(text, /BRIEF_NOW/);
  assert.ok(!/at .*\.js:\d+/.test(text), '처음 쓰는 사람에게 코드 위치를 쏟아 내지 않는다');
});
