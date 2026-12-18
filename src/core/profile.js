// 조건 파일(profile.json)을 읽고 확인한다.
// 틀린 값은 그 항목만 비우고 알린다. 한 줄을 잘못 적었다고 전체가 멈추지 않게 한다.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_DIR, ROOT, getPaths } from './paths.js';
import { readText, renameWithRetry, writeTextAtomic } from './files.js';
import { now } from './time.js';

export const SIDO_NAMES = Object.freeze([
  '강원특별자치도', '경기도', '경상남도', '경상북도', '대구광역시', '대전광역시', '부산광역시', '서울특별시',
  '세종특별자치시', '울산광역시', '인천광역시', '전남광주통합특별시', '전북특별자치도', '제주특별자치도', '충청남도', '충청북도',
]);

// 줄여 쓴 이름과 바뀌기 전의 이름. 자료에는 지금 이름만 나온다.
const SIDO_ALIASES = {
  강원: '강원특별자치도', 강원도: '강원특별자치도', 경기: '경기도', 경남: '경상남도', 경북: '경상북도',
  대구: '대구광역시', 대구시: '대구광역시', 대전: '대전광역시', 대전시: '대전광역시', 부산: '부산광역시', 부산시: '부산광역시',
  서울: '서울특별시', 서울시: '서울특별시', 세종: '세종특별자치시', 세종시: '세종특별자치시',
  울산: '울산광역시', 울산시: '울산광역시', 인천: '인천광역시', 인천시: '인천광역시',
  광주: '전남광주통합특별시', 광주광역시: '전남광주통합특별시', 전남: '전남광주통합특별시', 전라남도: '전남광주통합특별시',
  전북: '전북특별자치도', 전라북도: '전북특별자치도', 제주: '제주특별자치도', 제주도: '제주특별자치도',
  충남: '충청남도', 충북: '충청북도',
};

// code는 보조금24 조건표의 항목 번호다.
export const PERSON_TRAITS = Object.freeze([
  { name: '구직자·미취업', code: 'JA0327' }, { name: '근로자·직장인', code: 'JA0326' },
  { name: '대학생·대학원생', code: 'JA0320' }, { name: '고등학생', code: 'JA0319' },
  { name: '중학생', code: 'JA0318' }, { name: '초등학생', code: 'JA0317' },
  { name: '장애인', code: 'JA0328' }, { name: '질병·질환이 있음', code: 'JA0330' },
  { name: '국가보훈대상자', code: 'JA0329' }, { name: '예비부부·난임', code: 'JA0301' },
  { name: '임산부', code: 'JA0302' }, { name: '출산·입양', code: 'JA0303' },
  { name: '농업인', code: 'JA0313' }, { name: '어업인', code: 'JA0314' },
  { name: '축산업인', code: 'JA0315' }, { name: '임업인', code: 'JA0316' },
]);
export const HOME_TRAITS = Object.freeze([
  { name: '1인 가구', code: 'JA0404' }, { name: '무주택', code: 'JA0412' },
  { name: '다자녀 가구', code: 'JA0411' }, { name: '한부모·조손 가정', code: 'JA0403' },
  { name: '다문화 가족', code: 'JA0401' }, { name: '북한이탈주민', code: 'JA0402' },
  { name: '최근 전입', code: 'JA0413' }, { name: '3대 이상 함께 삶', code: 'JA0414' },
]);

export const MARRY = Object.freeze({ any: 0, single: 1, married: 2 });
export const KIDS = Object.freeze({ any: 0, none: 1, yes: 2 });

