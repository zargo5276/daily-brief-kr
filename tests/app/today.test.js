// 만들기, 오늘 결과, 신청함과 숨김, 질문, 끝내기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../../src/app/index.js';
import { loadProfile, saveProfile } from '../../src/core/profile.js';
import { openStore } from '../../src/core/store.js';
import { run } from '../../src/run.js';
import { benefit, benefitsOf, modelsOf } from '../notify/helpers.js';
import { captureLog, tempDir, withEnv } from '../core/helpers.js';
import { DISCORD, KEY, openApp, send, until } from './helpers.js';

const question = { key: '무주택', text: '집이 없나요?', options: ['예', '아니오', '답하지 않음'], input: 'choice', example: '', affects: 3 };
const question2 = { key: '자녀 태어난 해', text: '자녀가 태어난 해', options: [], input: 'years', example: '2015', affects: 2 };
const question3 = { ...question, key: '신혼부부' };
const today = (over = {}) => benefitsOf([benefit(1, { date: '2026-12-20' }), benefit(2, { verdict: 'check', reason: '확인할 것: 소득 기준' }), benefit(3, { date: '2026-12-16' })], {
  excluded: [{ id: 'gov24:9', title: '가상 지원사업 9', agency: '가상시청', link: 'javascript:alert(1)', reason: '나이 조건이 만 65세 이상', by: 'rule' }], questions: [question, question2], counts: { total: 100, otherRegion: 90, notForPeople: 5 }, ...over,
});
const writeLatest = (benefits = today(), date = '2026-12-17') => openStore('latest', {}).set({ date, at: `${date}T00:10:00.000Z`, label: '12월 17일 목요일', benefits, models: modelsOf(date), issues: [] });
const makeReady = () => saveProfile({ birthYear: 1998, finder: { sido: '충청북도', sgg: '청주시' } });

test('지금 만들기는 보내지 않고 결과만 만들고, 단계를 보여 준다', async (t) => {
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const { get, post, home } = await openApp(t, {
    deps: { modules: { collectBenefits: async () => { await gate; return today(); }, collectModels: async () => modelsOf('2026-12-17'), buildSite: async ({ mode }) => ({ files: [mode] }) } },
  });
  makeReady();
  await post('keys/save', { key: 'DATA_GO_KR_KEY', value: KEY });
  await post('keys/save', { key: 'DISCORD_WEBHOOK_URL', value: DISCORD }); // 채널이 있어도 fetch가 불리면 검사가 실패한다.
  assert.equal((await get('today')).json().made, false);
  assert.equal((await post('make', {})).status, 200);
  assert.equal((await post('make', {})).status, 409);
  const job = await until(async () => { const now = (await get('make')).json().job; return now.stages.length === 2 ? now : null; });
  assert.equal(job.running, true);
  assert.ok(job.stages.some(({ label, state }) => label === '지원금 찾기' && state === 'doing'));
  open();
  const ended = await until(async () => { const now = (await get('make')).json().job; return now.running ? null : now; });
  assert.equal(ended.ok, true, ended.lines.join('\n'));
  assert.ok(ended.stages.every(({ state }) => state === 'done'));
  assert.equal((await get('today')).json().match.length, 1);
  assert.ok(!existsSync(join(home, 'outbox')) && !existsSync(join(home, 'data', 'notify.json')));
  const { channels } = (await get('preview')).json();
  assert.match(channels[0].parts.join('\n'), /가상 지원사업 1/);
});

test('만들다 실패하면 이유가 남고, 다시 누를 수 있다', async (t) => {
  const { get, post } = await openApp(t, { deps: { modules: { collectModels: async () => { throw new Error('인터넷이 끊겼습니다'); } } } });
  await post('make', {});
  const job = await until(async () => { const now = (await get('make')).json().job; return now.running ? null : now; });
  assert.equal(job.ok, false);
  assert.ok(job.stages.some(({ state }) => state === 'failed'));
  assert.match(job.lines.join('\n'), /\[오류\].*자료를 하나도 받지 못했습니다/);
  assert.equal((await post('make', {})).status, 200);
});

