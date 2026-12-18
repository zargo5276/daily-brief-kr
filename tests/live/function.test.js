// 서버 함수를 공격하듯 부른다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cleanResult, createKeyring, isId, personOf, readConfig } from '../../supabase/functions/live/index.js';
import { ID, REPO, SECRETS, SITE, USER, good, runToken, server } from './helpers.js';

const started = (one) => one.calls.filter((call) => call.url.includes('api.github.com'));

test('로그인한 사람의 요청을 적고 그 번호로 GitHub 실행을 시작한다', async () => {
  const one = server();
  const answer = await one.ask();
  assert.deepEqual([answer.status, answer.body], [202, { id: ID, seconds: 90 }]);
  assert.deepEqual(one.calls.find((call) => call.path.endsWith('live_request')).body, { p_user: USER.id, p_github_id: '7', p_login: 'kim' });
  const [run] = started(one);
  assert.equal(run.url, `https://api.github.com/repos/${REPO}/actions/workflows/live.yml/dispatches`);
  assert.deepEqual(run.body, { ref: 'main', inputs: { id: ID } });
  assert.equal((await server({ github: 204 }).ask()).status, 202);
});

test('토큰이 없거나 가짜면 401이고 아무것도 적거나 시작하지 않는다', async () => {
  for (const token of [null, 'x', 'a.b.c', 'header.kim.sign extra']) {
    const one = server();
    const answer = await one.ask(token);
    assert.deepEqual([answer.status, answer.body.reason], [401, 'login'], String(token));
    assert.ok(one.calls.every((call) => call.path === '/auth/v1/user'));
  }
});

test('GitHub 신원이 없는 로그인은 받지 않고, 본인이 고칠 수 있는 이름표는 보지 않는다', async () => {
  assert.deepEqual(personOf(USER), { id: USER.id, githubId: '7', login: 'kim' });
  for (const identities of [undefined, [], [{ provider: 'email', identity_data: { provider_id: '1', user_name: 'boss' } }], [{ provider: 'github', identity_data: { user_name: 'boss' } }]]) {
    const one = server({ user: { ...USER, identities } });
    assert.equal((await one.ask()).status, 403);
    assert.equal(one.calls.length, 1);
  }
});

test('데이터베이스가 거절하면 시작하지 않고 이유와 남은 초를 돌려준다', async () => {
  for (const [reason, status] of [['wait', 429], ['person_day', 429], ['everyone_day', 429], ['not_allowed', 403], ['constructor', 500]]) {
    const one = server({ reserve: () => ({ ok: false, reason, seconds: 42 }) });
    const answer = await one.ask();
    assert.equal(answer.status, status, reason);
    assert.equal(answer.body.seconds, reason === 'wait' ? 42 : undefined);
    assert.equal(started(one).length, 0);
  }
});

test('동시에 여러 번 눌러도 데이터베이스가 허락한 수만큼만 시작한다', async () => {
  let left = 1;
  const one = server({ reserve: () => (left-- > 0 ? { ok: true, id: ID, seconds: 90 } : { ok: false, reason: 'wait', seconds: 90 }) });
  const answers = await Promise.all(Array.from({ length: 30 }, () => one.ask()));
  assert.equal(answers.filter((answer) => answer.status === 202).length, 1);
  assert.equal(started(one).length, 1);
});

test('GitHub가 거절하면 요청을 실패로 바꾸고, 비밀 값과 자세한 이유는 답에 넣지 않는다', async () => {
  const one = server({ github: 403 });
  const answer = await one.ask();
  assert.deepEqual([answer.status, answer.body.reason, one.rows[ID].status], [502, 'github', 'failed']);
  for (const secret of SECRETS) assert.ok(!answer.text.includes(secret) && !one.logs.join().includes(secret));
});

