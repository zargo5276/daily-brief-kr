import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySite, collectUpcoming } from '../../src/models/upcoming.js';
import { checkPicks, pickByRule } from '../../src/models/recommend.js';
import { makeDigest } from '../../src/models/digest.js';
import { createIssues } from '../../src/core/issues.js';
import { addDays } from '../../src/core/time.js';
import { config, fakeClaude, memoryCache, memoryStore, OFF, TODAY } from './helpers.js';

test('근거 사이트: 하위 주소는 되고, 이름만 비슷한 곳과 http는 안 된다', () => {
  const kind = (url) => classifySite(url, config.sites);
  assert.equal(kind('https://blog.acme.com/a'), 'official');
  assert.equal(kind('https://press.com/a'), 'press');
  for (const bad of ['https://fakeacme.com', 'https://acme.com.evil.io', 'http://acme.com', 'https://acme.com@evil.io', 'x']) assert.equal(kind(bad), null);
});

const row = (name, more = {}) => ({ company: 'Acme', name, when: '4월', change: '더 빨라집니다.', url: `https://acme.com/${name.replaceAll(' ', '-')}`, published: '2030-03-01', ...more });
const page = (text) => `<p>${text}</p>${'filler text '.repeat(80)}`;

async function search(models, { getText = async () => page('Alpha 5 and Alpha 6 arrive in April'), store = memoryStore(), claude } = {}) {
  const issues = createIssues();
  const ai = claude ?? fakeClaude({ '출시 예정 찾기': models && { models } });
  const catalog = { all: [{ id: 'acme/alpha-4', name: 'Acme: Alpha 4' }] };
  const result = await collectUpcoming({ http: { getText }, claude: ai, cache: memoryCache(undefined, store), catalog, config, issues, today: TODAY });
  return { ...result, names: result.items.map((item) => item.name), issues: issues.list, calls: ai.calls?.length ?? 0 };
}

test('출시 예정: 이미 나온 모델, 모르는 회사와 사이트, 오래된 글은 버린다', async () => {
  const result = await search([
    row('Alpha 5'), row('Alpha 4'), row('Alpha 5', { company: 'Nobody' }),
    row('Alpha 6', { url: 'https://rumor.io/a' }), row('Alpha 6', { published: '2029-01-01' }),
  ]);
  assert.deepEqual(result.names, ['Alpha 5']);
  assert.deepEqual([result.items[0].kind, result.items[0].when, result.items[0].verified], ['official', '4월', true]);
});

test('출시 예정: 글에 이름이 없으면 버리고, 글에 없는 숫자는 지운다', async () => {
  const result = await search([row('Alpha 7'), row('Alpha 5', { when: '5월', change: '속도가 3배 빨라집니다.' })]);
  assert.deepEqual(result.names, ['Alpha 5']);
  assert.deepEqual([result.items[0].when, result.items[0].change], ['아직 모름', '']);
});

test('출시 예정: 글이 없으면 버리고, 막혀서 못 열면 확인 안 됨으로 남긴다', async () => {
  const getText = async (url) => { throw Object.assign(new Error('x'), { status: url.includes('Alpha-5') ? 404 : 403 }); };
  const result = await search([row('Alpha 5'), row('Alpha 6')], { getText });
  assert.deepEqual(result.items.map((item) => [item.name, item.verified, item.when]), [['Alpha 6', false, '아직 모름']]);
});

test('출시 예정: 14일 동안 남기고, 찾지 못한 날에는 저장한 것을 쓴다', async () => {
  const kept = (name, daysAgo) => ({
    company: { key: 'acme', name: 'Acme', tier: 'main' }, name, when: '', change: '', url: 'https://acme.com', published: '2030-02-01', kind: 'official', verified: true, foundOn: addDays(TODAY, -daysAgo),
  });
  const store = (searchedDaysAgo, ...items) => memoryStore({ upcoming: { at: 1, value: { searchedOn: addDays(TODAY, -searchedDaysAgo), items } } });
  const merged = await search([row('Alpha 5')], { store: store(3, kept('Alpha 6', 3), kept('Alpha 8', 20), kept('Alpha 4', 1)) });
  assert.deepEqual(merged.names.sort(), ['Alpha 5', 'Alpha 6']);
  const failed = await search(null, { store: store(4, kept('Alpha 6', 4)) });
  assert.deepEqual([failed.status, failed.names, failed.issues.length], ['saved', ['Alpha 6'], 0]);
  const nothing = await search(null);
  assert.deepEqual([nothing.status, nothing.issues.length], ['failed', 1]);
  // 같은 날에는 다시 찾지 않고, 다음 날에는 다시 찾는다(빈 결과도 하루만 쓴다).
  const today = await search([row('Alpha 5')], { store: store(0, kept('Alpha 6', 0)) });
  assert.deepEqual([today.names, today.calls], [['Alpha 6'], 0]);
  const nextDay = await search([row('Alpha 5')], { store: store(1) });
  assert.deepEqual([nextDay.names, nextDay.calls], [['Alpha 5'], 1]);
});

test('출시 예정: AI를 끈 것은 막힌 것이 아니다', async () => {
  const result = await search(null, { claude: OFF });
  assert.deepEqual([result.status, result.issues], ['off', []]);
});

