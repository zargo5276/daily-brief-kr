import test from 'node:test';
import assert from 'node:assert/strict';
import { daysLeft, parseBoardDeadline, parseDeadline } from '../../src/benefits/deadline.js';

const today = '2026-12-17';
const read = (text, more) => {
  const { status, date } = parseDeadline(text, { today, writtenAt: '2026-11-01', ...more });
  return [status, date];
};

test('마감일: 여러 모양의 끝나는 날을 읽는다', () => {
  const cases = [
    ['2026.12.01~2026.12.31', '2026-12-31'],
    ['2026. 12. 1.(화) ~ 12. 31.(목) 18:00', '2026-12-31'],
    ["'26.12.1. ~ '27.1.15.", '2027-01-15'],
    ['2026년 12월 1일부터 2027년 1월 5일까지', '2027-01-05'],
    ['2026-12-01 ~ 2026-12-20', '2026-12-20'],
    ['2026.12.28 ~ 1.6', '2027-01-06'],
  ];
  for (const [text, date] of cases) assert.deepEqual(read(text), ['dated', date], text);
});

test('마감일: 여러 번 받는 사업은 아직 열린 것 가운데 가장 가까운 날을 쓴다', () => {
  assert.deepEqual(read('1차 2026.5.1~2026.5.30 / 2차 2026.12.1~2026.12.22 / 3차 2027.2.1~2027.2.10'), ['dated', '2026-12-22']);
});

test('마감일: 상시와 소진은 날짜가 없고, "접수시기"의 수시는 상시가 아니다', () => {
  assert.equal(read('아무 글', { type: '상시신청' })[0], 'always');
  assert.equal(read('예산 소진 시까지')[0], 'always');
  assert.equal(read('연중 수시')[0], 'always');
  assert.equal(read('접수시기는 별도 공고')[0], 'unknown');
});

test('마감일: 모르는 것을 상시나 마감으로 꾸미지 않는다', () => {
  for (const text of ['접수기관 별 상이', '별도 공고', '', '사고 발생일부터 3년 이내', '보험기간 2026.1.1~2026.12.31']) assert.equal(read(text)[0], 'unknown', text);
  assert.equal(read('12월 31일까지', { writtenAt: '2024-03-01' })[0], 'unknown', '지난해에 적은 글은 올해 것인지 모른다');
});

test('마감일: 지난 것만 closed이고, 다음 일정이 남아 있으면 닫지 않는다', () => {
  assert.deepEqual(read('2026.03.03~2026.03.27'), ['closed', '2026-03-27']);
  assert.equal(read('매년 3월 1일 ~ 3월 31일')[0], 'unknown');
  assert.equal(read('상반기 : 2026-01-02~2026-02-13 / 하반기 : 미정')[0], 'unknown');
  assert.equal(read('연 1회 / 2025.07.15~2025.08.25')[0], 'unknown');
});

test('마감일: 남은 날은 마감일이 있을 때만 센다', () => {
  assert.equal(daysLeft({ status: 'dated', date: '2026-12-20' }, today), 3);
  assert.equal(daysLeft({ status: 'always', date: null }, today), null);
});

test('게시판 마감일: 접수 기간 줄의 끝을 읽고, 접수 방법이나 발표일은 읽지 않는다', () => {
  const at = (body, postedAt = '2026-12-10') => {
    const { status, date } = parseBoardDeadline(body, { today, postedAt });
    return [status, date];
  };
  assert.deepEqual(at('1. 모집인원: 3명\n2. 접수기간 : 2026. 12. 14.(월) ~ 12. 28.(월) 18:00\n3. 합격자 발표 : 2027. 1. 5.'), ['dated', '2026-12-28']);
  assert.deepEqual(at('신청기한: 1월 6일까지'), ['dated', '2027-01-06'], '12월 글의 1월은 다음 해다');
  assert.deepEqual(at('접수방법: 2026. 12. 30. 방문'), ['unknown', null]);
});

test('마감일: 태어난 날 같은 대상의 조건은 마감일이 아니고, 열린 하반기는 끝난 것이 아니다', () => {
  for (const text of ['2026-12-31까지 출생아 대상', '2026.12.31.까지 전입한 세대', '2026년 10월(하반기~)', '2026.1.1.~6.30.(상반기), 하반기는 7월 이후 모집']) assert.deepEqual(read(text), ['unknown', null], text);
});
