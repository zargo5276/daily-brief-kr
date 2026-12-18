import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { now } from '../../src/core/time.js';
import { buildDemo, demoFinder } from '../../src/demo.js';
import { loadBenefitsConfig } from '../../src/benefits/index.js';

export const day = now('2026-12-17T07:00+09:00');
export const quiet = { info() {}, warn() {}, error() {} };

export function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'brief-site-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 폴더에 만들어진 글 파일을 모두 읽는다. 글꼴과 그림은 뺀다.
export function readAll(dir) {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && !/\.(?:woff2|png)$/.test(one.name))
    .map((one) => [join(one.parentPath, one.name).slice(dir.length + 1).replaceAll('\\', '/'), readFileSync(join(one.parentPath, one.name), 'utf8')]));
}

export async function demoResults(t) {
  const { benefits, models } = await buildDemo({ now: day, outDir: tempDir(t), log: quiet });
  const demoFile = JSON.parse(readFileSync(new URL('../../demo/benefits.json', import.meta.url), 'utf8'));
  const { demo, ...realBenefits } = benefits;
  const { demo: alsoDemo, ...realModels } = models;
  return { benefits: realBenefits, models: realModels, finder: demoFinder(demoFile, { today: day, medianIncome: loadBenefitsConfig().medianIncome }) };
}

export const noBenefits = (status) => ({ status, items: [], excluded: [], marked: [], questions: [], counts: { total: 0, notForPeople: 0, otherRegion: 0 }, asOf: null });

// 공개 페이지에서 하나라도 보이면 안 되는 값들. 다른 글과 겹치지 않게 지어냈다.
export const profile = {
  birthYear: 1987, birthMonth: 3, gender: '여성', regions: ['전국', '가온도', '솔내시'], status: ['비밀상황낱말'], interests: ['비밀관심낱말'], exclude: ['비밀제외낱말'], notes: '비밀메모문장',
  finder: { sido: '가온도', sgg: '솔내시', marry: 1, kids: 1, person: ['구직자·미취업'], home: ['1인 가구'], size: 3, income: 7654 }, answers: { '소득 구간': '51~75%' },
};
