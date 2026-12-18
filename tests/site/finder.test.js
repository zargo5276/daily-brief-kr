import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import '../../src/site/client/finder-rules.js';
import { finderLink } from '../../src/site/view.js';
import { finderPage, myConditions } from '../../src/site/finder.js';
import { day, demoResults, profile } from './helpers.js';

const { NATION, emptyConditions, readConditions, incomeOf, judge, find, linkOf } = globalThis.BriefFinder;

const meta = {
  asOf: '2026-12-17', regions: { 가온도: ['들샘군', '솔내시'], 바람도: [] }, fields: ['고용', '주거'], kinds: ['현금', '현금(융자)'],
  person: ['구직자·미취업', '근로자·직장인', '장애인'], home: ['1인 가구', '무주택'], medianIncome: { _설명: [], 2025: [1], 2026: [2000000, 4000000] },
};
const row = (more = {}) => ({ i: 'A', n: '지원', a: '기관', s: '', t: '', c: '', d: '', u: '', f: 0, k: [0], r: null, x: 3, m: 0, p: 0, h: 0, v: 0, part: NATION, ...more });
const me = (more = {}) => ({ ...emptyConditions(), ...more });
const out = (line, who) => judge(row(line), me(who), meta).out ?? 'ok';

test('나이, 성별, 특성, 지역, 종류를 하나씩 거른다', () => {
  assert.deepEqual([out({ r: [19, 34] }, { age: 34 }), out({ r: [19, 34] }, { age: 35 }), out({ r: [19, 34] }, { age: 18 }), out({ r: [65, null] }, { age: 90 }), out({ r: [19, 34] }, {})], ['ok', 'age', 'age', 'ok', 'ok']);
  assert.deepEqual([out({ r: [0, 5] }, { age: 35, kids: 2 }), out({ r: [0, 5] }, { age: 35, kids: 0 })], ['ok', 'age']);
  assert.deepEqual([out({ x: 2 }, { gender: '남성' }), out({ x: 2 }, { gender: '여성' }), out({ x: 2 }, {})], ['gender', 'ok', 'ok']);
  assert.deepEqual([out({ p: 1 }, { person: ['구직자·미취업'] }), out({ p: 4 }, { person: ['구직자·미취업'] }), out({ p: 5 }, { person: ['장애인'] }), out({ p: 1 }, {})], ['ok', 'trait', 'ok', 'trait']);
  assert.deepEqual([out({ h: 1 }, { size: 1 }), out({ h: 1 }, { size: 2 }), out({ h: 2 }, { home: ['무주택'] })], ['ok', 'trait', 'ok']);
  assert.deepEqual([out({ part: '가온도', g: '솔내시' }, { sido: '가온도', sgg: '솔내시' }), out({ part: '가온도', g: '들샘군' }, { sido: '가온도', sgg: '솔내시' }), out({ part: '가온도' }, { sido: '가온도', sgg: '솔내시' }), out({ part: '가온도', g: '들샘군' }, { sido: '가온도' })], ['ok', 'region', 'ok', 'ok']);
  assert.deepEqual([out({ k: [1] }, { kinds: ['현금'] }), out({ k: [0, 1] }, { kinds: ['현금'] })], ['kind', 'ok']);
});

test('소득은 그해의 중위소득 표로 구간을 정한다', () => {
  assert.deepEqual([incomeOf({ size: 1, income: 100 }, meta), incomeOf({ size: 1, income: 300 }, meta).band, incomeOf({ size: 1, income: 900 }, meta).band], [{ percent: 50, year: 2026, old: false, band: 0 }, 3, 4]);
  assert.equal(incomeOf({ size: 3, income: 600 }, meta).percent, 100); // 표보다 많은 가구원은 마지막 차이만큼 더한다
  assert.equal(incomeOf({ size: 2, income: 400 }, { ...meta, asOf: '2027-01-02' }).old, true);
  assert.deepEqual([incomeOf({ size: null, income: 100 }, meta), incomeOf({ size: 1, income: null }, meta)], [null, null]);
  assert.equal(incomeOf({ size: 1, income: 0 }, meta).band, 0);
  assert.deepEqual([out({ m: 1 }, { size: 1, income: 100 }), out({ m: 1 }, { size: 1, income: 300 }), out({ m: 1 }, {})], ['ok', 'income', 'ok']);
});

test('30세 미혼 구직자에게는 구직 지원과 내 시의 지원만 남는다', () => {
  const rows = [row({ i: '결혼', n: '신혼부부 결혼 축하금' }), row({ i: '노인', n: '어르신 지원', r: [65, null] }), row({ i: '구직', n: '청년 구직 지원', r: [19, 34], p: 1 }), row({ i: '내시', n: '시민 지원', part: '가온도', g: '솔내시' }), row({ i: '다른시', n: '군민 지원', part: '가온도', g: '들샘군' }), row({ i: '출산', n: '출산 축하금' }), row({ i: '장애', n: '장애인 지원', p: 4 })];
  const result = find(rows, me({ sido: '가온도', sgg: '솔내시', age: 30, marry: 1, kids: 1, person: ['구직자·미취업'] }), meta);
  assert.deepEqual([result.groups.me.map(({ row: one }) => one.i), result.groups.local.map(({ row: one }) => one.i), result.groups.all, result.needTrait], [['구직'], ['내시'], [], 1]);
  assert.deepEqual(result.groups.me[0].chips, ['구직자·미취업', '만 19~34세']);
});

