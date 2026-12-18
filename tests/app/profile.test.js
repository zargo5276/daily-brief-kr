// 내 조건을 저장할 때: 두 창에서 저장하기, 어긋난 값, 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadProfile, saveProfile } from '../../src/core/profile.js';
import { openApp } from './helpers.js';

const base = { birthYear: '1998', 'finder.sido': '충청북도', 'finder.sgg': '청주시' };
const bodyOf = (version, over = {}, more = {}) => ({ version, nation: true, values: { ...base, ...over }, ...more });
const versionOf = async (get) => (await get('profile')).json().version;

test('화면을 연 뒤에 다른 창에서 저장했으면 멈추고, 무엇이 다른지 보인다', async (t) => {
  const { get, post } = await openApp(t);
  const version = await versionOf(get); // 두 창이 같은 때에 열었다
  assert.equal((await post('profile', bodyOf(version, { 'finder.income': '180', 'finder.person': ['농업인'] }))).status, 200);
  const late = bodyOf(version, { birthYear: '1997' }, { none: ['finder.person'] });
  const answer = await post('profile', late);
  assert.equal(answer.status, 409);
  const { ask } = answer.json();
  assert.equal(ask.kind, 'changed');
  assert.deepEqual(ask.changes, [
    { label: '태어난 해', saved: '1998', mine: '1997' },
    { label: '개인 특성', saved: '농업인', mine: '해당하는 것이 없음' },
    { label: '가구 월 소득(만 원)', saved: '180', mine: '비어 있음' },
  ]);
  assert.equal(loadProfile().profile.finder.income, 180);
  // 지문 없이 보낸 것도 멈춘다.
  assert.equal((await post('profile', { ...late, version: undefined })).status, 409);
  // 그래도 저장하겠다고 하면 저장한다.
  assert.equal((await post('profile', { ...late, overwrite: true })).status, 200);
  assert.deepEqual([loadProfile().profile.birthYear, loadProfile().profile.finder.income], [1997, null]);
  // 다시 연 창은 그대로 저장된다.
  assert.equal((await post('profile', bodyOf(await versionOf(get), { birthYear: '1996' }))).status, 200);
});

test('그사이 질문에 답한 것은 합쳐지므로 멈추지 않는다', async (t) => {
  const { get, post } = await openApp(t);
  saveProfile({ birthYear: 1998, finder: { sido: '충청북도', sgg: '청주시' } });
  const version = await versionOf(get);
  saveProfile({ ...loadProfile().profile, answers: { 신혼부부: true } });
  assert.equal((await post('profile', bodyOf(version, { birthYear: '1997' }))).status, 200);
  assert.deepEqual(loadProfile().profile.answers, { 신혼부부: true });
});

test('시·도와 맞지 않는 시·군·구, 없는 이름, 가구원이 여럿인 1인 가구는 한 번 묻고, 그래도 저장할 수 있다', async (t) => {
  const { get, post, home } = await openApp(t);
  const field = (await get('profile')).json().groups.flatMap((group) => group.fields).find(({ path }) => path === 'finder.sgg');
  assert.ok(field.districts['경기도'].includes('수원시') && !field.districts['경기도'].includes('강남구'));
  const tries = [
    [{ 'finder.sido': '경기도', 'finder.sgg': '강남구' }, 'finder.sgg', /경기도에는 강남구가 없습니다\. 강남구는 서울특별시에 있습니다/],
    [{ 'finder.sgg': '없는동네' }, 'finder.sgg', /"없는동네"라는 이름이 충청북도의/],
    [{ 'finder.sido': '', 'finder.sgg': '중구' }, 'finder.sido', /시·도가 비어/],
    [{ 'finder.sido': '세종특별자치시', 'finder.sgg': '중구' }, 'finder.sgg', /세종특별자치시에는/],
    [{ regions: ['부산광역시', '해운대구', '없는동네'] }, 'regions', /이름입니다: 없는동네$/],
    [{ 'finder.home': ['1인 가구'], 'finder.size': '3' }, 'finder.size', /3명입니다/],
  ];
  for (const [over, path, message] of tries) {
    const answer = await post('profile', bodyOf(await versionOf(get), over));
    assert.equal(answer.status, 409, JSON.stringify(over));
    assert.equal(answer.json().ask.kind, 'doubt');
    assert.deepEqual(answer.json().fields.map((item) => item.path), [path]);
    assert.match(answer.json().fields[0].message, message);
    assert.ok(!existsSync(join(home, 'profile.json')));
  }
  const fine = [{}, { 'finder.sido': '세종특별자치시', 'finder.sgg': '' }, { 'finder.home': ['1인 가구'], 'finder.size': '1' }, { regions: ['부산 해운대구', '경상북도'] }];
  for (const over of fine) assert.equal((await post('profile', bodyOf(await versionOf(get), over))).status, 200, JSON.stringify(over));
  assert.equal((await post('profile', bodyOf(await versionOf(get), { 'finder.sgg': '새로생긴시' }, { sure: true }))).status, 200);
  assert.equal(loadProfile().profile.finder.sgg, '새로생긴시');
});

test('0을 적으면 빈칸으로 바꾸지 않고 알린다. 소득 0은 실제 값이다', async (t) => {
  const { get, post, home } = await openApp(t);
  const version = await versionOf(get);
  const answer = await post('profile', bodyOf(version, { birthYear: '0', birthMonth: '00', 'finder.size': '0' }, { sure: true, overwrite: true }));
  assert.equal(answer.status, 400);
  assert.deepEqual(answer.json().fields.map(({ path }) => path), ['birthYear', 'birthMonth', 'finder.size']);
  assert.ok(answer.json().fields.every(({ message }) => /0은 쓸 수 없습니다.*모르면 비워 두세요/.test(message)));
  assert.ok(!existsSync(join(home, 'profile.json')));
  assert.equal((await post('profile', bodyOf(version, { 'finder.income': '0', 'finder.size': '1' }))).status, 200);
  assert.equal(loadProfile().profile.finder.income, 0);
});
