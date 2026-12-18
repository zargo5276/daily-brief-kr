// 조건표와 글로 자격을 판정한다. AI를 쓰지 않는다.
//
//   fail   다르다. 이유를 한국어로 남기고, 얼마나 확실한지를 by에 적는다
//            rule       나이, 성별, 지역이 다르거나, 조건표와 글이 똑같이 다른 사람을 가리킨다
//            guess      글의 낱말로 짐작했다. AI를 켜면 AI가 다시 본다
//            situation  겪은 일이 있어야 받는다. 어떤 일인지는 situation에 적는다
//            user       받고 싶지 않은 종류
//   maybe  맞을 수 있지만 모르는 조건이 있다
//   pass   조건표가 맞고, 글에서 다른 조건을 찾지 못했다
//
// 두 가지를 이 순서로 지킨다: 받을 수 있는 것을 빼지 않는다, 받을 수 없는 것을 해당이라고 하지 않는다.
// 그래서 조건표가 "아니다"라고 해도 글에 이 사람에게 맞는 대상이 따로 적혀 있으면 빼지 않고,
// 조건표가 "맞다"라고 해도 글에 모르는 조건이 있으면 확인 필요로 둔다.
import { ANSWER, TRAIT_LABEL } from './person.js';
import { UNIVERSAL, leftover, unexplained } from './explain.js';
import { BROAD, GROUPS, GROUP_BY_KEY, OPEN_CONDITIONS } from './groups.js';
import { EVENT_KEYS, situationOf } from './situations.js';

const PERSON_CODES = ['JA0301', 'JA0302', 'JA0303', 'JA0313', 'JA0314', 'JA0315', 'JA0316', 'JA0317', 'JA0318', 'JA0319', 'JA0320', 'JA0326', 'JA0327', 'JA0328', 'JA0329', 'JA0330'];
const HOME_CODES = ['JA0401', 'JA0402', 'JA0403', 'JA0404', 'JA0411', 'JA0412', 'JA0413', 'JA0414'];
const INCOME_CODES = [['JA0201', 0, 50], ['JA0202', 50, 75], ['JA0203', 75, 100], ['JA0204', 100, 200], ['JA0205', 200, Infinity]];
const BUSINESS_CODES = ['JA1101', 'JA1102', 'JA1103', 'JA1201', 'JA1202', 'JA1299', 'JA2101', 'JA2102', 'JA2103', 'JA2201', 'JA2202', 'JA2203', 'JA2299'];
const NO_LIMIT_AGE = 100;

const on = (conditions, code) => conditions?.[code] === 'Y';

// 공장이나 사업장의 설비를 바꾸는 사업. 사용자구분에 "개인"이 함께 켜져 있어 글을 봐야 안다.
// 집에서도 쓰는 조명과 가전, 농어가의 설비는 남긴다.
function isPlant(service) {
  if (!/법인|소상공인/.test(service.사용자구분 ?? '')) return false;
  const text = `${service.서비스명 ?? ''} ${service.지원대상 ?? ''}`;
  const heavy = /인버터|압축기|블로어|변압기|전동기|사출|냉동기|냉온수기|회생제동|승강기|엘리베이터|펌프|보일러|산업용|제조\s*설비|공정\s*설비/.test(service.서비스명 ?? '') || /\d\s*(?:kW|㎾|kVA|USRT|RT|마력)/i.test(text);
  return heavy && /교체|신설|증설|설치|구입/.test(text) && !/LED|조명|가전|가정용|주택|세대|농가|어가|농업|어업|농사용/.test(text);
}

// 개인이나 가구가 받는 사업인가. 사업자 쪽 조건만 켜진 것(설비 지원 등)은 사람이 받는 것이 아니다.
export function isForPeople(service, conditions) {
  // 자료에는 신청 화면을 시험하려고 넣은 가짜 사업이 섞여 있다.
  if (/시연\s*테스트/.test(service.서비스명 ?? '')) return false;
  if (service.사용자구분 && !/개인|가구/.test(service.사용자구분)) return false;
  if (isPlant(service)) return false;
  if (!/법인|소상공인/.test(service.사용자구분 ?? '') || !conditions) return true;
  const people = [...PERSON_CODES, 'JA0322', ...HOME_CODES, 'JA0410'].some((code) => on(conditions, code));
  return people || !BUSINESS_CODES.some((code) => on(conditions, code));
}

// ---- 글 나누기

const NEGATIVE = /제외|불가|아니[한하]|않(?:는|은)|중복|지원\s*안|대상\s*아님|미지원|환수|(?<!제한\s*)없음/;
const PREFERENCE = /우선|우대|가점|가산|추가\s*지원|권장/;
// 대상이 아니라 준비물이나 방법을 적은 줄
const NOT_TARGET = /^\s*(?:※|\*|문의|신청\s*방법|제출\s*서류|구비\s*서류|접수|지원\s*내용|지원\s*금액|사업\s*기간|추진)/;

export function splitClauses(text) {
  return String(text ?? '')
    .replace(/\r/g, '')
    .replace(/[･‧•∙]/g, '·')
    .replace(/(?<=[^\n])\s*(?=[○●◦▶▷□■◆◇☞❍◎①-⑳])/g, '\n')
    .replace(/\s+(?=[-ㆍ･·▪•]\s)/g, '\n')
    .replace(/(?<=[^\d\n.])\s+(?=\d{1,2}\s*[.)]\s*[가-힣「(])/g, '\n')
    .split(/\n|;/)
    .map((line) => line.replace(/^[\s○●◦▶▷□■◆◇☞❍◎①-⑳\-ㆍ･·▪•ㅇo]+|^\s*\(?\d{1,2}\s*[.)]\s*/g, '').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 2);
}