test('분야 건수, 글자로 좁히기, 순서', () => {
  const rows = [row({ i: '1', n: '월세 지원', f: 1, v: 10 }), row({ i: '2', n: '면접 수당', v: 900 }), row({ i: '3', n: '월세 대출', f: 1, v: 500 })];
  assert.deepEqual(find(rows, me(), meta).fields, [['주거', 2], ['고용', 1]]);
  assert.deepEqual(find(rows, me(), meta, { field: '주거' }).total, 2);
  assert.deepEqual(find(rows, me(), meta, { words: '월세  대출' }).groups.all.map(({ row: one }) => one.i), ['3']);
  assert.deepEqual(find(rows, me(), meta, { order: 'views' }).groups.all.map(({ row: one }) => one.i), ['2', '3', '1']);
});

test('저장한 조건에서 모르는 이름과 틀린 값은 버린다', () => {
  assert.deepEqual(readConditions({ sido: '없는도', sgg: '솔내시', age: '200', marry: '9', person: ['장애인', '없는것'], kinds: 'x', income: '' }, meta), me({ person: ['장애인'] }));
  for (const bad of [null, 'x', 3, []]) assert.deepEqual(readConditions(bad, meta), emptyConditions());
  assert.equal(readConditions({ sido: '가온도', sgg: '솔내시', age: '0' }, meta).age, 0);
});

test('원문 주소는 번호면 정부24 자세히 보기로, 쓸 수 없으면 첫 화면으로', () => {
  for (const make of [linkOf, finderLink]) {
    assert.equal(make({ i: 'B&1', u: '123' }), 'https://plus.gov.kr/portal/benefitV2/benefitTotalSrvcList/benefitSrvcDtl?svcSeq=123&bnefType=all&svcId=B%261');
    assert.equal(make({ i: '1', u: 'https://a.kr/x' }), 'https://a.kr/x');
    assert.equal(make({ i: '1', u: 'javascript:alert(1)' }), 'https://plus.gov.kr/');
  }
});

test('조건 파일에서 처음 값을 만들고, 빈 조건이면 만들지 않는다', async (t) => {
  assert.equal(myConditions(profile, day).age, 39);
  assert.equal(myConditions({ ...profile, birthMonth: null }, day).age, 39);
  assert.equal(myConditions({ birthYear: null, finder: { person: [], home: [] } }, day), null);
  assert.equal(myConditions(null, day), null);
  const { finder } = await demoResults(t);
  const rows = JSON.parse(finder.parts.가온도).map((one) => ({ ...one, part: '가온도' }));
  assert.ok(find(rows, readConditions({ sido: '가온도', sgg: '솔내시', age: 27 }, finder.meta), finder.meta).total > 3);
});

test('"65세 이상"처럼 나이로 정한 지원은 누구나 받는 것보다 앞에 둔다', () => {
  const rows = [row({ i: '누구나', r: [18, null], v: 900000 }), row({ i: '기초연금', r: [65, null] })];
  const { groups } = find(rows, me({ age: 71 }), meta);
  assert.deepEqual([groups.me.map(({ row: one }) => one.i), groups.all.map(({ row: one }) => one.i)], [['기초연금'], ['누구나']]);
});

test('자녀의 나이를 적으면 그 나이의 아이가 받는 것만 남는다', () => {
  const parent = { age: 38, kids: 2, kidAges: [2, 6] };
  assert.deepEqual([out({ r: [0, 7] }, parent), out({ r: [16, 19] }, parent), out({ r: [16, 19] }, { ...parent, kidAges: [] })], ['ok', 'age', 'ok']);
  assert.deepEqual(judge(row({ r: [0, 7] }), me(parent), meta).chips, ['자녀 나이 만 7세 이하']);
  assert.deepEqual(readConditions({ kids: 2, kidAges: '2살, 6, 99, x' }, meta).kidAges, [2, 6]);
  assert.deepEqual(readConditions({ kids: 1, kidAges: '2' }, meta).kidAges, []);
});

test('조건 때문에 빠진 것을 이름으로 찾으면 이유와 함께 알린다', () => {
  const rows = [row({ i: '일자리', n: '노인일자리', r: [60, null], p: 1 }), row({ i: '월세', n: '월세 지원', h: 2 })];
  const result = find(rows, me({ age: 71 }), meta, { words: '노인일자리' });
  assert.deepEqual([result.total, result.missed.map(({ row: one, why }) => [one.i, why])], [0, [['일자리', '구직자·미취업에 해당해야 합니다']]]);
  assert.equal(result.needHouse, 1);
  assert.equal(find(rows, me({ age: 71, home: ['무주택'] }), meta).needHouse, 0);
  assert.deepEqual(find(rows, me({ age: 71 }), meta).missed, []);
});

test('신청 기간이 지난 것은 빼지 않고 뒤로 보낸다', () => {
  const rows = [row({ i: '지난', r: [19, 34], v: 3000, z: 1 }), row({ i: '열린', r: [19, 34], v: 2000 })];
  assert.deepEqual(find(rows, me({ age: 30 }), meta).groups.me.map(({ row: one }) => one.i), ['열린', '지난']);
});

test('스크립트가 찾는 자리는 조건 파일이 없는 공개 화면에도 모두 있다', async (t) => {
  const { finder } = await demoResults(t);
  const page = String(finderPage({ mode: 'public', day, benefits: {} }, { finder, mine: null }).body);
  const script = readFileSync(new URL('../../src/site/client/finder.js', import.meta.url), 'utf8');
  const optional = new Set([...script.matchAll(/(?:if \(at\('([\w-]+)'\)\)|at\('([\w-]+)'\)\?)/g)].map(([, a, b]) => a ?? b));
  for (const [, name] of script.matchAll(/at\('([\w-]+)'\)/g)) assert.ok(optional.has(name) || page.includes(`data-at="${name}"`), name);
  for (const [, name] of script.matchAll(/\bel\.(\w+)/g)) assert.ok(page.includes(`name="${name}"`), name);
});