// 화면의 입력 칸, 값 확인, 견본의 설명이 함께 쓰는 항목 목록.
// path의 점은 안쪽 묶음을 뜻한다(finder.sido는 profile.finder.sido).
export const PROFILE_FIELDS = Object.freeze([
  { path: 'birthYear', type: 'year', label: '태어난 해', help: '네 자리 숫자. 나이 조건을 볼 때 씁니다.', whenEmpty: '나이로 거르지 않습니다.' },
  { path: 'birthMonth', type: 'month', label: '태어난 달', help: '1~12. 적으면 만 나이를 더 정확히 셉니다.', whenEmpty: '올해 생일 전후의 두 나이를 모두 봅니다.' },
  { path: 'gender', type: 'choice', label: '성별', options: [{ value: '남성', label: '남성' }, { value: '여성', label: '여성' }], help: '성별이 정해진 지원금을 가릴 때만 씁니다.', whenEmpty: '성별 조건이 있는 지원금은 확인 필요로 보입니다.' },
  { path: 'finder.sido', type: 'choice', label: '사는 시·도', options: SIDO_NAMES.map((name) => ({ value: name, label: name })), help: '정식 이름으로 적습니다. 서울, 경북처럼 줄여 적거나 옛 이름을 적어도 바꿔 읽습니다.', whenEmpty: '지역 지원금을 찾지 않습니다.' },
  { path: 'finder.sgg', type: 'text', label: '사는 시·군·구', help: '경산시, 수원시, 강남구처럼 적습니다. 수원시 영통구라면 수원시만 적습니다.', whenEmpty: '시·도 전체 지원금만 봅니다.' },
  { path: 'regions', type: 'list', label: '지원금을 볼 지역', help: '전국, 시·도, 시·군·구. 전국을 빼면 중앙 부처의 지원금이 빠집니다.', whenEmpty: '전국과 위에 적은 사는 곳을 봅니다.' },
  { path: 'status', type: 'list', label: '내 상황', help: '청년, 구직자처럼 지원금 글에서 찾을 낱말.', whenEmpty: '관심 분야만 봅니다.' },
  { path: 'interests', type: 'list', label: '관심 분야', help: '주거, 취업, 교육 같은 낱말.', whenEmpty: '내 상황만 봅니다.' },
  { path: 'exclude', type: 'list', label: '받고 싶지 않은 종류', help: '대출처럼 빼고 싶은 낱말.', whenEmpty: '아무것도 빼지 않습니다.' },
  { path: 'notes', type: 'text', label: '그 밖의 사정', help: 'AI가 판정할 때 함께 읽는 한두 문장. 이름, 연락처, 소득 금액은 적지 않습니다.', whenEmpty: '적은 조건만으로 판정합니다.' },
  { path: 'finder.marry', type: 'number-choice', label: '혼인', options: [{ value: 0, label: '상관없음' }, { value: 1, label: '미혼' }, { value: 2, label: '기혼' }], help: '0 상관없음, 1 미혼, 2 기혼.', whenEmpty: '혼인 조건은 확인 필요로 보입니다.' },
  { path: 'finder.kids', type: 'number-choice', label: '자녀', options: [{ value: 0, label: '상관없음' }, { value: 1, label: '없음' }, { value: 2, label: '있음 또는 임신 중' }], help: '0 상관없음, 1 없음, 2 있음 또는 임신 중.', whenEmpty: '자녀 조건은 확인 필요로 보입니다.' },
  { path: 'finder.person', type: 'traits', label: '개인 특성', options: PERSON_TRAITS.map(({ name }) => ({ value: name, label: name })), help: '해당하는 것을 모두 고릅니다.', whenEmpty: '특성이 없는 사람으로 봅니다.' },
  { path: 'finder.home', type: 'traits', label: '가구 특성', options: HOME_TRAITS.map(({ name }) => ({ value: name, label: name })), help: '해당하는 것을 모두 고릅니다.', whenEmpty: '특성이 없는 가구로 봅니다.' },
  { path: 'finder.size', type: 'size', label: '가구원 수', help: '나를 포함해 함께 사는 가족의 수.', whenEmpty: '소득 조건을 계산하지 않습니다.' },
  { path: 'finder.income', type: 'income', label: '가구 월 소득(만 원)', help: '가구 전체의 세금 떼기 전 한 달 소득. 320만 원이면 320. AI에는 금액 대신 구간만 보냅니다.', whenEmpty: '소득 조건은 확인 필요로 보입니다.' },
]);

const KNOWN_TOP = new Set([...PROFILE_FIELDS.map(({ path }) => path.split('.')[0]), 'answers']);
const KNOWN_FINDER = new Set(PROFILE_FIELDS.filter(({ path }) => path.startsWith('finder.')).map(({ path }) => path.slice(7)));

