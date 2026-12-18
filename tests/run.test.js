import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkDue, parseRunArgs, run } from '../src/run.js';
import { emptyProfile } from '../src/core/profile.js';
import { openStore as openFileStore } from '../src/core/store.js';
import { now } from '../src/core/time.js';
import { captureLog, tempDir } from './core/helpers.js';

const KEY = 'secret-data-key-0123456789';
const ready = { profile: emptyProfile(), errors: [], warnings: [], missing: false, broken: false, sample: false, ready: true };
const benefitsOk = { status: 'ok', items: [{ id: 'a', title: '이사비 지원', verdict: 'match' }, { id: 'b', title: '응시료 지원', verdict: 'check', pending: true }], excluded: [{ id: 'c' }], questions: [], asOf: '2026-12-17' };
const modelsOk = { status: 'ok', newModels: [{}], news: [{}, {}], digest: [], nextState: { lastCheck: 'x' } };

// 모으기, 페이지, 알림을 모두 가짜로 바꾸고 무엇이 어떤 차례로 불렸는지 적는다.
function setup(t, { at = '2026-12-17T07:00+09:00', env = {}, loaded = ready, benefits = () => structuredClone(benefitsOk), models = () => structuredClone(modelsOk), site = () => ({ files: [] }), send, home = tempDir(t) } = {}) {
  const log = captureLog();
  const calls = [];
  const fullEnv = { BRIEF_HOME: home, DATA_GO_KR_KEY: KEY, ...env };
  const openStore = (name, fallback) => openFileStore(name, fallback, { dir: join(home, 'data'), onWarning: () => {} });
  const state = () => openStore('notify', { lastSent: null });
  const sendOk = (options) => {
    state().set({ lastSent: options.now.date });
    return { delivered: true, results: [{ channel: 'discord', label: '디스코드', status: 'sent', sent: 1 }], problems: [], outboxFile: null };
  };
  const note = (name, value) => { calls.push(name); return value; };
  const sent = [];
  const modules = {
    collectBenefits: async (options) => note('benefits', benefits(options)),
    collectModels: async (options) => note('models', models(options)),
    collectPrograms: async () => ({ status: 'off', sources: [], items: [], closed: 0, elsewhere: [] }),
    saveModelsState: async () => note('commit'),
    buildSite: async (options) => { calls.push(`site:${options.mode}`); return site(options); },
    loadNotify: async () => ({
      channelsDue: ({ now: today }) => (state().get().lastSent === today.date ? [] : ['discord']),
      sendNotifications: async (options) => { calls.push('send'); sent.push(options); return (send ?? sendOk)(options, sendOk); },
      previewNotifications: (options) => { calls.push('preview'); sent.push(options); return [{ channel: 'discord', label: '디스코드', parts: [{ text: '이사비 지원이 새로 나왔습니다', length: 16 }] }]; },
      notifyFailure: async ({ error }) => { calls.push('failure'); sent.push({ error }); return { told: true }; },
    }),
  };
  const deps = { log, env: fullEnv, now: now(at), loadProfile: () => loaded, modules, openStore };
  return { go: (args = [], more = {}) => run(args, { ...deps, ...more }), calls, log, home, sent, openStore };
}

test('옵션 읽기', () => {
  assert.deepEqual(parseRunArgs(['--force', '--only', 'kakao']), { force: true, noSend: false, skipAi: false, only: 'kakao', help: false });
  assert.throws(() => parseRunArgs(['--only', 'line']), /discord, kakao/);
  assert.throws(() => parseRunArgs(['--nope']));
});

test('6시 59분에는 기다리고 7시에 만들어 보낸다', async (t) => {
  const early = setup(t, { at: '2026-12-17T06:59:59+09:00' });
  assert.equal(await early.go(), 0);
  assert.deepEqual(early.calls, []);
  assert.match(early.log.text(), /7시 전/);

  const onTime = setup(t, { at: '2026-12-17T07:00:00+09:00' });
  assert.equal(await onTime.go(), 0);
  assert.deepEqual(onTime.calls.slice(0, 2).sort(), ['benefits', 'models']);
  assert.deepEqual(onTime.calls.slice(2), ['site:private', 'send', 'commit']);
});

