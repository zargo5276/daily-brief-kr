// 조건 파일(profile.json)과 질문의 답을 판정에 쓰는 모양으로 바꾼다.
//
// 값마다 셋을 구별한다.
//   true / false  직접 적었거나 답한 것
//   'assumed-no'  적지 않았지만 드문 처지라 아닌 것으로 보는 것 (농업인, 장애인 등)
//   null          모르는 것. 이것 때문에 지원금을 빼지 않고 "확인 필요"로 둔다
//
// 'assumed-no'는 고르는 칸을 한 번이라도 채운 사람에게만 쓴다. 아무것도 고르지 않은 사람은 장애인이 아닌 것인지
// 아직 적지 않은 것인지 알 수 없다.
import { agesOf, normalizeSido } from '../core/profile.js';

// 질문과 조건 파일의 answers가 함께 쓰는 이름. 사람이 파일을 열어 고칠 수 있게 한국어로 둔다.
export const ANSWER = Object.freeze({
  income: '소득 구간',
  welfare: '기초생활수급',
  childYears: '자녀 태어난 해',
  children: '자녀',
  marital: '혼인',
  gender: '성별',
  houseless: '무주택',
  alone: '1인 가구',
  moved: '최근 전입',
  threeGen: '3대 이상 함께 삶',
  newlywed: '신혼부부',
  business: '사업자',
  job: '하는 일',
});

const PERSON_CODES = {
  'JA0301': '예비부부·난임', 'JA0302': '임산부', 'JA0303': '출산·입양', 'JA0313': '농업인', 'JA0314': '어업인', 'JA0315': '축산업인',
  'JA0316': '임업인', 'JA0317': '초등학생', 'JA0318': '중학생', 'JA0319': '고등학생', 'JA0320': '대학생·대학원생', 'JA0326': '근로자·직장인',
  'JA0327': '구직자·미취업', 'JA0328': '장애인', 'JA0329': '국가보훈대상자', 'JA0330': '질병·질환이 있음',
};
const HOME_CODES = {
  'JA0401': '다문화 가족', 'JA0402': '북한이탈주민', 'JA0403': '한부모·조손 가정', 'JA0404': '1인 가구', 'JA0411': '다자녀 가구',
  'JA0412': '무주택', 'JA0413': '최근 전입', 'JA0414': '3대 이상 함께 삶',
};
export const TRAIT_LABEL = Object.freeze({ ...PERSON_CODES, ...HOME_CODES });
const JOBS = ['JA0326', 'JA0327', 'JA0320', 'JA0319', 'JA0318', 'JA0317', 'JA0313', 'JA0314', 'JA0315', 'JA0316'];

// 소득 구간 질문의 답 → 구간의 대표 백분율
const INCOME_BANDS = { '50% 이하': 40, '51~75%': 63, '76~100%': 88, '101~200%': 150, '200% 초과': 250 };

const yesNo = (value) => (value === true || value === '예' ? true : value === false || value === '아니오' ? false : null);

export function medianFor(table, year, size) {
  const years = table?.years ?? {};
  const known = Object.keys(years).filter((key) => /^\d{4}$/.test(key)).sort();
  const used = years[year] ? String(year) : known.at(-1);
  if (!used || !size) return null;
  const row = years[used];
  const amount = size <= row.length ? row[size - 1] : row.at(-1) + (row.at(-1) - row.at(-2)) * (size - row.length);
  return { amount, year: Number(used), stale: Number(used) < year, estimated: size > row.length };
}

export function incomePercent(profile, table, year) {
  const { income, size, home } = profile.finder;
  const people = size ?? (home.includes('1인 가구') ? 1 : null);
  if (income === null || income === undefined) return INCOME_BANDS[profile.answers?.[ANSWER.income]] ?? null;
  const median = medianFor(table, year, people);
  return median ? Math.round((income * 10_000 * 1000) / median.amount) / 10 : null;
}

