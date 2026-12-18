import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { ROOT } from '../../src/core/paths.js';
import { addDays, daysBetween, isDate, now } from '../../src/core/time.js';

const at = (value) => now(undefined, { BRIEF_NOW: value });

test('6시 59분과 7시의 경계', () => {
  assert.deepEqual([at('2026-12-17T06:59:59').hour, at('2026-12-17T06:59:59').minute], [6, 59]);
  assert.deepEqual([at('2026-12-17T07:00').hour, at('2026-12-17T07:00').minute], [7, 0]);
});

test('자정과 연말에 날짜, 달, 해가 한국 시각으로 바뀐다', () => {
  assert.equal(at('2026-12-16T14:59:59Z').date, '2026-12-16');
  assert.equal(at('2026-12-16T15:00:00Z').date, '2026-12-17');
  const before = at('2026-12-31T14:59:59Z');
  const after = at('2026-12-31T15:00:00Z');
  assert.deepEqual([before.year, before.month, before.date], [2026, '2026-12', '2026-12-31']);
  assert.deepEqual([after.year, after.month, after.date, after.hour], [2027, '2027-01', '2027-01-01', 0]);
});

test('요일이 든 이름', () => {
  assert.equal(at('2026-12-17T07:00').label, '12월 17일 목요일');
});

test('시간대를 적지 않은 시각과 날짜만 적은 값은 한국 시각으로 읽는다', () => {
  assert.equal(at('2026-12-17T07:00').iso, '2026-12-16T22:00:00.000Z');
  assert.equal(at('2026-12-17').iso, '2026-12-16T15:00:00.000Z');
});

test('컴퓨터의 시간대가 달라도 같은 답이 나온다', () => {
  const file = pathToFileURL(join(ROOT, 'src', 'core', 'time.js')).href;
  const script = `import(${JSON.stringify(file)}).then(({now}) => console.log(JSON.stringify(now())))`;
  const run = (TZ) => execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, TZ, BRIEF_NOW: '2026-12-31T23:30' } });
  assert.equal(run('America/Los_Angeles'), run('Asia/Seoul'));
});

test('잘못 적은 시각은 멈추고 적는 법을 알린다', () => {
  assert.throws(() => at('내일'), /BRIEF_NOW/);
});

test('날수 계산', () => {
  assert.equal(daysBetween('2026-12-17', '2026-12-17'), 0);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2026-12-17', '2026-12-14'), -3);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.equal(daysBetween('2026-12-17', '2026-02-31'), null);
  assert.equal(daysBetween('2026-12-17', null), null);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(isDate('2026-02-31'), false);
});
