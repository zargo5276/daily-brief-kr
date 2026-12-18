import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { main, explainPort } from '../../tools/kakao-login.js';
import { BLOCKED_PORTS, SECRETS, TOKEN, memoryStores, settingsWith } from './helpers.js';

const CODE = 'sample-authorization-code';

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return BLOCKED_PORTS.has(port) ? freePort() : port;
}

// visit은 사람이 브라우저에서 하는 일을 흉내 낸다. 받은 카카오 주소에서 state와 돌아올 주소를 꺼내 쓴다.
async function login(visit, { answer, settings = {}, timeoutMs = 3_000 } = {}) {
  const port = await freePort();
  const stores = memoryStores();
  const lines = [];
  const calls = [];
  const write = (text) => { lines.push(String(text)); };
  let visited = Promise.resolve();
  const code = await main([], {
    settings: settingsWith({ ...SECRETS, KAKAO_REDIRECT_URI: `http://127.0.0.1:${port}/callback`, ...settings }),
    openStore: stores.openStore, timeoutMs, at: () => Date.parse('2026-12-17T00:00:00Z'),
    log: { info: write, ok: write, warn: write, error: write },
    fetch: async (url, options) => {
      calls.push({ url: String(url), form: Object.fromEntries(new URLSearchParams(options.body)) });
      return answer ? answer() : Response.json({ access_token: 'sample-access-token-L', expires_in: 21_599, refresh_token: 'sample-refresh-token-L', refresh_token_expires_in: 5_184_000, scope: 'talk_message' });
    },
    openUrl: (start) => {
      visited = (async () => {
        const first = await fetch(start, { redirect: 'manual' });
        const kakao = new URL(first.headers.get('location'));
        const back = (params, path) => {
          const url = new URL(path ?? kakao.searchParams.get('redirect_uri'), kakao.searchParams.get('redirect_uri'));
          url.search = new URLSearchParams(params);
          return fetch(url);
        };
        return visit({ kakao, back, state: kakao.searchParams.get('state') });
      })();
    },
  });
  const seen = await visited;
  return { code, seen, token: stores.files.get('kakao-token'), text: lines.join('\n'), calls, port };
}

test('로그인하면 토큰을 저장하고 0으로 끝난다', async () => {
  const result = await login(async ({ kakao, back, state }) => {
    assert.equal(kakao.origin + kakao.pathname, 'https://kauth.kakao.com/oauth/authorize');
    assert.equal(kakao.searchParams.get('scope'), 'talk_message');
    assert.ok(state.length >= 30);
    return (await back({ code: CODE, state })).text();
  });
  assert.equal(result.code, 0, result.text);
  assert.match(result.seen, /연결을 마쳤습니다/);
  assert.equal(result.token.refreshToken, 'sample-refresh-token-L');
  assert.equal(result.token.refreshExpiresAt, '2027-02-15T00:00:00.000Z');
  assert.equal(result.calls[0].form.code, CODE);
  assert.equal(result.calls[0].form.redirect_uri, `http://127.0.0.1:${result.port}/callback`);
  for (const secret of [SECRETS.KAKAO_REST_API_KEY, SECRETS.KAKAO_CLIENT_SECRET, CODE, 'sample-access-token-L', 'sample-refresh-token-L']) {
    assert.ok(!result.text.includes(secret) && !result.seen.includes(secret));
  }
});

test('state가 다른 요청은 무시하고 진짜 로그인을 계속 기다린다', async () => {
  const result = await login(async ({ back, state }) => {
    const bad = [await back({ code: 'other', state: 'wrong' }), await back({ code: 'other' }), await back({ error: 'access_denied' })];
    assert.deepEqual(bad.map((response) => response.status), [400, 400, 400]);
    assert.equal((await back({}, '/favicon.ico')).status, 404);
    await back({ code: CODE, state });
  });
  assert.equal(result.code, 0, result.text);
  assert.deepEqual(result.calls.map((call) => call.form.code), [CODE]);
});

test('동의를 거절하면 기다리지 않고 1로 끝난다', async () => {
  const result = await login(({ back, state }) => back({ error: 'access_denied', error_description: 'User denied access', state }));
  assert.equal(result.code, 1);
  assert.match(result.text, /동의를 취소했습니다/);
  assert.equal(result.token, undefined);
});

test('아무 일도 없으면 정한 시간 뒤 1로 끝난다', async () => {
  const result = await login(async () => {}, { timeoutMs: 300 });
  assert.equal(result.code, 1);
  assert.match(result.text, /기다렸지만 끝나지 않았습니다/);
});

