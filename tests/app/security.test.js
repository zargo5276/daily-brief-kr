// 다른 웹 페이지나 다른 프로그램이 관리 화면을 몰래 쓰려는 것을 흉내 낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_BODY, askRunning, createAppServer } from '../../src/app/server.js';
import { DISCORD, KEY, openApp, send } from './helpers.js';

const READS = ['status', 'setup', 'profile', 'today', 'make', 'preview', 'kakao/login', 'schedule'];
const WRITES = ['keys/save', 'keys/remove', 'keys/check', 'kakao/login', 'profile', 'answers/add', 'answers/remove', 'marks', 'make', 'test', 'page/open', 'skip', 'quit'];
const OTHER_HOME = 'C:/다른/폴더';

test('이 컴퓨터의 다른 주소로는 연결되지 않는다', async (t) => {
  const { port, app } = await openApp(t);
  assert.match(app.address(), /^http:\/\/127\.0\.0\.1:\d+$/);
  const outside = Object.values(networkInterfaces()).flat().filter((item) => item.family === 'IPv4' && !item.internal);
  for (const { address } of outside) {
    const connected = await new Promise((resolve) => {
      const socket = connect({ host: address, port, timeout: 700 }, () => { socket.destroy(); resolve(true); });
      for (const event of ['error', 'timeout']) socket.on(event, () => { socket.destroy(); resolve(false); });
    });
    assert.equal(connected, false, `${address}로 열려 있다`);
  }
});

