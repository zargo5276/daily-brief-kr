import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { ENV_SPEC, checkEnv, loadEnv, readSettings } from '../../src/core/env.js';
import { ROOT } from '../../src/core/paths.js';
import { tempDir, withEnv } from './helpers.js';

const clear = (t) => withEnv(t, Object.fromEntries(ENV_SPEC.map(({ key }) => [key, undefined])));

test('.env가 없어도 넘어가고 모든 설정이 빈 값이나 기본값이다', (t) => {
  clear(t);
  loadEnv(tempDir(t));
  const settings = readSettings();
  assert.equal(settings.AI, '');
  assert.equal(settings.CLAUDE_MODEL, 'opus');
  assert.equal(settings.DATA_GO_KR_KEY, '');
  assert.equal(settings.KAKAO_REDIRECT_URI, 'http://localhost:28474/callback');
  assert.ok(Object.isFrozen(settings));
});

test('따옴표, 값 뒤의 설명, BOM을 떼고 이미 있는 환경 변수는 덮지 않는다', (t) => {
  clear(t);
  const dir = tempDir(t);
  writeFileSync(join(dir, '.env'), '\uFEFFAI=Claude # 설명\r\nCLAUDE_MODEL="haiku"\r\nAA_API_KEY=from-file\r\nPAGES_BASE_URL=https://a.github.io/b/\r\n');
  process.env.AA_API_KEY = 'from-shell';
  loadEnv(dir);
  const settings = readSettings();
  assert.equal(settings.AI, 'claude');
  assert.equal(settings.CLAUDE_MODEL, 'haiku');
  assert.equal(settings.AA_API_KEY, 'from-shell');
  assert.equal(settings.PAGES_BASE_URL, 'https://a.github.io/b');
});

test('PowerShell이 만든 UTF-16 파일도 읽는다', (t) => {
  clear(t);
  const dir = tempDir(t);
  writeFileSync(join(dir, '.env'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('AI=claude\r\n', 'utf16le')]));
  loadEnv(dir);
  assert.equal(readSettings().AI, 'claude');
});

test('BRIEF_HOME을 주면 그 폴더의 .env를 읽는다', (t) => {
  clear(t);
  const dir = tempDir(t);
  withEnv(t, { BRIEF_HOME: dir });
  writeFileSync(join(dir, '.env'), 'CLAUDE_MODEL=sonnet\n');
  loadEnv();
  assert.equal(readSettings().CLAUDE_MODEL, 'sonnet');
});

test('모르는 모델 이름은 기본값으로 바꾸고 점검에서 알린다', () => {
  assert.equal(readSettings({ CLAUDE_MODEL: 'gpt' }).CLAUDE_MODEL, 'opus');
  assert.deepEqual(checkEnv({ CLAUDE_MODEL: 'gpt' }).map(({ key }) => key), ['CLAUDE_MODEL']);
});

test('값의 모양이 틀리면 무엇이 틀렸는지 알리되 값은 싣지 않는다', () => {
  const env = {
    DATA_GO_KR_KEY: 'abcd1234%2Babcd1234%3D%3D',
    DISCORD_WEBHOOK_URL: 'https://example.com/very-secret-value',
    SUPABASE_PUBLISHABLE_KEY: 'sb_secret_very-secret-value',
  };
  const problems = checkEnv(env);
  assert.deepEqual(problems.map(({ key }) => key), Object.keys(env));
  assert.match(problems[0].message, /Decoding/);
  for (const value of Object.values(env)) assert.ok(!JSON.stringify(problems).includes(value));
});

test('맞는 값은 문제로 보지 않는다', () => {
  assert.deepEqual(checkEnv({
    AI: 'claude', CLAUDE_MODEL: 'haiku', DATA_GO_KR_KEY: 'Ab+/'.repeat(20),
    DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/abc_DEF-1',
    SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T0/B0/abc', PUBLISH: '1', KAKAO_REDIRECT_URI: 'http://localhost:28474/callback',
  }), []);
});

test('견본 .env에는 모든 설정이 있고 비밀 값은 비어 있다', () => {
  const sample = parseEnv(readFileSync(join(ROOT, '.env.example'), 'utf8'));
  assert.deepEqual(Object.keys(sample).sort(), ENV_SPEC.map(({ key }) => key).sort());
  for (const { key, secret } of ENV_SPEC) if (secret) assert.equal(sample[key], '', key);
  assert.deepEqual(checkEnv(sample), []);
});

test('설정마다 쓰임, 넣는 법, 비우면 생기는 일이 적혀 있다', () => {
  for (const item of ENV_SPEC) {
    for (const part of ['key', 'group', 'label', 'howto', 'whenEmpty']) assert.ok(item[part], `${item.key}.${part}`);
    assert.equal(typeof item.secret, 'boolean');
    assert.equal(item.required, false);
  }
});
