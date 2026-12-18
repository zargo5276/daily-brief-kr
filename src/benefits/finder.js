// "지원금 찾기" 화면에 실을 가벼운 자료. 누구의 조건도 들어 있지 않아 공개 페이지에 올려도 된다.
//
// 전국 하나와 시·도마다 하나로 나눈다. 보는 사람의 브라우저가 고른 시·도 것만 내려받아 그 자리에서 거른다.
//
// 지원금 하나의 모양 (이름을 짧게 해 받는 양을 줄인다)
//   i 서비스ID   n 이름   a 기관   s 요약   t 대상   c 내용   d 신청기한   u 원문 주소의 번호(svcSeq), 없으면 주소 전체
//   g 시·군·구(시·도 전체면 없음)   f 분야(meta.fields의 자리)   k 지원유형(meta.kinds의 자리들)
//   r [시작 나이, 끝 나이] (제한이 없으면 null)   x 성별(1 남성, 2 여성, 3 모두)   m 소득 구간(자리마다 하나, meta.incomes)
//   p 개인 특성(자리마다 하나, meta.person)   h 가구 특성(meta.home)   0이면 특성을 따지지 않는다   v 조회수
//   z 적힌 신청 기간이 이미 지났으면 1. 해마다 다시 받는 것이 많아 빼지 않고 뒤로 보낸다
import { openStore } from '../core/store.js';
import { HOME_TRAITS, PERSON_TRAITS } from '../core/profile.js';
import { parseDeadline } from './deadline.js';
import { agencyScope } from './regions.js';
import { isForPeople } from './rules.js';

const MIN_ROWS = 1000;
const INCOMES = [['JA0201', '50% 이하'], ['JA0202', '51~75%'], ['JA0203', '76~100%'], ['JA0204', '101~200%'], ['JA0205', '200% 초과']];
const NATION = '전국';

const clip = (text, max) => {
  const letters = [...String(text ?? '').replace(/\s+/g, ' ').trim()];
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : letters.join('');
};

function bitsOf(conditions, codes, anyone = null) {
  const bits = codes.reduce((sum, code, i) => sum + (conditions[code] === 'Y' ? 2 ** i : 0), 0);
  // 모두 켜졌거나, 하나도 안 켜졌거나, "해당사항없음"이 켜진 묶음은 제한이 없다.
  return bits === 2 ** codes.length - 1 || (anyone && conditions[anyone] === 'Y') ? 0 : bits;
}

function agesOf(conditions) {
  const from = Number(conditions.JA0110) || 0;
  const to = Number(conditions.JA0111) || 0;
  const end = to <= 0 || to >= 100 ? null : to;
  return from <= 0 && end === null ? null : [Math.max(0, from), end];
}

export function buildFinder({ services, conditions, index, today, medianIncome }) {
  if (services.length < MIN_ROWS || conditions.size < MIN_ROWS) return null;
  const fields = [];
  const kinds = [];
  const place = (list, value) => (list.includes(value) ? list.indexOf(value) : list.push(value) - 1);
  const parts = {};
  let total = 0;
  for (const service of services) {
    const table = conditions.get(service.서비스ID);
    if (!table || !isForPeople(service, table)) continue;
    const scope = agencyScope(service, index);
    if (scope.level === 'unknown') continue;
    const entry = index.byCode.get(scope.code);
    const part = scope.level === 'nation' ? NATION : entry.sido;
    const link = String(service.상세조회URL ?? '');
    const gender = (table.JA0101 === 'Y' ? 1 : 0) + (table.JA0102 === 'Y' ? 2 : 0);
    (parts[part] ??= []).push({
      i: service.서비스ID, n: clip(service.서비스명, 80), a: service.소관기관명, s: clip(service.서비스목적요약, 90),
      t: clip(service.지원대상, 130), c: clip(service.지원내용, 150), d: clip(service.신청기한, 60),
      u: /[?&]svcSeq=(\d+)/.exec(link)?.[1] ?? (/^https?:\/\//.test(link) ? link : ''),
      ...(scope.level === 'sigungu' ? { g: entry.sigungu } : {}),
      f: place(fields, service.서비스분야), k: String(service.지원유형 ?? '').split('||').filter(Boolean).map((kind) => place(kinds, kind.trim())),
      r: agesOf(table), x: gender || 3, m: bitsOf(table, INCOMES.map(([code]) => code)),
      p: bitsOf(table, PERSON_TRAITS.map(({ code }) => code), 'JA0322'), h: bitsOf(table, HOME_TRAITS.map(({ code }) => code), 'JA0410'),
      v: Number(service.조회수) || 0,
      ...(parseDeadline(service.신청기한, { type: service.신청기한유형, today: today.date }).status === 'closed' ? { z: 1 } : {}),
    });
    total += 1;
  }
  const places = [...index.byName.values()].filter(({ level }) => level === 'sigungu');
  const sidoNames = [...new Set([...index.byName.values()].map(({ sido }) => sido))].sort((a, b) => a.localeCompare(b, 'ko'));
  return {
    meta: {
      asOf: today.date, total,
      counts: Object.fromEntries(Object.entries(parts).map(([name, list]) => [name, list.length])),
      regions: Object.fromEntries(sidoNames.map((sido) => [sido, places.filter((one) => one.sido === sido).map((one) => one.sigungu).sort((a, b) => a.localeCompare(b, 'ko'))])),
      fields, kinds, incomes: INCOMES.map(([, label]) => label), person: PERSON_TRAITS.map(({ name }) => name), home: HOME_TRAITS.map(({ name }) => name),
      medianIncome: medianIncome?.years ?? {},
      source: '공공데이터포털 - 대한민국 공공서비스(혜택) 정보',
    },
    // 파일에 그대로 쓸 글로 둔다. 줄을 나눠 적으면 크기가 두 배가 된다.
    parts: Object.fromEntries(Object.entries(parts).map(([name, list]) => [name, JSON.stringify(list)])),
  };
}

export const finderStore = () => openStore('finder', {});

// 화면을 만들 때 부른다. 아직 만든 적이 없으면 null. parts의 값은 파일에 그대로 쓰는 JSON 글이다.
export function loadFinder(store = finderStore()) {
  const saved = store.get();
  return saved?.meta && saved.parts ? saved : null;
}
