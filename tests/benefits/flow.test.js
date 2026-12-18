import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIssues } from '../../src/core/issues.js';
import { HttpError } from '../../src/core/http.js';
import { buildCalendar, foldLine } from '../../src/benefits/calendar.js';
import { buildFinder, loadFinder } from '../../src/benefits/finder.js';
import { fetchAll, toBenefit } from '../../src/benefits/gov24.js';
import { collectBenefits, collectDemoBenefits, sortBenefits } from '../../src/benefits/index.js';
import { applyAnswer, pickQuestions, SKIP } from '../../src/benefits/questions.js';
import { buildRegionIndex } from '../../src/benefits/regions.js';
import { memory, MEDIAN, personOf, profileOf, quiet, service, table, TODAY } from './helpers.js';

// 보조금24처럼 쪽을 나눠 주는 가짜 서버
function fakeApi(services, conditions, { breakPage } = {}) {
  const calls = [];
  return {
    calls,
    async getJson(url, options) {
      const { pathname, searchParams } = new URL(url);
      const at = Number(searchParams.get('page'));
      calls.push({ url, options });
      if (breakPage === at) return { code: 0, msg: '정상' };
      const rows = pathname.endsWith('serviceList') ? services : conditions;
      return { matchCount: rows.length, data: rows.slice((at - 1) * 1000, at * 1000) };
    },
    async getText() { throw new HttpError('열지 않아야 한다', { status: 404 }); },
  };
}
const id = (n) => `S${String(n).padStart(11, '0')}`;
const rows = (list) => list.map(([fields, conditions = table()], n) => ({ service: service({ 서비스ID: id(n), ...fields }), conditions: { 서비스ID: id(n), ...conditions } }));
const PLACES = [
  [{ 서비스명: '도 안내', 지원대상: '국민 누구나', 소관기관명: '경기도', 소관기관코드: '1', 소관기관유형: '광역시도' }],
  [{ 서비스명: '시 안내', 지원대상: '국민 누구나' }],
  [{ 서비스명: '다른 시 안내', 지원대상: '국민 누구나', 소관기관명: '경기도 성남시', 소관기관코드: '3780000' }],
];
const me = profileOf({ birthYear: 1999, finder: { sido: '경기도', sgg: '수원시', person: ['구직자·미취업'], marry: 1, kids: 1, size: 1, income: 100 } });

async function collect(list, { profile = me, http, stores = {}, claude, settings = { DATA_GO_KR_KEY: 'secret-key' } } = {}) {
  const made = rows([...PLACES, ...list]);
  const issues = createIssues();
  const opened = { judgments: memory(), boards: memory(), marks: memory(), finder: memory(), ...stores };
  const api = http ?? fakeApi(made.map((one) => one.service), made.map((one) => one.conditions));
  const result = await collectBenefits({ settings, profile, config: { boards: { boards: [] }, medianIncome: MEDIAN }, claude, issues, now: TODAY, stores: opened, http: api, log: quiet });
  return { result, issues: issues.list, stores: opened, api };
}

test('받기: 키는 머리글에만 넣고 모든 쪽을 받는다', async () => {
  const made = Array.from({ length: 2_345 }, (item, n) => ({ 서비스ID: id(n) }));
  const api = fakeApi(made, []);
  assert.equal((await fetchAll('serviceList', { key: 'secret-key', http: api })).length, 2_345);
  assert.equal(api.calls.length, 3);
  assert.ok(api.calls.every(({ url, options }) => !url.includes('secret-key') && options.headers.Authorization === 'Infuser secret-key'));
});

test('받기: 200으로 온 실패와 빠진 쪽을 실패로 다룬다', async () => {
  const made = Array.from({ length: 2_000 }, (item, n) => ({ 서비스ID: id(n) }));
  await assert.rejects(fetchAll('serviceList', { key: 'k', http: fakeApi(made, [], { breakPage: 2 }) }), /자료 대신 안내만/);
  await assert.rejects(fetchAll('serviceList', { key: 'k', http: { getJson: async () => ({ matchCount: 900, data: made.slice(0, 10) }) } }), /10건만/);
  const refused = { getJson: async () => { throw new HttpError('거절', { status: 401 }); } };
  await assert.rejects(fetchAll('serviceList', { key: 'k', http: refused }), (error) => /DATA_GO_KR_KEY/.test(error.fix));
});

