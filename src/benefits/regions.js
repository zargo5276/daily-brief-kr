// 지원금을 주는 기관이 어느 지역인지 정하고, 사는 곳과 견준다.
//
// 지역은 이름의 일부가 아니라 소관기관코드로 견준다. "구미"를 글자로 찾으면 "영등포구미래교육재단"이
// 걸리고, "중구"는 여러 도시에 있다. 지방 공기업과 출연기관은 속한 시·군·구나 시·도와 같은 코드를 쓴다.

import { SIDO_NAMES, normalizeSido } from '../core/profile.js';

// 나뉘거나 합쳐진 시·군·구. 하나로 정할 수 없으면 둘 다 본다.
const MOVED = {
  '인천광역시 중구': ['인천광역시 제물포구', '인천광역시 영종구'],
  '인천광역시 동구': ['인천광역시 제물포구'],
  '인천광역시 서구': ['인천광역시 서해구', '인천광역시 검단구'],
  '경상북도 군위군': ['대구광역시 군위군'],
  '인천광역시 남구': ['인천광역시 미추홀구'],
  '충청북도 청원군': ['충청북도 청주시'],
  '경기도 여주군': ['경기도 여주시'],
};

const NATION_TYPES = new Set(['중앙행정기관', '공공기관']);

/**
 * 받은 목록에서 "이름 → 코드" 표를 만든다. 코드표를 파일로 박아 두면 행정구역이 바뀔 때마다 틀린다.
 */
export function buildRegionIndex(services) {
  const byName = new Map();
  const byCode = new Map();
  for (const service of services) {
    const type = service.소관기관유형;
    if (type !== '광역시도' && type !== '시군구') continue;
    const name = service.소관기관명.trim();
    const code = service.소관기관코드;
    if (byName.has(name)) continue;
    const [sido, ...rest] = name.split(/\s+/);
    const entry = { name, code, level: type === '시군구' ? 'sigungu' : 'sido', sido, sigungu: rest.join(' ') };
    byName.set(name, entry);
    if (!byCode.has(code)) byCode.set(code, entry);
  }
  return { byName, byCode };
}

// 사는 곳을 코드로 바꾼다. 못 찾은 이름은 warnings에 남긴다.
export function resolveHome({ sido, sigungu } = {}, index) {
  const warnings = [];
  const home = { sido: null, sidoName: '', sigunguNames: [], codes: new Set(), warnings };
  if (!sido) return home;
  let sidoName = normalizeSido(sido);
  if (!sidoName) {
    warnings.push(`시·도 이름 "${sido}"을 알 수 없습니다. 경기도, 경상북도처럼 적어 주세요.`);
    return home;
  }
  let targets = [];
  if (sigungu) {
    // "수원시 영통구"처럼 일반구까지 적으면 자료가 쓰는 시 이름만 쓴다.
    const written = String(sigungu).trim().replace(/\s+/g, ' ');
    const oldName = `${sidoName} ${written}`;
    const candidates = MOVED[oldName] ?? [oldName];
    targets = candidates.map((name) => index.byName.get(name)).filter(Boolean);
    if (!targets.length) {
      const first = written.split(' ')[0];
      targets = [...index.byName.values()].filter((entry) => entry.level === 'sigungu' && entry.sido === sidoName
        && (entry.sigungu === first || entry.sigungu.replace(/[시군구]$/, '') === first));
    }
    if (targets.length) sidoName = targets[0].sido;
    else if ([...index.byName.values()].some((entry) => entry.level === 'sigungu' && entry.sido === sidoName)) warnings.push(`"${sidoName} ${written}"을 자료에서 찾지 못했습니다. 시·군·구의 정식 이름인지 확인해 주세요.`);
    if (candidates.length > 1 && targets.length > 1) {
      warnings.push(`"${oldName}"은 ${targets.map((entry) => entry.sigungu).join('와 ')}로 나뉘었습니다. 둘 다 찾으니, 지금 이름으로 바꾸면 더 정확합니다.`);
    }
  }
  home.sidoName = sidoName;
  home.sido = index.byName.get(sidoName)?.code ?? null;
  home.sigunguNames = targets.map((entry) => entry.sigungu);
  if (home.sido) home.codes.add(home.sido);
  for (const target of targets) home.codes.add(target.code);
  return home;
}