test('관리자 키는 Supabase에만, GitHub 토큰은 GitHub에만 보낸다', async () => {
  const one = server();
  await one.ask();
  for (const call of one.calls) {
    const sent = JSON.stringify([call.url, call.headers, call.body]);
    const github = call.url.startsWith('https://api.github.com/');
    assert.equal(sent.includes(SECRETS[0]), !github);
    assert.equal(sent.includes(SECRETS[1]), github);
  }
});

test('요청 번호에 명령이나 조건을 넣으면 받지 않는다', async () => {
  const token = await runToken();
  for (const id of ['$(id)', `${ID}; rm -rf /`, `${ID}&status=eq.done`, `${ID}\n`, ID.replace('-4333', '-0333'), '', null, 7, [ID], { id: ID }]) {
    assert.equal(isId(id), false);
    const one = server();
    assert.equal((await one.post({ action: 'finish', id, result: good }, { 'x-run-token': token })).status, 400);
    assert.ok(one.calls.every((call) => call.path.endsWith('/jwks')));
  }
  assert.equal((await server({ reserve: () => ({ ok: true, id: '$(id)' }) }).ask()).status, 500);
});

test('내 비공개 저장소의 live.yml이 아니면 결과를 받지 않는다', async () => {
  const fakes = {
    없음: '', 글자: 'a.b.c',
    '다른 서명': await runToken({}, { forged: true }),
    '서명 없음': await runToken({}, { header: { alg: 'none' } }),
    '모르는 열쇠': await runToken({}, { header: { kid: 'k9' } }),
    '다른 저장소': await runToken({ repository: 'evil/brief' }),
    '다른 실행 파일': await runToken({ workflow_ref: `${REPO}/.github/workflows/ci.yml@refs/heads/main` }),
    '다른 가지': await runToken({ workflow_ref: `${REPO}/.github/workflows/live.yml@refs/heads/evil` }),
    '다른 받는 곳': await runToken({ aud: 'https://other.supabase.co' }),
    '다른 발급자': await runToken({ iss: 'https://evil.example' }),
    '끝난 것': await runToken({ exp: 1 }),
    '아직 아닌 것': await runToken({ nbf: Date.now() / 1000 + 600 }),
    '풀 리퀘스트': await runToken({ event_name: 'pull_request' }),
    '공개 저장소': await runToken({ repository_visibility: 'public' }),
  };
  for (const [name, token] of Object.entries(fakes)) {
    const one = server({ rows: { [ID]: { status: 'working' } } });
    assert.equal((await one.post({ action: 'finish', id: ID, result: good }, { 'x-run-token': token })).status, 401, name);
    assert.equal(one.rows[ID].status, 'working', name);
  }
  // 로그인한 사람의 토큰으로는 결과를 쓸 수 없다.
  assert.equal((await server().post({ action: 'finish', id: ID, result: good }, { Authorization: 'Bearer header.kim.sign' })).status, 401);
});

test('요청은 한 번만 시작하고 한 번만 끝난다. 오래된 요청은 시작하지 않는다', async () => {
  const headers = { 'x-run-token': await runToken() };
  const one = server();
  const tell = (body) => one.post({ id: ID, ...body }, headers).then((answer) => answer.status);
  assert.equal(await tell({ action: 'finish', result: good }), 409, '시작하지 않은 것');
  assert.equal(await tell({ action: 'start' }), 200);
  assert.equal(await tell({ action: 'start' }), 409);
  assert.equal(await tell({ action: 'finish', result: good }), 200);
  assert.deepEqual([one.rows[ID].status, one.rows[ID].result], ['done', good]);
  assert.equal(await tell({ action: 'finish', result: { ...good, digest: ['바', '꿈', '!'] } }), 409);
  assert.deepEqual(one.rows[ID].result, good);

  const old = server({ rows: { [ID]: { status: 'waiting', created_at: new Date(Date.now() - 11 * 60_000).toISOString() } } });
  assert.equal((await old.post({ action: 'start', id: ID }, headers)).status, 409);
  const empty = server({ rows: { [ID]: { status: 'working' } } });
  assert.equal((await empty.post({ action: 'finish', id: ID, result: null }, headers)).status, 200);
  assert.equal(empty.rows[ID].status, 'failed');
});