test('자정 직후와 새해 첫날 0시에도 7시까지 기다린다', async (t) => {
  for (const at of ['2026-12-18T00:00+09:00', '2027-01-01T00:00+09:00']) {
    const day = setup(t, { at });
    assert.equal(await day.go(), 0);
    assert.deepEqual(day.calls, []);
  }
});

test('하루에 여러 번 불러도 한 번만 보내고, 다음 날에는 다시 보낸다', async (t) => {
  const day = setup(t);
  await day.go();
  day.calls.length = 0;
  assert.equal(await day.go(), 0);
  assert.deepEqual(day.calls, []);
  assert.match(day.log.text(), /이미 보냈습니다/);
  await day.go([], { now: now('2026-12-18T07:00+09:00') });
  assert.ok(day.calls.includes('send'));
});

test('--force는 시각과 기록을 무시한다', async (t) => {
  const day = setup(t, { at: '2026-12-17T03:00+09:00' });
  await day.go(['--force']);
  await day.go(['--force']);
  assert.equal(day.calls.filter((name) => name === 'send').length, 2);
  assert.equal(day.sent[0].force, true);
});

test('--no-send는 보낼 글을 보여 주고, 보내거나 기록하지 않는다', async (t) => {
  const day = setup(t, { at: '2026-12-17T03:00+09:00' });
  assert.equal(await day.go(['--no-send']), 0);
  assert.ok(day.calls.includes('preview') && !day.calls.includes('send') && !day.calls.includes('commit'));
  assert.match(day.log.text(), /이사비 지원이 새로/);
});

test('GitHub의 기록에는 지원금 이름을 적지 않는다', async (t) => {
  const day = setup(t, { env: { GITHUB_ACTIONS: 'true' } });
  await day.go(['--no-send']);
  await day.go();
  assert.ok(!/이사비|응시료/.test(day.log.text()));
  assert.match(day.log.text(), /해당 1건, 확인 필요 1건/);
});

test('--only는 그 채널만 보내고, 꺼진 채널이면 2로 끝난다', async (t) => {
  const day = setup(t, { send: (options) => ({ delivered: false, results: [{ channel: options.only, label: '디스코드', status: 'off', sent: 0, reason: '설정이 비어 있습니다.' }], problems: [] }) });
  assert.equal(await day.go(['--only', 'discord']), 2);
  assert.equal(day.sent[0].only, 'discord');
});

test('조건 파일이 없거나 견본 그대로면 지원금만 쉬고 AI 소식은 보낸다', async (t) => {
  for (const state of [{ missing: true }, { sample: true }, { broken: true, errors: [{ path: '', message: '3번째 줄 근처' }] }]) {
    const day = setup(t, { loaded: { ...ready, ready: false, ...state } });
    assert.equal(await day.go(), 0);
    assert.ok(!day.calls.includes('benefits'));
    assert.equal(day.sent[0].benefits.status, 'no-profile');
    assert.match(day.log.text(), /내 조건/);
  }
});

test('지원금 키가 없는 사람에게는 조건 파일 이야기를 꺼내지 않는다', async (t) => {
  const day = setup(t, { env: { DATA_GO_KR_KEY: '' }, loaded: { ...ready, ready: false, missing: true }, benefits: () => ({ status: 'no-key', items: [], excluded: [], questions: [] }) });
  assert.equal(await day.go(), 0);
  assert.deepEqual(day.sent[0].notes, []);
});