const model = (name, company, output, overall) => ({
  id: `${company}/${name}`, name, company: { key: company }, releasedAt: '2030-03-01', price: { input: 1, output }, monthly: { usd: output, level: 'cheap' },
  scores: overall ? { overall: { value: overall, publicOk: true } } : {},
});
const pool = {
  text: [model('Alpha 4', 'acme', 9, 170), model('Beta 9', 'birch', 5, 168), model('Cone 1', 'cedar', 1, 160), model('Alpha 3', 'acme', 2, 150)],
  image: [model('Paint 2', 'acme', 1)],
};
const tasks = [{ key: 'daily', label: '일상', kind: 'text', rule: 'cheap' }, { key: 'image', label: '그림', kind: 'image', rule: 'newest' }];

test('용도별 추천: 표에 없는 이름, 겹친 이름, 지어낸 숫자를 버리고 순서를 지킨다', () => {
  const picks = [['Alpha 99', '좋습니다'], ['Beta 9', 'Beta 9는 쓰기 좋습니다'], ['Beta 9', '또 좋습니다'], ['Cone 1', '30% 쌉니다'], ['Paint 2', '그림입니다'], ['Alpha 4', '믿을 만합니다']]
    .map(([name, reason]) => ({ name, reason }));
  const [daily] = checkPicks({ tasks: [{ key: 'daily', picks }] }, pool, tasks);
  assert.deepEqual(daily.picks.map((pick) => [pick.name, pick.reason]), [['Beta 9', 'Beta 9는 쓰기 좋습니다.'], ['Alpha 4', '믿을 만합니다.']]);
});

test('용도별 추천: 글 쓰는 일이 비면 전체를 버리고, 그림만 비면 그 일만 빠진다', () => {
  const pick = (name) => [{ name, reason: '좋습니다' }];
  assert.equal(checkPicks({ tasks: [{ key: 'image', picks: pick('Paint 2') }] }, pool, tasks), null);
  assert.deepEqual(checkPicks({ tasks: [{ key: 'daily', picks: pick('Beta 9') }] }, pool, tasks).map((task) => task.key), ['daily']);
});

test('규칙 추천: 싼 순서로 고르되 점수가 크게 낮은 것은 빼고, 점수가 모자라면 고르지 않는다', () => {
  assert.deepEqual(pickByRule(pool, tasks)[0].picks.map((pick) => pick.name), ['Cone 1', 'Beta 9', 'Alpha 4']);
  assert.deepEqual(pickByRule({ text: pool.text.slice(0, 2), image: [] }, tasks), []);
});

const facts = { firstRun: false, newest: { name: 'Alpha 4', company: { name: 'Acme' }, releasedAt: '2030-03-01' }, newModels: [], news: [], priceChanges: [], newsFailed: false };
const withNews = { ...facts, news: [{ company: { name: 'Acme' }, date: '2030-03-09', title: 'Alpha 4', titleKo: 'Alpha 4 공개', importance: 3 }] };

test('세 줄: 쓸 것이 없으면 AI에게 묻지 않고, 늘 세 줄이다', async () => {
  const claude = fakeClaude({});
  const result = await makeDigest(facts, { claude });
  assert.deepEqual([result.by, result.lines.length, claude.calls.length], ['rule', 3, 0]);
  const failed = await makeDigest({ ...facts, newsFailed: true }, { claude: OFF });
  assert.notEqual(failed.lines[1], result.lines[1]);
});

test('세 줄: 자료에 없는 숫자가 있거나 줄 수가 다르면 규칙으로 만든다', async () => {
  const by = async (lines) => (await makeDigest(withNews, { claude: fakeClaude({ '세 줄 요약': { lines } }) })).by;
  assert.equal(await by(['Alpha 4가 나왔습니다', '둘째입니다', '셋째입니다']), 'ai');
  assert.equal(await by(['Alpha 4가 50% 빨라졌습니다', '둘째입니다', '셋째입니다']), 'rule');
  assert.equal(await by(['한 줄입니다']), 'rule');
});

test('세 줄: 자료가 같으면 다시 묻지 않는다', async () => {
  const cache = memoryCache();
  const claude = fakeClaude({ '세 줄 요약': { lines: ['Alpha 4가 나왔습니다', '둘째입니다', '셋째입니다'] } });
  await makeDigest(withNews, { claude, cache });
  assert.equal((await makeDigest(withNews, { claude, cache })).by, 'ai');
  assert.equal(claude.calls.length, 1);
});

test('출시 예정: 이름 없는 예고는 공식 글일 때만 "회사 차세대 모델"로 싣고, 버린 것은 이유와 함께 남긴다', async () => {
  const result = await search([
    row('next Acme model', { named: false }),
    row('next Acme model', { named: false, url: 'https://press.com/a' }),
    row('Alpha 6', { url: 'https://rumor.io/a' }),
  ], { getText: async () => page('Acme is preparing its next model, says the company') });
  assert.deepEqual(result.names, ['Acme 차세대 모델']);
  assert.deepEqual(result.dropped.map((item) => item.reason).sort(), ['공식 사이트나 알려진 언론사의 글이 아님', '이름 없는 예고인데 공식 글이 아님'].sort());
});
