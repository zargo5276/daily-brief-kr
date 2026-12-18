// 넣은 값이 통했는지 적어 두고, 거절된 것을 "켜짐"이라고 하지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from '../../src/core/http.js';
import { saveProfile } from '../../src/core/profile.js';
import { forScreen } from '../../src/app/words.js';
import { benefit, benefitsOf, modelsOf } from '../notify/helpers.js';
import { DISCORD, KEY, openApp, until } from './helpers.js';

const ready = () => saveProfile({ birthYear: 1998, finder: { sido: '충청북도', sgg: '청주시' } });
const refused = new HttpError('api.odcloud.kr: 키를 받아들이지 않았습니다 (401): 등록되지 않은 인증키 입니다.', { status: 401 });
const keyOf = (answer, key) => answer.json().groups.flatMap((group) => group.keys).find((item) => item.key === key);
const featureOf = (answer, id) => answer.json().features.find((item) => item.id === id);
const makeNow = async ({ get, post }) => {
  await post('make', {});
  return until(async () => { const { job } = (await get('make')).json(); return job.running ? null : job; });
};

test('거절된 키는 확인 실패로 나오고, 다음 할 일은 다시 넣기다', async (t) => {
  let error = refused;
  const { get, post, home } = await openApp(t, { deps: { http: { getJson: async () => { if (error) throw error; return { data: [{}], totalCount: 10 }; } } } });
  ready();
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  assert.equal((await post('keys/check', { key: 'DATA_GO_KR_KEY' })).json().result, 'rejected');
  const status = await get('status');
  assert.deepEqual([featureOf(status, 'benefits').on, featureOf(status, 'benefits').failed], [false, true]);
  assert.match(status.json().next.title, /다시 넣어 주세요/);
  assert.equal(status.json().next.view, 'setup/benefits');
  const item = keyOf(await get('setup'), 'DATA_GO_KR_KEY');
  assert.equal(item.state, 'rejected');
  assert.match(item.refused.fix, /Decoding/);
  // 키 값은 남기지 않는다.
  assert.ok(!readFileSync(join(home, 'data', 'checks.json'), 'utf8').includes(KEY.slice(0, 10)));

  // 인터넷이 끊겨 확인하지 못해도, 전에 거절된 것은 그대로다.
  error = new HttpError('주소를 찾지 못했습니다.', { status: 0 });
  assert.equal((await post('keys/check', { key: 'DATA_GO_KR_KEY' })).json().result, 'unknown');
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').state, 'rejected');
  // 화면을 거치지 않고 파일에서 값을 바꿔도, 새 값에는 전의 결과를 붙이지 않는다.
  const file = join(home, '.env');
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, original.replace(KEY, `${KEY}z`));
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').state, 'set');
  writeFileSync(file, original);
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').state, 'rejected');
  // 값을 바꾸면 전의 결과는 쓰지 않는다.
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: `${KEY}x` });
  assert.equal(keyOf(await get('setup'), 'DATA_GO_KR_KEY').state, 'set');
  error = null;
  await post('keys/check', { key: 'DATA_GO_KR_KEY' });
  assert.equal(featureOf(await get('status'), 'benefits').text, '내 조건으로 찾습니다.');
});

test('인터넷이 끊기거나 상대 서버가 고장 난 것은 거절이 아니다', async (t) => {
  let status = 0;
  const { get, post } = await openApp(t, { deps: { http: { getJson: async () => { throw new HttpError('받지 못했습니다', { status }); } } } });
  ready();
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  for (status of [0, 429, 500, 503]) {
    const answer = (await post('keys/check', { key: 'DATA_GO_KR_KEY' })).json();
    assert.equal(answer.result, 'unknown', String(status));
    assert.match(answer.text, /틀렸다는 뜻은 아닙니다/);
  }
  const feature = featureOf(await get('status'), 'benefits');
  assert.equal(feature.on, true);
  assert.match(feature.text, /아직 확인하지 못했습니다/);
});

