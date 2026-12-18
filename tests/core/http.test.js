import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { HttpError, getJson, getText, postForm, postJson } from '../../src/core/http.js';
import { withEnv } from './helpers.js';

async function serve(t, handler) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ url: req.url, method: req.method, headers: req.headers, body });
    handler(req, res, seen.length);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { base: `http://127.0.0.1:${server.address().port}`, seen };
}

function waits() {
  const list = [];
  return { list, sleep: async (ms) => { list.push(ms); } };
}

test('JSON을 받고 프로그램의 이름을 밝힌다', async (t) => {
  const { base, seen } = await serve(t, (req, res) => res.end('{"a":1}'));
  assert.deepEqual(await getJson(`${base}/x`), { a: 1 });
  assert.match(seen[0].headers['user-agent'], /^daily-brief-kr\//);
});

test('500은 두 번 다시 해 보고, 그사이 풀리면 답을 준다', async (t) => {
  const { base, seen } = await serve(t, (req, res, n) => { res.statusCode = n < 3 ? 500 : 200; res.end('{"n":3}'); });
  const { list, sleep } = waits();
  assert.deepEqual(await getJson(base, { sleep }), { n: 3 });
  assert.equal(seen.length, 3);
  assert.deepEqual(list, [1000, 3000]);
});

test('계속 실패하면 세 번에서 멈추고, 404는 다시 하지 않는다', async (t) => {
  const { base, seen } = await serve(t, (req, res) => { res.statusCode = req.url === '/404' ? 404 : 503; res.end(); });
  const { sleep } = waits();
  await assert.rejects(getText(`${base}/503`, { sleep }), { name: 'HttpError', status: 503 });
  assert.equal(seen.length, 3);
  await assert.rejects(getText(`${base}/404`, { sleep }), { status: 404 });
  assert.equal(seen.length, 4);
});

test('429는 Retry-After만큼 기다리고, 너무 길면 기다리지 않고 알린다', async (t) => {
  const { base, seen } = await serve(t, (req, res, n) => {
    if (req.url === '/long') res.writeHead(429, { 'Retry-After': '3600' }).end();
    else if (n === 1) res.writeHead(429, { 'Retry-After': '0.5' }).end();
    else res.end('ok');
  });
  const { list, sleep } = waits();
  assert.equal(await getText(`${base}/short`, { sleep }), 'ok');
  assert.deepEqual(list, [500]);
  await assert.rejects(getText(`${base}/long`, { sleep }), { status: 429, retryAfterMs: 3_600_000 });
  assert.equal(seen.length, 3);
});

test('오류 글과 본문에 주소의 물음표 뒤와 비밀 값이 없다', async (t) => {
  const KEY = 'zZ9+secret/value==';
  withEnv(t, { DATA_GO_KR_KEY: KEY });
  const { base } = await serve(t, (req, res) => {
    res.statusCode = 401;
    res.end(JSON.stringify({ code: -4, msg: `등록되지 않은 인증키 입니다. ${KEY}`, url: req.url }));
  });
  const error = await getJson(`${base}/v3/list?page=1&other=${encodeURIComponent(KEY)}`).catch((e) => e);
  assert.ok(error instanceof HttpError);
  assert.match(error.message, /등록되지 않은 인증키/);
  const all = `${error.message} ${error.stack} ${JSON.stringify(error)} ${JSON.stringify(error.body)}`;
  assert.ok(!all.includes(KEY) && !all.includes(encodeURIComponent(KEY)) && !error.message.includes('page=1'), all);
});

test('시간을 넘기면 끊고 한 번만 시도한다', async (t) => {
  const { base, seen } = await serve(t, () => {});
  await assert.rejects(getText(base, { timeoutMs: 80 }), { status: 0, code: 'TIMEOUT' });
  assert.equal(seen.length, 1);
});

test('네트워크가 끊기면 받기는 다시 해 보고 보내기는 한 번만 한다', async () => {
  let calls = 0;
  const fetch = async () => { calls += 1; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const { sleep } = waits();
  await assert.rejects(getText('https://a.example/b?k=1', { fetch, sleep }), /a\.example: 주소를 찾지 못했습니다/);
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(postJson('https://a.example/b', {}, { fetch, sleep }), { status: 0, code: 'ENOTFOUND' });
  assert.equal(calls, 1);
});

test('주소가 틀리면 그 값을 보여 주지 않고 알린다', async () => {
  const error = await postJson('잘못-붙인-비밀-주소', {}).catch((e) => e);
  assert.equal(error.code, 'BAD_URL');
  assert.ok(!error.message.includes('비밀'));
});

test('JSON이 아닌 답을 알아챈다', async (t) => {
  const { base } = await serve(t, (req, res) => res.end('<html>점검 중</html>'));
  await assert.rejects(getJson(base), { code: 'NOT_JSON' });
});

test('EUC-KR로 온 글을 읽는다', async (t) => {
  const { base } = await serve(t, (req, res) => res.writeHead(200, { 'Content-Type': 'text/html; charset=euc-kr' }).end(Buffer.from([0xb0, 0xf8, 0xb0, 0xed])));
  assert.equal(await getText(base), '공고');
});

test('보내기: 빈 답은 null, JSON이 아닌 답은 글자로 준다', async (t) => {
  const { base, seen } = await serve(t, (req, res) => {
    if (req.url === '/204') { res.statusCode = 204; res.end(); } else res.end(req.url === '/ok' ? 'ok' : '{"result_code":0}');
  });
  assert.equal(await postJson(`${base}/204`, { a: '가' }), null);
  assert.equal(await postJson(`${base}/ok`, {}), 'ok');
  assert.deepEqual(await postForm(`${base}/form`, { template_object: '{"a":"b&c"}' }), { result_code: 0 });
  assert.equal(seen[0].body, '{"a":"가"}');
  assert.equal(new URLSearchParams(seen[2].body).get('template_object'), '{"a":"b&c"}');
});

test('보내기는 500이 와도 다시 하지 않는다. 상대가 이미 처리했을 수 있다', async (t) => {
  const { base, seen } = await serve(t, (req, res) => { res.statusCode = 500; res.end(); });
  const { sleep } = waits();
  await assert.rejects(postJson(base, {}, { sleep }), { status: 500 });
  assert.equal(seen.length, 1);
});