test('이름을 바꿔 들어오는 요청(DNS rebinding)을 화면까지 모두 막는다', async (t) => {
  const { raw, token, port, json } = await openApp(t);
  for (const Host of ['evil.example', `evil.example:${port}`, `localhost:${port}`, `127.0.0.1.evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `[::1]:${port}`, '']) {
    for (const path of ['/', '/app/main.js', '/api/status']) {
      const answer = await raw({ path, headers: { Host, 'X-Brief-Token': token } });
      assert.equal(answer.status, 403, `${Host} ${path}`);
    }
    const write = await raw({ method: 'POST', path: '/api/skip', headers: { ...json, Host, 'X-Brief-Token': token }, body: '{"id":"ai"}' });
    assert.equal(write.status, 403);
  }
});

test('다른 페이지에서 보낸 요청은 토큰을 알아도 받지 않는다', async (t) => {
  const { raw, token, json, port } = await openApp(t);
  const body = '{"id":"ai"}';
  for (const Origin of ['https://evil.example', 'null', `http://localhost:${port}`, `https://127.0.0.1:${port}`, `http://127.0.0.1:${port + 1}`, `http://127.0.0.1:${port}.evil.example`]) {
    assert.equal((await raw({ method: 'POST', path: '/api/skip', headers: { ...json, Origin, 'X-Brief-Token': token }, body })).status, 403, Origin);
    assert.equal((await raw({ path: '/api/profile', headers: { Origin, 'X-Brief-Token': token } })).status, 403, Origin);
  }
  // 브라우저가 붙이는 표시. 같은 컴퓨터의 다른 포트(same-site)도 다른 페이지다.
  for (const site of ['cross-site', 'same-site', 'none']) {
    assert.equal((await raw({ path: '/api/profile', headers: { 'Sec-Fetch-Site': site, 'X-Brief-Token': token } })).status, 403, site);
  }
  const { Origin, ...withoutOrigin } = json;
  assert.equal((await raw({ method: 'POST', path: '/api/skip', headers: { ...withoutOrigin, 'X-Brief-Token': token }, body })).status, 403);
  // 다른 페이지가 미리 물어보는 요청(preflight)에 허락하는 머리말을 주지 않는다.
  const ask = await raw({ method: 'OPTIONS', path: '/api/skip', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-brief-token' } });
  assert.equal(ask.status, 403);
  assert.ok(!Object.keys(ask.headers).some((name) => name.startsWith('access-control')));
});

test('토큰이 없거나 틀리면 읽기도 바꾸기도 되지 않는다', async (t) => {
  const { raw, json, token } = await openApp(t);
  for (const wrong of [undefined, '', 'x', token.slice(0, -1), `${token}x`, token.toUpperCase()]) {
    const headers = wrong === undefined ? {} : { 'X-Brief-Token': wrong };
    for (const path of READS) assert.equal((await raw({ path: `/api/${path}`, headers })).status, 401, path);
    for (const path of WRITES) assert.equal((await raw({ method: 'POST', path: `/api/${path}`, headers: { ...json, ...headers }, body: '{}' })).status, 401, path);
  }
  // 주소나 쿠키에 실은 토큰은 쳐주지 않는다.
  assert.equal((await raw({ path: `/api/status?token=${token}`, headers: { Cookie: `token=${token}; brief-app-token=${token}` } })).status, 401);
});

test('처음 여는 번호는 한 번만 쓸 수 있고, 실행마다 토큰이 다르다', async (t) => {
  const first = await openApp(t);
  const second = await openApp(t);
  assert.notEqual(first.token, second.token);
  assert.ok(first.token.length >= 43);
  assert.equal((await second.raw({ path: '/api/status', headers: { 'X-Brief-Token': first.token } })).status, 401);

  const code = new URL(first.app.entryUrl()).hash.slice(1);
  assert.equal((await first.enter('틀린 번호')).status, 401);
  assert.equal((await first.enter(code, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await first.enter(code)).status, 200);
  assert.equal((await first.enter(code)).status, 401);
  for (const wrong of [null, 1, [code], { code }, '']) assert.equal((await first.enter(wrong)).status, 401);
  // 터미널에는 토큰이 아니라 다음에 쓸 번호만 나온다.
  assert.ok(!first.log.text().includes(first.token));
  assert.ok(first.log.text().includes(new URL(first.app.entryUrl()).hash));
});

test('바꾸는 일은 GET으로도, 양식 보내기로도 되지 않는다', async (t) => {
  const { raw, token, json, get, home } = await openApp(t);
  const headers = { 'X-Brief-Token': token };
  for (const path of WRITES.filter((name) => !READS.includes(name))) assert.equal((await raw({ path: `/api/${path}`, headers })).status, 404, path);
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
    assert.equal((await raw({ method: 'POST', path: '/api/skip', headers: { ...json, ...headers, 'Content-Type': type }, body: '{"id":"ai"}' })).status, 415, type);
  }
  for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD']) assert.equal((await raw({ method, path: '/api/status', headers })).status, 405, method);
  await get('today');
  await get('profile');
  assert.ok(!existsSync(join(home, '.env')) && !existsSync(join(home, 'profile.json')) && !existsSync(join(home, 'data')));
});

test('너무 큰 본문과 잘못된 JSON을 거절하고, 그 뒤에도 잘 돈다', async (t) => {
  const { raw, json, token, get, port } = await openApp(t);
  const headers = { ...json, 'X-Brief-Token': token };
  const big = JSON.stringify({ id: 'a'.repeat(MAX_BODY) });
  assert.equal((await raw({ method: 'POST', path: '/api/skip', headers: { ...headers, 'Content-Length': Buffer.byteLength(big) }, body: big })).status, 413);
  // 길이를 알리지 않고 조금씩 보내도 정한 양에서 멈춘다.
  const chunked = await new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    let text = '';
    socket.on('data', (data) => { text += data; });
    socket.on('close', () => resolve(text));
    socket.on('error', () => resolve(text));
    socket.write(`POST /api/skip HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${json.Origin}\r\nContent-Type: application/json\r\nX-Brief-Token: ${token}\r\nTransfer-Encoding: chunked\r\n\r\n`);
    for (let i = 0; i < 20; i += 1) socket.write(`1000\r\n${'a'.repeat(4096)}\r\n`);
  });
  assert.match(chunked, /^HTTP\/1\.1 413/);
  for (const body of ['', '{', '[]', 'null', '"글"', '1']) assert.equal((await raw({ method: 'POST', path: '/api/skip', headers, body })).status, 400, body);
  assert.equal((await get('status')).status, 200);
});

test('주소로 다른 파일을 꺼낼 수 없다', async (t) => {
  const { raw, token, home, port } = await openApp(t);
  writeFileSync(join(home, '.env'), `DATA_GO_KR_KEY=${KEY}\n`);
  for (const path of ['/.env', '/../.env', '/app/../../.env', '/assets/../../../.env', '/app/%2e%2e/%2e%2e/.env', '/app/..%5c..%5c.env', '/profile.json', '/data/latest.json', '/app/server.js', '/app/', '/assets/fonts/', '//etc/passwd', '/app/main.js/', '/__proto__', '/app/constructor', '/api/__proto__', '/api/../.env']) {
    const answer = await raw({ path, headers: { 'X-Brief-Token': token } });
    assert.equal(answer.status, 404, path);
    assert.ok(!answer.text.includes(KEY));
  }
  // 다른 서버를 거쳐 달라는 요청과 지나치게 긴 주소.
  assert.equal((await send(port, { path: 'http://evil.example/' })).status, 400);
  assert.equal((await raw({ path: `/${'a'.repeat(5000)}` })).status, 400);
});

test('모든 답에 보안 머리말이 있고, 화면에는 그 자리에 적은 스크립트와 모양이 없다', async (t) => {
  const { raw } = await openApp(t);
  for (const path of ['/', '/app/main.js', '/assets/site.css', '/api/status', '/없는곳'.replace('없는곳', 'none')]) {
    const { headers } = await raw({ path });
    const policy = headers['content-security-policy'];
    for (const line of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'", "require-trusted-types-for 'script'"]) assert.ok(policy.includes(line), `${path} ${line}`);
    assert.ok(!/unsafe|\*|https?:/.test(policy));
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(headers['cache-control'], 'no-store');
    assert.equal(headers['set-cookie'], undefined);
  }
  const page = (await raw({ path: '/' })).text;
  assert.ok(!/<script>|<style|\sstyle=|\son\w+=|javascript:/i.test(page));
  for (const name of ['boot', 'main', 'dom', 'start', 'today', 'profile', 'setup']) {
    const code = readFileSync(new URL(`../../src/app/client/${name}.js`, import.meta.url), 'utf8');
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|\.style\b/.test(code), name);
  }
});

test('비밀 값은 어느 답, 오류, 터미널에도 나오지 않는다', async (t) => {
  const seen = [];
  const { get, post, log, home } = await openApp(t, {
    deps: { http: { getJson: async (url, options) => { throw new Error(`실패 ${url} ${JSON.stringify(options)}`); } } },
  });
  const note = (answer) => { seen.push(answer.text); return answer; };
  for (const [key, value] of [['DATA_GO_KR_KEY', KEY], ['DISCORD_WEBHOOK_URL', DISCORD], ['KAKAO_CLIENT_SECRET', 'sampleKakaoClientSecretValue'], ['AA_API_KEY', 'sample-aa-key-0123456789']]) {
    assert.equal(note(await post('keys/save', { key, value })).status, 200);
  }
  for (const key of ['DATA_GO_KR_KEY', 'DISCORD_WEBHOOK_URL', 'AA_API_KEY']) assert.equal(note(await post('keys/check', { key })).json().ok, false);
  // 모양이 틀린 값을 넣었을 때의 오류와, 지운 뒤의 답에도 나오지 않는다.
  assert.equal(note(await post('keys/save', { key: 'DISCORD_WEBHOOK_URL', value: 'https://wrong.example/sample-wrong-secret' })).status, 400);
  assert.equal(note(await post('keys/save', { key: 'AA_API_KEY', value: 'sample-first-line\nsample-second-line' })).status, 400);
  for (const path of READS) note(await get(path));
  note(await post('keys/remove', { key: 'AA_API_KEY' }));
  note(await get('setup'));
  const all = seen.join('\n') + log.text();
  for (const secret of [KEY, encodeURIComponent(KEY), 'sample-Discord_webhook-part', 'sampleKakaoClientSecretValue', 'sample-aa-key-0123456789', 'sample-wrong-secret', 'sample-second-line']) assert.ok(!all.includes(secret), secret);
  assert.ok(readFileSync(join(home, '.env'), 'utf8').includes(DISCORD));
});

test('어떤 일이 비밀 값을 실수로 돌려줘도 나가기 전에 가려진다', async (t) => {
  process.env.DATA_GO_KR_KEY = KEY;
  t.after(() => { delete process.env.DATA_GO_KR_KEY; });
  const server = createAppServer({ files: new Map(), routes: new Map([
    ['GET /api/leak', () => ({ list: [{ text: `값은 ${KEY}`, [KEY]: 1 }] })],
    ['GET /api/crash', () => { throw new Error(`${process.cwd()} 에서 ${KEY}`); }],
  ]) });
  await server.start(0);
  t.after(() => server.stop());
  const port = Number(new URL(server.address()).port);
  const enter = await send(port, { method: 'POST', path: '/api/enter', headers: { Origin: server.address(), 'Content-Type': 'application/json' }, body: JSON.stringify({ code: new URL(server.entryUrl()).hash.slice(1) }) });
  const headers = { 'X-Brief-Token': enter.json().token };
  for (const path of ['/api/leak', '/api/crash']) assert.ok(!(await send(port, { path, headers })).text.includes(KEY), path);
  const crash = await send(port, { path: '/api/crash', headers });
  assert.equal(crash.status, 500);
  assert.ok(!crash.text.includes(process.cwd().replaceAll('\\', '\\\\')));
});

test('포트가 쓰이고 있으면 다른 포트를 고른다', async (t) => {
  const make = () => createAppServer({ files: new Map(), routes: new Map() });
  const [first, second] = [make(), make()];
  const used = await first.start(0);
  t.after(() => first.stop());
  const other = await second.start(used);
  t.after(() => second.stop());
  assert.notEqual(other, used);
});

test('창을 하나 더 여는 부탁은 같은 폴더의 프로그램만 할 수 있고, 답과 기록에 비밀 값이 없다', async (t) => {
  const opened = [];
  const { raw, json, port, home, token, log, app } = await openApp(t, { deps: { openWindow: (address) => opened.push(address) } });
  const ask = (body, headers = {}) => raw({ method: 'POST', path: '/api/window', headers: { ...json, ...headers }, body: JSON.stringify(body) });
  // 다른 웹 페이지, 다른 폴더, 모양이 다른 것
  assert.equal((await ask({}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await ask({}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await raw({ path: '/api/window', headers: json })).status, 401);
  for (const body of [{}, { home }, { home: [''] }, { home: 'x' }]) assert.equal((await ask(body)).status, 409);
  assert.equal(await askRunning({ home: OTHER_HOME, ports: [port] }), false);
  assert.deepEqual(opened, []);

  let answer = '';
  const watched = async (...args) => { const response = await fetch(...args); answer = await response.clone().text(); return response; };
  const before = log.text().length;
  assert.equal(await askRunning({ home, ports: [port, port + 1], fetch: watched }), true);
  assert.equal(opened.length, 1);
  const code = new URL(opened[0]).hash.slice(1);
  assert.equal(answer, '{"ok":true}');
  for (const secret of [code, token]) assert.ok(!log.text().slice(before).includes(secret));
  // 잇달아 불러도 창이 여러 개 열리지 않는다.
  assert.equal(await askRunning({ home, ports: [port] }), true);
  assert.equal(opened.length, 1);
  assert.equal(opened[0], app.entryUrl());
});

test('켜져 있는 것이 없거나 다른 프로그램이 그 번호를 쓰면 켜져 있다고 하지 않는다', async () => {
  const answers = [async () => { throw new Error('연결되지 않음'); }, async () => new Response('', { status: 404 }), async () => new Response('', { status: 401 })];
  for (const fetch of answers) assert.equal(await askRunning({ home: OTHER_HOME, ports: [1, 2], fetch }), false);
});