test('결과는 정해 둔 칸만 글자로 옮기고, https가 아닌 링크는 지운다', () => {
  const dirty = cleanResult({
    ...good, score: 99, profile: '비밀', digest: ['<script>alert(1)</script>\n‮줄', 'x'.repeat(900), '셋'],
    models: [{ name: 'M', score: 71, output: '1' }, null, { company: '이름 없음' }, { name: '넷째' }],
    news: [{ title: 'a', url: 'javascript:alert(1)' }, { title: 'b', url: 'http://a.kr' }, { title: 'c', url: 'https://user:pw@a.kr' }, { title: '넷째' }],
    counts: { total: -1, day: 'x' }, used: { tokens: 1e12 },
  });
  assert.deepEqual(Object.keys(dirty), ['version', 'at', 'digest', 'by', 'counts', 'models', 'news', 'used']);
  assert.equal(dirty.digest[0], '<script>alert(1)</script> 줄'); // 글자로만 두고, 화면은 textContent로 쓴다
  assert.equal(dirty.digest[1].length, 200);
  assert.deepEqual(dirty.models, [{ name: 'M', company: '', date: '', output: null }]);
  assert.deepEqual(dirty.news.map((item) => item.url), ['', '', '']);
  assert.deepEqual([dirty.counts, dirty.used.tokens], [{ total: 0, day: 0, week: 0 }, 0]);
  for (const bad of [null, 'x', {}, { ...good, digest: ['둘', '뿐'] }, { ...good, at: '언제' }]) assert.equal(cleanResult(bad), null);
});

test('다른 방법, 큰 글, 깨진 글, 모르는 일은 거절하고, 설정이 없으면 열리지 않는다', async () => {
  const one = server();
  assert.equal((await one.handle(new Request(SITE))).status, 405);
  const before = await one.handle(new Request(SITE, { method: 'OPTIONS' }));
  assert.equal(before.status, 204);
  assert.equal(before.headers.get('access-control-allow-credentials'), null);
  assert.equal((await one.post('{')).status, 400);
  assert.equal((await one.post('null')).status, 400);
  assert.equal((await one.post({ action: 'drop' })).status, 400);
  assert.equal((await one.post({ action: 'ask', x: 'x'.repeat(70_000) })).status, 413);
  assert.equal(one.calls.length, 0);
  for (const env of [{ LIVE_REPO: 'a/b/../../c' }, { LIVE_REPO: '' }, { LIVE_GITHUB_TOKEN: '' }, { SUPABASE_SECRET_KEYS: '{}' }]) assert.equal((await server({ env }).ask()).body.reason, 'setup');
});

test('예전 방식의 키도 쓸 수 있고, 엉터리 열쇠 번호로 GitHub에 거듭 묻게 할 수 없다', async () => {
  const env = { SUPABASE_URL: `${SITE}/`, SUPABASE_SERVICE_ROLE_KEY: 'a.b.c', LIVE_REPO: REPO, LIVE_GITHUB_TOKEN: 't', LIVE_BRANCH: 'trunk' };
  assert.deepEqual(readConfig((name) => env[name]), { url: SITE, secret: 'a.b.c', repo: REPO, token: 't', branch: 'trunk' });
  let asked = 0;
  const find = createKeyring(async () => { asked += 1; return new Response('{"keys":[]}'); });
  for (let at = 0; at < 20; at += 1) assert.equal(await find(`k${at}`), null);
  assert.equal(asked, 1);
});

test('파일 하나로 붙여 넣을 수 있게 바깥 코드를 불러오지 않는다', () => {
  assert.doesNotMatch(readFileSync(new URL('../../supabase/functions/live/index.js', import.meta.url), 'utf8'), /^\s*import |import\(|require\(/m);
});