test('지원금 모양: 돈이 되는지, 마감일, 링크, 지문', () => {
  const make = (fields) => toBenefit(service(fields), table(), { level: 'nation', code: '', name: '전국' }, TODAY);
  assert.equal(make({ 지원유형: '현금(융자)' }).isMoney, false);
  assert.equal(make({ 지원유형: '기타(교육)||이용권' }).isMoney, true);
  assert.equal(make({ 신청기한: '2026.12.1~2026.12.20', 신청기한유형: '기간설정' }).daysLeft, 3);
  assert.equal(make({ 상세조회URL: 'javascript:alert(1)' }).link, 'https://plus.gov.kr/');
  assert.equal(make({ 신청기한: '다른 글' }).hash, make({}).hash, '신청기한만 바뀌면 다시 판정하지 않는다');
  assert.notEqual(make({ 지원대상: '바뀐 대상' }).hash, make({}).hash);
});

test('흐름: 키가 없으면 접속하지 않고 꺼져 있다고 알린다', async () => {
  const { result, issues, api } = await collect([], { settings: {} });
  assert.deepEqual([result.status, result.items.length, api.calls.length, issues.length], ['no-key', 0, 0, 0]);
});

test('흐름: 받지 못하면 failed이고 이유와 고치는 법이 남으며 전의 판정을 지우지 않는다', async () => {
  const judgments = memory({ mark: 'x', answers: { a: 1 } });
  const { result, issues, stores } = await collect([], { http: { getJson: async () => { throw new HttpError('거절', { status: 401 }); } }, stores: { judgments } });
  assert.equal(result.status, 'failed');
  assert.ok(issues[0].fix);
  assert.equal(stores.judgments.writes, 0);
});

test('흐름: 해당, 확인 필요, 뺀 것을 나누고 이유를 남긴다', async () => {
  const { result } = await collect([
    [{ 서비스명: '구직 수당', 지원대상: '만 19~34세 구직자', 지원유형: '현금' }, table({ ages: [19, 34], person: ['JA0327'] })],
    [{ 서비스명: '월세 지원', 지원대상: '무주택 청년' }, table({ ages: [19, 34], home: ['JA0412'] })],
    [{ 서비스명: '어르신 지원', 지원대상: '만 65세 이상' }, table({ ages: [65, 120] })],
    [{ 서비스명: '끝난 지원', 지원대상: '국민 누구나', 신청기한: '2026.1.1~2026.2.1', 신청기한유형: '기간설정' }],
    [{ 서비스명: '기업 지원', 사용자구분: '법인/시설/단체' }],
  ]);
  const verdicts = Object.fromEntries(result.items.map(({ title, verdict }) => [title, verdict]));
  assert.deepEqual(verdicts, { '구직 수당': 'match', '도 안내': 'match', '시 안내': 'match', '월세 지원': 'check' });
  assert.deepEqual(result.excluded.map(({ title }) => title).sort(), ['끝난 지원', '어르신 지원']);
  assert.ok(result.excluded.every(({ reason, by }) => reason && by === 'rule'));
  assert.deepEqual(result.counts, { total: 8, notForPeople: 1, otherRegion: 1 });
  assert.deepEqual(result.questions.map(({ key }) => key), ['무주택']);
});

test('흐름: 신청했거나 숨긴 것은 목록에서 빼고 AI에게 묻지 않는다', async () => {
  const asked = [];
  const claude = { enabled: true, failures: [], blocked: null, ask: async ({ prompt }) => { asked.push(prompt); return null; } };
  const { result } = await collect([[{ 서비스명: '임차료 지원', 지원대상: '월세로 사는 사람' }]], { claude, stores: { marks: memory({ [`gov24:${id(3)}`]: { status: 'hidden', at: '2026-12-01' } }) } });
  assert.equal(asked.length, 0);
  assert.ok(!result.items.some(({ title }) => title === '임차료 지원'));
  assert.deepEqual(result.marked.map(({ title, mark }) => [title, mark.status]), [['임차료 지원', 'hidden']]);
});

test('흐름: 사는 곳을 모르면 전국만 찾고 그렇다고 알린다', async () => {
  const { result, issues } = await collect([[{ 서비스명: '전국 지원', 지원대상: '국민 누구나', 소관기관명: '새길청', 소관기관코드: '7', 소관기관유형: '중앙행정기관' }]], { profile: profileOf({ birthYear: 1999 }) });
  assert.deepEqual(result.items.map(({ title }) => title), ['전국 지원']);
  assert.match(issues[0].reason, /전국 지원금만/);
});