// 아이의 나이로 학교를 짐작한다. 한국 학교는 태어난 해로 학년이 정해진다.
function schoolOf(yearAge) {
  if (yearAge >= 7 && yearAge <= 12) return 'JA0317';
  if (yearAge >= 13 && yearAge <= 15) return 'JA0318';
  if (yearAge >= 16 && yearAge <= 18) return 'JA0319';
  return null;
}

function readChildren(profile, today) {
  const written = profile.answers?.[ANSWER.childYears];
  const years = String(written ?? '').match(/(?:19|20)\d{2}/g)?.map(Number).filter((year) => year <= today.year + 1) ?? [];
  return years.map((year) => {
    const age = today.year - year;
    return { birthYear: year, ages: { min: Math.max(0, age - 1), max: Math.max(0, age) }, yearAge: age, school: schoolOf(age) };
  });
}

// 사는 곳을 부르는 이름. "경상북도"는 글에 "경북"으로, "경산시"는 "경산"으로도 적힌다.
function placesOf({ finder, regions = [] }) {
  const names = new Set();
  for (const raw of [finder.sido, finder.sgg, ...regions]) {
    const name = String(raw ?? '').trim();
    if (!name || name === '전국') continue;
    const sido = normalizeSido(name);
    if (sido) {
      names.add(sido);
      names.add(/^(?:충청|전라|경상)[남북]도$/.test(sido) ? `${sido[0]}${sido[2]}` : sido.slice(0, 2));
      if (/^(?:강원|전북|제주)/.test(sido)) names.add(`${sido.slice(0, 2)}도`);
    }
    for (const part of name.split(/\s+/)) {
      names.add(part);
      if (/^[가-힣]{3,}[시군구]$/.test(part)) names.add(part.slice(0, -1));
    }
  }
  return [...names].sort((a, b) => b.length - a.length);
}

