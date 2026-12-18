import { readFileSync } from 'node:fs';
import { validateProfile } from '../../src/core/profile.js';
import { now } from '../../src/core/time.js';
import { buildPerson } from '../../src/benefits/person.js';

export const TODAY = now('2026-12-17T07:00:00+09:00');
export const MEDIAN = JSON.parse(readFileSync(new URL('../../config/median-income.json', import.meta.url), 'utf8'));
export const quiet = { info() {}, warn() {}, ok() {}, error() {} };

export function profileOf(input) {
  const { profile } = validateProfile({ regions: ['전국'], ...input }, { year: TODAY.year });
  return profile;
}
export const personOf = (input) => buildPerson(profileOf(input), { today: TODAY, medianIncome: MEDIAN });

export function memory(value = {}) {
  return { value, writes: 0, get() { return this.value; }, set(next) { this.value = structuredClone(next); this.writes += 1; } };
}

const ALL_OPEN = ['JA0101', 'JA0102', 'JA0201', 'JA0202', 'JA0203', 'JA0204', 'JA0205', 'JA0322', 'JA0410'];
// 조건표 한 줄. 적은 묶음만 좁히고 나머지는 제한이 없게 채운다.
export function table({ ages = [0, 120], person, home, income, gender } = {}) {
  const codes = new Set(ALL_OPEN);
  const only = (pattern, list) => {
    if (!list) return;
    for (const code of [...codes]) if (pattern.test(code)) codes.delete(code);
    for (const code of list) codes.add(code);
  };
  only(/^JA010/, gender);
  only(/^JA02/, income);
  only(/^JA03/, person);
  only(/^JA04/, home);
  return { JA0110: ages[0], JA0111: ages[1], ...Object.fromEntries([...codes].map((code) => [code, 'Y'])) };
}

export const service = (fields = {}) => ({
  서비스ID: 'T00000000001', 서비스명: '생활 지원', 지원대상: '', 선정기준: null, 지원내용: '', 서비스목적요약: '', 지원유형: '현금', 서비스분야: '생활안정', 사용자구분: '개인',
  소관기관명: '경기도 수원시', 소관기관코드: '3740000', 소관기관유형: '시군구', 신청기한: '상시신청', 신청기한유형: '상시신청', 상세조회URL: 'https://plus.gov.kr/x?svcSeq=12&svcId=T',
  등록일시: '20261201090000', 수정일시: '20261201090000', 조회수: 10, ...fields,
});
