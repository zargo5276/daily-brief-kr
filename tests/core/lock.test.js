import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { acquireLock } from '../../src/core/lock.js';
import { tempDir } from './helpers.js';

test('한 번에 하나만 잠그고, 풀면 다시 잠글 수 있다', (t) => {
  const file = join(tempDir(t), 'data', 'run.lock');
  const unlock = acquireLock(file);
  assert.equal(typeof unlock, 'function');
  assert.equal(acquireLock(file), null);
  unlock();
  assert.ok(!existsSync(file));
  acquireLock(file)();
});

test('강제로 꺼진 실행이 남긴 잠금과 오래된 잠금은 무시한다', (t) => {
  const file = join(tempDir(t), 'run.lock');
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(file, String(gone));
  acquireLock(file)();

  writeFileSync(file, String(process.pid));
  const old = new Date(Date.now() - 3 * 60 * 60_000);
  utimesSync(file, old, old);
  acquireLock(file)();
});

test('잠금: 오래 걸린 실행이 끝날 때 다른 실행의 잠금을 지우지 않는다', (t) => {
  const file = join(tempDir(t), 'run.lock');
  const first = acquireLock(file);
  const second = acquireLock(file, { maxAgeMs: -60_000 });
  assert.ok(second);
  first();
  assert.equal(existsSync(file), true);
  second();
  assert.equal(existsSync(file), false);
});
