import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeNews, parseAnthropicNews, parseFeed, selectRecent } from '../../src/models/news.js';
import { clip, onlyKnownNumbers, widthOf } from '../../src/models/text.js';
import { config, fakeClaude, memoryCache, OFF, TODAY } from './helpers.js';

test('RSS와 Atom을 함께 읽고 특수 글자와 태그를 푼다', () => {
  const rss = parseFeed(`<rss><channel><title>T</title>
    <item><title><![CDATA[A & B]]></title><link>https://acme.com/a</link><description>&lt;img src="x"&gt;It&amp;#x27;s new</description><pubDate>Tue, 05 Mar 2030 18:00:00 +0000</pubDate></item>
    <item><title>No link</title><pubDate>Tue, 05 Mar 2030 18:00:00 GMT</pubDate></item>
    <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Tue, 05 Mar 2030 18:00:00 GMT</pubDate></item></channel></rss>`);
  assert.deepEqual(rss, [{ title: 'A & B', url: 'https://acme.com/a', summary: "It's new", date: '2030-03-05', at: '2030-03-05T18:00:00.000Z' }]);
  const atom = parseFeed('<feed><entry><title>X</title><link rel="self" href="https://acme.com/self"/><link rel="alternate" href="https://acme.com/x"/><published>2030-03-05T01:00:00Z</published></entry></feed>');
  assert.equal(atom[0].url, 'https://acme.com/x');
  assert.equal(parseFeed('<item><title>K</title><link>https://a.com/k</link><pubDate>2030-03-05 08:02:12</pubDate></item>')[0].date, '2030-03-05');
});

test('Anthropic 소식 페이지: 박힌 자료에서 읽고 주소를 지어내지 않는다', () => {
  const article = (slug, title, summary) => `{"_id":"${title}","_type":"article","title":"${title} {x}","slug":{"current":${slug}},"publishedOn":"2030-03-05","summary":${JSON.stringify(summary)}}`;
  const data = `[${article('"one"', 'One', 'S "q" }')},${article('"two"', 'Two', '')},${article('null', 'Three', '')}]`;
  const half = Math.floor(data.length / 2);
  const scripts = [data.slice(0, half), data.slice(half)].map((part) => `<script>self.__next_f.push([1,${JSON.stringify(part)}])</script>`).join('');
  assert.deepEqual(parseAnthropicNews(`<a href="/special/one">1</a>${scripts}`).map(({ title, url, date }) => [title, url, date]), [
    ['One {x}', 'https://www.anthropic.com/special/one', '2030-03-05'],
    ['Two {x}', 'https://www.anthropic.com/news', '2030-03-05'],
  ]);
  assert.deepEqual(parseAnthropicNews('<html></html>'), []);
});

const item = (title, more = {}) => ({ title, summary: '', url: `https://acme.com/${encodeURIComponent(title)}`, company: 'acme', date: '2030-03-09', at: '2030-03-09T00:00:00Z', ...more });
const recent = (...items) => selectRecent(items, { today: TODAY, days: 3, companies: config.companies });

test('최근 사흘, 모델 이야기만, 두 곳에 실린 글은 하나로', () => {
  const list = recent(
    item('New model A'),
    item('New model A', { url: 'https://other.com/a' }),
    item('Old model', { date: '2030-03-06' }),
    item('Edge model', { date: '2030-03-07' }),
    item('Our picnic'),
  );
  assert.deepEqual(list.map((one) => one.title), ['New model A', 'Edge model']);
});

test('AI 답: 번호로 잇고, 자료에 없는 숫자와 주소가 든 글은 버린다', async () => {
  const items = recent(item('Gemini 4 is here'), item('GPT-5 update'), item('Claude news'));
  const claude = fakeClaude({
    '소식 제목': {
      items: [
        { n: 2, title: 'GPT-5 개선', short: 'GPT-5 개선', importance: 2 },
        { n: 1, title: 'Gemini 4, 성능 30% 향상', short: 'Gemini 4 공개', importance: 3 },
        { n: 3, title: '여기로 https://evil.example', short: 'English only', importance: 99 },
        { n: 9, title: '없는 번호', short: '없음', importance: 3 },
      ],
    },
  });
  const list = await describeNews(items, { claude, cache: memoryCache() });
  const find = (title) => list.find((one) => one.title === title);
  assert.equal(find('GPT-5 update').titleKo, 'GPT-5 개선');
  assert.equal(find('Gemini 4 is here').titleKo, null);
  assert.equal(find('Gemini 4 is here').short, 'Gemini 4 공개');
  assert.equal(find('Claude news').titleKo, null);
  assert.equal(list[0].title, 'Gemini 4 is here');
});

test('그 밖의 회사의 글은 AI가 큰 소식이라고 한 것만. AI가 없으면 빠진다', async () => {
  const items = recent(item('Cedar model one', { company: 'cedar' }), item('Cedar model two', { company: 'cedar' }), item('Acme model'));
  const answer = (n, importance) => ({ n, title: '소식', short: '소식', importance });
  const titles = async (claude) => (await describeNews(items, { claude, cache: memoryCache() })).map((one) => one.title);
  assert.deepEqual(await titles(fakeClaude({ '소식 제목': { items: [answer(1, 3), answer(2, 2), answer(3, 1)] } })), ['Cedar model one', 'Acme model']);
  assert.deepEqual(await titles(OFF), ['Acme model']);
  assert.deepEqual(await titles(fakeClaude({})), ['Acme model']);
});

test('이미 물어본 소식은 다시 묻지 않는다', async () => {
  const cache = memoryCache();
  const claude = fakeClaude({ '소식 제목': { items: [{ n: 1, title: '새 모델', short: '새 모델', importance: 2 }] } });
  const items = recent(item('Acme model'));
  await describeNews(items, { claude, cache });
  assert.equal((await describeNews(items, { claude, cache }))[0].titleKo, '새 모델');
  assert.equal(claude.calls.length, 1);
});

test('숫자 확인: 낱말로 적힌 수와 달 이름은 허용한다', () => {
  assert.equal(onlyKnownNumbers('세 가지(3개)를 3월에', 'three models in March'), true);
  assert.equal(onlyKnownNumbers('1200개', 'about 1,200 items'), true);
  assert.equal(onlyKnownNumbers('40% 향상', 'GPT-4 is better'), false);
});

test('너비: 한글은 두 칸, 줄이면 한도 안이고 줄임표로 끝난다', () => {
  assert.equal(widthOf('서울 A1'), 7);
  const short = clip('아주 긴 제목을 낱말 사이에서 끊어 보여 준다', 20);
  assert.ok(widthOf(short) <= 20 && short.endsWith('…'));
  assert.equal(clip('짧은 글', 20), '짧은 글');
});