// "장애인·국가유공자"는 나누고 "초·중·고"는 나누지 않는다.
function splitParts(clause) {
  const parts = clause.split(/,(?!\d{3})|、|\s\/\s|또는|혹은|\s및\s|이거나|거나|\s·\s/).map((part) => part.trim()).filter(Boolean);
  return parts.flatMap((part) => {
    const small = part.split(/(?<=[가-힣]{2})[·ㆍ/](?=[가-힣]{2})/);
    // "고립·은둔 청소년"처럼 한 사람을 꾸미는 말이면 나누지 않는다. 나눈 것마다 누구인지 드러날 때만 나눈다.
    return small.length > 1 && small.every((piece) => groupsIn(piece).length) ? small : [part];
  });
}

// 우선순위, 제외, 참고 사항은 누가 받을 수 있는지와 다르므로 대상을 읽기 전에 걷어 낸다.
function trimAside(clause) {
  return clause
    .replace(/[(（][^()（）]*(?:[)）]|$)/g, (inside) => (NEGATIVE.test(inside) || PREFERENCE.test(inside) || /무관|예시|참고|참조|다만|단,|포함/.test(inside) ? ' ' : inside))
    .replace(/\s*[※*].*$/, '')
    .trim();
}

function groupsIn(text) {
  return GROUPS.filter((group) => group.pattern.test(text));
}

// 한 토막이 이 사람에게 맞는가: yes, no, assumed, unknown, 또는 대상을 말하지 않으면 none
function readPart(text, person) {
  // "재직 여부에 상관없이"는 재직자를 찾는 말이 아니다.
  const groups = /상관\s*없|무관|불문|관계\s*없/.test(text) ? [] : groupsIn(text);
  const ages = agesIn(text);
  const states = groups.map((group) => ({ group, state: group.state(person, text) }));
  // 초등학교의 교사, 어린이집 아이의 부모처럼 겹치는 낱말은 하나라도 아니면 아닌 것으로 본다.
  // 다만 "아이를 키우는 집"과 "아이", "영유아"는 같은 사람을 다르게 부르는 말이라 하나만 맞아도 된다.
  const family = states.filter(({ group }) => ['parent', 'child', 'infant', 'teen', 'school'].includes(group.key));
  const others = states.filter(({ group }) => !['parent', 'child', 'infant', 'teen', 'school'].includes(group.key));
  const merged = [...others];
  if (family.length) merged.push(family.find(({ state }) => state === 'yes') ?? family.find(({ state }) => state === 'unknown') ?? family[0]);
  // "만 65세 이상 독거노인"처럼 나이가 함께 적혀 있으면 나이도 맞아야 한다.
  const births = birthYearsIn(text);
  const bornIn = births.length ? births.some((range) => yearsOf(person).some((year) => year >= range.min && year <= range.max)) : null;
  const ageState = bornIn === false && person.ages ? 'no' : ages.length ? (ages.some((range) => ageFits(range, person) !== 'no') ? 'yes' : 'no') : bornIn ? 'yes' : null;
  const bad = merged.find(({ state }) => state === 'no') ?? merged.find(({ state }) => state === 'assumed');
  if (bad) return { state: bad.state, group: bad.group, groups };
  if (ageState === 'no') return { state: 'no', group: null, groups, age: ages[0] ?? null };
  const unsure = merged.find(({ state }) => state === 'unknown');
  if (unsure) return { state: 'unknown', group: unsure.group, groups };
  if (merged.length) return { state: 'yes', group: merged[0].group, groups, narrow: merged.some(({ group }) => !BROAD.has(group.key)) || (ageState === 'yes' && (bornIn || ages.some(isNarrow))) };
  if (bornIn || ages.some((range) => isNarrow(range))) return { state: 'yes', group: null, groups, age: ages.find((range) => ageFits(range, person) !== 'no') ?? ages[0], narrow: true };
  return { state: 'none', groups };
}

// 줄 하나를 읽는다. 쉼표나 "또는"으로 이어진 것은 하나만 맞아도 된다.
function readClause(clause, person) {
  const whole = readPart(clause, person);
  const parts = splitParts(clause);
  if (parts.length < 2) return { ...whole, text: clause };
  const read = parts.map((part) => readPart(part, person));
  const named = read.filter((part) => part.state !== 'none');
  const best = named.find((part) => part.state === 'yes') ?? named.find((part) => part.state === 'unknown') ?? whole;
  // 사람을 가리키지 않는 토막이 섞여 있으면 다른 길로도 받을 수 있다는 뜻일 수 있다.
  const mixed = best.state !== 'yes' && read.some((part, i) => part.state === 'none' && parts[i].length >= 8);
  // 나란히 적힌 것 가운데 맞은 토막. 조건은 이 토막의 것만 본다.
  const part = best.state === 'yes' && named.length >= 2 ? parts[read.indexOf(best)] : null;
  return { ...best, text: clause, alternatives: named.length, mixed, part };
}

// ---- 나이

const AGE_CONTEXT = /제외|미만\s*자녀|불가|우선|우대|이상\s*차이/;