test('정렬: 해당, 쓸모(돈, 도움, 그 밖), 가까운 마감 순이고 마감일을 모르는 것은 뒤로 간다', () => {
  const item = (name, verdict, tier, left) => ({ name, verdict, tier, daysLeft: left });
  const sorted = sortBenefits([item('f', 'check', 'money', 1), item('e', 'match', 'info', 1), item('d', 'match', 'support', 1), item('c', 'match', 'money', null), item('b', 'match', 'money', 9), item('a', 'match', 'money', 2)]);
  assert.deepEqual(sorted.map(({ name }) => name), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('질문: 가장 많이 가르는 두 개만 묻고, 답한 것은 다시 묻지 않는다', () => {
  const entries = [...Array(3).fill({ open: true, unknown: ['무주택'] }), ...Array(5).fill({ open: true, unknown: ['소득 구간'] }), { open: true, unknown: ['혼인'] }, ...Array(50).fill({ assumed: ['JA0313'] })];
  const questions = pickQuestions(entries, { answers: {} });
  assert.deepEqual(questions.map(({ key, affects }) => [key, affects]), [['소득 구간', 5], ['무주택', 3]]);
  const answered = { answers: { '소득 구간': '50% 이하', 무주택: SKIP } };
  assert.deepEqual(pickQuestions(entries, answered).map(({ key }) => key), ['혼인', '농업인']);
});

test('질문: 답이 조건에 더해져 판정에 쓰이고, 틀린 답은 거절한다', () => {
  const profile = profileOf({ birthYear: 1985, finder: { kids: 2 } });
  const answered = applyAnswer(profile, '자녀 태어난 해', '2015 2018', { year: 2026 });
  assert.equal(personOf(answered).childCount, 2);
  assert.equal(personOf(applyAnswer(profile, '무주택', '예')).traits.JA0412, true);
  assert.equal(personOf(applyAnswer(profile, '무주택', SKIP)).traits.JA0412, null);
  assert.equal(applyAnswer(profile, '태어난 해', '1990', { year: 2026 }).birthYear, 1990);
  assert.throws(() => applyAnswer(profile, '자녀 태어난 해', '여덟 살'), /네 자리/);
  assert.throws(() => applyAnswer(profile, '소득 구간', '많음'), /하나를/);
  assert.throws(() => applyAnswer(profile, '__proto__', 'x'), /모르는 질문/);
});

const event = (fields = {}) => ({ id: 'gov24:513000000103', title: '청년 월세 지원, 두 번째; 공고', agency: '솔내시', verdict: 'match', reason: '', link: 'https://benefit.example/a?b=1;2,3', deadline: { status: 'dated', date: '2026-12-31', text: '12월 31일까지' }, ...fields });

test('달력: 하루짜리 일정과 사흘 전 알림을 RFC 5545 모양으로 만든다', () => {
  const ics = buildCalendar([event()], { now: TODAY });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/(?<!\r)\n/.test(ics));
  assert.ok(ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  const flat = ics.replace(/\r\n /g, '');
  for (const line of ['UID:gov24-513000000103-20261231@daily-brief-kr', 'DTSTAMP:20261216T220000Z', 'DTSTART;VALUE=DATE:20261231', 'DTEND;VALUE=DATE:20270101', 'SUMMARY:[마감] 청년 월세 지원\\, 두 번째\\; 공고', 'URL:https://benefit.example/a?b=1;2,3', 'TRIGGER:-P2DT15H']) assert.ok(flat.includes(`\r\n${line}\r\n`), line);
});

test('달력: 확인 필요, 지난 것, 날짜 없는 것은 넣지 않고 없으면 null이다', () => {
  const none = [event({ verdict: 'check' }), event({ deadline: { status: 'dated', date: '2026-12-16' } }), event({ deadline: { status: 'always', date: null } })];
  assert.equal(buildCalendar(none, { now: TODAY }), null);
  assert.ok(buildCalendar(none, { now: TODAY, verdicts: ['match', 'check'] }));
});

test('달력: 자료 글이 줄을 끊어 다른 항목을 끼워 넣지 못한다', () => {
  const ics = buildCalendar([event({ title: '지원\r\nATTENDEE:mailto:a@b', link: 'https://x.example/\r\nATTACH:http://y' })], { now: TODAY });
  assert.ok(!/^AT(?:TENDEE|TACH)/m.test(ics));
});

test('달력: 접은 줄을 펴면 원문과 같다', () => {
  const line = `SUMMARY:${'가나다 🎓'.repeat(30)}`;
  assert.equal(foldLine(line).replace(/\r\n /g, ''), line);
});

test('찾기 자료: 전국과 시·도로 나누고 조건을 숫자로 줄인다', () => {
  const list = [
    ...PLACES, [{ 서비스명: '구직 수당', 소관기관명: '새길청', 소관기관코드: '7', 소관기관유형: '중앙행정기관' }, table({ ages: [19, 34], person: ['JA0327', 'JA0328'] })],
    [{ 사용자구분: '법인/시설/단체' }], ...Array.from({ length: 1_000 }, () => [{ 지원대상: '가'.repeat(300) }]),
  ];
  const made = rows(list);
  const services = made.map((one) => one.service);
  const conditions = new Map(made.map((one) => [one.service.서비스ID, one.conditions]));
  const options = { conditions, index: buildRegionIndex(services), today: TODAY, medianIncome: MEDIAN };
  const { meta, parts } = buildFinder({ ...options, services });
  assert.deepEqual(Object.keys(parts).sort(), ['경기도', '전국']);
  const [item] = JSON.parse(parts.전국);
  assert.deepEqual([item.r, item.x, item.m, item.h, item.u], [[19, 34], 3, 0, 0, '12']);
  assert.deepEqual(meta.person.filter((name, i) => item.p & (2 ** i)), ['구직자·미취업', '장애인']);
  assert.equal(JSON.parse(parts.경기도).at(-1).t.length, 130);
  assert.equal(meta.total, 1_004);
  assert.deepEqual(meta.regions.경기도, ['성남시', '수원시']);
  assert.equal(buildFinder({ ...options, services: services.slice(0, 900) }), null, '자료가 너무 적으면 만들지 않는다');
  assert.equal(loadFinder(memory()), null);
});

test('예시: 인터넷과 AI 없이 판정, 마감, 뺀 이유가 고루 나온다', async () => {
  for (const at of ['2026-12-17T07:00:00+09:00', '2028-02-28T07:00:00+09:00']) {
    const { now } = await import('../../src/core/time.js');
    const result = await collectDemoBenefits({ now: now(at), log: quiet });
    const count = (pick) => result.items.filter(pick).length;
    assert.equal(result.status, 'ok');
    assert.deepEqual([count(({ verdict }) => verdict === 'match'), count(({ verdict }) => verdict === 'check'), result.excluded.length, result.counts.otherRegion], [7, 9, 8, 2], at);
    assert.ok(count(({ daysLeft }) => daysLeft !== null && daysLeft <= 3) >= 2);
    assert.ok(count(({ deadline }) => deadline.status === 'always') >= 3);
    assert.ok(count(({ kinds }) => kinds.includes('현금(융자)')) >= 1);
    assert.equal(result.questions.length, 2);
  }
});

test('예시: 실제 기관의 이름을 쓰지 않는다', () => {
  const text = readFileSync(new URL('../../demo/benefits.json', import.meta.url), 'utf8');
  for (const name of ['고용노동부', '보건복지부', '국토교통부', '서울', '경기도', '경상북도', '서민금융진흥원', '한국장학재단', 'gov.kr']) assert.ok(!text.includes(name), name);
});

test('정렬: 두 주 안의 마감 다음에는 이 사람에게 잘 맞는 것이 먼저다', () => {
  const item = (id, daysLeft, fit) => ({ id, verdict: 'check', tier: 'money', daysLeft, fit });
  const sorted = sortBenefits([item('누구나', null, 0), item('먼 마감', 60, 0), item('잘 맞음', null, 3), item('급함', 2, 0)]);
  assert.deepEqual(sorted.map(({ id }) => id), ['급함', '잘 맞음', '먼 마감', '누구나']);
});

test('AI가 답하지 않으면 짐작으로 뺀 것에 대기 표시가 남는다', async () => {
  const claude = { enabled: true, failures: [], blocked: null, ask: async () => null };
  const { result } = await collect([[{ 서비스명: '공방 지원', 지원대상: '공예를 하는 직장인' }]], { claude });
  const left = result.excluded.find(({ title }) => title === '공방 지원');
  assert.deepEqual([left?.by, left?.pending], ['guess', true]);
});

test('문의처를 받지 못해도 지원금 목록은 그대로 나온다', async () => {
  const made = rows([...PLACES]);
  const base = fakeApi(made.map((one) => one.service), made.map((one) => one.conditions));
  const http = { ...base, getJson: async (url, options) => { if (url.includes('serviceDetail')) throw new HttpError('막힘', { status: 500 }); return base.getJson(url, options); } };
  const { result, issues } = await collect([], { http });
  assert.equal(result.status, 'ok');
  assert.ok(result.items.length > 0);
  assert.deepEqual(issues.map(({ name }) => name), ['문의처와 준비 서류']);
});
