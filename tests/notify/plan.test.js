import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planNotifications } from '../../src/notify/plan.js';
import { benefit, benefitsOf, day, modelsOf } from './helpers.js';

const today = '2026-12-17';
const settled = { monthly: '2026-12', lastDaily: '2026-12-16', seen: { 'gov24:000001': '2026-12-16' } };
const plan = (over = {}) => planNotifications({ benefits: benefitsOf([]), models: modelsOf(today), state: settled, marks: {}, now: day(today), ...over });
const ids = (group) => (group ? [...group.match, ...group.check].map((item) => item.id) : []);

test('처음 실행한 날은 새 지원금이 아니라 목록으로 시작한다', () => {
  const result = plan({ state: {}, benefits: benefitsOf([benefit(1), benefit(2, { verdict: 'check' })]) });
  assert.equal(result.newBenefits, null);
  assert.equal(result.monthly.first, true);
  assert.deepEqual(ids(result.monthly), ['gov24:000001', 'gov24:000002']);
  assert.ok(result.daily);
  const tomorrow = plan({ state: result.nextState, now: day('2026-12-18'), benefits: benefitsOf([benefit(1), benefit(2, { verdict: 'check' })]) });
  assert.equal(tomorrow.newBenefits, null);
  assert.equal(tomorrow.monthly, null);
});

test('새 지원금은 있는 날만 알린다', () => {
  assert.equal(plan({ benefits: benefitsOf([benefit(1)]) }).newBenefits, null);
  assert.deepEqual(ids(plan({ benefits: benefitsOf([benefit(1), benefit(2)]) }).newBenefits), ['gov24:000002']);
});

test('판정 대기, 신청함, 숨김, 해당 안 됨, 지난 마감은 알리지도 적지도 않는다', () => {
  const items = [
    benefit(2, { pending: true }), benefit(3), benefit(4), benefit(5, { verdict: 'no' }), benefit(6, { date: '2026-12-16' }),
  ];
  const marks = { 'gov24:000003': { status: 'applied' }, 'gov24:000004': { status: 'hidden' } };
  const result = plan({ benefits: benefitsOf(items), marks });
  assert.equal(result.newBenefits, null);
  assert.deepEqual(Object.keys(result.nextState.seen), ['gov24:000001']);
});

test('마감은 3일 이하로 남았을 때 한 번만, 하루를 건너뛰어도 알린다', () => {
  const at = (date, state = settled) => plan({ now: day(date), state, benefits: benefitsOf([benefit(1, { date: '2026-12-25' })]) });
  assert.equal(at('2026-12-21').closing.length, 0);
  const told = at('2026-12-22');
  assert.equal(told.closing[0].daysLeft, 3);
  assert.equal(at('2026-12-23', told.nextState).closing.length, 0);
  assert.equal(at('2026-12-23').closing[0].daysLeft, 2);
  assert.equal(at('2026-12-25').closing[0].daysLeft, 0);
});

test('마감이 미뤄지면 새 마감 3일 전에 다시 알린다', () => {
  const first = plan({ now: day('2026-12-22'), benefits: benefitsOf([benefit(1, { date: '2026-12-25' })]) });
  const later = plan({ now: day('2027-01-28'), state: { ...first.nextState, monthly: '2027-01' }, benefits: benefitsOf([benefit(1, { date: '2027-01-31' })]) });
  assert.equal(later.closing.length, 1);
});

test('확인 필요는 마감 알림을 보내지 않는다', () => {
  assert.equal(plan({ benefits: benefitsOf([benefit(1, { date: '2026-12-18', verdict: 'check' })]) }).closing.length, 0);
});

test('새로 찾은 것의 마감이 임박했으면 마감 쪽에 한 번만 나온다', () => {
  const result = plan({ benefits: benefitsOf([benefit(2, { date: '2026-12-18' })]) });
  assert.equal(result.newBenefits, null);
  assert.equal(result.closing[0].isNew, true);
  assert.ok('gov24:000002' in result.nextState.seen);
});

test('달이 바뀐 첫 실행에 목록을 보내고, 새 지원금은 목록 앞에 표시한다', () => {
  const result = plan({ now: day('2027-01-03'), benefits: benefitsOf([benefit(1), benefit(2)]) });
  assert.equal(result.newBenefits, null);
  assert.deepEqual(result.monthly.match.map((item) => [item.id, item.isNew]), [['gov24:000002', true], ['gov24:000001', false]]);
  assert.equal(plan({ state: result.nextState, now: day('2027-01-04'), benefits: benefitsOf([benefit(1), benefit(2)]) }).monthly, null);
});

test('자료를 받지 못한 날은 지원금을 모두 미룬다', () => {
  const result = plan({ now: day('2027-01-01'), benefits: { status: 'failed', items: [benefit(2)] } });
  assert.equal(result.monthly, null);
  assert.equal(result.newBenefits, null);
  assert.equal(result.daily.benefits, 'failed');
  assert.equal(result.nextState.monthly, '2026-12');
});

test('판정이 많이 남았으면 목록을 미루고, 사흘이 지나면 된 것만 보낸다', () => {
  const items = [benefit(1), ...Array.from({ length: 20 }, (_, n) => benefit(100 + n, { pending: true }))];
  let state = {};
  for (const date of ['2026-12-17', '2026-12-18', '2026-12-19']) {
    const result = plan({ state, now: day(date), benefits: benefitsOf(items) });
    assert.equal(result.monthly, null, date);
    assert.equal(result.daily.waiting, 20);
    state = result.nextState;
  }
  const sent = plan({ state, now: day('2026-12-20'), benefits: benefitsOf(items) });
  assert.deepEqual(ids(sent.monthly), ['gov24:000001']);
  assert.equal(sent.monthly.pending, 20);
});

test('보내다 만 목록은 간 것을 빼고 이어서 보낸다', () => {
  const result = plan({
    state: { list: { month: '2026-12', ids: ['gov24:000001'] }, seen: { 'gov24:000001': today } },
    benefits: benefitsOf([benefit(1), benefit(2)]),
  });
  assert.equal(result.monthly.resumed, true);
  assert.deepEqual(ids(result.monthly), ['gov24:000002']);
});

test('자료에서 잠깐 빠졌다 돌아온 것은 새 지원금이 아니고, 오래 사라진 기록은 지운다', () => {
  const gone = plan({ benefits: benefitsOf([]) });
  assert.ok('gov24:000001' in gone.nextState.seen);
  assert.equal(plan({ state: gone.nextState, now: day('2026-12-18'), benefits: benefitsOf([benefit(1)]) }).newBenefits, null);
  assert.deepEqual(plan({ now: day('2027-05-01'), benefits: benefitsOf([]) }).kept.seen, {});
});

test('같은 날 다시 세우면 할 일이 없고, force는 AI 소식만 다시 보낸다', () => {
  const benefits = benefitsOf([benefit(1, { date: '2026-12-18' }), benefit(2)]);
  const first = plan({ benefits });
  const again = plan({ benefits, state: first.nextState });
  assert.deepEqual([again.daily, again.newBenefits, again.closing.length, again.monthly], [null, null, 0, null]);
  const forced = plan({ benefits, state: first.nextState, force: true });
  assert.ok(forced.daily);
  assert.deepEqual([forced.newBenefits, forced.closing.length], [null, 0]);
});

test('받은 기록을 고치지 않는다', () => {
  const state = structuredClone(settled);
  plan({ state, benefits: benefitsOf([benefit(2)]) });
  assert.deepEqual(state, settled);
});