// 조건 파일의 지역 목록 전부를 하나로 합친다. 시·군·구 이름은 바로 앞에 적은 시·도의 것으로 본다.
// nation이 false면 중앙 부처와 공공기관의 지원금을 보지 않는다.
export function homeOf(profile, index) {
  const { finder, regions = [] } = profile;
  const places = [];
  let sido = finder.sido || '';
  for (const item of regions) {
    if (item === '전국') continue;
    const name = normalizeSido(item);
    if (name) {
      sido = name;
      places.push({ sido });
    } else if (sido) places.push({ sido, sigungu: item });
  }
  if (finder.sido) places.unshift({ sido: finder.sido, sigungu: finder.sgg || '' });
  const homes = places.map((place) => resolveHome(place, index));
  return {
    sido: homes.find((home) => home.sido)?.sido ?? null,
    sidoName: homes.find((home) => home.sidoName)?.sidoName ?? '',
    sigunguNames: [...new Set(homes.flatMap((home) => home.sigunguNames))],
    codes: new Set(homes.flatMap((home) => [...home.codes])),
    warnings: [...new Set(homes.flatMap((home) => home.warnings))],
    nation: !regions.length || regions.includes('전국'),
  };
}

// 기관 하나가 맡는 지역. 알 수 없으면 level이 unknown이다.
export function agencyScope(service, index) {
  const type = service.소관기관유형;
  if (NATION_TYPES.has(type)) return { level: 'nation', code: '', name: '전국' };
  const entry = index.byCode.get(service.소관기관코드);
  if (entry) return { level: entry.level, code: entry.code, name: entry.name };
  // 교육청은 코드가 따로라서 이름의 앞부분(시·도)으로 잇는다.
  const compact = service.소관기관명.replace(/\s+/g, '');
  const matched = index.byName.get(SIDO_NAMES.find((name) => compact.startsWith(name)));
  if (matched) return { level: 'sido', code: matched.code, name: matched.name };
  return { level: 'unknown', code: '', name: service.소관기관명 };
}

// 사는 곳에서 신청할 수 있는 기관인가. 시·군·구를 모르면 시·도와 전국만 본다.
export function scopeMatches(scope, home, { nation = true } = {}) {
  if (scope.level === 'nation') return nation;
  if (scope.level === 'unknown') return true; // 모르는 것은 빼지 않고 판정에 맡긴다
  return home.codes.has(scope.code);
}

/**
 * 시·도나 전국 사업인데 글은 다른 시·군·구 주민만을 말하는지 본다. 그 지역 이름을 돌려준다.
 * 제목 앞의 묶음표("[군위군] ...")와 "○○시에 주민등록을 둔" 같은 글만 근거로 쓴다.
 */
export function namedElsewhere(service, scope, home, index) {
  if (!home.sidoName) return null;
  const title = service.서비스명;
  const head = /^\s*[[(<【]\s*([^\])>】]{2,14})\s*[\])>】]/.exec(title)?.[1]?.trim();
  if (!head) return null;
  const word = head.split(/\s+/).at(-1);
  const named = [...index.byName.values()].filter((entry) => (entry.level === 'sigungu' ? entry.sigungu === word : entry.name === normalizeSido(head)));
  if (!named.length) return null;
  const fits = named.some((entry) => home.codes.has(entry.code) && (entry.level === 'sido' || home.sigunguNames.includes(entry.sigungu)));
  if (fits) return null;
  // 중구처럼 여러 도시에 있는 이름은 같은 시·도 안에서만 근거로 쓴다.
  if (scope.level === 'nation' && named.length > 1) return null;
  return named[0].name;
}
