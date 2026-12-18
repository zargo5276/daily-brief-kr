import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachScores, compareScores, loadArtificialAnalysis, loadEpochBenchmarks, loadExchangeRate, readEpochIndex } from '../../src/models/scores.js';
import { readCatalog } from '../../src/models/openrouter.js';
import { remember } from '../../src/models/cache.js';
import { parseCsv } from '../../src/models/text.js';
import { createIssues } from '../../src/core/issues.js';
import { choosePosts, checkScores } from '../../src/models/selfreport.js';
import { config, listing, makeZip, memoryCache, memoryStore, TODAY } from './helpers.js';

const models = () => readCatalog({
  data: [
    listing('acme/alpha-4', 'Acme: Alpha 4', '2030-03-01', { index: 41 }),
    listing('birch/beta-9', 'Birch: Beta 9', '2030-02-01', { index: 33 }),
  ],
}, config).text;
const benchmarks = config.scores.benchmarks;

test('CSV: 따옴표 안의 쉼표, 줄바꿈, 따옴표', () => {
  assert.deepEqual(parseCsv('a,b\r\n"1,\n2","말 ""큰"" 것"\n'), [{ a: '1,\n2', b: '말 "큰" 것' }]);
});

test('Epoch 분야 점수: zip에서 꺼내 가장 높은 값을 쓰고, 넘겨 답한 실행은 뺀다', async () => {
  const bytes = makeZip({
    'model_metadata.csv': 'model_version,model_group\nalpha-4-host_max,Alpha 4\nalpha-4_low,Alpha 4\n',
    'gpqa_diamond.csv': [
      'Model version,Best score (across scorers),Release date,Organization',
      'alpha-4_low,0.5,2030-03-01,Acme',
      'alpha-4-host_max,0.9012,2030-03-01,Acme',
      'alpha-4-fallback_max,0.99,2030-03-01,Acme',
      'beta-9_high,,2030-02-01,Birch',
    ].join('\n'),
  });
  const result = await loadEpochBenchmarks({ getBytes: async () => bytes }, benchmarks);
  assert.deepEqual(result.reasoning.map(({ name, value }) => ({ name, value })), [{ name: 'Alpha 4', value: 90.1 }]);
  await assert.rejects(loadEpochBenchmarks({ getBytes: async () => new Uint8Array(100) }, benchmarks), /zip/);
});

const page = (number, more, data) => ({ intelligence_index_version: 5, pagination: { page: number, has_more: more }, data });
const row = (name, value) => ({ name, slug: name.toLowerCase().replaceAll(' ', '-'), release_date: '2030-03-01', model_creator: { name: 'Acme' }, evaluations: { artificial_analysis_intelligence_index: value } });

test('Artificial Analysis: 쪽을 이어 받고, 재지 않은 것은 0으로 바꾸지 않는다', async () => {
  const urls = [];
  const http = {
    getJson: async (url, opts) => {
      urls.push(url);
      assert.equal(opts.headers['x-api-key'], 'k');
      return urls.length === 1 ? page(1, true, [row('Alpha 4', 50)]) : page(2, false, [row('Beta 9', null)]);
    },
  };
  const result = await loadArtificialAnalysis(http, 'k');
  assert.equal(urls.length, 2);
  assert.deepEqual(result.rows.map((one) => one.value), [50]);
});

test('점수 붙이기: 세기마다 여러 줄이면 높은 값, 못 이은 이름은 남기고, AA에는 공개 금지 표시', () => {
  const list = models();
  const { unmatched } = attachScores(list, {
    epochIndex: readEpochIndex('Model,Display name,eci,date,Organization\nAlpha 4,Alpha 4,170,2030-03-02,Acme\nGamma 1,Gamma 1,150,2030-01-01,Cedar Labs\n'),
    epochBenchmarks: {},
    aa: { version: 5, rows: [{ name: 'Alpha 4 (Low)', slug: 'alpha-4-low', value: 30, org: 'Acme' }, { name: 'Alpha 4 (Max)', slug: 'alpha-4', value: 55, org: 'Acme' }] },
    selfReported: [{ id: 'birch/beta-9', key: 'reasoning', value: 80, url: 'https://birch.com/x' }, { id: 'acme/alpha-4', key: 'overall', value: 1, url: 'x' }],
  }, config);
  const [alpha, beta] = list;
  assert.deepEqual(alpha.scores.index, { value: 55, source: 'aa', publicOk: false });
  assert.deepEqual(alpha.scores.overall, { value: 170, source: 'epoch', publicOk: true });
  assert.equal(alpha.releasedAt, '2030-03-02');
  assert.deepEqual(beta.scores.index, { value: 33, source: 'aa', via: 'openrouter', publicOk: false });
  assert.equal(beta.scores.reasoning.source, 'company');
  assert.equal(beta.scores.coding, undefined);
  assert.deepEqual(unmatched.map((one) => [one.name, one.company]), [['Gamma 1', 'cedar']]);
});

