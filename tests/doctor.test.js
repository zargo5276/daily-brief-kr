import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../src/doctor.js';
import { emptyProfile, loadProfile } from '../src/core/profile.js';
import { openStore as openFileStore } from '../src/core/store.js';
import { now } from '../src/core/time.js';
import { captureLog, tempDir } from './core/helpers.js';

const SECRETS = {
  DATA_GO_KR_KEY: 'secret-data-key-0123456789', AA_API_KEY: 'secret-aa-key-0123', DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/secret-discord',
  KAKAO_REST_API_KEY: '0123456789abcdef0123456789abcdef',
};
const ready = { profile: emptyProfile(), errors: [], warnings: [], missing: false, broken: false, sample: false, ready: true };
const signedIn = async () => ({ installed: true, version: '2.1.348', loggedIn: true, expiresAt: '2027-01-14T00:00:00Z', reason: '', fix: '' });

async function doctor(t, { args = [], env = {}, ...deps } = {}) {
  const home = tempDir(t);
  const log = captureLog();
  const code = await main(args, {
    log, env: { BRIEF_HOME: home, ...env }, now: now('2026-12-17T07:00+09:00'), inspect: signedIn,
    loadProfile: () => loadProfile(join(home, 'profile.json')), openStore: (name, fallback) => openFileStore(name, fallback, { dir: join(home, 'data') }), ...deps,
  });
  return { code, text: log.text() };
}

test('첫 실행: 아무것도 없어도 고칠 것이 아니라 켤 수 있는 것으로 보여 준다', async (t) => {
  const { code, text } = await doctor(t);
  assert.equal(code, 0);
  assert.match(text, /\[켜짐\] AI 모델 소식/);
  assert.match(text, /\[꺼짐\] 내 조건에 맞는 지원금/);
  assert.match(text, /data\.go\.kr/);
  assert.ok(!text.includes('[고침 필요]') || /고칠 곳이 없습니다/.test(text));
});

test('키의 값을 보여 주지 않는다', async (t) => {
  // 카카오톡은 로그인해 둔 것으로 둔다. 토큰도 화면에 나오면 안 된다.
  const kakaoToken = { accessToken: 'secret-access-token', refreshToken: 'secret-refresh-token' };
  const signedInKakao = (name, fallback) => (name === 'kakao-token' ? { get: () => kakaoToken, set: () => {} } : { get: () => structuredClone(fallback), set: () => {} });
  const { code, text } = await doctor(t, { env: { AI: 'claude', ...SECRETS }, loadProfile: () => ready, openStore: signedInKakao });
  assert.equal(code, 0, text);
  for (const value of [...Object.values(SECRETS), ...Object.values(kakaoToken)]) assert.ok(!text.includes(value));
  assert.ok(!/secret/.test(text));
  assert.match(text, /알림 보내기: 디스코드, 카카오톡/);
  assert.match(text, /\[켜짐\] 내 조건에 맞는 지원금/);
});

test('모양이 틀린 키, 조건 없는 지원금 키, 오래된 Node는 고칠 것으로 알리고 2로 끝난다', async (t) => {
  const wrong = await doctor(t, { env: { DISCORD_WEBHOOK_URL: 'https://example.com/secret' } });
  assert.equal(wrong.code, 2);
  assert.match(wrong.text, /웹후크 주소의 모양이 아닙니다/);
  assert.ok(!wrong.text.includes('example.com/secret'));

  const noProfile = await doctor(t, { env: { DATA_GO_KR_KEY: SECRETS.DATA_GO_KR_KEY } });
  assert.equal(noProfile.code, 2);
  assert.match(noProfile.text, /profile\.example\.json을 복사/);

  const old = await doctor(t, { nodeVersion: '20.11.0' });
  assert.equal(old.code, 2);
  assert.match(old.text, /22 이상/);
});

test('Claude: 설치 안 됨, 로그인 안 됨, 곧 만료, 확인 못 함을 나눠 알린다', async (t) => {
  const env = { AI: 'claude' };
  const look = (state) => doctor(t, { env, inspect: async () => ({ ...(await signedIn()), ...state }) });
  const missing = await look({ installed: false, reason: '찾지 못했습니다', fix: '설치해 주세요' });
  assert.deepEqual([missing.code, /설치해 주세요/.test(missing.text)], [2, true]);
  const out = await look({ loggedIn: false, reason: '로그인이 풀렸습니다', fix: '/login' });
  assert.deepEqual([out.code, /\/login/.test(out.text)], [2, true]);
  const soon = await look({ expiresAt: '2026-12-20T00:00:00Z' });
  assert.deepEqual([soon.code, /2026-12-20쯤 끝납니다/.test(soon.text)], [0, true]);
  assert.match((await look({ loggedIn: null })).text, /확인하지 못했습니다/);
});

test('깨진 조건 파일의 줄 번호를 알리고, GitHub에서는 조건의 내용을 적지 않는다', async (t) => {
  const file = join(tempDir(t), 'profile.json');
  writeFileSync(file, '{\n  "birthYear": 1999\n  "gender": "여성"\n}');
  const broken = await doctor(t, { loadProfile: () => loadProfile(file) });
  assert.equal(broken.code, 2);
  assert.match(broken.text, /3번째 줄/);

  writeFileSync(file, '{"finder":{"person":["특이한말"]}}');
  assert.match((await doctor(t, { loadProfile: () => loadProfile(file) })).text, /특이한말/);
  const cloud = await doctor(t, { env: { GITHUB_ACTIONS: 'true' }, loadProfile: () => loadProfile(file) });
  assert.ok(!cloud.text.includes('특이한말'));
  assert.match(cloud.text, /1곳/);
});

test('--online: 접속해 보고 막힌 곳을 알리며, 글을 보내지 않는다', async (t) => {
  const calls = [];
  const http = {
    getJson: async (url) => {
      calls.push(url);
      if (url.includes('odcloud')) throw new Error('키를 받아들이지 않았습니다 (401)');
      return { data: [1, 2] };
    },
    getText: async (url) => { calls.push(url); return 'a,b'; },
  };
  const claude = { enabled: false };
  const { code, text } = await doctor(t, { args: ['--online'], env: SECRETS, loadProfile: () => ready, http, claude });
  assert.equal(code, 1);
  assert.match(text, /모델 2개/);
  assert.match(text, /보조금24\): 키를 받아들이지 않았습니다/);
  // 디스코드는 웹후크 주소를 읽기만 한다(http에는 읽는 함수만 있어 글을 보낼 수 없다). 카카오톡에는 묻지 않는다.
  assert.match(text, /디스코드 채널: 주소가 살아 있습니다/);
  assert.ok(calls.includes(SECRETS.DISCORD_WEBHOOK_URL));
  assert.ok(!calls.some((url) => url.includes('kakao')));
  assert.ok(!text.includes('secret'));
});

test('인터넷에 묻지 않는 것이 기본이고, 모르는 옵션은 2로 끝난다', async (t) => {
  const http = { getJson: () => assert.fail('접속하면 안 된다'), getText: () => assert.fail('접속하면 안 된다') };
  assert.equal((await doctor(t, { http })).code, 0);
  assert.equal((await doctor(t, { args: ['--nope'] })).code, 2);
});
