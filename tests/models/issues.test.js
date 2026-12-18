import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GEEKNEWS_FEED, HN_ITEM, aiTitlePattern, collectIssues, matchGeekNews, pickStories, readGeekNews, topComments } from '../../src/models/issues.js';
import { createIssues } from '../../src/core/issues.js';

const companies = [{ key: 'openai', name: 'OpenAI' }, { key: 'xai', name: 'xAI', aliases: ['Grok'] }];
const hit = (id, title, points, over = {}) => ({ objectID: String(id), title, points, num_comments: points / 2, url: `https://example.com/${id}`, created_at: '2026-12-15T00:00:00Z', ...over });

test('이슈: AI 글만 점수 순으로 고르고, 같은 글은 한 번만', () => {
  const pattern = aiTitlePattern(companies);
  const picked = pickStories([
    hit(1, 'Skydive', 1689, { url: 'https://openai.com/index/meet-skydive/' }),
    hit(2, 'OpenAI ships Skydive for Mac', 900),
    hit(3, 'A new sorting algorithm', 3000),
    hit(4, 'Opensky – Open-source alternative to OpenAI Skydive', 494),
    hit(5, 'OpenAI ships Skydive for Mac', 300, { url: 'https://example.com/2' }),
    hit(6, 'Claude tips', 50),
  ], { pattern, minPoints: 100, count: 3 });
  assert.deepEqual(picked.map((story) => story.id), ['2', '4'], '사이트 목록 없이는 제목으로만');
  assert.ok(!pattern.test('A new sorting algorithm'));
  assert.ok(pattern.test('Grok 5 is out'));
  assert.ok(!pattern.test('Daisy chain'), '"AI"는 낱말일 때만');
});

test('이슈: 해커뉴스 댓글과 GeekNews 피드를 읽는다', () => {
  const comments = topComments({ children: [{ type: 'comment', text: 'It&#x27;s <i>fast</i>' }, { type: 'comment', text: '' }, { type: 'story' }] });
  assert.deepEqual(comments, ["It's fast"]);
  const feed = `<feed><entry><title><![CDATA[OpenAI Skydive 공개]]></title><id>https://news.hada.io/topic?id=1</id><content type='html'><![CDATA[<ul><li>Mac 화면을 보고 조작</li></ul>]]></content></entry><entry><title>잘못된 주소</title><id>https://evil.example/x</id></entry></feed>`;
  const entries = readGeekNews(feed);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].summary, 'Mac 화면을 보고 조작');
  assert.equal(matchGeekNews({ title: 'Meet Skydive by OpenAI' }, entries)?.url, 'https://news.hada.io/topic?id=1');
  assert.equal(matchGeekNews({ title: 'OpenAI news' }, entries), null, '회사 이름만 같으면 같은 이야기가 아니다');
});

function fakeHttp() {
  const asked = [];
  return {
    asked,
    getJson: async (url) => {
      asked.push(url);
      if (url.startsWith(HN_ITEM)) return { children: [{ type: 'comment', text: '보안이 걱정된다' }, { type: 'comment', text: 'Very convenient' }] };
      return { hits: [hit(1, 'Skydive: ChatGPT can use your Mac', 1689)] };
    },
    getText: async (url) => (url === GEEKNEWS_FEED ? '<feed></feed>' : ''),
  };
}
const memoryCache = () => {
  const values = new Map();
  return { get: (key) => (values.has(key) ? { value: values.get(key) } : null), set: (key, value) => values.set(key, value) };
};

test('이슈: AI의 답 가운데 자료에 없는 숫자와 한국어가 아닌 설명은 버린다', async () => {
  const claude = {
    enabled: true,
    ask: async ({ prompt }) => {
      assert.ok(prompt.includes('Skydive') && prompt.includes('보안이 걱정된다'));
      return { items: [{ n: 1, name: 'OpenAI Skydive', what: 'Mac 화면을 보고 조작', good: '편하다는 평이 많음', worry: '사용자 500만 명이 걱정함' }] };
    },
  };
  const result = await collectIssues({ http: fakeHttp(), claude, cache: memoryCache(), config: { companies }, issues: createIssues(), today: '2026-12-17' });
  assert.equal(result.status, 'ok');
  const [item] = result.items;
  assert.equal(item.name, 'OpenAI Skydive');
  assert.equal(item.what, 'Mac 화면을 보고 조작');
  assert.equal(item.worry, '', '자료에 없는 숫자');
  assert.equal(item.points, 1689);
  assert.equal(item.hnUrl, 'https://news.ycombinator.com/item?id=1');
});

test('이슈: 해커뉴스에 닿지 못하면 막힌 곳에 적고 빈 목록으로 간다', async () => {
  const issues = createIssues();
  const http = { getJson: async () => { throw new Error('down'); }, getText: async () => '' };
  const result = await collectIssues({ http, claude: { enabled: false }, cache: memoryCache(), config: { companies }, issues, today: '2026-12-17' });
  assert.equal(result.status, 'failed');
  assert.match(issues.list[0].name, /해커뉴스/);
});

test('이슈: 제목에 AI 낱말이 없어도 AI 회사 사이트의 글이면 고른다', () => {
  const picked = pickStories([hit(1, 'Skydive', 1689, { url: 'https://openai.com/index/meet-skydive/' }), hit(2, 'Skydive', 900, { url: 'https://fakeopenai.com/x' })],
    { pattern: aiTitlePattern(companies), minPoints: 100, count: 3, sites: ['openai.com'] });
  assert.deepEqual(picked.map((story) => story.id), ['1']);
});
