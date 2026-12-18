import test from 'node:test';
import assert from 'node:assert/strict';
import { agesIn, incomeLimitsIn, isForPeople, judgeByRules } from '../../src/benefits/rules.js';
import { buildPerson, medianFor } from '../../src/benefits/person.js';
import { score } from '../../eval/benefits/score.js';
import { MEDIAN, personOf, profileOf, service, table, TODAY } from './helpers.js';

const seeker = { birthYear: 1999, birthMonth: 3, gender: '남성', finder: { marry: 1, kids: 1, person: ['구직자·미취업'], home: ['1인 가구'], size: 1, income: 100 } };
const parent = { birthYear: 1985, birthMonth: 9, gender: '여성', finder: { marry: 2, kids: 2, person: ['근로자·직장인'], size: 4, income: 620 }, answers: { '자녀 태어난 해': '2015, 2018', 무주택: false } };
const elder = { birthYear: 1953, birthMonth: 3, gender: '여성', finder: { kids: 1, home: ['1인 가구'], size: 1, income: 60 }, answers: { 혼인: '이혼·사별' } };
const judge = (who, fields, conditions = table()) => judgeByRules(service(fields), conditions, personOf(who));
const status = (...args) => judge(...args).status;

test('규칙: 나이와 처지가 맞으면 pass, 분명히 다르면 이유와 함께 fail', () => {
  assert.equal(status(seeker, { 지원대상: '만 19세~34세 구직자' }, table({ ages: [19, 34], person: ['JA0327'] })), 'pass');
  const old = judge(elder, { 지원대상: '만 19세~34세 구직자' }, table({ ages: [19, 34], person: ['JA0327'] }));
  assert.equal(old.status, 'fail');
  assert.match(old.reasons[0], /19~34세/);
});

test('규칙: 끝 나이 0과 120은 제한이 없다', () => {
  for (const end of [0, 120, 999]) assert.equal(status(elder, { 지원대상: '국민 누구나' }, table({ ages: [0, end] })), 'pass', String(end));
});

test('규칙: 나이 경계의 한 살 차이는 빼지 않는다', () => {
  assert.equal(status({ ...seeker, birthYear: 1991, birthMonth: 1 }, { 지원대상: '만 19세~34세 청년' }, table({ ages: [19, 34] })), 'maybe');
});

test('규칙: 여러 대상 가운데 하나만 맞아도 빼지 않는다', () => {
  assert.notEqual(status(elder, { 지원대상: '○ 장애인\n○ 국가유공자\n○ 만 65세 이상 어르신' }, table({ person: ['JA0328', 'JA0329'] })), 'fail');
  assert.notEqual(status(elder, { 지원대상: '장애인, 노인 등 도움이 필요한 사람' }, table({ person: ['JA0328'] })), 'fail');
});

test('규칙: 글이 대놓고 누구나라고 하면 조건표의 특성만으로 빼지 않는다', () => {
  assert.notEqual(status(elder, { 지원대상: '국민 모두 가능' }, table({ person: ['JA0329'] })), 'fail');
  assert.notEqual(status(elder, { 지원대상: '지역 주민 모두' }, table({ ages: [0, 10] })), 'fail');
  assert.equal(status(elder, { 지원대상: '제한 없음 (누구나)' }), 'pass');
});

test('규칙: 다른 대상 옆에 일반 국민도 적혀 있으면 제목과 조건표가 달라도 빼지 않는다', () => {
  const cases = [
    [seeker, '치매 상담 전화', '치매 환자와 가족들, 치매에 관심이 있는 전 국민', { person: ['JA0329'] }],
    [seeker, '농식품 수출 정보', '농식품 수출업체, 일반국민', { person: ['JA0313'] }],
    [seeker, '통신 중계', '청각·언어장애인, 청각·언어장애인과 통화를 원하는 국민', { person: ['JA0328'] }],
    [seeker, '근로·자녀장려금', '근로소득, 사업소득이 있는 가구로써 부양자녀수에 따라 자녀장려금을 지급', {}],
    [parent, '청소년 미디어 보호자 교육', '1. 과의존 위험군인 만 19세 미만 청소년의 보호자\n2. 청소년 미디어 과의존에 관심있는 보호자', { person: ['JA0318', 'JA0319'] }],
  ];
  for (const [who, 서비스명, 지원대상, more] of cases) assert.notEqual(status(who, { 서비스명, 지원대상 }, table(more)), 'fail', 서비스명);
  assert.equal(status(seeker, { 서비스명: '결혼이민자 통번역', 지원대상: '다문화 가족을 지원하는 개인' }, table({ home: ['JA0401'] })), 'fail');
});

test('규칙: 나이만 맞고 같은 줄의 다른 조건이 다르면 살리지 않는다', () => {
  assert.equal(status(parent, { 서비스명: '장애아동수당', 지원대상: '18세 미만의 등록한 장애인' }, table({ ages: [0, 18], person: ['JA0328'] })), 'fail');
});

