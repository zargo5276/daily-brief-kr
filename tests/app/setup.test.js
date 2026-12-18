// 키 넣기, 내 조건, 다음에 할 일.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProfile, saveProfile } from '../../src/core/profile.js';
import { now } from '../../src/core/time.js';
import { buildPerson } from '../../src/benefits/person.js';
import { sendTest } from '../../src/notify/index.js';
import { settingsWith, memoryStores } from '../notify/helpers.js';
import { HttpError } from '../../src/core/http.js';
import { TEST_TEXT } from '../../src/app/api.js';
import { tempDir } from '../core/helpers.js';
import { DISCORD, KEY, openApp, until } from './helpers.js';

const keyOf = (answer, key) => answer.json().groups.flatMap((group) => group.keys).find((item) => item.key === key);
const values = (over = {}) => ({ nation: true, overwrite: true, values: { birthYear: '1998', 'finder.sido': '충청북도', 'finder.sgg': '청주시', ...over } });

test('키를 넣으면 .env의 그 줄만 바뀌고, 화면에는 들어 있다고만 나온다', async (t) => {
  const { get, post, home } = await openApp(t);
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').state, 'empty');
  // 앞뒤 빈칸, 따옴표, 이름까지 함께 복사해도 값만 남긴다.
  assert.equal((await post('keys/save', { key: 'DATA_GO_KR_KEY', value: `  DATA_GO_KR_KEY="${KEY}"\u200b ` })).status, 200);
  const saved = keyOf(await get('setup'), 'DATA_GO_KR_KEY');
  assert.equal(saved.state, 'set');
  assert.ok(!('value' in saved));
  const file = readFileSync(join(home, '.env'), 'utf8');
  assert.ok(file.split(/\r?\n/).includes(`DATA_GO_KR_KEY=${KEY}`));
  assert.match(file, /^# daily-brief-kr 설정/);
  assert.equal((await post('keys/remove', { key: 'DATA_GO_KR_KEY' })).status, 200);
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').state, 'empty');
  assert.ok(!readFileSync(join(home, '.env'), 'utf8').includes(KEY));
});

test('모양이 틀린 값, 빈 값, 모르는 이름은 저장하지 않는다', async (t) => {
  const { post, home } = await openApp(t);
  const tries = [
    ['DATA_GO_KR_KEY', 'abc%2Bdefghijklmnopqrstu', /Decoding/], ['DISCORD_WEBHOOK_URL', 'https://evil.example/api/webhooks/1/a', /모양이 아닙니다/], ['AI', 'gpt', /claude 또는 off/],
    ['AA_API_KEY', '   ', /비어 있습니다/], ['AA_API_KEY', 'a'.repeat(3000), /너무 깁니다/], ['AA_API_KEY', 'sample-line-one\nAI=claude', /한 줄/],
    ['STATE_KEY', 'a'.repeat(32), /바꿀 수 없는/], ['PATH', 'C:/evil', /바꿀 수 없는/], ['NODE_OPTIONS', '--require x', /바꿀 수 없는/], ['__proto__', 'x', /바꿀 수 없는/], [['AI'], 'claude', /바꿀 수 없는/],
  ];
  for (const [key, value, pattern] of tries) {
    const answer = await post('keys/save', { key, value });
    assert.equal(answer.status, 400, String(key));
    assert.match(answer.json().error, pattern);
  }
  assert.ok(!existsSync(join(home, '.env')));
});

test('실행할 파일의 자리에는 이 컴퓨터의 claude만 적을 수 있다', async (t) => {
  const { post, home } = await openApp(t);
  const good = join(home, 'claude.exe');
  const bad = join(home, 'other.exe');
  writeFileSync(good, '');
  writeFileSync(bad, '');
  for (const value of ['\\\\evil.example\\share\\claude.exe', '//evil.example/share/claude.exe', 'claude.exe', bad, join(home, 'none', 'claude.exe')]) {
    assert.equal((await post('keys/save', { key: 'CLAUDE_PATH', value })).status, 400, value);
  }
  assert.equal((await post('keys/save', { key: 'CLAUDE_PATH', value: good })).status, 200);
});

test('컴퓨터의 환경 변수에 있는 값은 바꿀 수 없다고 알린다', async (t) => {
  const { get, post } = await openApp(t, { env: { DATA_GO_KR_KEY: KEY } });
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').outside, true);
  for (const path of ['keys/save', 'keys/remove']) assert.match((await post(path, { key: 'DATA_GO_KR_KEY', value: `${KEY}x` })).json().error, /환경 변수/);
});

test('화면을 켜 둔 채 .env를 손으로 고쳐도 새 값을 쓴다', async (t) => {
  const { get, home } = await openApp(t);
  writeFileSync(join(home, '.env'), 'AI=claude\nCLAUDE_MODEL=claude-sample-model\nPUBLISH=0\n');
  const answer = await get('setup');
  assert.equal(keyOf(answer, 'AI').value, 'claude');
  // 목록에 없는 모델도 고른 것으로 보여야 저장할 때 사라지지 않는다.
  assert.ok(keyOf(answer, 'CLAUDE_MODEL').choices.some(({ value }) => value === 'claude-sample-model'));
  assert.equal(keyOf(answer, 'PUBLISH').state, 'empty');
  writeFileSync(join(home, '.env'), '');
  assert.equal(keyOf(await get('setup'), 'AI').state, 'empty');
});

test('연결 확인은 읽기만 하고, 실패하면 고치는 법을 알린다', async (t) => {
  const asked = [];
  let fail = false;
  const { post } = await openApp(t, {
    deps: {
      http: { getJson: async (url) => { asked.push(url); if (fail) throw new HttpError('api.odcloud.kr: 등록되지 않은 인증키 입니다.', { status: 401 }); return { data: [{}], totalCount: 10432 }; } },
      inspect: async () => ({ installed: true, version: '2.1.0', loggedIn: false, reason: '로그인이 풀렸습니다.', fix: '/login을 입력해 주세요.' }),
    },
  });
  assert.equal((await post('keys/check', { key: 'DATA_GO_KR_KEY' })).status, 400);
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  assert.match((await post('keys/check', { key: 'DATA_GO_KR_KEY' })).json().text, /10,432건/);
  fail = true;
  assert.match((await post('keys/check', { key: 'DATA_GO_KR_KEY' })).json().fix, /Decoding/);
  await post('keys/save', { key: 'AI', value: 'claude' });
  assert.deepEqual((await post('keys/check', { key: 'AI' })).json(), { ok: false, result: 'rejected', text: '로그인이 풀렸습니다.', fix: '/login을 입력해 주세요.', detail: '' });
  assert.equal((await post('keys/check', { key: 'KAKAO_CLIENT_SECRET' })).status, 400);
  assert.ok(asked.every((url) => url.startsWith('https://api.odcloud.kr/')));
});

test('다음에 할 일은 하나씩 나오고, 나중에로 미룰 수 있다', async (t) => {
  const { get, post } = await openApp(t);
  const next = async () => (await get('status')).json().next?.id;
  assert.equal(await next(), 'profile');
  await post('profile', values());
  assert.equal(await next(), 'benefits');
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  assert.equal(await next(), 'make');
  assert.equal((await post('skip', { id: 'make' })).status, 400);
  assert.equal((await post('skip', { id: '__proto__' })).status, 400);
  await post('keys/remove', { key: 'DATA_GO_KR_KEY' });
  await post('skip', { id: 'benefits' });
  assert.equal(await next(), 'make');
  const { features } = (await get('status')).json();
  assert.deepEqual(features.map(({ id, on }) => [id, on]), [['models', true], ['benefits', false], ['ai', false], ['channels', false]]);
});

test('조건을 저장하고 다시 열면 그대로 나오고, 사는 곳을 바꾸면 전에 살던 곳이 남지 않는다', async (t) => {
  const { get, post, home } = await openApp(t);
  const field = async (path) => (await get('profile')).json().groups.flatMap((group) => group.fields).find((item) => item.path === path).value;
  assert.equal((await get('profile')).json().state, 'missing');
  assert.equal((await post('profile', values({ regions: ['부산광역시'], 'finder.person': ['무직', '구직자·미취업'], 'finder.income': '180', 'finder.size': '1', 이상한칸: 1, __proto__: 1 }))).status, 200);
  const saved = JSON.parse(readFileSync(join(home, 'profile.json'), 'utf8'));
  assert.deepEqual(saved.regions, ['전국', '충청북도', '청주시', '부산광역시']);
  assert.deepEqual([saved.finder.income, saved.finder.person, '이상한칸' in saved], [180, ['구직자·미취업'], false]);
  assert.deepEqual(await field('regions'), ['부산광역시']);

  await post('profile', { nation: false, overwrite: true, values: { ...values().values, 'finder.sido': '경기도', 'finder.sgg': '수원시', regions: await field('regions') } });
  assert.deepEqual(loadProfile().profile.regions, ['경기도', '수원시', '부산광역시']);
  assert.equal((await get('profile')).json().nation, false);
});

test('틀린 칸이 있으면 저장하지 않고 어느 칸인지 알린다', async (t) => {
  const { post, home } = await openApp(t);
  const answer = await post('profile', values({ birthYear: '98', 'finder.income': '많음' }));
  assert.equal(answer.status, 400);
  assert.deepEqual(answer.json().fields.map(({ path }) => path), ['birthYear', 'finder.income']);
  assert.equal((await post('profile', { nation: false, values: {} })).json().fields[0].path, 'finder.sido');
  for (const body of [{}, { values: [] }, { values: 'x' }]) assert.equal((await post('profile', body)).status, 400);
  assert.ok(!existsSync(join(home, 'profile.json')));
});

test('견본의 값은 칸에 채우지 않고, 깨진 파일은 남겨 두고 새로 쓴다', async (t) => {
  const { get, post, home } = await openApp(t);
  copyFileSync(new URL('../../profile.example.json', import.meta.url), join(home, 'profile.json'));
  const sample = (await get('profile')).json();
  assert.equal(sample.state, 'sample');
  assert.ok(sample.groups.flatMap((group) => group.fields).every(({ path, value }) => !value?.length || path === 'regions'));
  assert.equal((await get('status')).json().next.id, 'profile');

  writeFileSync(join(home, 'profile.json'), '{ "birthYear": 1998,, }');
  assert.equal((await get('profile')).json().state, 'broken');
  assert.equal((await post('profile', values())).status, 200);
  assert.equal(loadProfile().ready, true);
  assert.ok(readdirSync(home).some((name) => name.startsWith('profile.json.broken-')));
});

test('양식에서 새로 적은 것과 겹치는 예전 답은 지우고, 나머지 답은 남긴다', async (t) => {
  const { post, get } = await openApp(t);
  await post('profile', values());
  saveProfile({ ...loadProfile().profile, answers: { 혼인: '기혼', '신혼부부': true, 무주택: false, '소득 구간': '50% 이하' } });
  await post('profile', values({ 'finder.marry': '1', 'finder.home': ['무주택'] }));
  assert.deepEqual(loadProfile().profile.answers, { '신혼부부': true, '소득 구간': '50% 이하' });
  assert.equal((await post('answers/remove', { key: '신혼부부' })).status, 200);
  assert.equal((await post('answers/remove', { key: 'constructor' })).status, 400);
  assert.deepEqual((await get('profile')).json().answers, [{ key: '소득 구간', value: '50% 이하' }]);
});

test('시험 메시지는 누른 때에만, 화면에 보여 준 그 글로 한 통 간다', async (t) => {
  const sent = [];
  const fetch = async (url, options) => { sent.push([String(url), options.body]); return Response.json({ id: '1' }); };
  const { get, post } = await openApp(t, { deps: { fetch } });
  assert.equal((await post('test', { channel: 'discord' })).status, 400);
  await post('keys/save', { key: 'DISCORD_WEBHOOK_URL', value: DISCORD });
  const { testText } = (await get('setup')).json();
  await get('preview');
  assert.equal(sent.length, 0);
  assert.equal((await post('test', { channel: 'discord' })).json().ok, true);
  assert.equal(sent.length, 1);
  assert.ok(sent[0][1].includes(testText));
  // 두 번 누른 것은 한 통만 보낸다.
  assert.equal((await post('test', { channel: 'discord' })).status, 429);
  assert.equal((await post('test', { channel: 'telegram' })).status, 400);
  assert.equal(sent.length, 1);

  // 카카오톡도 같은 글이다. 글이 바뀌면 화면에 보여 주는 글도 바꿔야 한다.
  const texts = [];
  const kakaoFetch = async (url, options) => {
    if (String(url).includes('kauth.kakao.com')) return Response.json({ access_token: 'sample-access-token-r1', token_type: 'bearer', expires_in: 21_599 });
    texts.push(JSON.parse(new URLSearchParams(options.body).get('template_object')).text);
    return Response.json({ result_code: 0 });
  };
  const kakaoToken = { accessToken: 'sample-access-token-1', accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshToken: 'sample-refresh-token-1', refreshExpiresAt: '2099-01-01T00:00:00.000Z', savedAt: '2026-01-01T00:00:00.000Z' };
  const kakaoSettings = settingsWith({ KAKAO_REST_API_KEY: '0123456789abcdef0123456789abcdef', KAKAO_CLIENT_SECRET: 'sampleKakaoClientSecretValue' });
  assert.deepEqual(await sendTest({ settings: kakaoSettings, channel: 'kakao', openStore: memoryStores({ 'kakao-token': kakaoToken }).openStore, outboxDir: tempDir(t), fetch: kakaoFetch }), { ok: true });
  assert.equal(texts.length, 1);
  assert.ok(texts[0].includes(TEST_TEXT), texts[0]);
});

test('카카오 로그인의 진행과 실패 이유를 보여 준다', async (t) => {
  let done;
  const { get, post } = await openApp(t, { deps: { kakaoLogin: ({ log }) => { log.info('브라우저를 엽니다.'); return new Promise((resolve) => { done = () => { log.error('동의를 취소했습니다.'); resolve(1); }; }); } } });
  assert.equal((await post('kakao/login')).status, 400);
  await post('keys/save', { key: 'KAKAO_REST_API_KEY', value: '0123456789abcdef0123456789abcdef' });
  assert.equal((await post('kakao/login')).status, 200);
  assert.equal((await post('kakao/login')).status, 409);
  assert.deepEqual((await get('kakao/login')).json().job.lines, ['브라우저를 엽니다.']);
  done();
  const job = await until(async () => { const { job: now } = (await get('kakao/login')).json(); return now.running ? null : now; });
  assert.equal(job.ok, false);
  assert.equal(job.lines.at(-1), '[오류] 동의를 취소했습니다.');
});

test('"해당하는 것이 없음"은 비워 둔 것(모름)과 다르게 저장되고, 판정에서도 아닌 것으로 쓰인다', async (t) => {
  const { get, post } = await openApp(t);
  const read = async () => (await get('profile')).json();
  const fieldOf = (form, path) => form.groups.flatMap((group) => group.fields).find((item) => item.path === path);
  const traits = () => buildPerson(loadProfile().profile, { today: now(), medianIncome: {} }).traits;

  await post('profile', values());
  assert.equal((await read()).traitsUnknown, true);
  assert.equal(traits().JA0313, null); // 농업인인지 모른다

  saveProfile({ ...loadProfile().profile, answers: { '하는 일': '직장인', 신혼부부: true } });
  assert.equal((await post('profile', { ...values({ 'finder.size': '1' }), none: ['finder.person', 'finder.home', '__proto__'] })).status, 200);
  const form = await read();
  assert.deepEqual([form.traitsUnknown, fieldOf(form, 'finder.person').none, fieldOf(form, 'finder.home').none], [false, true, true]);
  assert.deepEqual(form.answers, [{ key: '신혼부부', value: '예' }]); // 특성마다의 "아니오"를 줄줄이 보이지 않는다
  assert.deepEqual([traits().JA0313, traits().JA0328, traits().JA0412, traits().JA0404], [false, false, false, true]); // 혼자 사는 것은 가구원 수로 안다

  // 하나라도 고르면 "없음"이 풀리고, 그때 적은 "아니오"도 사라진다.
  await post('profile', { ...values({ 'finder.person': ['농업인'] }), none: ['finder.person'] });
  const after = await read();
  assert.deepEqual([fieldOf(after, 'finder.person').none, fieldOf(after, 'finder.home').none], [false, false]);
  assert.deepEqual(loadProfile().profile.answers, { 신혼부부: true });
});
