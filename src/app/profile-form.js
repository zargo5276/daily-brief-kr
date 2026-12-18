// 내 조건의 양식. 칸의 이름, 설명, 고를 것은 core/profile.js의 PROFILE_FIELDS에서 가져온다.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../core/paths.js';
import { PROFILE_FIELDS, emptyProfile, loadProfile, saveProfile, validateProfile } from '../core/profile.js';
import { withParticle } from '../site/layout.js';
import { PROFILE_GROUPS, WORD_EXAMPLES } from './guide.js';
import { AppError } from './server.js';

const FIELDS = new Map(PROFILE_FIELDS.map((field) => [field.path, field]));

// 파일을 고치는 사람에게 하는 설명을 화면에 맞게 바꾼다. 여기 없는 항목은 원래 설명을 쓴다.
const SCREEN = {
  birthYear: { help: '나이를 정한 지원금을 가립니다.' },
  birthMonth: { help: '생일이 지났는지 알면 만 나이를 정확히 셉니다.' },
  'finder.sido': { help: '', whenEmpty: '지역 지원금을 찾지 않습니다.' },
  'finder.sgg': { help: '시·도를 먼저 고르면 목록이 나옵니다. 수원시 영통구라면 수원시를 고릅니다.' },
  regions: { label: '더 볼 지역', help: '사는 곳 말고 더 볼 곳이 있을 때만, 부산광역시처럼 적습니다.', whenEmpty: '사는 곳만 봅니다.' },
  status: { label: '내 상황', help: '지원금 글에서 찾을 낱말입니다. 눌러서 넣거나 쉼표로 나눠 적습니다.' },
  interests: { help: '눌러서 넣거나 쉼표로 나눠 적습니다.' },
  exclude: { help: '여기 적은 낱말이 든 지원금은 뺍니다.' },
  notes: { help: 'AI를 쓸 때만 함께 읽는 한두 문장입니다. 이름, 연락처, 소득 금액은 적지 마세요.', long: true },
  'finder.marry': { help: '' },
  'finder.kids': { help: '' },
  'finder.person': { help: '해당하는 것을 모두 고릅니다. 하나도 없으면 "해당하는 것이 없음"을 골라 주세요. 아닌 것을 알아야 농업인이나 장애인을 위한 지원금을 빼 드립니다.', whenEmpty: '모르는 것으로 보아 "확인 필요"가 늘어날 수 있습니다.' },
  'finder.home': { help: '해당하는 것을 모두 고릅니다. "해당하는 것이 없음"을 고르면 집이 있고(무주택이 아니고) 최근에 이사하지 않은 것으로 봅니다.', whenEmpty: '모르는 것으로 보아 "확인 필요"가 늘어날 수 있습니다.' },
  'finder.size': { help: '나를 포함해 함께 사는 가족의 수입니다. 소득 조건을 계산할 때 씁니다.' },
  'finder.income': { label: '가구 월 소득(만 원)', help: '함께 사는 가족 모두의, 세금을 떼기 전 한 달 소득입니다. 320만 원이면 320이라고 적습니다.' },
};
const ANY = '적지 않음';

// 시·도마다의 시·군·구 이름. 고르는 목록과, 적은 이름이 맞는지 보는 데 쓴다.
const DISTRICTS = JSON.parse(readFileSync(join(ROOT, 'config', 'regions.json'), 'utf8')).regions;
const sidoOf = (sgg) => Object.keys(DISTRICTS).filter((sido) => DISTRICTS[sido].includes(sgg));

// 저장은 할 수 있지만 잘못 적었을 법한 것. 행정구역은 바뀌고 목록이 늦을 수 있어 막지 않고 한 번 묻는다.
function doubts({ regions, finder }) {
  const found = [];
  const { sido, sgg, size, home } = finder;
  const places = sgg ? sidoOf(sgg) : [];
  if (sgg && !sido) found.push({ path: 'finder.sido', message: `${sgg}만 있고 시·도가 비어 있습니다. 시·도를 골라야 그 지역의 지원금을 찾습니다.` });
  else if (sgg && !places.includes(sido)) {
    found.push({ path: 'finder.sgg', message: places.length ? `${sido}에는 ${withParticle(sgg, '이/가')} 없습니다. ${withParticle(sgg, '은/는')} ${places.join(', ')}에 있습니다.` : `"${sgg}"라는 이름이 ${sido}의 시·군·구 목록에 없습니다. 잘못 적지 않았는지 봐 주세요.` });
  }
  const unknown = regions.filter((name) => !['전국', sido, sgg].includes(name) && !Object.hasOwn(DISTRICTS, name) && !sidoOf(name).length);
  if (unknown.length) found.push({ path: 'regions', message: `시·도와 시·군·구 목록에 없는 이름입니다: ${unknown.join(', ')}` });
  if (home.includes('1인 가구') && size > 1) found.push({ path: 'finder.size', message: `"1인 가구"를 골랐는데 가구원 수는 ${size}명입니다. 한쪽을 고쳐 주세요.` });
  return found;
}