test('규칙: 알 수 없는 조건이 있으면 해당이라고 하지 않는다', () => {
  for (const 지원대상 of ['만 19~34세 청년 가운데 월세 60만 원 이하로 사는 사람', '만 19~34세 청년으로 3년 이상 계속 거주한 사람', '일하는 만 19~34세 청년']) {
    assert.notEqual(status(seeker, { 지원대상 }, table({ ages: [19, 34] })), 'pass', 지원대상);
  }
  assert.equal(status(seeker, { 지원대상: '올림픽 정식종목 국제심판' }, table({ ages: [20, 35] })), 'maybe');
});

test('규칙: 자녀가 받는 지원을 부모의 나이로 빼지 않는다', () => {
  assert.notEqual(status(parent, { 지원대상: '초등학생' }, table({ ages: [7, 12], person: ['JA0317'] })), 'fail');
  assert.equal(status(parent, { 지원대상: '고등학교 1~2학년' }, table({ ages: [16, 18], person: ['JA0319'] })), 'fail');
  assert.ok(judge({ ...parent, answers: {} }, { 지원대상: '초등학생' }, table({ ages: [7, 12], person: ['JA0317'] })).unknown.includes('자녀 태어난 해'));
});

test('규칙: 소득은 글의 백분율로 견주고, 모르면 묻는다', () => {
  assert.deepEqual(incomeLimitsIn('기준 중위소득 120% 초과 180% 이하').map(([low, high]) => [low, high]), [[120, 180]]);
  assert.equal(status(parent, { 지원대상: '기준 중위소득 60% 이하 가구' }), 'fail');
  const blank = { ...parent, finder: { ...parent.finder, income: null } };
  assert.ok(judge(blank, { 지원대상: '기준 중위소득 60% 이하 가구' }).unknown.includes('소득 구간'));
});

test('규칙: 집이 있다고 적은 사람에게 무주택 지원을 보이지 않고, 모르면 묻는다', () => {
  assert.equal(status(parent, { 지원대상: '만 19세 이상 무주택자, 2자녀 이상 가구' }, table({ home: ['JA0412'] })), 'fail');
  assert.ok(judge(seeker, { 지원대상: '무주택 세대주' }, table({ home: ['JA0412'] })).unknown.includes('무주택'));
});

test('규칙: 낱말 속의 낱말에 속지 않는다', () => {
  assert.notEqual(status(seeker, { 지원대상: '만 19세 이상인 미취업자' }, table({ person: ['JA0327'] })), 'fail');
  assert.equal(status(seeker, { 서비스명: '사회보장제도 안내', 지원대상: '국민 누구나' }), 'pass');
});

test('규칙: 받고 싶지 않은 종류는 user가 뺀 것으로 적는다', () => {
  const result = judge({ ...seeker, exclude: ['대출'] }, { 서비스명: '청년 전세 대출', 지원유형: '현금(융자)', 지원대상: '누구나' });
  assert.deepEqual([result.status, result.by], ['fail', 'user']);
});

test('규칙: 법인만 받거나 사업자 조건만 켜진 것은 개인 대상이 아니다', () => {
  assert.equal(isForPeople(service({ 사용자구분: '법인/시설/단체' }), table()), false);
  assert.equal(isForPeople(service({ 사용자구분: '개인||소상공인' }), { JA1102: 'Y' }), false);
  assert.equal(isForPeople(service({ 사용자구분: '가구' }), table()), true);
  assert.equal(isForPeople(service({ 서비스명: '온라인 신청 시연 테스트(운영)' }), table()), false);
});

test('규칙: 나이 글을 읽는다', () => {
  assert.deepEqual(agesIn('만 18세 이상 45세 미만').map(({ min, max }) => [min, max]), [[18, 44]]);
  assert.deepEqual(agesIn('65세 이상').map(({ min, max }) => [min, max]), [[65, Infinity]]);
});

test('기준 중위소득: 표에 없는 해는 마지막 해를, 큰 가구는 늘어난 만큼을 쓴다', () => {
  const years = Object.keys(MEDIAN.years);
  assert.equal(medianFor(MEDIAN, 2099, 1).stale, true);
  assert.equal(medianFor(MEDIAN, 2099, 1).year, Number(years.at(-1)));
  assert.equal(medianFor(MEDIAN, 2026, 9).estimated, true);
});

test('판정 시험: 잘못 뺀 것이 없고 일치가 기준을 넘는다', async () => {
  const result = await score();
  assert.equal(result.total, 50);
  assert.equal(result.lost, 0);
  assert.equal(result.overclaimed, 0);
  // 합격 기준이 아니라, 규칙을 고치다 크게 나빠지면 알기 위한 선이다.
  assert.ok(result.agree >= 42, `${result.agree}/${result.total}`);
});

test('메모에 수급자가 아니라고 적었으면 모르는 것으로 두지 않는다', () => {
  const welfare = (notes) => buildPerson(profileOf({ birthYear: 1990, notes }), { today: TODAY, medianIncome: MEDIAN }).welfare;
  assert.equal(welfare('기초생활수급자·차상위계층 아님'), 'none');
  assert.equal(welfare('혼자 산다. 강아지는 없음'), null);
});