// 글에서 나이 범위를 읽는다. 만 나이와 "○○년생"은 다루는 법이 달라 나이만 읽는다.
export function agesIn(text) {
  const source = String(text ?? '').replace(/[～∼〜–—]/g, '~').replace(/만\s*\(?나이\)?/g, '만').replace(/\s+/g, ' ');
  const ranges = [];
  const taken = [];
  const free = (match) => !taken.some(([from, to]) => match.index < to && match.index + match[0].length > from);
  const take = (match, min, max) => {
    taken.push([match.index, match.index + match[0].length]);
    if (min > max || max < 0) return;
    const near = source.slice(Math.max(0, match.index - 8), match.index + match[0].length + 10);
    if (!AGE_CONTEXT.test(near)) ranges.push({ min, max, text: match[0].trim() });
  };
  for (const match of source.matchAll(/만?\s*(\d{1,3})\s*세?\s*(?:이상|부터|초과)?\s*(?:\([^)]*\)\s*)?[~\-]\s*만?\s*(\d{1,3})\s*세\s*(미만)?/g)) {
    take(match, Number(match[1]), Number(match[2]) - (match[3] ? 1 : 0));
  }
  for (const match of source.matchAll(/만?\s*(\d{1,3})\s*세\s*(?:이상|부터|초과|이후|에서)\s*(?:인\s*자로\s*|의\s*|,\s*|에서\s*|~\s*)?만?\s*(\d{1,3})\s*세\s*(이하|미만|까지|의|사이)/g)) {
    if (free(match)) take(match, Number(match[1]), Number(match[2]) - (match[3] === '미만' ? 1 : 0));
  }
  for (const match of source.matchAll(/만?\s*(\d{1,3})\s*세\s*(?:\([^)]*\)\s*)?(이상|이하|미만|초과|까지|부터|도래|이전|이내)/g)) {
    if (!free(match)) continue;
    const age = Number(match[1]);
    if (match[2] === '이상' || match[2] === '부터' || match[2] === '초과' || match[2] === '도래') take(match, age, Infinity);
    else take(match, 0, match[2] === '미만' ? age - 1 : age);
  }
  return ranges;
}

// "2008. 1. 1. ~ 2014. 12. 31. 출생"이나 "1955년생"을 태어난 해의 범위로 읽는다.
function birthYearsIn(text) {
  const ranges = [];
  const date = String.raw`((?:19|20)\d{2})\s*(?:[.년-]\s*\d{1,2}\s*[.월-]\s*\d{1,2}\s*[.일]?|년)?`;
  for (const match of String(text).matchAll(new RegExp(String.raw`${date}\s*(?:부터)?\s*~\s*${date}\s*(?:까지)?\s*(?:사이)?\s*(?:출생|생\b|태어난)`, 'g'))) ranges.push({ min: Number(match[1]), max: Number(match[2]) });
  if (!ranges.length) {
    for (const match of String(text).matchAll(new RegExp(String.raw`${date}\s*(이전|이후)?\s*(?:출생(?!\s*(?:신고|아))|년?생|태어난)\s*(이전|이후)?`, 'g'))) {
      const side = match[2] ?? match[3];
      const year = Number(match[1]);
      ranges.push({ min: side === '이전' ? 1900 : year, max: side === '이후' ? 2100 : year });
    }
  }
  return ranges;
}

const yearsOf = (person) => [person.birthYear, ...person.children.map((child) => child.birthYear)].filter(Boolean);

const isNarrow = ({ min, max }) => min >= 50 || max - min <= 35;

function membersOf(person) {
  const members = [{ ages: person.ages, self: true }];
  for (const child of person.children) members.push({ ages: child.ages, self: false });
  if (person.hasKids === true && !person.childCount) members.push({ ages: null, range: { min: 0, max: 24 }, self: false });
  if (person.hasKids === null) members.push({ ages: null, range: { min: 0, max: 24 }, self: false });
  return members;
}

// 집에 이 나이에 드는 사람이 있는가: yes, edge(한 살 차이), unknown, no
export function ageFits({ min, max }, person) {
  let best = 'no';
  const rank = { no: 0, unknown: 1, edge: 2, yes: 3 };
  for (const member of membersOf(person)) {
    let state;
    if (!member.ages) state = member.self ? 'unknown' : max <= member.range.max ? 'unknown' : 'no';
    else if (member.ages.max >= min && member.ages.min <= max) state = member.ages.min >= min && member.ages.max <= max ? 'yes' : 'edge';
    // 연 나이로 세는 사업이 있어 한 살 차이는 빼지 않는다. 자녀는 나이 폭이 좁아 본인에게만 쓴다.
    else if (member.self && (member.ages.max + 1 === min || member.ages.min - 1 === max)) state = 'edge';
    else state = 'no';
    if (rank[state] > rank[best]) best = state;
  }
  return best;
}

const ageText = (range) => (range ? describeRange(range) : '태어난 해로 정해져 있음');
const describeRange = ({ min, max }) => (max === Infinity || max >= NO_LIMIT_AGE ? `만 ${min}세 이상` : min <= 0 ? `만 ${max}세 이하` : `만 ${min}~${max}세`);

// ---- 소득