test('결과는 해당, 확인 필요, 빠진 것으로 나뉘고, 마감이 지난 것과 위험한 주소는 나오지 않는다', async (t) => {
  const { get } = await openApp(t);
  writeLatest();
  const answer = (await get('today')).json();
  assert.deepEqual(answer.match.map(({ id }) => id), ['gov24:000001']);
  assert.deepEqual(answer.check.map(({ id }) => id), ['gov24:000002']);
  assert.deepEqual(answer.match[0].due, { big: '3일', small: '12월 20일(일)까지', urgent: true });
  assert.equal(answer.excluded[0].reason, '나이 조건이 만 65세 이상');
  assert.equal(answer.excluded[0].link, '');
  assert.equal(answer.digest.length, 3);
  // 하루가 지나면 남은 날을 다시 센다.
  process.env.BRIEF_NOW = '2026-12-19T09:00+09:00';
  const later = (await get('today')).json();
  assert.equal(later.isToday, false);
  assert.equal(later.match[0].due.big, '내일');
});

test('정부 자료를 받지 못한 날에는 전에 받은 목록을 날짜와 함께 보여 준다', async (t) => {
  const { get, post } = await openApp(t);
  writeLatest(benefitsOf([], { status: 'failed', previous: { asOf: '2026-12-15', items: [benefit(1, { date: '2026-12-20' })] } }));
  const { status, previous } = (await get('today')).json();
  assert.equal(status, 'failed');
  assert.equal(previous.asOf, '2026-12-15');
  assert.equal((await post('marks', { id: previous.items[0].id, status: 'applied' })).status, 200);
  assert.equal((await get('today')).json().previous.items.length, 0);
});

test('신청함과 숨김을 적고 되돌린다', async (t) => {
  const { get, post } = await openApp(t);
  writeLatest();
  const id = 'gov24:000001';
  assert.equal((await post('marks', { id, status: 'applied' })).status, 200);
  await post('marks', { id: 'gov24:000002', status: 'hidden' });
  const marks = openStore('marks', {}).get();
  assert.deepEqual([marks[id].status, marks[id].at, marks['gov24:000002'].status], ['applied', '2026-12-17T00:20:00.000Z', 'hidden']);
  const marked = (await get('today')).json();
  assert.deepEqual([marked.match.length, marked.check.length, marked.marked.length], [0, 0, 2]);
  // 나중에 목록에서 사라져도 이름을 보고 되돌릴 수 있다.
  writeLatest(benefitsOf([]));
  assert.ok((await get('today')).json().marked.some(({ title }) => title === '가상 지원사업 1'));
  await post('marks', { id, status: 'none' });
  assert.deepEqual(Object.keys(openStore('marks', {}).get()), ['gov24:000002']);
  for (const body of [{ id: 'gov24:없음', status: 'hidden' }, { id: '__proto__', status: 'hidden' }, { id: ['gov24:000002'], status: 'none' }, { id, status: 'deleted' }, {}]) assert.equal((await post('marks', body)).status, 400, JSON.stringify(body));
});

test('질문은 하루 두 개까지이고, 답은 조건에 더해진다', async (t) => {
  const { get, post } = await openApp(t);
  writeLatest();
  assert.deepEqual((await get('today')).json().questions, []); // 조건이 없으면 묻지 않는다.
  assert.equal((await post('answers/add', { key: '무주택', value: '예' })).status, 409);
  makeReady();
  assert.equal((await get('today')).json().questions.length, 2);
  for (const body of [{ key: '무주택', value: '글쎄' }, { key: '무주택', value: 1 }, { key: 'constructor', value: 'x' }, { key: '신혼부부', value: '예' }, { key: '자녀 태어난 해', value: '작년' }]) assert.equal((await post('answers/add', body)).status, 400, JSON.stringify(body));
  assert.equal((await post('answers/add', { key: '무주택', value: '예' })).status, 200);
  assert.equal((await post('answers/add', { key: '무주택', value: '아니오' })).status, 400);
  assert.equal((await get('today')).json().questions.length, 1);
  await post('answers/add', { key: '자녀 태어난 해', value: '2015, 2018년' });
  const { profile } = loadProfile();
  assert.deepEqual(profile.answers, { 무주택: true, '자녀 태어난 해': '2015, 2018' });
  assert.equal(profile.birthYear, 1998);

  // 다시 만들어 새 질문이 생겨도 오늘은 더 묻지 않고, 내일 묻는다.
  writeLatest(today({ questions: [question3] }));
  assert.equal((await get('today')).json().questions.length, 0);
  process.env.BRIEF_NOW = '2026-12-18T09:00+09:00';
  assert.equal((await get('today')).json().questions.length, 1);
});

