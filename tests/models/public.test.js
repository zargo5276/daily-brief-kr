// 공개 페이지에 다시 내놓아도 되는 점수만 남는지 본다. 값은 모두 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectModels, toPublicModels } from '../../src/models/index.js';
import { attachScores, isPublicBenchmark, readEpochBenchmarks } from '../../src/models/scores.js';
import { pickByRule } from '../../src/models/recommend.js';
import { createIssues } from '../../src/core/issues.js';
import { config, fakeClaude, listing, makeZip, memoryStore, NOW, OFF } from './helpers.js';

const CATALOG = [
  listing('acme/alpha-4', 'Acme: Alpha 4', '2030-03-01', { input: 8, output: 40 }),
  listing('birch/beta-9', 'Birch: Beta 9', '2030-02-01', { input: 4, output: 20 }),
  listing('cedar/cone-3', 'Cedar: Cone 3', '2030-02-01', { input: 1, output: 4 }),
];
const ECI = 'Model,Display name,eci,date,Organization\nAlpha 4,Alpha 4,168,2030-03-01,Acme\nBeta 9,Beta 9,170,2030-02-01,Birch\nCone 3,Cone 3,165,2030-02-01,Cedar Labs\n';
const own = (rows) => ['Model version,Best score (across scorers),Release date,Organization', ...rows].join('\n');
// 밖에서 가져온 값은 다른 곳에 나올 일이 없는 수로 적어, 결과의 글자만 보고도 새어 나간 것을 찾는다.
const EXTERNAL = [73.13, 71.17, 75.19, 79.21];
const ZIP = {
  'gpqa_diamond.csv': own(['alpha-4,0.91,2030-03-01,Acme', 'beta-9,0.92,2030-02-01,Birch', 'cone-3,0.88,2030-02-01,Cedar Labs']),
  'simpleqa_verified.csv': own(['alpha-4,0.71,2030-03-01,Acme', 'beta-9,0.60,2030-02-01,Birch', 'cone-3,0.50,2030-02-01,Cedar Labs']),
  'mirrorcode.csv': own(['alpha-4,0.31,2030-03-01,Acme', 'beta-9,0.42,2030-02-01,Birch', 'cone-3,0.53,2030-02-01,Cedar Labs']),
  'cursorbench_external.csv': ['Model version,Score,Release date,Organization,Source',
    'alpha-4,0.7313,2030-03-01,Acme,https://cursor.example', 'beta-9,0.7117,2030-02-01,Birch,https://cursor.example',
    'cone-3,0.7519,2030-02-01,Cedar Labs,https://cursor.example', 'gamma-1,0.7921,2030-02-01,Acme,https://cursor.example'].join('\n'),
};
const LEAK = new RegExp(['cursor', '"aa"', 'Artificial', '"publicOk":false', ...EXTERNAL.flatMap((value) => [String(value), value.toFixed(1)])].join('|'), 'i');

async function run({ benchmarks = config.scores.benchmarks, stores = { modelsState: memoryStore(), modelsCache: memoryStore() }, claude = OFF, zip = ZIP } = {}) {
  const http = {
    getJson: async (url) => (url.includes('openrouter') ? { data: CATALOG } : [{ quote: 'KRW', rate: 1300, date: '2030-03-09' }]),
    getText: async (url) => (url.includes('epoch') ? ECI : '<rss></rss>'),
    getBytes: async () => makeZip(zip),
  };
  return collectModels({ settings: {}, config: { ...config, scores: { ...config.scores, benchmarks } }, claude, issues: createIssues(), now: NOW, stores, http });
}
const withoutMirror = config.scores.benchmarks.filter((one) => one.name !== 'MirrorCode').map((one) => (one.name === 'CursorBench' ? { ...one, key: 'coding', label: '코딩', public: undefined } : one));
const coding = (result) => result.recommend.tasks.find((task) => task.key === 'coding');

test('공개용에는 밖에서 가져온 점수가 하나도 없고, 나만 보는 결과에는 남는다', async () => {
  const result = await run();
  const cursor = result.scores.columns.find((column) => column.name === 'CursorBench');
  assert.equal(cursor.publicOk, false);
  assert.deepEqual(result.newest.scores[cursor.key], { value: 73.1, source: 'epoch', publicOk: false });
  assert.deepEqual(result.unmatched.map((one) => [one.name, one.scores]), [['gamma-1', [{ label: cursor.label, publicOk: false }]]]);

  const shown = toPublicModels(result);
  assert.doesNotMatch(JSON.stringify(shown), LEAK);
  assert.deepEqual(shown.scores.columns.map((column) => column.name), ['Epoch Capabilities Index', 'GPQA Diamond', 'MirrorCode', 'SimpleQA Verified']);
  assert.deepEqual(Object.keys(shown.newest.scores).sort(), ['coding', 'knowledge', 'overall', 'reasoning']);
});

