import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectDemoModels, collectModels, loadModelsConfig, saveModelsState, toPublicModels } from '../../src/models/index.js';
import { createIssues } from '../../src/core/issues.js';
import { now } from '../../src/core/time.js';
import { config, fakeClaude, listing, memoryStore, NOW, OFF } from './helpers.js';

const CATALOG = [
  listing('acme/alpha-4', 'Acme: Alpha 4', '2030-03-01', { input: 8, output: 40, index: 60 }),
  listing('acme/alpha-4-mini', 'Acme: Alpha 4 Mini', '2030-03-01', { input: 1, output: 4, index: 52 }),
  listing('birch/beta-9', 'Birch: Beta 9', '2030-02-01', { input: 4, output: 20 }),
];
const ECI = 'Model,Display name,eci,date,Organization\nAlpha 4,Alpha 4,168,2030-03-01,Acme\nBeta 9,Beta 9,170,2030-02-01,Birch\nAlpha 4 Mini,Alpha 4 Mini,163,2030-03-01,Acme\n';
const RSS = '<item><title>Introducing Alpha 4 model</title><link>https://acme.com/4</link><pubDate>Sat, 09 Mar 2030 00:00:00 GMT</pubDate></item>';
const AA = { intelligence_index_version: 5, pagination: { has_more: false }, data: [{ name: 'Alpha 4', slug: 'alpha-4', model_creator: { name: 'Acme' }, evaluations: { artificial_analysis_intelligence_index: 61 } }] };

function site({ catalog = CATALOG, fail = [] } = {}) {
  const guard = (url, value) => {
    if (fail.some((part) => url.includes(part))) throw new Error(`${new URL(url).host} 막힘`);
    return value;
  };
  return {
    getJson: async (url) => guard(url, url.includes('openrouter') ? { data: catalog } : url.includes('artificialanalysis') ? AA : [{ quote: 'KRW', rate: 1300, date: '2030-03-09' }]),
    getText: async (url) => guard(url, url.includes('epoch') ? ECI : RSS),
    getBytes: async (url) => guard(url, new Uint8Array(10)),
  };
}

async function run({ http = site(), stores = { modelsState: memoryStore(), modelsCache: memoryStore() }, claude = OFF, at = NOW } = {}) {
  const issues = createIssues();
  const result = await collectModels({ settings: { AA_API_KEY: 'k' }, config, claude, issues, now: at, stores, http });
  return { result, issues: issues.list, stores };
}

test('처음 실행: AI 없이도 전체가 나오고 새 모델은 없다고 한다', async () => {
  const { result } = await run();
  assert.equal(result.status, 'ok');
  assert.equal(result.firstRun, true);
  assert.deepEqual(result.newModels, []);
  assert.equal(result.newest.id, 'acme/alpha-4');
  assert.equal(result.best.id, 'acme/alpha-4');
  assert.equal(result.value.id, 'acme/alpha-4-mini');
  assert.equal(result.publicPicks.best.id, 'birch/beta-9');
  assert.equal(result.digest.length, 3);
  assert.equal(result.recommend.by, 'rule');
  assert.equal(result.upcoming.status, 'off');
});

test('저장은 보낸 뒤에: 부르는 쪽이 저장하기 전에는 다음 실행에서도 새 모델이 남는다', async () => {
  const { result: first, stores } = await run();
  assert.deepEqual(stores.modelsState.value, {});
  saveModelsState(first.nextState, stores);
  const cut = { ...CATALOG[0], pricing: { prompt: '0.000004', completion: '0.00002' } };
  const catalog = [listing('acme/alpha-5', 'Acme: Alpha 5', '2030-03-11', { input: 8, output: 40 }), cut, ...CATALOG.slice(1)];
  const at = now('2030-03-12T00:00:00Z');
  for (let round = 0; round < 2; round += 1) {
    const { result } = await run({ http: site({ catalog }), stores, at });
    assert.deepEqual(result.newModels.map((model) => model.id), ['acme/alpha-5']);
    assert.deepEqual(result.prices.changes.map(({ id, before, after }) => [id, before.output, after.output]), [['acme/alpha-4', 40, 20]]);
    if (round === 1) saveModelsState(result.nextState, stores);
  }
  assert.deepEqual((await run({ http: site({ catalog }), stores, at })).result.newModels, []);
});