export function buildPerson(profile, { today, medianIncome }) {
  const { finder } = profile;
  const answers = profile.answers ?? {};
  const ages = agesOf(profile, today);
  const words = profile.status.join(' ');
  const written = new Set([...finder.person, ...finder.home]);
  const answered = (label) => yesNo(answers[label]);
  const has = (code) => (written.has(TRAIT_LABEL[code]) ? true : answered(TRAIT_LABEL[code]));

  const marital = finder.marry === 2 || answers[ANSWER.marital] === '기혼' ? 'married'
    : finder.marry === 1 || answers[ANSWER.marital] === '미혼' ? 'single'
      : answers[ANSWER.marital] === '이혼·사별' ? 'past' : null;

  const children = readChildren(profile, today);
  // 아이가 다 자랐으면(만 24세를 넘으면) 아이를 키우는 집의 지원과는 상관이 없다.
  const young = children.filter((child) => child.ages.min <= 24);
  let hasKids = children.length ? young.length > 0
    : finder.kids === 2 || answers[ANSWER.children] === '있음' ? true
      : finder.kids === 1 || answers[ANSWER.children] === '없음' ? false : null;
  if (hasKids === null && (marital === 'single' || (ages && (ages.max < 19 || ages.min >= 65)))) hasKids = 'assumed-no';

  const traits = {};
  for (const code of Object.keys(TRAIT_LABEL)) traits[code] = has(code);

  // 하는 일을 하나라도 적었으면 적지 않은 일은 아닌 것으로 본다. 아무것도 안 적었으면 모른다.
  const fromWords = { JA0327: /구직|미취업|취준|취업\s*준비|실업/, JA0326: /직장인|근로자|재직|회사원/, JA0320: /대학생|대학원생/, JA0319: /고등학생/ };
  for (const [code, pattern] of Object.entries(fromWords)) if (traits[code] === null && pattern.test(words)) traits[code] = true;
  const job = answers[ANSWER.job];
  if (job === '구직 중') traits.JA0327 = true;
  if (job === '직장인') traits.JA0326 = true;
  if (job === '대학생') traits.JA0320 = true;
  const jobKnown = Boolean(job) || JOBS.some((code) => traits[code] === true) || (ages && ages.min >= 70);
  for (const code of ['JA0326', 'JA0327', 'JA0320']) if (traits[code] === null && jobKnown) traits[code] = false;
  if (ages && ages.min > 19) for (const code of ['JA0317', 'JA0318', 'JA0319']) traits[code] ??= false;
  if (ages && ages.max < 19) {
    const own = schoolOf(ages.max);
    for (const code of ['JA0317', 'JA0318', 'JA0319']) traits[code] ??= code === own;
  }

  // 개인 특성과 가구 특성은 다른 칸과 한 화면에서 고른다. 그 화면을 채웠으면 고르지 않은 특성은 아닌 것이다.
  const filled = written.size > 0 || finder.size !== null || finder.marry > 0 || finder.kids > 0;

  const size = finder.size ?? (written.has('1인 가구') ? 1 : null);
  if (traits.JA0404 === null && size !== null) traits.JA0404 = size === 1;
  if (traits.JA0411 === null) {
    if (young.length || hasKids === false || hasKids === 'assumed-no' || children.length) traits.JA0411 = young.filter((child) => child.ages.min <= 18).length >= 2;
    else if (size !== null && size <= 2) traits.JA0411 = false;
  }
  if (traits.JA0414 === null && (size !== null && size <= (marital === 'married' ? 2 : 1) + (children.length || (hasKids === true ? 1 : 0)))) traits.JA0414 = false;
  if (traits.JA0403 === null && (marital === 'married' || hasKids === false || hasKids === 'assumed-no')) traits.JA0403 = false;
  if (traits.JA0403 === null && hasKids === true && marital) traits.JA0403 = true;
  if (traits.JA0303 === null && children.some((child) => child.yearAge <= 1)) traits.JA0303 = true;
  if (traits.JA0302 === null && profile.gender === '남성' && marital !== 'married') traits.JA0302 = false;

  for (const code of ['JA0302', 'JA0303', 'JA0313', 'JA0314', 'JA0315', 'JA0316', 'JA0328', 'JA0329', 'JA0330', 'JA0401', 'JA0402', 'JA0414', 'JA0317', 'JA0318', 'JA0319']) {
    if (filled) traits[code] ??= 'assumed-no';
  }
  if (filled && traits.JA0301 === null) traits.JA0301 = marital === 'married' && hasKids !== true && !(ages && ages.min >= 50) ? null : 'assumed-no';

  const percent = incomePercent(profile, medianIncome, today.year);
  const welfareAnswer = answers[ANSWER.welfare];
  const welfare = { '생계·의료급여': 'basic', '주거·교육급여': 'partial', 차상위: 'near', 아님: 'none' }[welfareAnswer]
    // 메모에 "수급자 아님"이라고 적은 사람에게 다시 묻지 않는다.
    ?? (/(?:수급자?|차상위)[^.,/\n]{0,12}(?:아님|아니|아닌|없음)/.test(`${words}\n${profile.notes ?? ''}`) ? 'none' : /기초생활|수급자/.test(words) ? 'basic' : /차상위/.test(words) ? 'near' : percent !== null && percent > 60 ? 'none' : null);

  return {
    birthYear: profile.birthYear, ages,
    gender: profile.gender === '남성' ? 'M' : profile.gender === '여성' ? 'F' : { 남성: 'M', 여성: 'F' }[answers[ANSWER.gender]] ?? null,
    marital, hasKids, children: young, childCount: young.length || null, traits, size,
    percent, welfare,
    newlywed: marital !== 'married' && marital !== null ? false : answered(ANSWER.newlywed),
    business: answered(ANSWER.business) ?? (/자영업|소상공인|사업자|예비\s*창업|창업/.test(words) ? true : 'assumed-no'),
    places: placesOf(profile),
    exclude: profile.exclude, words: [...profile.status, ...profile.interests],
  };
}