// "기준중위소득 120% 초과 180% 이하" 같은 글을 [아래, 위]로 읽는다.
export function incomeLimitsIn(text) {
  const source = String(text ?? '').replace(/\s+/g, ' ');
  const limits = [];
  for (const match of source.matchAll(/중위\s*소득\s*(?:의|이|기준)?\s*(?:\(?\s*)?(\d{2,3})\s*(?:%|퍼센트|프로)\s*(초과|이상|이하|미만|이내|범위)?\s*(?:인\s*\S{0,6}\s*)?(?:[~,]|에서)?\s*(?:기준\s*)?(?:중위\s*소득\s*)?(?:(\d{2,3})\s*(?:%|퍼센트|프로)\s*(이하|미만|이내)?)?/g)) {
    const before = source.slice(Math.max(0, match.index - 14), match.index);
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 16);
    if (/우선|제외/.test(before + after)) continue;
    const first = Number(match[1]);
    const second = match[3] ? Number(match[3]) : null;
    // "180% 이하(만 35~45세)"처럼 나이마다 기준이 다르면 그 나이를 함께 돌려준다.
    const ages = agesIn(/^\s*\(([^)]*세[^)]*)\)/.exec(source.slice(match.index + match[0].length))?.[1] ?? '');
    if (second !== null && second > first) limits.push([first, second, ages]);
    else if (/초과|이상/.test(match[2] ?? '')) limits.push([first, Infinity, ages]);
    else limits.push([0, first, ages]);
  }
  return limits;
}

// ---- 판정

/**
 * 지원금 하나를 사람과 견준다.
 * service는 보조금24 목록의 한 줄, conditions는 조건표의 한 줄(없으면 null), person은 buildPerson의 결과다.
 */