// 사람이 파일에 적어 두는 말. 쓰지 않는 항목이라고 알리지 않는다.
const isNote = (key) => key.startsWith('_') || ['설명', '메모', '주의'].includes(key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isBlank = (value) => value === undefined || value === null || value === '';
const squash = (value) => value.replace(/[\s·,/]/g, '');

export function emptyProfile() {
  return {
    birthYear: null, birthMonth: null, gender: '', regions: ['전국'], status: [], interests: [], exclude: [], notes: '',
    finder: { sido: '', sgg: '', marry: 0, kids: 0, person: [], home: [], size: null, income: null },
    answers: {},
  };
}

function toNumber(value) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
}

export function normalizeSido(name) {
  const text = String(name ?? '').trim();
  return SIDO_NAMES.includes(text) ? text : SIDO_ALIASES[text] ?? null;
}

// '경상북도 경산시'처럼 시·도까지 적었으면 나눈다.
function splitRegion(text) {
  const [first, ...rest] = text.trim().split(/\s+/);
  const sido = normalizeSido(first);
  return sido ? { sido, sgg: rest[0] ?? '' } : { sido: '', sgg: first };
}

// 이름이 조금 달라도(구직자, 대학생) 하나로만 이어질 때는 알아듣는다.
function matchTrait(text, options) {
  const wanted = squash(text);
  const exact = options.find(({ value }) => squash(value) === wanted);
  if (exact) return exact.value;
  const partial = options.filter(({ value }) => value.split('·').some((part) => squash(part) === wanted));
  return partial.length === 1 ? partial[0].value : null;
}