test('토큰을 받지 못하면 이유와 고치는 방법을 적고 저장하지 않는다', async () => {
  const visit = ({ back, state }) => back({ code: CODE, state });
  const secret = await login(visit, { answer: () => Response.json({ error: 'invalid_client', error_code: 'KOE010', error_description: `bad ${SECRETS.KAKAO_CLIENT_SECRET}` }, { status: 401 }) });
  assert.equal(secret.code, 1);
  assert.match(secret.text, /KAKAO_CLIENT_SECRET/);
  assert.ok(!secret.text.includes(SECRETS.KAKAO_CLIENT_SECRET));
  assert.equal(secret.token, undefined);

  const noScope = await login(visit, { answer: () => Response.json({ access_token: 'a'.repeat(20), refresh_token: 'b'.repeat(20), scope: 'profile' }) });
  assert.equal(noScope.code, 1);
  assert.match(noScope.text, /메시지 전송에 동의하지 않았습니다/);
  assert.equal(noScope.token, undefined);
});

test('설정이 없거나 바깥 주소면 2로 끝난다', async () => {
  const never = () => assert.fail('브라우저를 열면 안 된다');
  assert.equal((await login(never, { settings: { KAKAO_REST_API_KEY: '' } })).code, 2);
  for (const address of ['https://example.com/callback', 'http://192.168.0.10:3000/callback', 'callback']) {
    const result = await login(never, { settings: { KAKAO_REDIRECT_URI: address } });
    assert.equal(result.code, 2, address);
  }
});

test('포트를 다른 프로그램이 쓰고 있으면 이유와 바꾸는 방법을 알린다', async () => {
  const taken = createServer();
  await new Promise((resolve) => taken.listen(0, '127.0.0.1', resolve));
  const { port } = taken.address();
  try {
    const result = await login(() => assert.fail(), { settings: { KAKAO_REDIRECT_URI: `http://localhost:${port}/callback` } });
    assert.equal(result.code, 1);
    assert.match(result.text, new RegExp(`${port}번 포트를 쓰고 있습니다`));
    assert.match(result.text, /KAKAO_REDIRECT_URI=http:\/\/localhost:\d+\/callback/);
    assert.match(result.text, /Redirect URI에 같은 주소를 더합니다/);
  } finally {
    taken.close();
  }
});

test('Windows가 예약한 포트면 예약 범위를 보는 방법을 알린다', async () => {
  const error = await explainPort({ code: 'EACCES' }, { host: '127.0.0.1', hostname: 'localhost', port: 5174, path: '/callback' }, 'win32');
  assert.match(error.fix, /netsh interface ipv4 show excludedportrange protocol=tcp/);
  assert.match(error.fix, /KAKAO_REDIRECT_URI=/);
});

test('확인 글은 로그인한 뒤에만 보낸다', async () => {
  const lines = [];
  const log = Object.fromEntries(['info', 'ok', 'warn', 'error'].map((key) => [key, (text) => lines.push(text)]));
  const sent = [];
  const fakeFetch = async (url) => {
    sent.push(new URL(url).host);
    return Response.json(String(url).includes('oauth') ? { access_token: 'sample-access-token-T', expires_in: 100 } : { result_code: 0 });
  };
  const settings = settingsWith(SECRETS);
  assert.equal(await main(['--test'], { settings, openStore: memoryStores().openStore, fetch: fakeFetch, log }), 1);
  assert.match(lines.join('\n'), /로그인을 아직 하지 않았습니다/);
  assert.deepEqual(sent, []);
  assert.equal(await main(['--test'], { settings, openStore: memoryStores({ 'kakao-token': TOKEN }).openStore, fetch: fakeFetch, log }), 0);
  // 가운데 것은 단추에 걸 디스코드 채널 주소를 묻는 요청이다.
  assert.deepEqual(sent, ['kauth.kakao.com', 'discord.com', 'kapi.kakao.com']);
});

test('GitHub에서 돌리면 새 로그인을 GitHub의 기록 위에 얹어 올린다', async () => {
  const { sendToGitHub } = await import('../../tools/kakao-login.js');
  const { openStore } = memoryStores({ 'kakao-token': { ...TOKEN, refreshToken: 'new-login' } });
  const calls = [];
  const vault = async (args) => {
    calls.push(args.join(' '));
    // GitHub에서 받은 옛 토큰이 이 컴퓨터의 것을 덮는다.
    if (args[0] === 'pull') openStore('kakao-token', null).set({ ...TOKEN, refreshToken: 'old-from-github' });
    if (args[0] === 'push') assert.equal(openStore('kakao-token', null).get().refreshToken, 'new-login');
    return 0;
  };
  const log = { info() {}, warn() {}, ok() {}, error() {} };
  await sendToGitHub({ settings: { STATE_KEY: 'x' }, openStore, log, vault });
  assert.deepEqual(calls, ['pull --theirs', 'push']);
  calls.length = 0;
  await sendToGitHub({ settings: {}, openStore, log, vault });
  assert.deepEqual(calls, [], '보관함 암호가 없으면 이 컴퓨터에만 둔다');
});