export function judgeByRules(service, conditions, person, { elsewhere = null } = {}) {
  const fails = []; // {text, key, assumed, soft}  soft면 글에 맞는 대상이 있을 때 확인 필요로 낮춘다
  const unknown = new Set();
  const checks = [];
  const good = [];
  const title = (service.서비스명 ?? '').replace(/[･‧•∙]/g, '·');
  const target = service.지원대상 ?? '';
  const clauses = splitClauses(target).slice(0, 40);
  const criteria = splitClauses(service.선정기준).slice(0, 40);
  const positive = clauses.map(trimAside).filter((clause) => clause.length >= 2 && !NEGATIVE.test(clause) && !PREFERENCE.test(clause) && !NOT_TARGET.test(clause));
  const read = positive.map((clause) => readClause(clause, person));
  const matched = read.filter((clause) => clause.state === 'yes' && clause.narrow);

  // 여러 대상이 나란히 적혀 있고 그중 하나가 분명히 맞으면, 조건표의 소득 구간은 다른 대상의 것일 수 있다.
  const namedPlainly = matched.some((clause) => clause.group && !BROAD.has(clause.group.key) && clause.alternatives >= 2);

  if (elsewhere) fails.push({ key: 'region', text: `${elsewhere} 주민을 위한 사업` });

  // 1. 받고 싶지 않은 종류
  const disliked = matchExclude(service, person.exclude);
  if (disliked) return done('fail', [`받고 싶지 않은 종류(${disliked})`], [], { by: 'user' });

  // 2. 조건표: 나이와 학생·직업 같은 개인 특성
  if (conditions) {
    const min = Number(conditions.JA0110) || 0;
    const rawMax = Number(conditions.JA0111) || 0;
    const max = rawMax <= 0 || rawMax >= NO_LIMIT_AGE ? Infinity : rawMax;
    const fit = ageFits({ min, max }, person);
    if (fit === 'no') fails.push({ from: 'table', key: 'age', text: `나이 조건이 ${ageText({ min, max })}`, soft: true, far: ageFits({ min: min - 3, max: max + 3 }, person) === 'no' });
    else if (fit === 'edge') checks.push(`나이가 경계에 있음(${ageText({ min, max })})`);
    else if (fit === 'unknown') unknown.add(person.ages ? ANSWER.childYears : '태어난 해');
    else if (isNarrow({ min, max })) good.push(ageText({ min, max }));

    readCodes(PERSON_CODES, 'JA0322', '대상이');
    readCodes(HOME_CODES, 'JA0410', '가구 조건이');

    const householdTopic = service.서비스분야 === '임신·출산' || ['pregnant', 'fertility', 'parent'].some((key) => GROUP_BY_KEY.get(key).pattern.test(title));
    const men = on(conditions, 'JA0101');
    const women = on(conditions, 'JA0102');
    if (men !== women) {
      const wanted = men ? 'M' : 'F';
      const label = men ? '남성' : '여성';
      if (person.gender === null) unknown.add(ANSWER.gender);
      else if (person.gender !== wanted) {
        // 출산처럼 배우자가 받아도 집에 들어오는 지원은 기혼이면 빼지 않는다.
        if (person.marital === 'married' && householdTopic) checks.push(`${label}이 받는 지원이라 배우자가 해당하는지`);
        else fails.push({ key: 'gender', text: `${label}만 받을 수 있음` });
      }
    }
  }

  function readCodes(codes, anyone, label) {
    const wanted = codes.filter((code) => on(conditions, code));
    if (!wanted.length || wanted.length === codes.length || on(conditions, anyone)) return;
    const childSchools = new Set(person.children.map((child) => child.school).filter(Boolean));
    const states = wanted.map((code) => (childSchools.has(code) ? true : person.traits[code]));
    if (states.includes(true)) {
      good.push(TRAIT_LABEL[wanted[states.indexOf(true)]]);
      return;
    }
    const kidUnknown = wanted.some((code) => ['JA0317', 'JA0318', 'JA0319'].includes(code)) && !person.childCount && (person.hasKids === true || person.hasKids === null);
    if (kidUnknown) unknown.add(person.hasKids === true ? ANSWER.childYears : ANSWER.children);
    const open = wanted.filter((code, i) => states[i] === null);
    for (const code of open) unknown.add(questionFor(code));
    if (open.length || kidUnknown) return;
    const names = wanted.slice(0, 3).map((code) => TRAIT_LABEL[code]).join(', ');
    fails.push({ from: 'table', key: wanted[0], text: `${label} ${names}${wanted.length > 3 ? ' 등' : ''}`, codes: wanted, soft: true, assumed: wanted.filter((code, i) => states[i] === 'assumed-no') });
  }

  // 3. 소득
  const brackets = conditions ? INCOME_CODES.filter(([code]) => on(conditions, code)) : [];
  // 누구나 쓰는 사업에서 요금을 깎아 주는 사람만 소득을 보는 때가 있다. 그 소득은 사업 전체의 조건이 아니다.
  const discount = (clause) => /면제|감면|할인|무료/.test(clause) && !/면제|감면|할인/.test(title) && read.some(({ text }) => text !== clause && UNIVERSAL.test(text));
  const limits = [...clauses, ...criteria].filter((clause) => !/제외/.test(clause) && !discount(clause)).flatMap((clause) => incomeLimitsIn(clause))
    .filter(([, , ages]) => !ages.length || ages.some((range) => ageFits(range, person) !== 'no'));
  const limited = brackets.length > 0 && brackets.length < INCOME_CODES.length;
  if (person.percent === null) {
    if (limited || limits.length) unknown.add(ANSWER.income);
  } else {
    const near = (value) => Math.max(3, value * 0.05);
    const inside = limits.some(([low, high]) => person.percent > low && person.percent <= high);
    const close = limits.some(([low, high]) => person.percent > low - near(low) && person.percent <= high + near(high === Infinity ? 0 : high));
    if (limits.length && !inside) {
      const text = limits.map(([low, high]) => (high === Infinity ? `${low}% 초과` : low ? `${low}~${high}%` : `${high}% 이하`)).slice(0, 2).join(', ');
      if (close) checks.push(`소득이 경계에 있음(기준 중위소득 ${text})`);
      else fails.push({ from: 'limit', key: 'income', text: `소득 조건이 기준 중위소득 ${text}`, soft: true });
    } else if (limits.length) good.push('소득 기준');
    if (limited) {
      const fits = brackets.some(([, low, high]) => person.percent > low && person.percent <= high);
      const almost = brackets.some(([, low, high]) => person.percent > low - 5 && person.percent <= high + 5);
      const top = brackets.at(-1)[2];
      if (!fits && almost) checks.push('소득이 조건표의 경계에 있음');
      // 조건표의 구간과 글의 백분율이 다르면 글이 더 정확하다.
      else if (!fits && !inside && !namedPlainly) fails.push({ key: 'income', text: top === Infinity ? '소득이 더 많은 가구가 대상' : `소득 조건이 기준 중위소득 ${top}% 이하`, soft: true });
    }
    // 소득이 적어도 수급자로 정해졌는지는 다른 문제다.
    if (person.percent <= 60 && person.welfare === null && GROUP_BY_KEY.get('welfare').pattern.test(title + positive.join(' '))) {
      const otherWay = read.some((clause) => clause.state === 'yes' && clause.narrow);
      if (!otherWay) unknown.add(ANSWER.welfare);
    }
  }

  // 4. 제목이 가리키는 사람. 제목은 사업이 누구를 위한 것인지 가장 짧게 말한다.
  const insideLimit = person.percent !== null && limits.some(([low, high]) => person.percent > low && person.percent <= high);
  let heading = readTitle(title, person);
  // 제목의 "저소득"이 어디까지인지는 글의 백분율이 정한다.
  if (heading?.group?.key === 'lowIncome' && insideLimit) heading = null;
  if (heading?.state === 'no' || heading?.state === 'assumed') {
    fails.push({ from: 'title', key: heading.group?.key ?? 'title', text: heading.group ? `${josa(heading.group.label, '을', '를')} 위한 사업` : `나이 조건이 ${ageText(heading.age)}`, soft: true, assumed: heading.state === 'assumed' && heading.group?.code ? [heading.group.code] : [] });
  } else if (heading?.state === 'unknown') addUnknown(heading.group);

  // 5. 대상 글. 사람을 가리키는 줄이 모두 다른 사람이면 뺀다.
  const speaking = read.filter((clause) => clause.state !== 'none');
  const lacking = speaking.filter((clause) => clause.state === 'no' || clause.state === 'assumed');
  const fitting = speaking.filter((clause) => clause.state === 'yes');
  const open = speaking.filter((clause) => clause.state === 'unknown');
  const anyone = read.some((clause) => clause.state === 'none' && /누구(?:나|든)|모든\s(?:시민|주민|국민|사람)|^(?:일반\s*|대한민국\s*)?(?:국민|소비자|시민|주민)(?:\s*(?:대상|등))?$|전\s*국민|전\s*[시군도구]민|(?:시|군|구|도|주|국|읍|면)민(?!\s*(?:기초|건강|연금))|세대주|관내\s*(?:거주|주소)|주민등록/.test(clause.text));
  // "국민 모두 가능"처럼 대놓고 열어 둔 글은 조건표의 특성보다 앞선다.
  const wideOpen = /누구(?:나|든)|전\s*국민(?!\s*건강)|국민\s*모두|모든\s*(?:국민|시민|도민|주민|사람|인원)|일반인(?!\s*은)|각\s*지역\s*주민|주민이면|주민\s*모두/.test(positive.join('\n'));
  // "지역 주민"은 어느 동네인지 몰라 해당이라고는 못 하지만, 빼지 않을 근거는 된다.
  const neighbors = wideOpen || /지역\s*주민/.test(positive.join('\n'));
  // 다른 대상 옆에 "일반 국민", "관심 있는 보호자"처럼 이 사람이 들 수 있는 말이 함께 적혀 있으면, 제목과 조건표가 다른 대상을 가리켜도 빼지 않는다.
  const said = positive.join('\n');
  const welcome = /(?:전|일반|모든)\s*국민(?!\s*(?:기초|건강|연금))|국민\s*모두|(?:(?<!지)원하는|희망하는|관심\s*(?:이\s*)?있는)\s*(?:국민|시민|도민|개인)|지역\s*사회\s*주민|동일\s*연령의\s*성인|청소년\s*(?:및|,|·)\s*성인/.test(said)
    || (person.traits.JA0327 === true && /재취업한/.test(said))
    || (person.hasKids !== false && /관심\s*(?:이\s*)?있는\s*(?:보호자|학부모|부모)/.test(said))
    || (person.marital !== 'single' && /맞벌이/.test(said) && /[,·]/.test(said) && !/개월/.test(said))
    || /방송통신(?:중|고등)학교/.test(title)
    // 근로장려금은 자녀가 없어도, 지금 일을 쉬고 있어도 지난해 소득으로 받을 수 있다.
    || /근로\s*[·ㆍ]\s*자녀\s*장려금/.test(title);
  // 조건표와 제목은 아무 말이 없는데 글에만 낱말이 있으면, 글 전체가 다른 사람 이야기일 때만 뺀다.
  const silent = read.filter((clause) => (clause.state === 'none' && clause.text.length >= 10) || clause.mixed);
  const onlyOthers = !silent.length && !/일반|성인|개인(?!회생|파산)|고객|관심\s*있|희망하는/.test(lacking.map((clause) => clause.text).join(' '));
  // 조건표에는 "대학생"만 켜 두고 글에서는 졸업한 사람도 받는 사업이 있다.
  const graduates = /졸업\s*(?:자|생|한|후|예정)|학사\s*학위|동등한?\s*(?:이상의?\s*)?(?:학력|자격)/.test(positive.join('\n'));
  const gradsToo = graduates && person.traits.JA0320 === false && ageFits({ min: 19, max: 45 }, person) !== 'no' && lacking.every((clause) => clause.group?.key === 'college');
  if (lacking.length && !fitting.length && !open.length && !anyone && !neighbors && !welcome && !gradsToo && (fails.length || onlyOthers)) {
    const first = lacking[0];
    fails.push({
      from: 'text', key: first.group?.key ?? 'age',
      text: first.group ? `대상이 ${first.group.label}` : `나이 조건이 ${ageText(first.age)}`,
      soft: true, assumed: first.state === 'assumed' && first.group?.code ? [first.group.code] : [],
    });
  } else if (lacking.length && !matched.length && !anyone && !wideOpen) checks.push('대상이 여럿이라 어디에 드는지');
  if (!matched.length) for (const clause of open) addUnknown(clause.group);
  for (const clause of matched.slice(0, 1)) good.push(clause.group ? clause.group.label : ageText(clause.age));
  // 생일을 몰라 만 24세인지 25세인지 모르는 사람에게 "만 24세 이하"는 맞는 조건이 아니라 확인할 조건이다.
  const edges = matched.map((clause) => {
    const ranges = agesIn(clause.part ?? clause.text);
    return ranges.length && !ranges.some((range) => ageFits(range, person) === 'yes') ? ranges.find((range) => ageFits(range, person) !== 'no') : null;
  });
  if (edges.length && edges.every(Boolean) && !wideOpen) checks.push(`나이가 경계에 있음(${ageText(edges[0])})`);

  // 6. 청년 사업인데 조건표의 나이가 열려 있는 것, 농어업 분야인데 특성이 전부 켜진 것
  if (service.서비스분야 === '농림축산어업' && ['JA0313', 'JA0314', 'JA0315', 'JA0316'].every((code) => person.traits[code] !== true)
    && !anyone && !fitting.length && !open.length && /농|어업|수산|축산|임업|산림|양식|가축/.test(title + target)
    && !/[시도구주]민|누구나|소비자|텃밭|도시\s*농업|체험|반려|학생|어린이|임산부|가정|가구|희망하는\s*(?:자|분|사람|국민)/.test(title + target)) {
    fails.push({ from: 'field', key: 'farming', text: '농림어업을 하는 사람을 위한 사업', soft: true, assumed: ['JA0313'] });
  }

  // 글에 이 사람에게 맞는 대상이 따로 있으면, 조건표나 제목만으로 빼지 않는다.
  // 나이만 맞는 줄은, 다른 대상과 나란히 적힌 것일 때만 근거가 된다("장애인 / 65세 이상").
  // "18세 미만의 등록한 장애인"처럼 조건표가 찾는 대상이 같은 줄에 함께 걸려 있으면 근거가 되지 못한다.
  const tied = (clause) => clause.alternatives < 2 && fails.some((fail) => fail.from === 'table' && GROUPS.some((group) => group.code === fail.key && group.pattern.test(clause.text)));
  const rescue = matched.filter((clause) => !tied(clause) && (clause.group
    ? !fails.some((fail) => fail.key === clause.group.key)
    : (lacking.length > 0 && !/^(?:연령|나이|대상\s*연령)|신청일|현재|연령\s*기준/.test(clause.text)) || fails.every((fail) => fail.key === 'age')));
  // 무주택은 다른 대상과 나란히 있는 것이 아니라 늘 함께 지켜야 하는 조건이다.
  const owns = fails.some((fail) => fail.from === 'table' && fail.key === 'JA0412') && person.traits.JA0412 === false && /무주택/.test(positive.join('\n'));
  const hard = fails.filter((fail) => !fail.soft || (owns && fail.key === 'JA0412'));
  // 제목과 분야는 조건표보다 약한 근거다. 글에 맞는 대상이나 "누구나"가 있거나 제목이 "○○ 등"이면 빼지 않는다.
  const weak = (fail) => (fail.from === 'title' || fail.from === 'field') && (fitting.length > 0 || anyone || welcome || /(?:자|인|층|족)\s*등/.test(title));
  // 조건표가 찾는 대상과 나란히, 이 사람에게 맞는 대상이 같은 줄에 적혀 있다("장애인, 노인 등").
  const besideOther = (fail) => fitting.some((clause) => clause.alternatives >= 2 && GROUPS.some((group) => group.code === fail.key && group.pattern.test(clause.text)));
  // 누구나 쓸 수 있는데 요금을 깎아 주는 사람만 소득을 보는 사업이 있다. 그때 소득은 사업 전체의 조건이 아니다.
  const contradicted = (fail) => (fail.key === 'income' && read.some((clause) => UNIVERSAL.test(clause.text) && !leftover(clause.text, person).length)) || fail.from === 'table' && (besideOther(fail) || (graduates && fail.key === 'JA0320' && ageFits({ min: 19, max: 45 }, person) !== 'no')
    || ((neighbors || welcome) && (fail.key === 'age' ? !agesIn(target).length : fail.key !== 'income')));
  const soft = fails.filter((fail) => fail.soft && !hard.includes(fail) && !weak(fail) && !contradicted(fail));
  const weakened = fails.filter((fail) => fail.soft && !hard.includes(fail) && !(wideOpen && fail.from === 'title') && (weak(fail) || contradicted(fail)));
  const enoughAgainst = soft.length >= 2 || soft.some((fail) => fail.key === 'income' && limits.length);
  if (hard.length || (soft.length && (!rescue.length || (enoughAgainst && rescue.every((clause) => BROAD.has(clause.group?.key)))))) {
    const all = [...hard, ...soft];
    return done('fail', unique(all.map((fail) => fail.text)).slice(0, 2), [], { ...howSure(all), conflict: all.some((fail) => fail.from === 'table'), from: all.map((fail) => fail.from ?? 'table'), assumed: [...new Set(all.every((fail) => fail.assumed?.length) ? all.flatMap((fail) => fail.assumed) : [])] });
  }
  // 코드가 혼자 빼도 되는 것은 나이, 성별, 지역이 다르거나 조건표와 글이 함께 다른 사람을 가리킬 때뿐이다.
  function howSure(all) {
    const open = wideOpen || welcome || neighbors || anyone;
    // 조건표의 나이는 대강 적은 것이 있어, 글의 나이도 다르거나 세 살 넘게 벗어났을 때만 확실하다고 본다.
    const written = agesIn(`${title}\n${target}`);
    const outOfAge = all.some((fail) => fail.from === 'table' && fail.key === 'age' && (written.length > 0 || fail.far)) && !open && !fitting.length && written.every((range) => ageFits(range, person) === 'no');
    if (outOfAge || all.some((fail) => fail.key === 'region' || fail.key === 'gender')) return { by: 'rule' };
    const keys = all.map((fail) => fail.key);
    if (keys.every((key) => EVENT_KEYS.has(key))) return { by: 'situation', situation: situationOf(title, target, keys) };
    const named = lacking.map((clause) => clause.group?.code).filter(Boolean);
    const headed = heading?.state === 'no' || heading?.state === 'assumed' ? heading.group?.code : null;
    // 다른 대상이나 뜻을 모르는 줄이 섞여 있으면, 그것이 사업 전체의 조건인지 알 수 없다.
    const single = lacking.every((clause) => !(clause.alternatives >= 2));
    const whole = speaking.length > 0 && lacking.length === speaking.length && named.length === lacking.length;
    const same = (fail) => fail.from === 'table' && fail.codes && named.every((code) => fail.codes.includes(code)) && (fail.codes.includes(headed) || (single && !silent.length));
    return { by: !open && whole && all.some(same) ? 'rule' : 'guess' };
  }

  if (weakened.length && !soft.length) checks.push(weakened[0].from === 'table' ? differs(weakened[0]) : weakened[0].key === 'income' ? '소득 기준이 일부에게만 적용되는지' : `제목은 ${weakened[0].text}으로 보임`);
  if (soft.length) checks.unshift(differs(soft[0]));

  // 7. 글에는 있지만 알 수 없는 조건
  // 조건 없이 맞는 줄이 있으면 나란히 적힌 다른 대상의 조건은 이 사람과 상관이 없다.
  const isPlain = (text) => !OPEN_CONDITIONS.some(([, pattern]) => pattern.test(text));
  const alternatives = matched.some((clause) => (clause.part ? isPlain(clause.part) : speaking.length >= 2 && isPlain(clause.text)));
  const relevant = read.filter((clause) => clause.state === 'none' || (!alternatives && (clause.state === 'yes' || clause.state === 'unknown'))).map((clause) => clause.text)
    .concat(criteria.map(trimAside).filter((clause) => clause.length >= 2 && !NEGATIVE.test(clause) && !PREFERENCE.test(clause) && !/^지원\s*대상과\s*동일|고려하여/.test(clause)));
  for (const [label, pattern] of OPEN_CONDITIONS) {
    if (label === '소득 기준' && good.includes('소득 기준')) continue;
    if (pattern.test(`${title}\n${relevant.join('\n')}`)) checks.push(label);
  }
  if (!conditions) checks.push('정부 조건표가 없는 사업');
  // 조건표는 모두 켜져 있고 글에서 이 사람에게 맞는다는 근거를 하나도 찾지 못했으면, 맞다고 하지 않고 글을 보여 준다.
  // 조건표의 나이만 맞은 것도 마찬가지다. "국제심판"처럼 조건표에 없는 처지를 글에만 적는 사업이 있다.
  const onlyAge = good.length > 0 && good.every((text) => /^만 \d/.test(text)) && !agesIn(target).some((range) => isNarrow(range) && ageFits(range, person) === 'yes');
  // 글의 나이가 맞고 그 줄에 다른 조건이 없으면 근거가 있는 것이다.
  const plainAge = read.some(({ text }) => agesIn(text).some((range) => ageFits(range, person) === 'yes') && !leftover(text, person).length);
  if (!checks.length && !unknown.size && (!good.length || onlyAge) && !anyone && !wideOpen && !fitting.length && !plainAge) checks.push(`대상이 맞는지("${shorten(target)}")`);

  // 여기까지 아무것도 걸리지 않았어도, 글을 이 사람으로 다 설명할 수 있을 때만 해당이라고 한다.
  // "가입이나 이용 여부"처럼 종류만 적은 까닭보다 글에서 따온 조건이 분명하므로 그것을 앞에 둔다.
  const kinds = new Set(OPEN_CONDITIONS.map(([label]) => label));
  if (!unknown.size && checks.every((text) => kinds.has(text))) {
    const rest = unexplained(target, service.선정기준, person);
    if (rest) checks.unshift(`${rest.kind}("${rest.text}")`);
  }

  function addUnknown(group) {
    if (!group) return;
    if (group.ask === 'children') unknown.add(person.hasKids === true ? ANSWER.childYears : ANSWER.children);
    else if (group.ask === 'income' && person.percent !== null) checks.push('소득 기준'); // 소득은 적혀 있고 글에 기준이 없다
    else if (group.ask) unknown.add(ANSWER[group.ask]);
    else if (group.key === 'marriage') unknown.add(person.marital === 'married' ? ANSWER.newlywed : ANSWER.marital);
    else if (group.code) unknown.add(questionFor(group.code));
    else if (['infant', 'child', 'teen', 'school'].includes(group.key)) unknown.add(person.hasKids === true ? ANSWER.childYears : ANSWER.children);
    else checks.push(`${group.label}인지`);
  }

  if (unknown.size || checks.length) {
    const reasons = [...[...unknown].map(needed), ...unique(checks).map((text) => `확인할 것: ${text}`)];
    // 조건표가 다른 대상을 가리키면, 글만 읽는 AI가 해당이라고 해도 그대로 믿지 않는다(judge.js).
    return done('maybe', reasons.slice(0, 3), [...unknown], { conflict: [...weakened, ...soft].some((fail) => fail.from === 'table') });
  }
  return done('pass', [good.length ? `맞는 조건: ${unique(good).filter((text, i, all) => !all.some((other, j) => j !== i && other.includes(text))).slice(0, 3).join(', ')}` : '누구나 신청할 수 있는 사업'], []);

  function done(status, reasons, list, extra = {}) {
    return { status, reasons, unknown: list, assumed: [], by: 'rule', good: unique(good), checks: unique(checks), ...extra };
  }
}

