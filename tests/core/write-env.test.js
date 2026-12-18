import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { ENV_SPEC, writeEnvValue } from '../../src/core/env.js';
import { tempDir } from './helpers.js';

test('그 줄만 바꾸고 다른 줄, 설명, 줄바꿈 방식을 지킨다', (t) => {
  const file = join(tempDir(t), '.env');
  writeFileSync(file, '# 설명 CLAUDE_MODEL=x\r\nAI=claude\r\nCLAUDE_MODEL=opus\r\nSTATE_KEY=abc\r\n');
  writeEnvValue('CLAUDE_MODEL', 'haiku', file);
  assert.equal(readFileSync(file, 'utf8'), '# 설명 CLAUDE_MODEL=x\r\nAI=claude\r\nCLAUDE_MODEL=haiku\r\nSTATE_KEY=abc\r\n');
});

test('없는 줄은 끝에 더하고, 파일이 없으면 견본에서 시작한다', (t) => {
  const dir = tempDir(t);
  const file = join(dir, '.env');
  writeFileSync(file, 'AI=claude');
  writeEnvValue('STATE_KEY', 'k1', file);
  assert.equal(readFileSync(file, 'utf8'), 'AI=claude\nSTATE_KEY=k1\n');

  const fresh = join(dir, 'new', '.env');
  writeEnvValue('AI', 'claude', fresh);
  const text = readFileSync(fresh, 'utf8');
  assert.equal(parseEnv(text).AI, 'claude');
  assert.deepEqual(Object.keys(parseEnv(text)).sort(), ENV_SPEC.map(({ key }) => key).sort());
  assert.deepEqual(readdirSync(join(dir, 'new')), ['.env']);
});

test('특별한 글자가 든 값도 그대로 되읽힌다', (t) => {
  const file = join(tempDir(t), '.env');
  for (const value of ['a+b/c==', 'a#b', 'a b', "it's#1", 'C:\\새 폴더\\claude.exe', '$&$1', '"x"']) {
    writeEnvValue('CLAUDE_PATH', value, file);
    assert.equal(parseEnv(readFileSync(file, 'utf8')).CLAUDE_PATH, value);
  }
});

test('줄바꿈이 든 값과 이상한 이름은 거절하고, 오류에 값을 싣지 않는다', (t) => {
  const file = join(tempDir(t), '.env');
  assert.throws(() => writeEnvValue('AI', 'secret-value\nX=1', file), (error) => !error.message.includes('secret-value'));
  assert.throws(() => writeEnvValue('a b', 'x', file));
});