export function validateProfile(input, { year = now().year } = {}) {
  const profile = emptyProfile();
  const errors = [];
  const warnings = [];
  if (!isObject(input)) {
    return { profile, errors: [{ path: '', message: '조건 파일은 { }로 묶인 항목이어야 합니다.' }], warnings };
  }
  const finder = isObject(input.finder) ? input.finder : {};
  if (!isBlank(input.finder) && !isObject(input.finder)) errors.push({ path: 'finder', message: 'finder는 { }로 묶어 적어야 합니다.' });

  const put = (path, value) => {
    const [first, second] = path.split('.');
    if (second) profile[first][second] = value;
    else profile[first] = value;
  };

  const readers = {
    year: (value) => (Number.isInteger(toNumber(value)) && toNumber(value) >= 1900 && toNumber(value) <= year ? toNumber(value) : undefined),
    month: (value) => (Number.isInteger(toNumber(value)) && toNumber(value) >= 1 && toNumber(value) <= 12 ? toNumber(value) : undefined),
    size: (value) => (Number.isInteger(toNumber(value)) && toNumber(value) >= 1 && toNumber(value) <= 20 ? toNumber(value) : undefined),
    income: (value) => (toNumber(value) >= 0 && toNumber(value) <= 100_000 ? toNumber(value) : undefined),
    'number-choice': (value, field) => field.options.find((item) => item.value === toNumber(value))?.value,
    text: (value) => (typeof value === 'string' ? value.trim() : undefined),
    list: (value) => {
      const items = typeof value === 'string' ? value.split(',') : value;
      if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) return undefined;
      return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
    },
  };
  const expected = {
    year: `1900부터 ${year} 사이의 네 자리 숫자로 적어 주세요.`,
    month: '1부터 12 사이의 숫자로 적어 주세요.',
    size: '1부터 20 사이의 숫자로 적어 주세요.',
    income: '만 원 단위의 숫자만 적어 주세요(320만 원이면 320).',
    'number-choice': '정해진 숫자만 쓸 수 있습니다.',
    text: '따옴표로 묶은 글자로 적어 주세요.',
    list: '["주거", "취업"]처럼 대괄호 안에 적어 주세요.',
    traits: '["무주택"]처럼 대괄호 안에 적어 주세요.',
  };

  for (const field of PROFILE_FIELDS) {
    const { path, type, label } = field;
    const raw = path.startsWith('finder.') ? finder[path.slice(7)] : input[path];
    if (isBlank(raw)) continue;
    // 숫자 칸에 0을 남겨 두면 비운 것으로 본다. 소득 0은 실제 값이다.
    if (['year', 'month', 'size'].includes(type) && toNumber(raw) === 0) continue;

    if (path === 'gender') {
      const gender = { 남성: '남성', 남: '남성', 남자: '남성', male: '남성', 여성: '여성', 여: '여성', 여자: '여성', female: '여성' }[String(raw).trim().toLowerCase()];
      if (gender) put(path, gender);
      else errors.push({ path, message: `${label}: 남성 또는 여성으로 적거나 비워 주세요.` });
    } else if (path === 'finder.sido') {
      const sido = typeof raw === 'string' ? splitRegion(raw) : { sido: '', sgg: '' };
      if (sido.sido) {
        put(path, sido.sido);
        if (sido.sgg) put('finder.sgg', sido.sgg);
      } else errors.push({ path, message: `${label}: 아는 시·도 이름이 아닙니다. ${SIDO_NAMES.join(', ')} 가운데 하나로 적어 주세요.` });
    } else if (path === 'finder.sgg') {
      const text = readers.text(raw);
      const region = text ? splitRegion(text) : null;
      if (text === undefined) errors.push({ path, message: `${label}: ${expected.text}` });
      else if (region?.sgg) put(path, region.sgg);
      if (region?.sido && !profile.finder.sido) put('finder.sido', region.sido);
    } else if (type === 'traits') {
      const names = readers.list(raw);
      if (!names) errors.push({ path, message: `${label}: ${expected.traits}` });
      else {
        const known = [];
        for (const name of names) {
          const found = matchTrait(name, field.options);
          if (found) known.push(found);
          else warnings.push({ path, message: `${label}: "${name}"은(는) 목록에 없는 이름이라 쓰지 않습니다.` });
        }
        put(path, [...new Set(known)]);
      }
    } else {
      const value = readers[type](raw, field);
      if (value === undefined) errors.push({ path, message: `${label}: ${expected[type]}` });
      else put(path, value);
    }
  }

  // 두 곳에 적는 지역을 하나로 맞춘다. 한쪽만 적어도 되게 한다.
  const regions = isBlank(input.regions) ? [] : profile.regions;
  const normalized = [];
  for (const item of regions) {
    if (item === '전국') {
      normalized.push(item);
      continue;
    }
    const { sido, sgg } = splitRegion(item);
    if (sido) {
      normalized.push(sido);
      if (!profile.finder.sido) profile.finder.sido = sido;
    }
    if (sgg) normalized.push(sgg);
    if (sgg && !profile.finder.sgg && (!sido || sido === profile.finder.sido)) profile.finder.sgg = sgg;
  }
  profile.regions = [...new Set(normalized)];
  if (!profile.regions.length) profile.regions = ['전국', profile.finder.sido, profile.finder.sgg].filter(Boolean);
  if (profile.finder.sgg && !profile.finder.sido) {
    warnings.push({ path: 'finder.sido', message: `시·도가 비어 있어 ${profile.finder.sgg}의 지원금을 찾지 못합니다. 같은 이름이 여러 곳에 있을 수 있어 시·도를 함께 적어야 합니다.` });
  }
  if (profile.finder.income !== null && !profile.finder.size && !profile.finder.home.includes('1인 가구')) {
    warnings.push({ path: 'finder.size', message: '가구원 수가 비어 있어 소득 조건을 계산하지 못합니다.' });
  }

  if (isObject(input.answers)) {
    for (const [key, value] of Object.entries(input.answers)) {
      if (['string', 'number', 'boolean'].includes(typeof value)) profile.answers[key] = value;
    }
  }
  for (const key of Object.keys(input)) {
    if (!isNote(key) && !KNOWN_TOP.has(key)) warnings.push({ path: key, message: `"${key}"은(는) 쓰지 않는 항목입니다. 이름을 잘못 적지 않았는지 확인해 주세요.` });
  }
  for (const key of Object.keys(finder)) {
    if (!isNote(key) && !KNOWN_FINDER.has(key)) warnings.push({ path: `finder.${key}`, message: `"finder.${key}"은(는) 쓰지 않는 항목입니다.` });
  }
  return { profile, errors, warnings };
}