test('공개 여부를 적지 않은 시험과 밖에서 가져온 파일은 공개하지 않는다', () => {
  assert.equal(isPublicBenchmark({ file: 'x.csv' }), false);
  assert.equal(isPublicBenchmark({ file: 'x.csv', public: 'true' }), false);
  assert.equal(isPublicBenchmark({ file: 'x_external.csv', public: true }), false);
  assert.equal(isPublicBenchmark({ file: 'x.csv', public: true }), true);
  assert.deepEqual(config.scores.benchmarks.filter((one) => !isPublicBenchmark(one)).map((one) => one.name), ['CursorBench']);
});

test('공개하는 시험의 파일에 출처가 적힌 줄이 섞이면 그 줄은 쓰지 않는다', () => {
  const files = { 'x.csv': 'Model version,Score,Source\nalpha-4,0.5,\nalpha-4,0.9,https://other.example\n' };
  const value = (open) => readEpochBenchmarks(files, [{ key: 'x', file: 'x.csv', column: 'Score', public: open }]).x[0].value;
  assert.deepEqual([value(true), value(false)], [50, 90]);
});

test('회사 발표문에서 찾은 점수도 그 시험의 공개 여부를 따른다', () => {
  const model = { id: 'acme/alpha-4', name: 'Alpha 4', slug: 'alpha-4', releasedAt: '2030-03-01', listedAt: '2030-03-01T00:00:00Z', scores: {}, embeddedIndex: null, company: { key: 'acme' } };
  const selfReported = config.scores.benchmarks.map(({ key }) => ({ id: model.id, key, value: 50, url: 'https://acme.com/4' }));
  attachScores([model], { selfReported }, config);
  for (const one of config.scores.benchmarks) assert.equal(model.scores[one.key].publicOk, isPublicBenchmark(one), one.name);
});

test('코딩 추천: 공개할 수 있는 코딩 점수가 있으면 그것으로, 없으면 종합 점수로 고르고 이유도 그렇게 적는다', async () => {
  const withCoding = coding(await run());
  assert.deepEqual(withCoding.picks.map((pick) => pick.name), ['Cone 3', 'Beta 9', 'Alpha 4']);
  assert.match(withCoding.picks[0].reason, /코드/);

  const result = await run({ benchmarks: withoutMirror });
  assert.deepEqual(coding(result).picks.map((pick) => pick.name), ['Beta 9', 'Alpha 4', 'Cone 3']);
  for (const pick of coding(result).picks) assert.equal(pick.reason, '종합 점수가 높습니다.');
  assert.doesNotMatch(JSON.stringify(toPublicModels(result)), LEAK);
  assert.ok(!toPublicModels(result).scores.columns.some((column) => column.key === 'coding'));
});

test('규칙 추천: 종합 점수도 공개할 수 있는 것만 센다', () => {
  const pool = { image: [], text: ['a', 'b', 'c'].map((key) => ({ id: key, name: key, company: { key }, releasedAt: '2030-03-01', monthly: { usd: 1 }, scores: { overall: { value: 160, publicOk: false } } })) };
  assert.deepEqual(pickByRule(pool, [{ key: 'writing', kind: 'text', rule: 'overall' }]), []);
});

test('용도별 추천을 AI에게 물을 때 공개할 수 없는 점수와 빈 칸을 보내지 않는다', async () => {
  const ask = async (options) => {
    const claude = fakeClaude({});
    await run({ claude, ...options });
    return claude.calls.find((call) => call.label === '용도별 추천').prompt;
  };
  const prompt = await ask({});
  assert.doesNotMatch(prompt, LEAK);
  assert.match(prompt, /"코딩":31/);
  assert.doesNotMatch(await ask({ benchmarks: withoutMirror }), /"코딩":/);
});

test('같은 칸의 시험을 바꾸면 전에 저장한 다른 시험의 점수를 쓰지 않는다', async () => {
  const stores = { modelsState: memoryStore(), modelsCache: memoryStore() };
  const before = await run({ benchmarks: withoutMirror, stores });
  assert.equal(before.newest.scores.coding.value, 73.1);
  const after = toPublicModels(await run({ stores }));
  assert.equal(after.newest.scores.coding.value, 31);
  assert.doesNotMatch(JSON.stringify(after), LEAK);
});
