import test from 'node:test';
import assert from 'node:assert/strict';
import { applyInfo, contactsOf, siteOf, withApply } from '../../src/benefits/apply.js';

test('문의처: 부서와 번호를 두 개까지 읽고, 같은 번호는 한 번만 싣는다', () => {
  assert.deepEqual(contactsOf('고용노동부 고객상담센터/1350'), [{ name: '고용노동부 고객상담센터', phone: '1350' }]);
  assert.deepEqual(contactsOf('교통과/02-000-0001||복지과/02-000-0001||주택과/02-000-0002||수도과/02-000-0003', '서울특별시').map(({ name }) => name), ['교통과', '주택과']);
  assert.deepEqual(contactsOf('(국번없이)132 법률상담 콜센타'), [{ name: '법률상담 콜센타', phone: '132' }]);
  assert.deepEqual(contactsOf('해당지역 시군구청/-'), []);
  assert.deepEqual(contactsOf(null), []);
});

test('문의처: 지역마다 적힌 것은 내 지역과 대표번호만 싣는다', () => {
  const text = '부산센터/051-000-0001||대구센터/053-000-0001||경북센터/054-000-0001||대표센터/1577-0000';
  const names = (sido) => contactsOf(text, sido).map(({ name }) => name);
  assert.deepEqual(names('경상북도'), ['경북센터', '대표센터']);
  assert.deepEqual(names('대구광역시'), ['대구센터', '대표센터']);
  assert.deepEqual(contactsOf('부산센터/051-000-0001||대구센터/053-000-0001||울산센터/052-000-0001', '제주특별자치도'), []);
  assert.equal(contactsOf('가과/044-000-0001||나과/044-000-0002||다과/044-000-0003', '제주특별자치도').length, 2);
});

test('문의처: 사람 이름과 개인 휴대전화는 옮기지 않는다', () => {
  for (const name of ['홍길동', '김지원', '이미소', '박한국', '홍길동 주무관', '복지과 홍길동', '담당자 홍길동', '담당홍길동']) assert.deepEqual(contactsOf(`${name}/02-000-0001`), [{ name: '', phone: '02-000-0001' }], name);
  assert.deepEqual(contactsOf('복지과(홍길동)/02-000-0001'), [{ name: '복지과', phone: '02-000-0001' }]);
  assert.deepEqual(contactsOf('복지과/010-0000-0001'), []);
});

test('신청 사이트: 빠진 앞부분을 채우고, 주소가 아닌 것은 버린다', () => {
  assert.deepEqual(siteOf('www.apply.example/a'), { url: 'https://www.apply.example/a', name: 'apply.example' });
  assert.deepEqual(siteOf('https://www.apply.example'), { url: 'https://www.apply.example', name: 'apply.example' });
  for (const text of [null, '', '방문 신청', 'javascript:alert(1)', 'https://a:b@apply.example', 'http://localhost']) assert.equal(siteOf(text), null, String(text));
});

test('신청 안내: "해당없음"은 서류가 아니고, 안내가 없는 지원금은 그대로 둔다', () => {
  assert.equal(applyInfo({ 문의처: '', 구비서류: '해당없음', 공무원확인구비서류: '○ 없음' }), null);
  const [with_, without] = withApply([{ id: 'gov24:A' }, { id: 'gumi:1' }], new Map([['A', { 구비서류: '신분증\r\n통장 사본' }]]));
  assert.equal(with_.apply.docs, '신분증\n통장 사본');
  assert.deepEqual(without, { id: 'gumi:1' });
});
