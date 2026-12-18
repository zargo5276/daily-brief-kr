import test from 'node:test';
import assert from 'node:assert/strict';
import { agencyScope, buildRegionIndex, homeOf, namedElsewhere, resolveHome, scopeMatches } from '../../src/benefits/regions.js';
import { profileOf } from './helpers.js';

const row = (name, code, type) => ({ 소관기관명: name, 소관기관코드: code, 소관기관유형: type });
const services = [
  row('경상북도', '1', '광역시도'), row('경상북도 구미시', '11', '시군구'), row('경상북도 경산시', '12', '시군구'),
  row('대구광역시', '2', '광역시도'), row('대구광역시 중구', '21', '시군구'), row('대구광역시 군위군', '22', '시군구'),
  row('서울특별시', '3', '광역시도'), row('서울특별시 중구', '31', '시군구'), row('서울특별시 영등포구', '32', '시군구'),
  row('경기도', '4', '광역시도'), row('경기도 광주시', '41', '시군구'), row('경기도 수원시', '42', '시군구'),
  row('전남광주통합특별시', '5', '광역시도'), row('전남광주통합특별시 해남군', '51', '시군구'),
];
const index = buildRegionIndex(services);
const sees = (home, name, code, type) => scopeMatches(agencyScope(row(name, code, type), index), home, { nation: home.nation });

test('지역: 내 시·군·구와 시·도, 전국만 남기고 이름이 겹치는 곳은 뺀다', () => {
  const home = homeOf(profileOf({ finder: { sido: '경북', sgg: '구미시' } }), index);
  assert.ok(sees(home, '고용노동부', '99', '중앙행정기관'));
  assert.ok(sees(home, '경상북도', '1', '광역시도'));
  assert.ok(sees(home, '경상북도 구미시', '11', '시군구'));
  assert.ok(sees(home, '구미시설공단', '11', '지방출자출연기관'), '지방 공기업은 속한 시와 코드가 같다');
  assert.ok(sees(home, '경상북도교육청', '777', '교육청'));
  assert.ok(!sees(home, '영등포구미래교육재단', '32', '지방출자출연기관'));
  assert.ok(!sees(home, '경상북도 경산시', '12', '시군구'));
});

test('지역: 중구와 광주처럼 여러 곳에 있는 이름을 시·도로 가린다', () => {
  const daegu = homeOf(profileOf({ finder: { sido: '대구광역시', sgg: '중구' } }), index);
  assert.ok(sees(daegu, '대구광역시 중구', '21', '시군구'));
  assert.ok(!sees(daegu, '서울특별시 중구', '31', '시군구'));
  const gwangju = homeOf(profileOf({ finder: { sido: '경기도', sgg: '광주시' } }), index);
  assert.ok(!sees(gwangju, '전남광주통합특별시', '5', '광역시도'));
});

test('지역: 바뀌기 전의 이름을 지금 이름으로 잇는다', () => {
  assert.ok(resolveHome({ sido: '전라남도', sigungu: '해남군' }, index).codes.has('51'));
  assert.ok(resolveHome({ sido: '경상북도', sigungu: '군위군' }, index).codes.has('22'));
  assert.ok(resolveHome({ sido: '경기도', sigungu: '수원시 영통구' }, index).codes.has('42'));
});

test('지역: 여러 곳을 적으면 모두 보고, 전국을 빼면 중앙 부처를 보지 않는다', () => {
  const home = homeOf(profileOf({ regions: ['경상북도', '구미시', '경산시'] }), index);
  assert.ok(home.codes.has('11') && home.codes.has('12'));
  assert.ok(!sees(home, '고용노동부', '99', '중앙행정기관'));
});

test('지역: 모르는 이름은 알리고, 모르는 기관은 빼지 않는다', () => {
  assert.match(resolveHome({ sido: '경기도', sigungu: '없는시' }, index).warnings[0], /찾지 못했습니다/);
  const home = homeOf(profileOf({ finder: { sido: '경기도' } }), index);
  assert.ok(sees(home, '처음 보는 재단', '888', '지방출자출연기관'));
});

test('지역: 도 사업의 제목이 다른 시·군을 가리키면 찾아낸다', () => {
  const home = homeOf(profileOf({ finder: { sido: '경상북도', sgg: '구미시' } }), index);
  const scope = { level: 'sido', code: '1', name: '경상북도' };
  assert.equal(namedElsewhere({ 서비스명: '[경산시] 이사비 지원' }, scope, home, index), '경상북도 경산시');
  assert.equal(namedElsewhere({ 서비스명: '[구미시] 이사비 지원' }, scope, home, index), null);
  assert.equal(namedElsewhere({ 서비스명: '(청년) 이사비 지원' }, scope, home, index), null);
});