// 오류 글에는 파일의 내용이 조금 섞여 나오므로, 몇 번째 줄인지만 뽑아 쓴다.
function brokenLine(text, message) {
  const position = /position (\d+)/.exec(message)?.[1];
  const snippet = /\.\.\.(?:")?([\s\S]+?)(?:")?\.\.\. is not valid JSON/.exec(message)?.[1];
  const at = position !== undefined ? Number(position) : snippet ? text.indexOf(snippet) + Math.floor(snippet.length / 2) : -1;
  return at > 0 ? text.slice(0, at).split('\n').length : null;
}

function withoutNotes(value) {
  if (Array.isArray(value)) return value.map(withoutNotes);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !isNote(key)).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, withoutNotes(item)]));
}

function isUntouchedSample(input) {
  try {
    const sample = JSON.parse(readText(join(ROOT, 'profile.example.json')));
    return JSON.stringify(withoutNotes(sample)) === JSON.stringify(withoutNotes(input));
  } catch {
    return false;
  }
}

// missing: 파일이 없음. broken: 있지만 읽을 수 없음. sample: 견본을 고치지 않고 그대로 둠.
// 셋 다 이 사람의 조건을 모르는 것이므로, ready가 true일 때만 지원금을 맞춰 본다.
export function loadProfile(file = getPaths().profileFile) {
  const base = { profile: emptyProfile(), errors: [], warnings: [], missing: false, broken: false, sample: false, ready: false, file };
  if (!existsSync(file)) return { ...base, missing: true };
  const text = readText(file);
  let input;
  try {
    input = JSON.parse(text);
  } catch (error) {
    const line = brokenLine(text, error.message);
    const where = line ? `${line}번째 줄 근처에서 ` : '';
    return { ...base, broken: true, errors: [{ path: '', message: `${where}쉼표, 따옴표, 괄호가 맞지 않아 조건 파일을 읽지 못했습니다.` }] };
  }
  const checked = validateProfile(input);
  const sample = isUntouchedSample(input);
  const broken = !isObject(input);
  return { ...base, ...checked, broken, sample, ready: !sample && !broken };
}

export function saveProfile(input, file = getPaths().profileFile) {
  const { profile, errors } = validateProfile(input);
  if (errors.length) {
    const error = new Error(errors.map(({ message }) => message).join(' '));
    error.name = 'ProfileError';
    error.errors = errors;
    throw error;
  }
  // 사람이 파일에 적어 둔 설명(_로 시작하는 항목)은 저장해도 남긴다.
  let notes = {};
  if (existsSync(file)) {
    try {
      const old = JSON.parse(readText(file));
      notes = Object.fromEntries(Object.entries(old).filter(([key]) => isNote(key)));
    } catch {
      renameWithRetry(file, `${file}.broken-${Date.now()}`);
    }
  }
  writeTextAtomic(file, `${JSON.stringify({ ...notes, ...profile }, null, 2)}\n`);
  return profile;
}

// 오늘의 만 나이. 생일이 지났는지 모르면 두 나이를 함께 돌려준다.
export function agesOf(profile, today = now()) {
  if (!profile.birthYear) return null;
  const full = today.year - profile.birthYear;
  const month = Number(today.date.slice(5, 7));
  const min = Math.max(0, full - 1);
  if (!profile.birthMonth || profile.birthMonth === month) return { min, max: full };
  return profile.birthMonth < month ? { min: full, max: full } : { min, max: min };
}

// ---- AI에게 줄 글

function readMedianTable() {
  try {
    return JSON.parse(readText(join(CONFIG_DIR, 'median-income.json')));
  } catch {
    return null;
  }
}

