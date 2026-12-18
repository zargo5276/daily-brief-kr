// 지난 날짜의 기록: 이어지는지, 섞이지 않는지, 한도를 지키는지.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildDemo } from '../../src/demo.js';
import { openStore } from '../../src/core/store.js';
import { addDays } from '../../src/core/time.js';
import { buildSite } from '../../src/site/index.js';
import { KEEP_DAYS, emptyHistory, historyName, mergeHistory, readHistory, trimHistory, withToday } from '../../src/site/history.js';
import { isVaultName } from '../../tools/vault.js';
import { day, demoResults, noBenefits, profile, quiet, tempDir } from './helpers.js';

const memory = (value = emptyHistory()) => ({ value, get() { return structuredClone(this.value); }, set(next) { this.value = structuredClone(next); } });
const one = (date, more = {}) => ({ version: 1, mode: 'private', demo: false, date, label: '', digest: [date], models: [], news: [], benefits: null, ...more });
const pages = (dir) => readdirSync(join(dir, 'days')).sort();

test('만든 페이지가 모두 사라져도 기록에서 지난 날짜를 다시 만들고, 오늘 실패해도 먼저 받은 지원금이 남는다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const history = memory();
  const build = async (date, more = {}) => {
    const outDir = tempDir(t); // GitHub의 실행처럼 날마다 빈 폴더에서 시작한다
    const { files } = await buildSite({ day: { ...day, date, label: date }, benefits, models, finder, profile, mode: 'private', outDir, history, ...more });
    return { outDir, files };
  };
  await build('2026-12-15');
  await build('2026-12-16');
  await build('2026-12-16', { benefits: noBenefits('failed') });
  const { outDir, files } = await build('2026-12-17');
  assert.deepEqual(pages(outDir), ['2026-12-15.html', '2026-12-16.html', '2026-12-17.html']);
  assert.ok(files.includes('days/2026-12-15.html'));
  assert.match(readFileSync(join(outDir, 'days.html'), 'utf8'), /지난 소식 2일 치/);
  assert.deepEqual(history.value.days.map((item) => item.date), ['2026-12-17', '2026-12-16', '2026-12-15']);
  assert.equal(history.value.days[1].benefits.match, benefits.items.filter((item) => item.verdict === 'match').length);
});

test('나만 보는 것과 공개용은 서로의 기록을 읽지 않고, 공개용 기록에는 판정이 없다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  assert.notEqual(historyName('private'), historyName('public'));
  for (const mode of ['private', 'public']) assert.ok(isVaultName(`data/${historyName(mode)}.json`), '보관함이 담는 이름이어야 다음 실행으로 이어진다');
  const history = memory({ version: 1, days: [one('2026-12-16', { digest: ['비밀'], benefits: { match: 3, check: 2, near: [], fresh: [] } })] });
  const outDir = tempDir(t);
  await buildSite({ day, benefits, models, finder, profile, mode: 'public', outDir, history });
  assert.deepEqual(pages(outDir), ['2026-12-17.html']);
  assert.doesNotMatch(JSON.stringify(history.value), /비밀|"match"|"verdict"/);
});

test('기록을 주지 않으면 아무 데도 적지 않는다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const outDir = tempDir(t);
  await buildSite({ day, benefits, models, finder, profile, mode: 'private', outDir });
  assert.deepEqual(pages(outDir), ['2026-12-17.html']);
});

test('예시 실행은 실제 기록을 읽지도 고치지도 않고, 실제 실행은 예시의 기록을 쓰지 않는다', async (t) => {
  const home = tempDir(t);
  const before = process.env.BRIEF_HOME;
  process.env.BRIEF_HOME = home;
  t.after(() => { if (before === undefined) delete process.env.BRIEF_HOME; else process.env.BRIEF_HOME = before; });
  mkdirSync(join(home, 'data'));
  const file = join(home, 'data', `${historyName('private')}.json`);
  const text = JSON.stringify({ version: 1, days: [one('2026-12-16', { digest: ['실제 기록'] })] });
  writeFileSync(file, text);
  const { outDir } = await buildDemo({ now: day, log: quiet });
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.deepEqual(readdirSync(join(home, 'data')), [`${historyName('private')}.json`]);
  assert.ok(pages(outDir).length > 1);
  assert.doesNotMatch(readFileSync(join(outDir, 'days.html'), 'utf8'), /실제 기록/);
  assert.deepEqual(readHistory({ get: () => ({ version: 1, days: [one('2026-12-16', { demo: true })] }) }, { mode: 'private' }), []);
});

test('읽을 수 없는 줄은 건너뛰고, 파일이 깨졌으면 옆으로 옮기고 새로 시작한다', (t) => {
  const bad = [null, 7, one('2026-02-31'), one('../../etc'), one('2026-12-01', { version: 2 }), one('2026-12-02', { mode: 'public' })];
  const store = { get: () => ({ version: 1, days: [...bad, one('2026-12-03'), one('2026-12-05'), one('2026-12-03')] }) };
  assert.deepEqual(readHistory(store, { mode: 'private' }).map((item) => item.date), ['2026-12-05', '2026-12-03']);
  for (const value of [null, {}, { version: 9, days: [one('2026-12-03')] }, { version: 1, days: 'x' }]) assert.deepEqual(readHistory({ get: () => value }, { mode: 'private' }), []);

  const dir = tempDir(t);
  writeFileSync(join(dir, 'days-private.json'), '{깨짐');
  const real = openStore('days-private', emptyHistory(), { dir, onWarning() {} });
  assert.deepEqual(readHistory(real, { mode: 'private' }), []);
  assert.ok(readdirSync(dir).some((name) => name.includes('.broken-')) && !existsSync(join(dir, 'days-private.json')));
});

test('날수와 크기의 한도를 넘으면 오래된 것부터 버린다', () => {
  let days = [];
  for (let at = 0; at < KEEP_DAYS + 40; at += 1) days = withToday(days, one(addDays('2026-01-01', at)));
  assert.equal(days.length, KEEP_DAYS);
  assert.equal(days[0].date, addDays('2026-01-01', KEEP_DAYS + 39));
  const heavy = [3, 1, 2].map((n) => one(`2026-12-0${n}`, { digest: ['가'.repeat(1000)] }));
  assert.deepEqual(trimHistory(heavy, { maxBytes: 7_000 }).map((item) => item.date), ['2026-12-03', '2026-12-02']);
  assert.deepEqual(trimHistory(heavy, { maxBytes: 10 }).map((item) => item.date), ['2026-12-03'], '가장 최근 하루는 남긴다');
});

test('따로 쌓인 두 기록은 날짜로 합치고, 같은 날은 앞의 것을 쓴다', () => {
  const merged = mergeHistory({ version: 1, days: [one('2026-12-03', { label: '앞' }), one('2026-12-01')] }, { version: 1, days: [one('2026-12-03', { label: '뒤' }), one('2026-12-02')] });
  assert.deepEqual(merged.days.map((item) => [item.date, item.label]), [['2026-12-03', '앞'], ['2026-12-02', ''], ['2026-12-01', '']]);
  assert.deepEqual(mergeHistory({ 깨짐: 1 }, null).days, []);
});
