import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main, pickModel } from '../src/model.js';
import { captureLog, tempDir } from './core/helpers.js';

const settings = { AI: 'claude', CLAUDE_MODEL: 'opus' };

test('번호와 이름을 모델로 바꾼다', () => {
  assert.equal(pickModel('1'), 'haiku');
  assert.equal(pickModel(' Sonnet '), 'sonnet');
  assert.equal(pickModel(''), null);
  for (const wrong of ['0', '4', 'gpt', '-1']) assert.equal(pickModel(wrong), undefined);
});

test('고르면 .env의 그 줄만 바뀐다', async (t) => {
  const file = join(tempDir(t), '.env');
  writeFileSync(file, 'AI=claude\nCLAUDE_MODEL=opus\n');
  const log = captureLog();
  assert.equal(await main([], { file, settings, log, ask: async () => '2' }), 0);
  assert.equal(readFileSync(file, 'utf8'), 'AI=claude\nCLAUDE_MODEL=sonnet\n');
  assert.match(log.text(), /지금 모델: opus/);
});

test('그냥 Enter나 같은 모델이면 파일을 건드리지 않고, 모르는 이름이면 2로 끝난다', async (t) => {
  const file = join(tempDir(t), '.env');
  assert.equal(await main([], { file, settings, log: captureLog(), ask: async () => '' }), 0);
  assert.equal(await main(['opus'], { file, settings, log: captureLog() }), 0);
  assert.equal(await main(['gpt'], { file, settings, log: captureLog() }), 2);
  assert.ok(!existsSync(file));
});
