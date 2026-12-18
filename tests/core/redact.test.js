import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../../src/core/paths.js';
import { addSecret, redact, safeReason, stripQueries } from '../../src/core/redact.js';
import { createLog } from '../../src/core/log.js';
import { createIssues } from '../../src/core/issues.js';
import { withEnv } from './helpers.js';

const KEY = 'a1B2+c3/D4e5==zz9';

test('환경 변수의 비밀 값을 원래 모양과 주소용으로 바뀐 모양 모두 가린다', () => {
  const env = { DATA_GO_KR_KEY: KEY };
  for (const form of [KEY, encodeURIComponent(KEY), new URLSearchParams({ k: KEY }).toString().slice(2)]) {
    const out = redact(`앞 ${form} 뒤`, env);
    assert.equal(out, '앞 [가림] 뒤');
  }
});

test('이 프로그램이 모르는 이름이라도 비밀을 뜻하면 가리고, 공개되는 설정은 두며, 짧은 값은 건드리지 않는다', () => {
  const env = { ANTHROPIC_API_KEY: 'super-secret-1', SUPABASE_PUBLISHABLE_KEY: 'public-value-1', X_TOKEN: 'a', PATH: 'C:/Windows/System32' };
  assert.equal(redact('super-secret-1 public-value-1 a C:/Windows/System32', env), '[가림] public-value-1 a C:/Windows/System32');
});

test('환경 변수에 없어도 모양으로 알아보는 비밀 값을 가린다', () => {
  const cases = [
    'https://discord.com/api/webhooks/1234567890/abcDEF-ghi_123',
    'https://discord.com/api/v10/webhooks/1234567890/abcDEF-ghi_123?wait=true',
    'https://hooks.slack.com/services/T000/B000/abcDEFghi123',
    'sk-ant-oat01-abcDEFghi123',
    'Authorization: Bearer abcDEFghi123',
    'Authorization: Infuser abcDEFghi123',
    'https://api.example.com/a?page=1&serviceKey=abcDEFghi123',
    '{"access_token":"abcDEFghi123","expires_in":1}',
    'refresh_token=abcDEFghi123&x=1',
  ];
  for (const text of cases) assert.ok(!/abcDEF/.test(redact(text, {})), text);
});

test('실행하며 얻은 비밀 값도 더해서 가린다', () => {
  addSecret('kakao-runtime-token');
  assert.equal(redact('x kakao-runtime-token', {}), 'x [가림]');
});

test('긴 비밀 값이 짧은 비밀 값을 품고 있어도 나머지가 남지 않는다', () => {
  assert.equal(redact('abcdefgh-rest', { A_KEY: 'abcdefgh', B_KEY: 'abcdefgh-rest' }), '[가림]');
});

test('주소의 물음표 뒤를 버리고 문장은 남긴다', () => {
  assert.equal(stripQueries('실패 https://a.kr/b?x=1&y=2 (500)'), '실패 https://a.kr/b (500)');
});

test('이유는 한 줄로 줄이고 300자를 넘지 않는다', () => {
  assert.equal(safeReason(new Error('가\n  나'), {}), '가 나');
  assert.equal(safeReason('', {}), '이유를 알 수 없음');
  assert.equal(safeReason('가'.repeat(500), {}).length, 300);
});

test('이유에 든 파일 자리에서 컴퓨터 사용자의 이름이 드러나지 않는다', () => {
  const text = safeReason(`Cannot find ${join(ROOT, 'src', 'x.js')} from ${pathToFileURL(join(ROOT, 'y.js')).href} and ${join(homedir(), 'z')}`, {});
  assert.ok(!text.includes(homedir()) && !text.includes(ROOT), text);
  assert.match(text, /^Cannot find \.[\\/]src[\\/]x\.js from \.\/y\.js and ~/);
});

test('터미널 기록과 막힌 것 목록에 비밀 값이 나오지 않는다', async (t) => {
  withEnv(t, { DATA_GO_KR_KEY: KEY });
  let written = '';
  const stream = { write: (text) => { written += text; } };
  const log = createLog({ out: stream, err: stream });
  for (const method of ['info', 'ok', 'warn', 'error']) log[method](`값은 ${KEY}`);
  assert.ok(!written.includes(KEY));

  const issues = createIssues();
  await issues.run('자료', () => { throw new Error(`https://a.kr/b?k=${encodeURIComponent(KEY)} ${KEY}`); }, null, { fix: `키 ${KEY}` });
  assert.ok(!JSON.stringify(issues.list).includes(KEY));
  assert.ok(!JSON.stringify(issues.list).includes(encodeURIComponent(KEY)));
});