test('모델 목록을 못 받은 날: 전의 목록을 쓰고, 새 모델을 말하지 않고, 기록을 고치지 않는다', async () => {
  const { stores } = await run();
  const { result, issues } = await run({ http: site({ fail: ['openrouter'] }), stores, at: now('2030-03-12T00:00:00Z') });
  assert.deepEqual([result.status, result.asOf, result.newModels, result.nextState], ['stale', '2030-03-10', [], null]);
  assert.ok(issues.some((issue) => issue.name.includes('모델 목록')));
  saveModelsState(result.nextState, stores);
  assert.deepEqual(stores.modelsState.value, {});
});

test('모두 막혀도 모양을 갖춘 결과와 이유가 나온다', async () => {
  const { result, issues } = await run({ http: site({ fail: ['https://'] }) });
  assert.deepEqual([result.status, result.newsStatus, result.newest, result.digest.length], ['failed', 'failed', null, 3]);
  assert.ok(issues.length >= 5);
  assert.equal('nextState' in toPublicModels(result), false);
});

test('공개용에는 Artificial Analysis의 값이 어디에도 없다', async () => {
  const { result } = await run();
  assert.match(JSON.stringify(result), /"aa"/);
  const shown = toPublicModels(result);
  assert.doesNotMatch(JSON.stringify(shown), /"aa"|Artificial|"publicOk":false|unmatched|nextState/);
  assert.equal(shown.best.id, 'birch/beta-9');
});

test('AI가 막히면(답이 모두 null) 규칙으로 만든다', async () => {
  const { result } = await run({ claude: { ...fakeClaude({}), blocked: { reason: '한도', fix: '' } } });
  assert.deepEqual([result.digestBy, result.recommend.by, result.news[0].by], ['rule', 'rule', 'rule']);
});

test('점수 빈칸을 채우려고 회사 발표문을 읽는다', async () => {
  const http = site();
  const { getText } = http;
  http.getText = async (url) => (url === 'https://acme.com/4' ? '<p>Alpha 4 reaches 91.4 on GPQA Diamond.</p>' : getText(url));
  const claude = fakeClaude({ '회사 발표 점수': { scores: [{ model: 'Alpha 4', benchmark: 'GPQA Diamond', value: 91.4 }] } });
  const { result } = await run({ http, claude });
  assert.deepEqual(result.newest.scores.reasoning, { value: 91.4, source: 'company', publicOk: true, url: 'https://acme.com/4' });
});

test('예시 실행: 인터넷 없이 모든 칸이 차고, 실제 기관의 이름으로 점수를 적지 않는다', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('인터넷을 썼습니다.'); });
  const demo = await collectDemoModels({ now: NOW });
  assert.equal(demo.demo, true);
  assert.equal(demo.nextState, null);
  for (const key of ['newModels', 'news', 'featured']) assert.ok(demo[key].length > 0, key);
  for (const value of [demo.best, demo.value, demo.prices.changes[0], demo.upcoming.items[0]]) assert.ok(value);
  assert.deepEqual([demo.digestBy, demo.recommend.by, demo.recommend.tasks.length], ['ai', 'ai', 7]);
  assert.doesNotMatch(JSON.stringify(demo), /"source":"epoch"|openrouter\.ai/);
  const real = loadModelsConfig().companies.flatMap((company) => [company.name, ...(company.aliases ?? [])]);
  for (const name of real) assert.ok(!JSON.stringify(demo.featured).includes(name), name);
});