test('만든 뒤에 조건을 바꾸면 다시 만들라고 알린다', async (t) => {
  const { get, post } = await openApp(t);
  makeReady();
  await new Promise((resolve) => setTimeout(resolve, 30));
  writeLatest();
  assert.equal((await get('today')).json().outdated, false);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await post('answers/add', { key: '무주택', value: '예' });
  assert.equal((await get('today')).json().outdated, true);
});

test('결과 페이지는 정해진 파일만 연다', async (t) => {
  const opened = [];
  const { get, post, home } = await openApp(t, { deps: { openFile: (file) => opened.push(file) } });
  assert.equal((await post('page/open', { file: 'C:/Windows/system32/calc.exe' })).status, 400);
  mkdirSync(join(home, 'site-out', 'private'), { recursive: true });
  writeFileSync(join(home, 'site-out', 'private', 'index.html'), '');
  writeLatest();
  assert.equal((await get('today')).json().hasPage, true);
  await post('page/open', { file: 'C:/Windows/system32/calc.exe' });
  assert.deepEqual(opened, [join(home, 'site-out', 'private', 'index.html')]);
});

test('open 명령은 주소와 끄는 법을 알리고, 화면에서 끝내면 0으로 끝난다', async (t) => {
  withEnv(t, { BRIEF_HOME: tempDir(t) });
  const log = captureLog();
  assert.equal(await main(['--nope'], { log }), 2);
  assert.equal(await main(['--port', '80; calc'], { log }), 2);
  const ended = main(['--no-open'], { log });
  const url = new URL(await until(() => /http:\/\/127\.0\.0\.1:\d+\/#[\w-]+/.exec(log.text())?.[0]));
  assert.match(log.text(), /Ctrl\+C/);
  const headers = { Origin: url.origin, 'Content-Type': 'application/json' };
  const port = Number(url.port);
  const { token } = (await send(port, { method: 'POST', path: '/api/enter', headers, body: JSON.stringify({ code: url.hash.slice(1) }) })).json();
  await send(port, { method: 'POST', path: '/api/quit', headers: { ...headers, 'X-Brief-Token': token }, body: '{}' });
  assert.equal(await ended, 0);
  await assert.rejects(send(port, { path: '/' }));
  assert.match(log.text(), /껐습니다/);
  assert.ok(readFileSync(new URL('../../src/app/shell.js', import.meta.url), 'utf8').includes('프로그램 끝내기'));
});

test('지원금의 쓸모와 뺀 이유의 종류를 화면에 넘긴다', async (t) => {
  const { get } = await openApp(t);
  writeLatest(today({
    items: [benefit(1, { tier: 'money', date: '2026-12-20', content: '긴 글' }), benefit(2, { tier: 'info' }), benefit(3)],
    excluded: [{ title: '가', by: 'situation', situation: '화재를 겪었다면', tier: 'money' }, { title: '나', by: 'guess' }, { title: '다', by: '모르는 것' }],
  }));
  const answer = (await get('today')).json();
  assert.deepEqual(answer.match.map(({ tier, dated }) => [tier, dated]), [['money', true], ['info', false], ['support', false]]);
  assert.ok(!('content' in answer.match[0])); // 화면에 쓰지 않는 긴 글은 보내지 않는다
  assert.deepEqual(answer.excluded.map(({ by, situation }) => [by, situation]), [['situation', '화재를 겪었다면'], ['guess', undefined], ['rule', undefined]]);
  assert.equal(answer.unfinished, null);
  assert.deepEqual(answer.ai, { on: false, first: false });
});

// 실제 실행에 가짜 Claude를 끼운다.
const withClaude = (claude, seen = []) => (args, deps) => {
  seen.push(args);
  return run(args, { ...deps, claude: { enabled: true, usage: {}, failures: [], blocked: null, ...claude } });
};

test('만드는 동안 AI가 훑기와 판정의 몇 번째를 하는지 보여 준다', async (t) => {
  const gates = [];
  const ask = () => new Promise((resolve) => { gates.push(resolve); });
  const collectBenefits = async ({ claude }) => {
    await Promise.all([1, 2].map((n) => claude.ask({ label: `지원금 훑기 ${n}/2` })));
    await claude.ask({ label: '지원금 판정 1/1' });
    return today();
  };
  const { get, post } = await openApp(t, { env: { AI: 'claude', DATA_GO_KR_KEY: KEY }, deps: { run: withClaude({ ask }), modules: { collectBenefits, collectModels: async () => modelsOf('2026-12-17'), buildSite: async () => ({}) } } });
  makeReady();
  assert.deepEqual((await get('today')).json().ai, { on: true, first: true });
  openStore('judgments', {}).set({ answers: { 'gov24:1': { verdict: 'match' } } });
  assert.equal((await get('today')).json().ai.first, false);

  await post('make');
  const job = async () => (await get('make')).json().job;
  const detail = (text) => until(async () => (await job()).stages.some((stage) => stage.detail === text));
  await detail('AI가 짐작으로 뺀 것을 훑는 중: 2번 가운데 0번 마침');
  gates[0]({});
  await detail('AI가 짐작으로 뺀 것을 훑는 중: 2번 가운데 1번 마침');
  gates[1](null);
  await detail('AI가 하나씩 판정하는 중: 1번 가운데 0번 마침');
  gates[2]({});
  const ended = await until(async () => { const one = await job(); return one.running ? null : one; });
  assert.equal(ended.ok, true, ended.lines.join('\n'));
  assert.ok(ended.stages.every((stage) => stage.detail === ''));
});

test('AI 판정이 남았으면 몇 건이 왜 남았는지 알리고, 다시 만들 때 이어서 묻게 한다', async (t) => {
  const seen = [];
  let left = true;
  const collectBenefits = async ({ issues }) => {
    if (left) issues.add({ name: '지원금 AI 판정', reason: '1건은 확인 필요로 두었습니다. Claude 사용 한도를 다 썼습니다.', fix: '기다리면 됩니다.' });
    return today({ items: [benefit(1), benefit(2, { verdict: 'check', pending: left })] });
  };
  const { get, post } = await openApp(t, { env: { AI: 'claude', DATA_GO_KR_KEY: KEY }, deps: { run: withClaude({}, seen), modules: { collectBenefits, collectModels: async () => modelsOf('2026-12-17'), buildSite: async () => ({}) } } });
  makeReady();
  const make = async () => {
    await post('make');
    await until(async () => !(await get('make')).json().job.running);
    return (await get('today')).json().unfinished;
  };
  assert.deepEqual(await make(), { count: 1, out: 0, reason: '1건은 확인 필요로 두었습니다. Claude 사용 한도를 다 썼습니다.', fix: '기다리면 됩니다.' });
  left = false;
  assert.equal(await make(), null); // 방금 만든 것을 그대로 다시 쓰지 않았다
  await make();
  assert.deepEqual(seen, [['--no-send'], ['--no-send', '--force'], ['--no-send']]);
});

test('AI가 답하지 않아 짐작으로 뺀 것도 판정 대기로 세고 표시하고, 다시 만들 때 이어서 묻는다', async (t) => {
  const seen = [];
  const { get, post } = await openApp(t, { deps: { run: async (args) => { seen.push(args); return 0; } } });
  const waiting = { id: 'gov24:8', title: '가상 지원사업 8', agency: '가상시청', reason: '농업인 대상', by: 'guess', pending: true };
  writeLatest(today({ excluded: [waiting, { ...waiting, id: 'gov24:7', pending: undefined }] }));
  const answer = (await get('today')).json();
  assert.deepEqual([answer.unfinished.count, answer.unfinished.out], [1, 1]);
  assert.deepEqual(answer.excluded.map(({ pending }) => pending), [true, undefined]);
  await post('make');
  await until(() => seen.length);
  assert.deepEqual(seen, [['--no-send', '--force']]);
  writeLatest(today({ items: [benefit(1, { pending: true })], excluded: [waiting] }));
  const both = (await get('today')).json().unfinished;
  assert.deepEqual([both.count, both.out], [2, 1]);
});

test('한 번 더 켜면 새로 켜지 않고, 켜져 있던 화면을 새 창으로 연다', async (t) => {
  withEnv(t, { BRIEF_HOME: tempDir(t) });
  const log = captureLog();
  const asked = [];
  assert.equal(await main([], { log, askOther: async (options) => { asked.push(options); return true; } }), 0);
  assert.deepEqual(asked, [{ home: process.env.BRIEF_HOME }]);
  assert.match(log.text(), /이미 켜져 있어/);
  assert.doesNotMatch(log.text(), /http:/);
});
