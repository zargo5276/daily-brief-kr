import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROFILE_FIELDS, agesOf, describeForAi, emptyProfile, loadProfile, saveProfile, validateProfile } from '../../src/core/profile.js';
import { ROOT } from '../../src/core/paths.js';
import { now } from '../../src/core/time.js';
import { tempDir } from './helpers.js';

const sample = join(ROOT, 'profile.example.json');
const paths = (items) => items.map(({ path }) => path);

test('첫 실행: 파일이 없으면 빈 조건과 missing을 준다', (t) => {
  const loaded = loadProfile(join(tempDir(t), 'profile.json'));
  assert.equal(loaded.missing, true);
  assert.equal(loaded.ready, false);
  assert.deepEqual(loaded.profile, emptyProfile());
});

test('견본은 문제없이 읽히고, 그대로 두면 내 조건으로 보지 않으며, 한 곳만 고쳐도 쓴다', (t) => {
  const file = join(tempDir(t), 'profile.json');
  copyFileSync(sample, file);
  const untouched = loadProfile(file);
  assert.deepEqual([untouched.errors, untouched.warnings, untouched.sample, untouched.ready], [[], [], true, false]);
  writeFileSync(file, readFileSync(file, 'utf8').replace('1998', '1999'));
  const edited = loadProfile(file);
  assert.deepEqual([edited.sample, edited.ready, edited.profile.birthYear], [false, true, 1999]);
});

test('견본에는 모든 항목이 있다', () => {
  const value = JSON.parse(readFileSync(sample, 'utf8'));
  for (const { path } of PROFILE_FIELDS) {
    assert.notEqual(path.split('.').reduce((item, key) => item?.[key], value), undefined, path);
  }
});

test('쉼표가 틀린 파일은 줄 번호만 알리고 내용을 싣지 않는다', (t) => {
  const file = join(tempDir(t), 'profile.json');
  writeFileSync(file, '{\n  "birthYear": 1999,\n  "notes": "비밀 사정",\n  "finder": { "income": 777, }\n}');
  const loaded = loadProfile(file);
  assert.deepEqual([loaded.broken, loaded.ready, loaded.missing], [true, false, false]);
  assert.match(loaded.errors[0].message, /4번째 줄/);
  assert.ok(!/777|비밀/.test(JSON.stringify(loaded.errors)));
});

test('틀린 값은 그 항목만 비우고 나머지는 쓴다', () => {
  const { profile, errors } = validateProfile({
    birthYear: 3000, birthMonth: 13, gender: '기타', regions: [1], status: '청년, 구직자',
    finder: { sido: '한양', marry: 5, size: 0, income: '많음', person: 'x' },
  }, { year: 2026 });
  assert.deepEqual(paths(errors).sort(), ['birthMonth', 'birthYear', 'finder.income', 'finder.marry', 'finder.sido', 'gender', 'regions'].sort());
  assert.equal(profile.birthYear, null);
  assert.deepEqual(profile.status, ['청년', '구직자']);
  assert.deepEqual(profile.finder.person, []);
});

test('객체가 아닌 것을 주면 오류 하나를 준다', () => {
  for (const value of [null, [], 'x', 1]) assert.equal(validateProfile(value).errors.length, 1);
});

test('줄인 이름과 옛 이름을 지금의 시·도 이름으로 바꾼다', () => {
  const finder = (value) => validateProfile({ finder: { sido: value } }).profile.finder;
  assert.equal(finder('서울').sido, '서울특별시');
  assert.equal(finder('광주광역시').sido, '전남광주통합특별시');
  assert.deepEqual([finder('전라남도 여수시').sido, finder('전라남도 여수시').sgg], ['전남광주통합특별시', '여수시']);
});

test('지역은 한쪽만 적어도 다른 쪽을 채운다', () => {
  const one = validateProfile({ regions: ['전국', '경북', '구미시'] }).profile;
  assert.deepEqual([one.finder.sido, one.finder.sgg, one.regions], ['경상북도', '구미시', ['전국', '경상북도', '구미시']]);
  const two = validateProfile({ finder: { sido: '경기도', sgg: '광주시' } }).profile;
  assert.deepEqual(two.regions, ['전국', '경기도', '광주시']);
  const three = validateProfile({ regions: ['경상북도 경산시'] }).profile;
  assert.deepEqual([three.finder.sgg, three.regions], ['경산시', ['경상북도', '경산시']]);
  assert.deepEqual(validateProfile({}).profile.regions, ['전국']);
});

test('시·도 없이 시·군·구만 적으면 같은 이름이 여럿일 수 있다고 알린다', () => {
  const { warnings } = validateProfile({ finder: { sgg: '중구' } });
  assert.deepEqual(paths(warnings), ['finder.sido']);
});

test('특성은 비슷한 이름을 알아듣고 모르는 이름과 항목은 알린다', () => {
  const { profile, warnings } = validateProfile({ nmae: 'x', _메모: '설명', finder: { person: ['구직자', '대학생', '우주인'], home: ['1인가구'] } });
  assert.deepEqual(profile.finder.person, ['구직자·미취업', '대학생·대학원생']);
  assert.deepEqual(profile.finder.home, ['1인 가구']);
  assert.deepEqual(paths(warnings), ['finder.person', 'nmae']);
});

