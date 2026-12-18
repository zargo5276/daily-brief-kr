// data 폴더의 JSON 기록. 읽을 수 없게 된 파일은 지우지 않고 옆으로 옮겨 사람이 살펴볼 수 있게 한다.
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { getPaths } from './paths.js';
import { readText, renameWithRetry, writeTextAtomic } from './files.js';
import { log } from './log.js';

const warnings = [];

// 지금까지 생긴 알림을 꺼내고 비운다. 하루 실행이 막힌 것 목록에 옮겨 적는다.
export function takeStoreWarnings() {
  return warnings.splice(0);
}

const kindOf = (value) => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

export function openStore(name, fallback = {}, { dir = getPaths().dataDir, onWarning = log.warn } = {}) {
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}._-]*(?:\/[\p{L}\p{N}_-][\p{L}\p{N}._-]*)*$/u.test(name)) {
    throw new Error(`기록 이름으로 쓸 수 없습니다: ${name}`);
  }
  const file = join(dir, name.endsWith('.json') ? name : `${name}.json`);
  const initial = () => structuredClone(fallback);

  function setAside(reason) {
    let moved = `${file}.broken-${stamp()}`;
    for (let n = 2; existsSync(moved); n += 1) moved = `${file}.broken-${stamp()}-${n}`;
    renameWithRetry(file, moved);
    const warning = {
      name: `기록 파일 ${basename(file)}`,
      reason: `${reason} 빈 기록으로 다시 시작합니다.`,
      fix: `원래 파일은 data 폴더의 ${basename(moved)}에 남아 있습니다. 필요 없으면 지워도 됩니다.`,
    };
    warnings.push(warning);
    onWarning(`${warning.name}: ${warning.reason} ${warning.fix}`);
  }

  return {
    file,
    get() {
      let text;
      try {
        text = readText(file);
      } catch (error) {
        if (error.code === 'ENOENT') return initial();
        throw error;
      }
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        setAside('내용이 깨져 읽지 못했습니다.');
        return initial();
      }
      if (fallback !== null && fallback !== undefined && kindOf(value) !== kindOf(fallback)) {
        setAside('내용의 모양이 달라 쓸 수 없습니다.');
        return initial();
      }
      return value;
    },
    set(value) {
      const text = JSON.stringify(value, null, 2);
      if (text === undefined) throw new Error(`${basename(file)}에 적을 값이 없습니다.`);
      writeTextAtomic(file, `${text}\n`);
    },
  };
}
