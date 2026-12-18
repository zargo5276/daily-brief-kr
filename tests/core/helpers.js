import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'brief-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 환경 변수를 잠깐 바꾸고 검사가 끝나면 되돌린다. undefined는 지우기다.
export function withEnv(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key];
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

export function captureLog() {
  const lines = [];
  const add = (mark) => (text = '') => lines.push(`${mark}${text}`);
  return { lines, info: add(''), ok: add('[정상] '), warn: add('[주의] '), error: add('[오류] '), text: () => lines.join('\n') };
}