test('한쪽 자료가 막혀도 나머지는 보내고, 막힌 곳과 고치는 법을 알림에 싣되 비밀 값은 뺀다', async (t) => {
  const day = setup(t, { benefits: () => { throw new Error(`https://api.example.kr/list?serviceKey=${KEY} 실패 ${KEY}`); } });
  process.env.DATA_GO_KR_KEY = KEY;
  t.after(() => { delete process.env.DATA_GO_KR_KEY; });
  assert.equal(await day.go(), 0);
  assert.equal(day.sent[0].benefits.status, 'failed');
  assert.match(day.sent[0].notes[0].text, /지원금: https:\/\/api\.example\.kr\/list 실패/);
  assert.ok(!day.log.text().includes(KEY) && !JSON.stringify(day.sent[0].notes).includes(KEY));
  assert.ok(!readFileSync(join(day.home, 'data', 'latest.json'), 'utf8').includes(KEY));
});

test('하나도 받지 못한 날에는 빈 소식을 보내지 않고, 실패를 알리고 1로 끝난다', async (t) => {
  const boom = () => { throw new Error('인터넷이 끊겼습니다'); };
  const day = setup(t, { benefits: boom, models: boom });
  assert.equal(await day.go(), 1);
  assert.ok(day.calls.includes('failure') && !day.calls.includes('send') && !day.calls.includes('commit'));
});

test('지원금을 받지 못한 날에는 마지막으로 받은 목록을 날짜와 함께 넘긴다', async (t) => {
  const home = tempDir(t);
  await setup(t, { home }).go();
  const next = setup(t, { home, at: '2026-12-18T07:00+09:00', benefits: () => { throw new Error('점검 중'); } });
  await next.go();
  assert.deepEqual([next.sent[0].benefits.previous.asOf, next.sent[0].benefits.previous.items.length], ['2026-12-17', 2]);
  assert.deepEqual(next.sent[0].benefits.items, []);
});

const judgedOk = { ...benefitsOk, items: benefitsOk.items.map((item) => ({ ...item, pending: false })) };
test('보내지 못하면 새 모델의 기준을 옮기지 않고 1로 끝나며, 다음 실행은 모은 자료를 다시 쓴다', async (t) => {
  let broken = true;
  const day = setup(t, { benefits: () => structuredClone(judgedOk),
    send: (options, sendOk) => (broken ? { delivered: false, results: [{ channel: 'discord', label: '디스코드', status: 'failed', sent: 0, reason: '500', fix: '기다리기' }], problems: [] } : sendOk(options)),
  });
  assert.equal(await day.go(), 1);
  assert.ok(!day.calls.includes('commit'));
  broken = false;
  assert.equal(await day.go(), 0);
  assert.deepEqual(day.calls.filter((name) => ['benefits', 'models'].includes(name)).length, 2, '자료는 한 번만 모은다');
  assert.equal(day.calls.at(-1), 'commit');
});

test('AI가 판정하지 못한 지원금이 남았으면 다시 실행할 때 이어서 판정한다', async (t) => {
  const day = setup(t, { send: () => ({ delivered: false, results: [{ channel: 'discord', label: '디스코드', status: 'failed', sent: 0, reason: '막힘' }], problems: [] }) });
  await day.go();
  day.calls.length = 0;
  await day.go();
  assert.ok(day.calls.includes('benefits'));
});

test('새벽에 만들어 본 자료를 아침 소식으로 쓰지 않는다', async (t) => {
  const home = tempDir(t);
  await setup(t, { home, at: '2026-12-17T01:00+09:00' }).go(['--no-send']);
  const morning = setup(t, { home });
  await morning.go();
  assert.ok(morning.calls.includes('models'));
});

test('조건을 고치면 같은 날이라도 다시 모은다', async (t) => {
  const home = tempDir(t);
  const fail = () => ({ delivered: false, results: [{ channel: 'discord', label: '디스코드', status: 'failed', sent: 0, reason: '500' }], problems: [] });
  await setup(t, { home, send: fail }).go();
  const second = setup(t, { home, loaded: { ...ready, profile: { ...emptyProfile(), birthYear: 1999 } } });
  await second.go();
  assert.ok(second.calls.includes('benefits'));
});

