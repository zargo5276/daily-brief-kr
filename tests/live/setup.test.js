// 준비 도움: 내 값으로 채운 안내와, 공개 키로만 하는 점검.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../../src/core/http.js';
import { TOKEN_PAGE, inspect, main } from '../../tools/live-setup.js';
import { SITE } from './helpers.js';

const KEY = 'sb_publishable_0123456789';
const env = { PUBLISH: '1', PAGES_BASE_URL: 'https://me.github.io/brief/', SUPABASE_URL: SITE, SUPABASE_PUBLISHABLE_KEY: KEY };
const fail = (status, body = null) => () => { throw new HttpError('거절', { status, body }); };
const ready = { login: () => ({ external: { github: true } }), table: fail(401), server: fail(401, { reason: 'login' }) };
const fake = (over = {}, calls = []) => {
  const answers = { ...ready, ...over };
  return {
    getJson: async (url, options) => { calls.push({ url, options }); return (url.includes('/auth/') ? answers.login : answers.table)(); },
    postJson: async (url, body, options) => { calls.push({ url, options, body }); return answers.server(); },
  };
};
async function go(http, more = env) {
  const lines = [];
  const put = (line) => lines.push(line);
  const code = await main([], { env: more, http, log: { info: put, ok: put, warn: put, error: put }, run: async () => ({ code: 0, stdout: 'https://github.com/me/my-brief.git\n' }) });
  return { code, text: lines.join('\n') };
}

test('내 값으로 채운 차례를 보이고, 로그인 토큰 없이 공개 키로만 확인한다', async () => {
  const calls = [];
  const { code, text } = await go(fake({}, calls));
  assert.equal(code, 0, text);
  for (const value of [`${SITE}/auth/v1/callback`, 'https://me.github.io/brief/', 'me/my-brief', TOKEN_PAGE]) assert.ok(text.includes(value), value);
  assert.doesNotMatch(text, /brief\/\/|undefined/);
  assert.equal(calls.length, 3);
  for (const { options } of calls) assert.deepEqual(options.headers, { apikey: KEY });
});

test('덜 된 것마다 고칠 차례를 알린다', async () => {
  const found = async (over) => (await inspect({ url: SITE, key: KEY }, fake(over))).filter((one) => !one.ok).map((one) => one.text);
  assert.deepEqual(await found({}), []);
  assert.match((await found({ login: () => ({ external: {} }) }))[0], /꺼져/);
  assert.match((await found({ table: () => [] }))[0], /읽을 수 있습니다/);
  assert.match((await found({ table: fail(404) }))[0], /표가 없습니다/);
  assert.match((await found({ server: fail(404) }))[0], /live가 없습니다/);
  assert.match((await found({ server: fail(500, { reason: 'setup' }) }))[0], /비밀 값/);
  assert.equal((await go(fake({ server: fail(404) }))).code, 1);
});

test('값이 모자라면 바깥에 묻지 않고 무엇이 필요한지 알린다', async () => {
  const calls = [];
  for (const key of Object.keys(env)) assert.equal((await go(fake({}, calls), { ...env, [key]: '' })).code, 2, key);
  assert.equal(calls.length, 0);
});