test('점수 비교: 지수의 버전이 바뀌면 견주지 않고, 못 받은 날은 기록을 지키고, 빌려 온 점수는 쓰지 않는다', () => {
  const list = models();
  attachScores(list, { aa: { rows: [{ name: 'Alpha 4', value: 55, org: '' }] } }, config);
  const last = { version: 5, values: { 'acme/alpha-4': 50, 'birch/beta-9': 1 } };
  assert.deepEqual(compareScores(list, last, 5).changes.map(({ id, before, after, publicOk }) => [id, before, after, publicOk]), [['acme/alpha-4', 50, 55, false]]);
  const changed = compareScores(list, last, 6);
  assert.deepEqual([changed.changes, changed.versionChanged, changed.next.version], [[], true, 6]);
  assert.equal(compareScores(list, last, null).next, last);
});

test('환율: 먼저 쓰는 곳이 막히면 예비를 쓰고, 200으로 온 실패를 알아본다', async () => {
  const backup = { result: 'success', time_last_update_unix: 1_900_000_000, rates: { KRW: 1300 } };
  const http = (first, second) => ({
    getJson: async (url) => {
      const value = url.includes('frankfurter') ? first : second;
      if (value instanceof Error) throw value;
      return value;
    },
  });
  assert.equal((await loadExchangeRate(http([{ date: '2030-03-09', quote: 'KRW', rate: 1310 }], null))).source, 'frankfurter');
  assert.deepEqual(await loadExchangeRate(http(new Error('막힘'), backup)), { krwPerUsd: 1300, date: '2030-03-17', source: 'erapi' });
  await assert.rejects(loadExchangeRate(http(new Error('막힘'), { result: 'error' })), /막힘/);
});

test('보관: 6시간 안에는 다시 받지 않고, 실패하면 마지막 값을 쓰며 알린다', async () => {
  const store = memoryStore();
  const issues = createIssues();
  const ask = (at, load) => remember({ cache: memoryCache(at, store), key: 'x', hours: 6, issues, name: '점수' }, load);
  const fail = async () => { throw new Error('막힘'); };
  assert.equal((await ask('2030-03-10T00:00:00Z', async () => 1)).value, 1);
  assert.equal((await ask('2030-03-10T05:00:00Z', fail)).value, 1);
  assert.equal(issues.list.length, 0);
  const later = await ask('2030-03-11T00:00:00Z', fail);
  assert.deepEqual([later.value, later.stale, issues.list.length], [1, true, 1]);
  assert.equal((await remember({ cache: memoryCache(), key: 'y', hours: 6, issues, name: '다른 것' }, fail)).value, null);
});

test('회사 발표 점수: 글의 시험 이름 가까이에 없는 숫자, 모르는 모델, 범위 밖은 버린다', () => {
  const text = `Alpha 4 scores 91.4 on GPQA Diamond. ${'x '.repeat(1500)} Revenue grew 77 percent.`;
  const rows = [['Alpha 4', 'GPQA Diamond', 91.4], ['Alpha 4', 'GPQA Diamond', 77], ['Alpha 9', 'GPQA Diamond', 91.4], ['Alpha 4', 'OtherBench', 91.4], ['Alpha 4', 'GPQA Diamond', 914]]
    .map(([model, benchmark, value]) => ({ model, benchmark, value }));
  assert.deepEqual(checkScores(rows, { text, models: models(), benchmarks, company: 'acme', url: 'u' }), [{ id: 'acme/alpha-4', key: 'reasoning', value: 91.4, url: 'u' }]);
});

test('회사 발표 점수: 점수가 빈 모델의 이름이 제목에 있는 새 글만 읽는다', () => {
  const items = ['Introducing Alpha 4', 'Introducing Alpha 45', 'Our office'].map((title, i) => ({ title, url: `u${i}`, company: 'acme', date: '2030-03-05' }));
  const options = { done: new Set(), limit: 3, today: TODAY };
  assert.deepEqual(choosePosts(items, models(), benchmarks, options).map((item) => item.url), ['u0']);
  assert.deepEqual(choosePosts(items, models(), benchmarks, { ...options, done: new Set(['u0']) }), []);
});
