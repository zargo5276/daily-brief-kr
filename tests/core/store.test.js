import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore, takeStoreWarnings } from '../../src/core/store.js';
import { tempDir, withEnv } from './helpers.js';

const quiet = { onWarning: () => {} };

test('첫 실행: 파일이 없으면 기본값을 주고, 받은 쪽이 고쳐도 기본값은 그대로다', (t) => {
  const store = openStore('state', { seen: {} }, { dir: join(tempDir(t), 'data') });
  const first = store.get();
  first.seen.a = 1;
  assert.deepEqual(store.get(), { seen: {} });
});

test('적고 다시 읽으며 임시 파일을 남기지 않는다', (t) => {
  const dir = join(tempDir(t), 'data');
  const store = openStore('state', {}, { dir });
  store.set({ 이름: '값', list: [1] });
  store.set({ 이름: '새 값' });
  assert.deepEqual(store.get(), { 이름: '새 값' });
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

test('깨진 파일은 옆으로 옮기고 알린 뒤 기본값으로 시작한다', (t) => {
  const dir = tempDir(t);
  takeStoreWarnings();
  writeFileSync(join(dir, 'state.json'), '{"lastDaily": "2026-');
  const store = openStore('state', { lastDaily: '' }, { dir, ...quiet });
  assert.deepEqual(store.get(), { lastDaily: '' });
  const kept = readdirSync(dir);
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^state\.json\.broken-\d{8}-\d{6}$/);
  assert.equal(readFileSync(join(dir, kept[0]), 'utf8'), '{"lastDaily": "2026-');
  const [warning] = takeStoreWarnings();
  assert.match(warning.name, /state\.json/);
  assert.ok(warning.fix.includes(kept[0]));
  assert.deepEqual(takeStoreWarnings(), []);
});

test('같은 때에 거듭 깨져도 앞의 것을 덮지 않고, 모양이 다른 값과 빈 파일도 깨진 것으로 본다', (t) => {
  const dir = tempDir(t);
  const store = openStore('marks', {}, { dir, ...quiet });
  for (const text of ['', '[]', 'null']) {
    writeFileSync(store.file, text);
    assert.deepEqual(store.get(), {});
  }
  assert.equal(readdirSync(dir).length, 3);
});

test('적지 못하면 원래 파일이 남고 임시 파일은 지운다', (t) => {
  const dir = tempDir(t);
  const store = openStore('state', {}, { dir });
  store.set({ a: 1 });
  const loop = {};
  loop.self = loop;
  assert.throws(() => store.set(loop));
  assert.throws(() => store.set(undefined));
  assert.deepEqual(store.get(), { a: 1 });

  mkdirSync(join(dir, 'blocked.json'));
  assert.throws(() => openStore('blocked', {}, { dir }).set({ a: 1 }));
  assert.ok(!readdirSync(dir).some((name) => name.endsWith('.tmp')));
});

test('data 폴더 밖을 가리키는 이름은 받지 않는다', () => {
  for (const name of ['../profile', '/etc/x', 'a/../../b', 'C:\\x', '']) assert.throws(() => openStore(name), /이름/);
});

test('BRIEF_HOME 아래의 data에 적는다', (t) => {
  const dir = tempDir(t);
  withEnv(t, { BRIEF_HOME: dir });
  openStore('days/2026-12-17', {}).set({ ok: true });
  assert.ok(existsSync(join(dir, 'data', 'days', '2026-12-17.json')));
});