// 화면의 양식이 답을 대신하는 질문. 여기서 새로 적으면 전에 한 답은 지운다. 둘이 다르면 어느 쪽이 맞는지 알 수 없다.
const JOBS = ['구직자·미취업', '근로자·직장인', '대학생·대학원생'];
function coveredAnswers({ gender, finder }) {
  const traits = [...finder.person, ...finder.home];
  return new Set([
    ...traits,
    ...(gender ? ['성별'] : []), ...(finder.marry ? ['혼인'] : []), ...(finder.kids ? ['자녀'] : []), ...(finder.kids === 1 ? ['자녀 태어난 해'] : []),
    ...(finder.income !== null ? ['소득 구간'] : []), ...(JOBS.some((name) => traits.includes(name)) ? ['하는 일'] : []),
  ]);
}

// "해당하는 것이 없음"은 그 칸의 특성마다 "아니오"라고 답한 것으로 저장한다. 비워 둔 것(모름)과 구별된다.
// 혼자 산다고 적은 사람의 1인 가구만은 아니라고 적지 않는다.
const TRAIT_PATHS = [...FIELDS.values()].filter(({ type }) => type === 'traits').map(({ path }) => path);
const deniable = (path, finder) => FIELDS.get(path).options.map(({ value }) => value).filter((name) => !(name === '1인 가구' && finder.size === 1));
const isNone = (path, { finder, answers }) => finder[path.slice(7)].length === 0 && deniable(path, finder).every((name) => answers[name] === false);
const nonePaths = (profile) => TRAIT_PATHS.filter((path) => isNone(path, profile));

const valueAt = (profile, path) => (path.startsWith('finder.') ? profile.finder[path.slice(7)] : profile[path]);

// 사는 곳을 바꿨는데 전에 살던 곳이 "지원금을 볼 지역"에 남는 일이 없도록, 화면에서는 사는 곳을 뺀 나머지만 보여 주고 저장할 때 다시 합친다.
const extraRegions = ({ regions, finder }) => regions.filter((name) => !['전국', finder.sido, finder.sgg].includes(name));

// 화면을 연 뒤에 다른 창이나 편집기가 조건을 바꿨는지 알아보는 지문. 질문에 한 답은 저장할 때 합쳐지므로 빼고 본다.
function versionOf(loaded) {
  if (!loaded.ready) return 'none';
  const { answers, ...rest } = loaded.profile;
  return createHash('sha256').update(JSON.stringify([rest, nonePaths(loaded.profile)])).digest('hex').slice(0, 16);
}

const labelOf = (path) => SCREEN[path]?.label ?? FIELDS.get(path).label;
// 두 조건에서 서로 다른 칸을 사람이 읽을 글로 적는다.
function differences(saved, mine) {
  const words = (path, profile, none) => {
    const value = path === 'regions' ? extraRegions(profile) : valueAt(profile, path);
    if (none.includes(path)) return '해당하는 것이 없음';
    if (Array.isArray(value)) return value.join(', ') || '비어 있음';
    const option = FIELDS.get(path).options?.find((item) => item.value === value && item.value !== 0);
    return option?.label ?? (value === null || value === '' || (value === 0 && path !== 'finder.income') ? '비어 있음' : String(value));
  };
  const nation = ({ profile }) => (profile.regions.includes('전국') ? '봄' : '보지 않음');
  return [...[...FIELDS.keys()].map((path) => ({ label: labelOf(path), saved: words(path, saved.profile, saved.none), mine: words(path, mine.profile, mine.none) })),
    { label: '전국 지원금', saved: nation(saved), mine: nation(mine) }].filter((row) => row.saved !== row.mine);
}

export function readForm() {
  const loaded = loadProfile();
  // 견본에 든 값은 지어낸 사람의 것이라 칸에 채우지 않는다.
  const profile = loaded.ready ? loaded.profile : emptyProfile();
  const describe = (path) => {
    const { type, label, help, whenEmpty, options } = FIELDS.get(path);
    const field = { path, type, label, help, whenEmpty, ...SCREEN[path], value: path === 'regions' ? extraRegions(profile) : valueAt(profile, path) };
    if (options) field.options = type === 'number-choice' ? options.map((item) => (item.value === 0 ? { ...item, label: ANY } : item)) : options;
    if (path === 'finder.sgg') field.districts = DISTRICTS;
    if (path === 'gender') field.options = [{ value: '', label: ANY }, ...options];
    if (type === 'traits') field.none = isNone(path, profile);
    if (WORD_EXAMPLES[path]) field.examples = WORD_EXAMPLES[path];
    return field;
  };
  const denied = new Set(nonePaths(profile).flatMap((path) => deniable(path, profile.finder)));
  const { person, home, size, marry, kids } = profile.finder;
  return {
    // 특성, 가구원 수, 혼인, 자녀가 모두 비어 있으면 판정은 특성을 모르는 것으로 본다(src/benefits/person.js).
    traitsUnknown: loaded.ready && !person.length && !home.length && size === null && !marry && !kids && !denied.size,
    state: loaded.ready ? 'ready' : loaded.broken ? 'broken' : loaded.sample ? 'sample' : 'missing',
    version: versionOf(loaded),
    nation: profile.regions.includes('전국'),
    groups: PROFILE_GROUPS.map(({ paths, ...group }) => ({ ...group, fields: paths.map(describe) })),
    answers: Object.entries(profile.answers).filter(([key]) => !denied.has(key)).map(([key, value]) => ({ key, value: value === true ? '예' : value === false ? '아니오' : String(value) })),
    problems: loaded.broken ? loaded.errors.map(({ message }) => message) : [...loaded.errors, ...loaded.warnings].map(({ message }) => message),
  };
}

