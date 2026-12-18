import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareWithLast, readCatalog } from '../../src/models/openrouter.js';
import { createMatcher, nameKey } from '../../src/models/match.js';
import { markPeers, pickBestAndValue, pickNewest } from '../../src/models/pick.js';
import { daysBetween } from '../../src/core/time.js';
import { config, listing, TODAY } from './helpers.js';

const read = (...rows) => readCatalog({ data: rows }, config);
const limits = { today: TODAY, ...config.limits };

test('모델 목록: 파는 방식만 다른 번호, 별칭, 다른 회사, 음수 가격은 빠진다', () => {
  const { text, image, all } = read(
    listing('acme/alpha-4', 'Acme: Alpha 4', '2030-03-09', { input: 4, output: 20 }),
    listing('acme/alpha-4:free', 'Acme: Alpha 4 (free)', '2030-03-09'),
    listing('acme/alpha-4:batch', 'Acme: Alpha 4 (batch)', '2030-03-09'),
    listing('~acme/alpha-latest', 'Alpha Latest', '2030-03-09'),
    listing('acme/router', 'Router', '2030-03-09', { input: -1 }),
    listing('unknown/zed', 'Zed', '2030-03-09'),
    listing('acme/voice', 'Voice', '2030-03-09', { out: ['text', 'audio'] }),
    listing('acme/paint', 'Paint', '2030-03-09', { out: ['image', 'text'] }),
  );
  assert.deepEqual(text.map((model) => model.id), ['acme/alpha-4']);
  assert.deepEqual(image.map((model) => model.id), ['acme/paint']);
  assert.equal(text[0].name, 'Alpha 4');
  assert.deepEqual(text[0].price, { input: 4, output: 20 });
  assert.equal(all.some((model) => model.id === 'unknown/zed'), true);
});

test('한 달 어림값: 입력 5달러, 출력 10달러는 6달러로 보통', () => {
  const [model] = read(listing('acme/a', 'A', '2030-03-01', { input: 5, output: 10 })).text;
  assert.deepEqual(model.monthly, { usd: 6, level: 'mid' });
});

test('발표일은 번호 끝의 날짜를 쓴다. 늦게 올라온 옛 모델의 날짜를 오늘로 적지 않는다', () => {
  const [model] = read(listing('acme/old', 'Old', '2030-03-09', { slug: 'acme/old-20290102' })).text;
  assert.equal(model.releasedAt, '2029-01-02');
});

test('빈 목록은 모양이 바뀐 것으로 보고 오류를 낸다', () => {
  assert.throws(() => readCatalog({ data: [] }, config));
  assert.throws(() => readCatalog({ error: 'x' }, config));
});

test('처음 실행에는 새 모델이 하나도 없다', () => {
  const { text } = read(listing('acme/a', 'A', '2030-03-09'), listing('acme/b', 'B', '2030-03-08'));
  for (const last of [null, {}, { lastCheck: '2030-03-09T00:00:00Z', prices: {} }]) {
    const result = compareWithLast(text, last, limits, daysBetween);
    assert.equal(result.firstRun, true);
    assert.deepEqual(result.newIds, []);
    assert.equal(Object.keys(result.prices).length, 2);
  }
});

test('새 모델과 가격 변동: 옛 모델이 뒤늦게 올라온 것과 공개 모델의 값 흔들림은 빠진다', () => {
  const { text } = read(
    listing('acme/new', 'New', '2030-03-09'),
    listing('acme/late', 'Late', '2030-03-09', { slug: 'acme/late-20290102' }),
    listing('acme/cut', 'Cut', '2030-02-01', { output: 8 }),
    listing('acme/tiny', 'Tiny', '2030-02-01', { output: 10.1 }),
    listing('acme/open', 'Open', '2030-02-01', { output: 5, open: true }),
  );
  const last = { lastCheck: '2030-03-08T22:00:00Z', prices: { 'acme/cut': [2, 10], 'acme/tiny': [2, 10], 'acme/open': [2, 10] } };
  const result = compareWithLast(text, last, limits, daysBetween);
  assert.deepEqual(result.newIds, ['acme/new']);
  assert.deepEqual(result.changes, [{ id: 'acme/cut', before: { input: 2, output: 10 } }]);
  // 작은 차이는 기준값이 그대로라 다음에 더 오르면 알린다.
  assert.deepEqual(result.prices['acme/tiny'], [2, 10]);
  assert.deepEqual(result.prices['acme/cut'], [2, 8]);
});

