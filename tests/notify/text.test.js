import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clip, clipWidth, dayLabel, oneLine, plainWords, webUrl, width } from '../../src/notify/text.js';
import { packLines } from '../../src/notify/pack.js';

test('이모지와 조합형 한글을 중간에서 자르지 않는다', () => {
  const family = '👨‍👩‍👧‍👦';
  for (let limit = 1; limit < 60; limit += 1) {
    const cut = clip(`${family}가족${family}지원${family}사업 안내`, limit);
    assert.ok(cut.length <= limit, `${limit}: ${cut.length}`);
    assert.ok(cut.isWellFormed());
    assert.ok(!cut.replaceAll(family, '').includes('\u200d'), `${limit}: 가족 이모지가 갈라졌다`);
  }
  assert.equal(clip('청년월세'.normalize('NFD'), 10), '청년월세');
});

test('낱말 사이에서 끊고 줄임표를 붙인다', () => {
  assert.equal(clip('청년 구직활동 지원금', 10), '청년 구직활동…');
  assert.equal(clip('짧은 글', 10), '짧은 글');
  assert.equal(clip('띄어쓰기없이아주긴이름', 6), '띄어쓰기없…');
});

test('너비는 한글과 이모지를 두 칸으로 잰다', () => {
  assert.equal(width('가A1'), 4);
  assert.equal(width('👍'), 2);
  assert.ok(width(clipWidth('가나다라마바사', 7)) <= 7);
});

test('보이지 않는 글자와 줄바꿈을 없앤다', () => {
  assert.equal(oneLine('가\u200b나\u202e다\n\t라'), '가나다 라');
  assert.equal(plainWords('보기 https://example.com/a 끝'), '보기 example.com/a 끝');
});

test('웹 주소만 링크로 쓴다', () => {
  assert.equal(webUrl('https://www.gov.kr/a?b=1&c=(2)'), 'https://www.gov.kr/a?b=1&c=%282%29');
  for (const bad of ['file:///C:/a.html', 'C:\\a.html', 'javascript:alert(1)', '', null, 'https://a:b@example.com/', `https://example.com/${'a'.repeat(700)}`]) {
    assert.equal(webUrl(bad), null);
  }
});

test('날짜와 요일', () => {
  assert.equal(dayLabel('2026-12-17'), '12월 17일(목)');
  assert.equal(dayLabel('2027-01-01', { weekday: false }), '1월 1일');
});

test('줄을 한도 안에서 나누고 하나도 빠뜨리지 않는다', () => {
  const rows = Array.from({ length: 50 }, (_, n) => ({ text: `${n}번 줄`, item: n }));
  const pages = packLines(rows, { limit: 40 });
  assert.ok(pages.every((page) => page.text.length <= 40));
  assert.deepEqual(pages.flatMap((page) => page.rows.map((row) => row.item)), rows.map((row) => row.item));
});
