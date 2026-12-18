import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterTry, decide, main } from '../src/watch.js';
import { now } from '../src/core/time.js';
import { captureLog } from './core/helpers.js';

const START = Date.parse('2026-12-17T06:58+09:00');
const MINUTE = 60_000;

// 1분마다 흐르는 가짜 시계. 실제로는 기다리지 않는다.
async function simulate({ minutes, isDue, start = START }) {
  let at = start;
  const runs = [];
  const log = captureLog();
  await main([], {
    log, clock: () => at, now: () => now(at), keepGoing: () => at < start + minutes * MINUTE,
    sleep: async (ms) => { at += ms; },
    isDue: async (today) => isDue(today, runs),
    runOnce: async () => { runs.push((at - start) / MINUTE); },
  });
  return { runs, log };
}

test('7시가 되면 한 번 실행하고, 끝났으면 그날은 더 하지 않고 다음 날 다시 한다', async () => {
  const done = new Set();
  const { runs } = await simulate({
    minutes: 25 * 60,
    isDue: (today, list) => {
      if (list.length > done.size) done.add(today.date);
      return today.hour >= 7 && !done.has(today.date);
    },
  });
  assert.deepEqual(runs, [2, 2 + 24 * 60]);
});

test('계속 실패하면 5분, 15분, 1시간, 1시간 뒤에 다시 하고 하루 다섯 번에서 멈춘다', async () => {
  const { runs, log } = await simulate({ minutes: 16 * 60, isDue: (today) => today.hour >= 7 });
  assert.deepEqual(runs, [2, 7, 22, 82, 142]);
  assert.match(log.text(), /5번 해 보았지만/);
});

test('자정이 지나면 횟수를 새로 센다', () => {
  let state = { date: '2026-12-31', tries: 5, nextAt: Number.MAX_SAFE_INTEGER };
  assert.equal(decide(state, { date: '2026-12-31', at: 1, due: true }).run, false);
  const next = decide(state, { date: '2027-01-01', at: 1, due: true });
  assert.deepEqual(next, { run: true, state: { date: '2027-01-01', tries: 0, nextAt: 0 } });
  state = afterTry(next.state, { at: 0 });
  assert.equal(state.nextAt, 5 * MINUTE);
});

test('확인하다 오류가 나도 창은 살아 있고 같은 말을 되풀이하지 않는다', async () => {
  const { runs, log } = await simulate({ minutes: 10, isDue: () => { throw new Error('기록을 읽지 못함'); } });
  assert.deepEqual(runs, []);
  assert.equal(log.lines.filter((line) => line.includes('기록을 읽지 못함')).length, 1);
});