// 표는 {"2027": [1인, 2인, …]} 또는 {"years": {…}} 이고 금액은 원이다.
function medianFor(table, year, size) {
  const years = table?.years ?? table?.monthly ?? table ?? {};
  const known = Object.keys(years).filter((key) => /^\d{4}$/.test(key)).sort();
  const row = years[year] ?? years[known.at(-1)];
  if (!row) return null;
  const amounts = Array.isArray(row) ? row : Object.keys(row).filter((key) => /^\d+/.test(key)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map((key) => row[key]);
  if (size <= amounts.length) return amounts[size - 1] ?? null;
  const [before, last] = amounts.slice(-2);
  return last + (last - before) * (size - amounts.length);
}

function incomeBand(profile, year, table) {
  const { income, home } = profile.finder;
  const size = profile.finder.size ?? (home.includes('1인 가구') ? 1 : null);
  if (income === null) return '모름';
  const median = size ? medianFor(table, year, size) : null;
  if (!median) return '모름(가구원 수나 기준표가 없어 계산하지 못함)';
  const percent = (income * 10_000 * 100) / median;
  if (percent <= 50) return '기준 중위소득 50% 이하';
  if (percent <= 75) return '기준 중위소득 50% 초과 75% 이하';
  if (percent <= 100) return '기준 중위소득 75% 초과 100% 이하';
  return percent <= 200 ? '기준 중위소득 100% 초과 200% 이하' : '기준 중위소득 200% 초과';
}

// 수급자인지 적지 않았으면 모른다고 밝힌다. 밝히지 않으면 AI가 "수급자가 아님"이라고 보고 뺀다.
function welfareLine(profile, band) {
  const told = profile.answers?.기초생활수급;
  if ((told && told !== '답하지 않음') || /기초생활|수급자|차상위/.test([...profile.status, profile.notes ?? ''].join(' '))) return [];
  return [['기초생활수급·차상위', /^모름|50% (?:이하|초과 75%)/.test(band) ? '모름' : '적지 않음(소득으로 보아 아님)']];
}

function hidePersonal(text) {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '(메일 주소)')
    .replace(/\d{6}\s?-?\s?[0-9]\d{6}(?!\d)/g, '(주민등록번호)')
    .replace(/(?:\+?82[-. ]?\(?0?\)?|0)\d{1,2}[-. ]?\d{3,4}[-. ]?\d{4}/g, '(전화번호)')
    .replace(/((?:소득|월급|연봉|급여|수입|월세|보증금)[^.\n\d]{0,12})\d[\d,.]*\s*(?:억|천만|백만|만)?\s*원?/g, '$1(금액)')
    .replace(/\d[\d,.]*\s*(?:억|천만|백만|만)\s*원/g, '(금액)');
}

// 이름은 받지 않고, 소득은 금액 대신 구간으로 적는다.
export function describeForAi(profile, { today = now(), medianIncome = readMedianTable() } = {}) {
  const { finder } = profile;
  const ages = agesOf(profile, today);
  const choice = (path, value) => PROFILE_FIELDS.find((field) => field.path === path).options.find((item) => item.value === value)?.label;
  const list = (items, empty) => (items?.length ? hidePersonal(items.join(', ')) : empty);
  const lines = [
    ['나이', !ages ? '모름' : ages.min === ages.max ? `만 ${ages.max}세` : `만 ${ages.min}세 또는 ${ages.max}세(생일을 모름)`],
    ['성별', profile.gender || '모름'],
    ['사는 곳', [finder.sido, finder.sgg].filter(Boolean).join(' ') || '모름'],
    ['혼인', finder.marry ? choice('finder.marry', finder.marry) : '모름'],
    ['자녀', finder.kids ? choice('finder.kids', finder.kids) : '모름'],
    ['개인 특성', list(finder.person, '적은 것 없음')],
    ['가구 특성', list(finder.home, '적은 것 없음')],
    ['가구원 수', finder.size ? `${finder.size}명` : '모름'],
    ['가구 소득', incomeBand(profile, today.year, medianIncome)],
    ...welfareLine(profile, incomeBand(profile, today.year, medianIncome)),
    ['상황', list(profile.status, '적은 것 없음')],
    ['관심 분야', list(profile.interests, '적은 것 없음')],
    ['받고 싶지 않은 종류', list(profile.exclude, '없음')],
  ];
  if (profile.notes) lines.push(['그 밖의 사정', hidePersonal(profile.notes)]);
  for (const [key, value] of Object.entries(profile.answers ?? {})) {
    // 구간(51~75%)으로 답한 소득은 보내고, 금액으로 적은 것은 보내지 않는다.
    if (/name|이름/i.test(key) || (/income|소득/i.test(key) && !String(value).includes('%'))) continue;
    lines.push([`답한 것(${key})`, hidePersonal(value === true ? '예' : value === false ? '아니오' : String(value))]);
  }
  return lines.map(([name, value]) => `- ${name}: ${value}`).join('\n');
}