// version: 화면을 열 때 받은 지문. overwrite: 그사이 바뀐 것을 덮어써도 좋다. sure: 어긋나 보여도 저장한다.
export function saveForm({ values, nation, none, version, overwrite, sure }) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new AppError('보낸 내용의 모양이 다릅니다.');
  const loaded = loadProfile();
  const next = emptyProfile();
  // 아는 칸만 옮긴다. 모르는 이름은 무엇이든 버린다.
  for (const path of FIELDS.keys()) {
    const value = Object.hasOwn(values, path) ? values[path] : null;
    if (typeof value === 'string' && value.length > 1000) throw new AppError('너무 긴 글이 있습니다.', { fields: [{ path, message: '1,000자 안으로 줄여 주세요.' }] });
    if (path.startsWith('finder.')) next.finder[path.slice(7)] = value;
    else next[path] = value;
  }
  const extra = (Array.isArray(next.regions) ? next.regions : []).filter((name) => typeof name === 'string' && name.trim() && name.trim() !== '전국');
  next.regions = [...(nation === false ? [] : ['전국']), next.finder.sido, next.finder.sgg, ...extra].filter((name) => typeof name === 'string' && name.trim());
  if (!next.regions.length) throw new AppError('볼 지역이 하나도 없습니다.', { fields: [{ path: 'finder.sido', message: '사는 시·도를 고르거나 "전국 지원금도 보기"를 켜 주세요.' }] });
  // 한 번에 저장한다. 나눠 저장하다 멈추면 전에 한 답이 사라진다.
  const { profile, errors } = validateProfile(next);
  const isNumber = (path) => ['year', 'month', 'size', 'income'].includes(FIELDS.get(path)?.type);
  const wrong = errors.map(({ path, message }) => ({ path, message: `${message.replace(/^[^:]+: /, '')}${isNumber(path) ? ' 모르면 비워 두세요.' : ''}` }));
  // 파일에서는 0을 빈칸으로 읽지만, 화면에서 0을 적은 것은 잘못 적은 것이다.
  for (const [path, message] of [['birthYear', '0은 쓸 수 없습니다. 1998처럼 네 자리로 적어 주세요.'], ['birthMonth', '0은 쓸 수 없습니다. 1부터 12 사이의 숫자로 적어 주세요.'], ['finder.size', '0은 쓸 수 없습니다. 나를 포함한 수라서 혼자 살면 1입니다.']]) {
    const value = values[path];
    if ((typeof value === 'string' || typeof value === 'number') && String(value).trim() !== '' && Number(value) === 0) wrong.push({ path, message: `${message} 모르면 비워 두세요.` });
  }
  if (wrong.length) throw new AppError(`고칠 곳이 ${wrong.length}곳 있어 저장하지 않았습니다.`, { fields: wrong });
  const before = loaded.ready ? loaded.profile : emptyProfile();
  const gone = coveredAnswers(profile);
  // 전에 "해당하는 것이 없음"이었으면 그때 적은 "아니오"를 걷어 내고, 지금 고른 것으로 다시 적는다.
  for (const path of nonePaths(before)) for (const name of deniable(path, before.finder)) gone.add(name);
  const denied = TRAIT_PATHS.filter((path) => Array.isArray(none) && none.includes(path) && !profile.finder[path.slice(7)].length).flatMap((path) => deniable(path, profile.finder));
  if (JOBS.some((name) => denied.includes(name))) gone.add('하는 일');
  if (overwrite !== true && version !== versionOf(loaded)) {
    const noneNow = TRAIT_PATHS.filter((path) => Array.isArray(none) && none.includes(path) && !profile.finder[path.slice(7)].length);
    const changes = differences({ profile: before, none: nonePaths(before) }, { profile, none: noneNow });
    throw new AppError('이 화면을 연 뒤에 다른 곳에서 조건을 바꿨습니다.', { status: 409, ask: { kind: 'changed', changes } });
  }
  const unsure = doubts(profile);
  if (unsure.length && sure !== true) throw new AppError('한 번 더 확인해 주세요. 아직 저장하지 않았습니다.', { status: 409, fields: unsure, ask: { kind: 'doubt' } });
  const answers = Object.entries(before.answers).filter(([key]) => !gone.has(key));
  saveProfile({ ...profile, answers: { ...Object.fromEntries(answers), ...Object.fromEntries(denied.map((name) => [name, false])) } });
}
