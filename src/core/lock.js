// 같은 일이 동시에 두 번 도는 것을 막는 잠금 파일.
// 예약 실행과 손으로 누른 실행이 겹치면 AI 사용량이 두 배로 나간다.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// 내가 만든 잠금만 지운다. 오래 걸려 다른 실행이 새로 잠갔으면 그 잠금을 건드리지 않는다.
function release(file, mine) {
  try {
    if (readFileSync(file, 'utf8') === mine) rmSync(file, { force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// 잠갔으면 푸는 함수를, 다른 실행이 쥐고 있으면 null을 돌려준다.
// 강제로 꺼져 남은 잠금은 그 프로그램이 없거나 maxAgeMs가 지나면 무시한다.
export function acquireLock(file, { maxAgeMs = 3 * 60 * 60_000 } = {}) {
  const mine = `${process.pid} ${randomUUID()}`;
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, mine, { flag: 'wx' });
      return () => release(file, mine);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    try {
      const age = Date.now() - statSync(file).mtimeMs;
      const pid = Number(readFileSync(file, 'utf8').split(' ')[0]);
      if (age < maxAgeMs && (isAlive(pid) || (!pid && age < 10_000))) return null;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    rmSync(file, { force: true });
  }
  return null;
}