test('소득 0은 비운 것이 아니다', () => {
  assert.equal(validateProfile({ finder: { income: 0, size: 1 } }).profile.finder.income, 0);
  assert.equal(validateProfile({ finder: { income: null } }).profile.finder.income, null);
});

test('만 나이: 생일 달을 모르면 두 나이, 알면 하나, 생일 달에는 두 나이', () => {
  const today = now('2026-12-17T07:00+09:00');
  assert.deepEqual(agesOf({ birthYear: 1999, birthMonth: null }, today), { min: 26, max: 27 });
  assert.deepEqual(agesOf({ birthYear: 1999, birthMonth: 3 }, today), { min: 27, max: 27 });
  assert.deepEqual(agesOf({ birthYear: 1999, birthMonth: 12 }, today), { min: 26, max: 27 });
  assert.deepEqual(agesOf({ birthYear: 1999, birthMonth: 3 }, now('2027-01-01T00:00+09:00')), { min: 27, max: 27 });
  assert.equal(agesOf({ birthYear: null }, today), null);
});

test('저장: 사람이 적은 설명을 남기고 다시 읽을 수 있으며, 틀린 값은 저장하지 않는다', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'profile.json');
  writeFileSync(file, '{"_메모":"내 설명","birthYear":1990}');
  saveProfile({ birthYear: 1991, gender: 'female', finder: { sido: '서울', income: 200, size: 2 } }, file);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([raw._메모, raw.birthYear, raw.gender], ['내 설명', 1991, '여성']);
  assert.deepEqual(loadProfile(file).profile, validateProfile(raw).profile);
  assert.throws(() => saveProfile({ birthYear: 'x' }, file), { name: 'ProfileError' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).birthYear, 1991);

  writeFileSync(file, '{깨짐');
  saveProfile({ birthYear: 1992 }, file);
  assert.equal(readdirSync(dir).filter((name) => name.includes('.broken-')).length, 1);
});

test('AI에게 주는 글에 이름, 연락처, 소득 금액이 없고 구간만 있다', () => {
  const { profile } = validateProfile({
    name: '홍길동', birthYear: 1999, birthMonth: 3, gender: '남', notes: '연락처 010-1234-5678, a.b@example.com, 900101-1234567. 월급 317만 원을 받음. 자격증 준비 중',
    finder: { sido: '경북', sgg: '구미시', income: 317, size: 2, home: ['무주택'] }, answers: { owns_car: false, income: 317 },
  });
  const text = describeForAi(profile, { today: now('2027-01-01T00:00+09:00'), medianIncome: { 2026: [2_000_000, 3_000_000], 2027: [2_736_042, 4_480_645] } });
  assert.ok(!/홍길동|010-1234|example\.com|900101|317/.test(text), text);
  assert.match(text, /만 27세/);
  assert.match(text, /기준 중위소득 50% 초과 75% 이하/);
  assert.match(text, /자격증 준비 중/);
  assert.match(text, /owns_car\): 아니오/);
});

test('소득 구간: 경계는 이하로 끊고, 표에 없는 해와 큰 가구, 빈 값에도 멈추지 않는다', () => {
  const at = (income, size, options) => describeForAi(validateProfile({ finder: { income, size } }).profile, {
    today: now('2026-12-17T07:00+09:00'), medianIncome: { 2026: [2_000_000, 3_000_000, 4_000_000] }, ...options,
  }).match(/가구 소득: (.*)/)[1];
  assert.equal(at(100, 1), '기준 중위소득 50% 이하');
  assert.equal(at(101, 1), '기준 중위소득 50% 초과 75% 이하');
  assert.equal(at(200, 1), '기준 중위소득 75% 초과 100% 이하');
  assert.equal(at(401, 1), '기준 중위소득 200% 초과');
  assert.equal(at(500, 4), '기준 중위소득 75% 초과 100% 이하');
  assert.equal(at(200, 1, { today: now('2030-01-01T07:00+09:00') }), '기준 중위소득 75% 초과 100% 이하');
  assert.match(at(200, null), /모름/);
  assert.equal(at(null, 1), '모름');
  assert.match(at(200, 1, { medianIncome: null }), /모름/);
});

test('AI에 줄 글: 어느 칸에 적었든 연락처, 주민등록번호, 금액을 지운다', () => {
  const { profile } = validateProfile({ birthYear: 1990, status: ['구직자 010-1234-5678', '월급 250만원'], interests: ['주거 me@example.com'], notes: '월 250만원 벌고 +82 10-1234-5678, 9001011234567로 등록' });
  const text = describeForAi(profile, { today: now('2026-12-17T07:00+09:00'), medianIncome: { 2026: [2_000_000] } });
  assert.ok(!/1234|5678|250|example\.com|900101/.test(text), text);
  assert.match(text, /구직자 \(전화번호\)/);
});

test('조건 파일에 적어 둔 설명은 고칠 곳으로 세지 않는다', () => {
  assert.deepEqual(validateProfile({ 설명: '내 조건', finder: { 설명: '찾기', _메모: 'x' } }).warnings ?? [], []);
});