// "무주택을 알아야 함"은 무엇을 묻는지 알기 어렵다. 그런지 아닌지를 묻는 것에는 "여부"를 붙인다.
const PLAIN_KEYS = new Set([ANSWER.income, ANSWER.childYears, ANSWER.gender, ANSWER.job, '태어난 해']);
const needed = (key) => (key === ANSWER.children ? '자녀가 있는지 알아야 함' : PLAIN_KEYS.has(key) ? `${josa(key, '을', '를')} 알아야 함` : `${key} 여부를 알아야 함`);
const differs = (fail) => `글과 정부 조건표가 다름(조건표: ${fail.text})`;
const shorten = (text, max = 40) => {
  const line = text.replace(/\s+/g, ' ').replace(/^[\s○●□■\-ㅇ]+/, '').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const unique = (list) => [...new Set(list)];
const josa = (word, withFinal, without) => `${word}${hasFinal(word) ? withFinal : without}`;
const hasFinal = (word) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0;
};

function questionFor(code) {
  if (code === 'JA0326' || code === 'JA0327' || code === 'JA0320') return ANSWER.job;
  return TRAIT_LABEL[code];
}

// 제목 속 낱말 하나하나를 본다. 하나라도 맞으면 그 사람을 위한 사업으로 본다.
function readTitle(title, person) {
  const text = title.replace(/\([^)]*(?:구|시|군|도)\)/g, ' ');
  const whole = readClause(text, person);
  if (whole.state === 'none') return null;
  return whole;
}

const LOAN = /융자|대출(?!\s*(?:이자|금리|보증료))/;
export function matchExclude(service, exclude = []) {
  const kinds = String(service.지원유형 ?? '').split('||');
  for (const word of exclude) {
    const clean = word.trim();
    if (!clean) continue;
    if (/대출|융자/.test(clean)) {
      if (kinds.every((kind) => kind.includes('융자')) && !/이자|보증료/.test(service.서비스명)) return clean;
      if (LOAN.test(service.서비스명) && !kinds.some((kind) => /^현금$/.test(kind))) return clean;
    } else if (kinds.every((kind) => kind.includes(clean)) || service.서비스명.includes(clean)) return clean;
  }
  return null;
}