test('만들 때 키가 거절되면 단계가 "마침"이 아니고, 이유와 함께 확인 실패로 남는다', async (t) => {
  let fail = true;
  const collectBenefits = async ({ issues }) => {
    if (!fail) return benefitsOf([benefit(1)]);
    issues.add({ name: '정부 지원금 자료(보조금24)', reason: refused.message, fix: '일반 인증키를 DATA_GO_KR_KEY에 그대로 넣었는지 봐 주세요.' });
    return benefitsOf([], { status: 'failed' });
  };
  const app = await openApp(t, { deps: { modules: { collectBenefits, collectModels: async () => modelsOf('2026-12-17'), buildSite: async () => ({}) } } });
  const { get, post } = app;
  ready();
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  const job = await makeNow(app);
  assert.equal(job.stages.find(({ label }) => label === '지원금 찾기').state, 'failed');
  assert.equal(job.stages.find(({ label }) => label === 'AI 소식 모으기').state, 'done');
  const today = (await get('today')).json();
  assert.equal(today.trouble.kind, 'key');
  assert.match(today.trouble.detail, /401/);
  assert.ok(!today.issues.some(({ name }) => name.includes('보조금24'))); // 위에서 말한 것을 아래에서 되풀이하지 않는다
  assert.equal(featureOf(await get('status'), 'benefits').failed, true);
  // 키를 바꾼 뒤에는 같은 결과를 두고 "다시 넣으라"고 하지 않는다.
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: `${KEY}y` });
  assert.equal((await get('today')).json().trouble.kind, 'fixed');
  fail = false;
  await post('make', { fresh: true });
  await until(async () => !(await get('make')).json().job.running);
  assert.equal((await get('today')).json().trouble, null);
  assert.equal(featureOf(await get('status'), 'benefits').text, '내 조건으로 찾습니다.');
});

test('키가 아닌 까닭으로 받지 못했으면 그 이유를 보이고 키를 탓하지 않는다', async (t) => {
  const collectBenefits = async ({ issues }) => {
    issues.add({ name: '정부 지원금 자료(보조금24)', reason: 'api.odcloud.kr: 서버에 문제가 있습니다 (503)', fix: '조금 뒤 다시 실행해 주세요.' });
    return benefitsOf([], { status: 'failed' });
  };
  const app = await openApp(t, { deps: { modules: { collectBenefits, collectModels: async () => modelsOf('2026-12-17'), buildSite: async () => ({}) } } });
  ready();
  await app.post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  await makeNow(app);
  assert.deepEqual((await app.get('today')).json().trouble, { kind: 'other', text: 'api.odcloud.kr: 서버에 문제가 있습니다 (503)', fix: '조금 뒤 다시 실행해 주세요.' });
  assert.equal(featureOf(await app.get('status'), 'benefits').failed, false);
});

test('시험 메시지의 주소가 통하지 않으면 확인 실패가 되고, .env를 고치라고 하지 않는다', async (t) => {
  const { get, post } = await openApp(t, { deps: { fetch: async () => new Response('{"message":"Unknown Webhook","code":10015}', { status: 404, headers: { 'Content-Type': 'application/json' } }) } });
  await post('keys/save', { key: 'DISCORD_WEBHOOK_URL', value: DISCORD });
  const answer = (await post('test', { channel: 'discord' })).json();
  assert.deepEqual([answer.ok, answer.change], [false, true]);
  assert.match(answer.fix, /다른 값 넣기/);
  assert.doesNotMatch(answer.fix, /\.env|_URL/);
  const status = await get('status');
  assert.equal(featureOf(status, 'channels').failed, true);
  assert.equal(keyOf(await get('setup'), 'DISCORD_WEBHOOK_URL').state, 'rejected');
});

test('고치는 법에서 파일과 명령의 이름을 화면의 말로 바꾼다', () => {
  assert.equal(forScreen('일반 인증키를 DATA_GO_KR_KEY에 넣어 주세요.'), '일반 인증키를 "공공데이터포털 인증키" 칸에 넣어 주세요.');
  assert.equal(forScreen('카카오 시크릿을 확인해 .env의 KAKAO_CLIENT_SECRET에 넣어 주세요.'), '카카오 시크릿을 확인해 "카카오 클라이언트 시크릿" 칸에 넣어 주세요.');
  assert.equal(forScreen('계속되면 node src/cli.js doctor --online으로 확인해 주세요.'), '계속되면 start/more 폴더의 check로 확인해 주세요.');
  assert.equal(forScreen('CLAUDE_CODE_OAUTH_TOKEN을 새로 넣어 주세요.'), 'CLAUDE_CODE_OAUTH_TOKEN을 새로 넣어 주세요.');
  assert.equal(forScreen(undefined), '');
});

test('매일 실행을 예약했는지 알 수 있을 때만 그렇다고 한다', async (t) => {
  const { get } = await openApp(t); // 자료를 다른 자리에 두었으므로 이 컴퓨터의 예약을 묻지 않는다
  assert.deepEqual((await get('schedule')).json(), { schedule: 'unknown' });
  for (const [answer, shown] of [['on', 'on'], ['off', 'off'], [new Error('명령이 없다'), 'unknown']]) {
    const one = await openApp(t, { deps: { schedule: async () => { if (answer instanceof Error) throw answer; return answer; } } });
    assert.equal((await one.get('status')).json().schedule, shown);
  }
});
