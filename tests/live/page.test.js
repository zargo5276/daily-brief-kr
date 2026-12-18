// 공개 페이지에 실리는 것과 브라우저 코드.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { readLiveConfig } from '../../src/live/config.js';
import { buildSite } from '../../src/site/index.js';
import { day, demoResults, profile, readAll, tempDir } from '../site/helpers.js';
import { SITE, good } from './helpers.js';

const KEY = 'sb_publishable_0123456789';
const source = readFileSync(new URL('../../src/site/client/live.js', import.meta.url), 'utf8');
const sandbox = vm.createContext({ URL, URLSearchParams });
vm.runInContext(source, sandbox);
const live = sandbox.BriefLive;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('두 값이 모두 있고 공개 페이지일 때만 나타난다. 아니면 흔적이 없다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const config = readLiveConfig({ SUPABASE_URL: `${SITE}/`, SUPABASE_PUBLISHABLE_KEY: KEY });
  const outDir = tempDir(t);
  const build = (more) => buildSite({ day, benefits, models, finder, profile, mode: 'public', outDir, ...more });

  await build({ live: config });
  const home = readFileSync(join(outDir, 'index.html'), 'utf8');
  assert.match(home, new RegExp(`<div class="live" data-live data-url="${SITE}" data-key="${KEY}" hidden>`));
  assert.match(home, new RegExp(`connect-src ${SITE}(?:;|&quot;|")`));
  assert.match(home, /<script[^>]+src="assets\/live\.js"/);
  assert.doesNotMatch(home, /<script[^>]+src="https?:|unsafe-inline/);
  for (const [name, text] of Object.entries(readAll(outDir))) if (!['index.html', 'assets/live.js', 'assets/live.css'].includes(name)) assert.doesNotMatch(text, /supabase|data-live/i, name);

  await build({ live: null });
  for (const [name, text] of Object.entries(readAll(outDir))) assert.doesNotMatch(text, /supabase|data-live|BriefLive|지금 소식 받기/i, name);
  assert.ok(!existsSync(join(outDir, 'assets', 'live.js')) && !existsSync(join(outDir, 'assets', 'live.css')));

  const mine = tempDir(t);
  await buildSite({ day, benefits, models, finder, profile, mode: 'private', outDir: mine, live: config });
  assert.doesNotMatch(JSON.stringify(readAll(mine)), /supabase\.co|data-live/);
});

test('하나라도 비었거나 비밀 키이면 켜지 않는다', () => {
  const jwt = (role) => `e30.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.sig`;
  const read = (url, key) => readLiveConfig({ SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key });
  for (const [url, key] of [['', KEY], [SITE, ''], [SITE, 'sb_secret_0123456789'], [SITE, jwt('service_role')], ['https://evil.example', KEY], [`${SITE}.evil.com`, KEY], [`${SITE}; script-src *`, KEY], ['http://abc.supabase.co', KEY]]) assert.equal(read(url, key), null, `${url} ${key}`);
  assert.deepEqual(read(SITE, jwt('anon')), { url: SITE, key: jwt('anon') });
});

test('로그인한 뒤에는 늘 이 페이지로 돌아온다. 주소에 적힌 다른 곳은 쓰지 않는다', () => {
  for (const extra of ['', '?redirect_to=https://evil.example', '?next=//evil.example#https://evil.example']) {
    const back = live.backTo(new URL(`https://me.github.io/brief/index.html${extra}`));
    assert.equal(back, 'https://me.github.io/brief/');
    const login = new URL(live.loginAddress(SITE, back, 'challenge'));
    assert.equal(login.origin, SITE);
    assert.deepEqual([login.searchParams.get('redirect_to'), login.searchParams.get('code_challenge_method')], [back, 's256']);
  }
});

test('주소에 붙은 토큰은 쓰지 않고, 주소에 적힌 글은 화면으로 옮기지 않는다', () => {
  const read = (search, hash = '') => plain(live.readReturn({ search, hash }));
  assert.deepEqual(read('?code=abcd-1234-efgh'), { code: 'abcd-1234-efgh', error: false, dirty: true });
  assert.deepEqual(read('?code=<script>'), { code: '', error: false, dirty: true });
  assert.deepEqual(read('', '#access_token=남의토큰'), { code: '', error: false, dirty: true });
  assert.deepEqual(read('?error=x&error_description=전화하세요'), { code: '', error: true, dirty: true });
  assert.deepEqual(read('?utm=1'), { code: '', error: false, dirty: false });
  assert.doesNotMatch(source, /error_description|innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(|localStorage|refresh_token/);
});

test('결과의 링크는 https만 남기고, 모양이 다르면 실패로 본다', () => {
  const bad = live.readResult({ ...good, news: [{ title: 'a', url: 'javascript:alert(1)' }, { title: 'b', url: 'https://u:p@a.kr/' }, { title: 'c', url: 'https://a.kr/' }], models: [null, { name: 7, score: 71 }] });
  assert.deepEqual(plain(bad.news.map((one) => one.url)), ['', '', 'https://a.kr/']);
  assert.deepEqual(plain(bad.models[1]), { name: '', company: '', date: '', output: null });
  for (const value of [null, {}, { ...good, version: 2 }, { ...good, digest: ['a', 'b'] }, { ...good, digest: [1, 2, 3] }, { ...good, at: 'x' }]) {
    assert.equal(live.readResult(value), null);
    assert.equal(live.stateOf({ status: 'done', result: value }, 0), 'failed');
  }
});

test('기다린 시간과 거절 이유로 상태를 정하고, 상태마다 할 말과 할 일이 있다', () => {
  const at = (status, minutes) => live.stateOf({ status }, minutes * 60_000);
  assert.deepEqual([at('waiting', 0), at('working', 1), at('working', 4), at('waiting', 13), at('failed', 1)], ['waiting', 'working', 'slow', 'lost', 'failed']);
  assert.deepEqual(['wait', 'person_day', 'everyone_day', 'not_allowed', 'login', 'github', 'constructor', undefined].map(live.refusedAs), ['cooling', 'person_day', 'everyone_day', 'not_allowed', 'expired', 'setup', 'failed', 'failed']);
  for (const state of live.states) {
    const view = live.viewOf(state, { login: 'kim' });
    assert.match(view.say, /다\.|요\./, state);
    assert.doesNotMatch(view.say, /undefined/);
    if (!['not_web', 'no_storage'].includes(state)) assert.ok(view.button.label, state);
  }
  assert.match(live.viewOf('not_allowed', { login: 'kim' }).say, /kim 계정.*주인에게/);
  assert.deepEqual([live.span(59.2), live.span(60), live.span(-3)], ['1분 0초', '1분 0초', '0초']);
});