test('페이지를 만들지 못해도 알림은 간다. 공개용은 켰을 때만 따로 만든다', async (t) => {
  const day = setup(t, { env: { PUBLISH: '1' }, site: ({ mode }) => { if (mode === 'private') throw new Error('디스크가 가득 참'); } });
  assert.equal(await day.go(), 0);
  assert.deepEqual(day.calls.filter((name) => /^site|send/.test(name)), ['site:private', 'site:public', 'send']);
  assert.match(day.log.text(), /디스크가 가득 참/);
});

test('AI가 막힌 것과 답을 못 얻은 것을 나눠 적고, 막힘은 알림에 두 번 싣지 않는다', async (t) => {
  const base = { enabled: true, usage: { calls: 3, input: 1000, output: 20 }, failures: [], blocked: null };
  const blocked = setup(t);
  await blocked.go([], { claude: { ...base, blocked: { reason: '한도를 다 썼습니다.', fix: '기다리기' } } });
  assert.match(blocked.log.text(), /AI: 한도를 다 썼습니다/);
  assert.deepEqual(blocked.sent[0].notes, []);
  const missed = setup(t);
  await missed.go([], { claude: { ...base, failures: [{ label: '판정', reason: '시간 초과' }, { label: '판정', reason: '시간 초과' }] } });
  assert.match(missed.log.text(), /2번 답을 얻지 못했습니다. 판정: 시간 초과/);
});

test('--skip-ai는 AI를 켜 두었어도 쓰지 않는다', async (t) => {
  let seen;
  const day = setup(t, { env: { AI: 'claude' }, models: ({ claude }) => { seen = claude.enabled; return structuredClone(modelsOk); } });
  await day.go(['--skip-ai']);
  assert.equal(seen, false);
});

test('깨진 기록 파일이 있으면 알리고 이어 간다', async (t) => {
  const day = setup(t);
  mkdirSync(join(day.home, 'data'), { recursive: true });
  writeFileSync(join(day.home, 'data', 'latest.json'), '{"date":');
  assert.equal(await day.go(), 0);
  assert.match(day.log.text(), /기록 파일 latest\.json/);
});

test('다른 실행이 돌고 있으면 쉬고, 끝나면 잠금을 남기지 않는다', async (t) => {
  const day = setup(t);
  const lock = join(day.home, 'data', 'run.lock');
  mkdirSync(join(day.home, 'data'), { recursive: true });
  writeFileSync(lock, String(process.pid));
  assert.equal(await day.go(), 0);
  assert.deepEqual(day.calls, []);
  writeFileSync(lock, '');
  const { utimesSync } = await import('node:fs');
  utimesSync(lock, new Date(0), new Date(0));
  await day.go();
  assert.ok(day.calls.includes('send'));
  assert.ok(!existsSync(lock));
});

test('보낼 채널이 모두 오늘 할 수 있는 만큼 실패했으면 점검하라고 알린다', () => {
  const result = checkDue({ now: now('2026-12-17T09:00+09:00'), settings: {}, openStore: () => ({ get: () => ({ lastSent: '2026-12-16' }) }), channelsDue: () => [] });
  assert.equal(result.reason, 'gave-up');
});

test('AI가 훑지 못해 뺀 채로 남은 지원금이 있어도 다시 실행할 때 이어서 판정한다', async (t) => {
  const left = { ...judgedOk, excluded: [{ id: 'c', by: 'guess', pending: true }] };
  const day = setup(t, { benefits: () => structuredClone(left), send: () => ({ delivered: false, results: [{ channel: 'discord', label: '디스코드', status: 'failed', sent: 0, reason: '막힘' }], problems: [] }) });
  await day.go();
  day.calls.length = 0;
  await day.go();
  assert.ok(day.calls.includes('benefits'));
});
