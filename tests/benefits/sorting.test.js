import test from 'node:test';
import assert from 'node:assert/strict';
import { unexplained } from '../../src/benefits/explain.js';
import { isForPeople, judgeByRules } from '../../src/benefits/rules.js';
import { situationOf } from '../../src/benefits/situations.js';
import { tierOf } from '../../src/benefits/tier.js';
import { personOf, service, table } from './helpers.js';

const seeker = { birthYear: 2001, gender: '남성', finder: { sido: '경기도', sgg: '수원시', person: ['구직자·미취업'], marry: 1, kids: 1, size: 1, income: 100 } };
const judge = (fields, conditions, who = seeker) => judgeByRules(service(fields), conditions && table(conditions), personOf(who));
const rest = (target, criteria = null, who = seeker) => unexplained(target, criteria, personOf(who));

test('설명: 넓은 조건이 맞아도 남는 조건이 있으면 글에서 따와 돌려준다', () => {
  for (const [target, left] of [
    ['만 19세 이상 34세 이하 청년 중 새빛아파트 입주 계약자', /입주 계약자/],
    ['거주지에서 편도 30km 떨어진 사업장에 면접을 본 구직자', /30km/],
    ['구직자. 다만, 최근 1년 안에 훈련을 받은 사람은 제외', /훈련/],
  ]) assert.match(rest(target)?.text ?? '', left, target);
});

test('설명: 다 설명되는 글에는 남기지 않는다', () => {
  for (const target of ['수원시에 주민등록을 둔 모든 시민', '만 19~34세 청년', '전 국민 (등록외국인 포함)', '취업을 희망하는 만 15세 이상 구직자', '노인, 장애인, 청년 등 누구나', '청년 누구나 ※ 저소득층 우선선발']) {
    assert.equal(rest(target), null, target);
  }
});

test('설명: 해당 대신 확인 필요가 되고 이유에 글의 조건이 나온다', () => {
  const fields = { 서비스명: '이사비 지원', 지원대상: '만 19~34세 청년 중 새빛아파트 입주 계약자' };
  const result = judge(fields, { ages: [19, 34] });
  assert.equal(result.status, 'maybe');
  assert.match(result.reasons.join(), /새빛아파트 입주 계약자/);
});

test('뺀 까닭: 나이와 조건표·글이 같은 대상은 확실, 글의 낱말은 짐작, 겪은 일은 따로', () => {
  assert.equal(judge({ 서비스명: '어르신 지원', 지원대상: '만 65세 이상 어르신' }, { ages: [65, 120] }).by, 'rule');
  assert.equal(judge({ 서비스명: '장애인 보조기기', 지원대상: '등록 장애인' }, { person: ['JA0328'] }).by, 'rule');
  const word = judge({ 서비스명: '농업인 소식지', 지원대상: '농업인' }, {});
  assert.deepEqual([word.status, word.by], ['fail', 'guess']);
  const event = judge({ 서비스명: '범죄 피해자 이사비', 지원대상: '범죄 피해자' }, {});
  assert.deepEqual([event.status, event.by, event.situation], ['fail', 'situation', '범죄 피해를 입었다면']);
});

test('겪은 일: 제목에 적힌 일을 먼저 본다', () => {
  assert.equal(situationOf('화재 피해 주민 지원', '유족 포함', ['victim']), '화재를 겪었다면');
  assert.equal(situationOf('의료비 지원', '환자와 그 유족', ['patient']), '병을 앓고 있다면');
});

test('적지 않은 것: 특성을 하나도 고르지 않은 사람에게는 장애인 사업을 빼지 않고 묻는다', () => {
  const disabled = [{ 서비스명: '장애인 보조기기', 지원대상: '등록 장애인' }, { person: ['JA0328'] }];
  const blank = judge(...disabled, { birthYear: 2001, finder: { sido: '경기도', sgg: '수원시' } });
  assert.equal(blank.status, 'maybe');
  assert.equal(judge(...disabled).status, 'fail');
});

test('쓸모: 갚지 않는 돈, 도움이 되는 서비스, 그 밖의 것을 나눈다', () => {
  for (const [tier, title, kinds] of [
    ['money', '청년 월세 지원', ['현금']], ['money', '전기요금 할인', ['현금(감면)']], ['money', '시민안전보험', ['현금(보험)']], ['money', '국가장학금', ['현금(장학금)']],
    ['support', '전세자금 대출', ['현금(융자)']], ['support', '산림조사원 일자리', ['현금']], ['support', '청소년 전화상담', ['기타(상담)']],
    ['info', '발전소 견학', ['기타(교육)']], ['info', '골프장 입장요금 할인', ['현금(감면)']], ['info', '인증 절차 안내', ['기타']],
  ]) assert.equal(tierOf({ title, kinds }), tier, title);
});

test('개인 대상: 공장과 사업장의 설비는 빼고 조명과 가전은 남긴다', () => {
  const kepco = (서비스명, 지원대상) => isForPeople(service({ 서비스명, 지원대상, 사용자구분: '개인||가구||소상공인||법인/시설/단체' }), null);
  assert.equal(kepco('고효율 변압기 지원', '변압기(용량 100~3,000kVA)로 교체하는 고객'), false);
  assert.equal(kepco('고효율 인버터 지원', '인버터를 신설하는 고객'), false);
  assert.equal(kepco('고효율 LED 지원', 'LED로 교체해 0.4kW 이상 아끼는 고객'), true);
  assert.equal(kepco('고효율 가전 지원', '1등급 가전을 구입하는 고객'), true);
});
