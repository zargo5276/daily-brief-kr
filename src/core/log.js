// 터미널에 적는 유일한 곳. 무엇을 적든 비밀 값을 가린 뒤에 내보낸다.
import { redact } from './redact.js';

export function createLog({ out = process.stdout, err = process.stderr } = {}) {
  const line = (stream, mark, text) => stream.write(`${mark}${redact(text)}\n`);
  return {
    info: (text = '') => line(out, '', text),
    ok: (text) => line(out, '[정상] ', text),
    warn: (text) => line(err, '[주의] ', text),
    error: (text) => line(err, '[오류] ', text),
  };
}

export const log = createLog();