test('이름 다듬기: 회사, 괄호, 줄표 모양, 띄어쓰기가 달라도 같다', () => {
  assert.equal(nameKey('OpenAI: Alpha 2.1 (High)'), 'alpha-2-1');
  assert.equal(nameKey('openai/alpha-2.1'), 'alpha-2-1');
  assert.equal(nameKey('Alpha‑2.1'), 'alpha-2-1');
  assert.equal(nameKey('Alpha2.1'), 'alpha-2-1');
  assert.notEqual(nameKey('Alpha 2 (0902)'), nameKey('Alpha 2'));
});

test('이름 잇기: 세기를 떼고, 이름이 원래 max인 모델은 지키고, 별명표를 쓴다', () => {
  const models = [['acme/alpha-2', 'Alpha 2'], ['acme/gamma-max', 'Gamma Max'], ['acme/gamma', 'Gamma'], ['birch/beta-9-preview', 'Beta 9 Preview']]
    .map(([id, name]) => ({ id, name }));
  const { find } = createMatcher(models, config.aliases);
  assert.equal(find('alpha-2-xhigh').id, 'acme/alpha-2');
  assert.equal(find('Gamma Max').id, 'acme/gamma-max');
  assert.equal(find('Gamma (Max)').id, 'acme/gamma');
  assert.equal(find('Beta Nine').id, 'birch/beta-9-preview');
  assert.equal(find('Alpha 3'), null);
});

test('이름 잇기: 짧은 이름이 옛 모델과 같아도 이름에 다른 숫자가 있으면 잇지 않는다', () => {
  const { find } = createMatcher([{ id: 'acme/swift-4', name: 'Swift 4' }]);
  assert.equal(find('Swift 4 1214 (Max)', 'swift-4'), null);
  assert.equal(find('Swift Four', 'swift-4')?.id, 'acme/swift-4');
});

const scored = (id, date, output, scores) => {
  const [model] = read(listing(id, id.split('/')[1], date, { input: output / 5, output })).text;
  return { ...model, scores: Object.fromEntries(Object.entries(scores).map(([key, value]) => [key, { value, source: 'epoch', publicOk: true }])) };
};

test('최고와 가성비: 점수가 낮은 싼 모델, 분야 전용, 오래된 모델은 뽑히지 않는다', () => {
  const models = [
    scored('acme/top', '2030-03-01', 40, { index: 60 }),
    scored('birch/good', '2030-02-01', 10, { index: 52 }),
    scored('birch/cheap', '2030-02-01', 1, { index: 30 }),
    scored('acme/alpha-legal', '2030-02-01', 1, { index: 59 }),
    scored('acme/old', '2029-01-01', 1, { index: 59 }),
    scored('acme/none', '2030-03-05', 1, {}),
  ];
  const { best, value } = pickBestAndValue(models, 'index', { today: TODAY, limits: config.limits });
  assert.equal(best.id, 'acme/top');
  assert.equal(value.id, 'birch/good');
  assert.equal(value.reason, '1위 점수의 87%, 값은 4분의 1쯤입니다.');
  assert.deepEqual(pickBestAndValue([models[5]], 'index', { today: TODAY, limits: config.limits }), { best: null, value: null });
});

test('최고보다 비싼 모델은 가성비가 아니다', () => {
  const models = [scored('acme/top', '2030-03-01', 10, { overall: 170 }), scored('birch/dear', '2030-03-01', 20, { overall: 169 })];
  assert.equal(pickBestAndValue(models, 'overall', { today: TODAY, limits: config.limits }).value, null);
});

test('가장 최근: 그 밖의 회사는 1위에 가까울 때만', () => {
  const models = [
    scored('cedar/weak', '2030-03-09', 1, { overall: 150 }),
    scored('cedar/unknown', '2030-03-08', 1, {}),
    scored('cedar/strong', '2030-03-07', 1, { overall: 168 }),
    scored('acme/top', '2030-03-01', 40, { overall: 172 }),
  ];
  markPeers(models, config.limits);
  assert.equal(pickNewest(models).id, 'cedar/strong');
  // 주요 회사의 점수가 하나도 없으면 견줄 수 없으므로 그 밖의 회사를 넣지 않는다.
  delete models[3].scores.overall;
  markPeers(models, config.limits);
  assert.equal(pickNewest(models).id, 'acme/top');
});
