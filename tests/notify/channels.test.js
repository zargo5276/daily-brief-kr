import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardSize, escapeDiscord, renderDiscord } from '../../src/notify/discord.js';
import { discordChannelLink, renderKakao } from '../../src/notify/kakao.js';
import { composeDaily, composeList } from '../../src/notify/messages.js';
import { renderText } from '../../src/notify/outbox.js';
import { escapeSlack, renderSlack } from '../../src/notify/slack.js';
import { benefit, hasBrokenEmoji, modelsOf } from './helpers.js';

const today = '2026-12-17';
const daily = { date: today, models: modelsOf(today), benefits: 'ok', waiting: 0 };
const group = (match, check = []) => ({ match, check });
const many = (count, over, from = 0) => Array.from({ length: count }, (_, n) => benefit(from + n, typeof over === 'function' ? over(n) : over));
const long = '👨‍👩‍👧‍👦아주 긴 지원사업 이름 '.repeat(40);

function checkDiscord(pages) {
  for (const { body } of pages) {
    assert.ok(body.content.length <= 2_000);
    assert.ok(body.embeds.length <= 10);
    assert.ok(body.embeds.reduce((sum, embed) => sum + cardSize(embed), 0) <= 6_000);
    for (const embed of body.embeds) {
      assert.ok(embed.description.length >= 1 && embed.description.length <= 4_096, `${embed.title}: ${embed.description.length}`);
      assert.ok(!embed.title || embed.title.length <= 256);
      assert.ok(!hasBrokenEmoji(embed.description));
    }
    assert.ok(body.content || body.embeds.length);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
  }
}

function checkSlack(pages) {
  for (const { body } of pages) {
    assert.ok(body.blocks.length <= 50);
    assert.ok(body.text.length > 0 && body.text.length <= 4_000);
    for (const block of body.blocks) {
      if (block.type === 'section') assert.ok(block.text.text.length >= 1 && block.text.text.length <= 3_000);
      if (block.type === 'header') assert.ok(block.text.text.length >= 1 && block.text.text.length <= 150);
      assert.ok(!hasBrokenEmoji(JSON.stringify(block)));
    }
  }
}

function checkKakao(pages) {
  assert.ok(pages.length >= 1 && pages.length <= 2);
  for (const { body: { text, link } } of pages) {
    assert.ok(text.length >= 1 && text.length <= 200, `${text.length}자`);
    assert.ok(!hasBrokenEmoji(text));
    assert.ok(link.web_url.startsWith('https://'));
  }
  return pages.map((page) => page.body.text).join('\n\n');
}

const links = (pages) => JSON.stringify(pages.map((page) => page.body));

test('글이 아무리 길고 많아도 채널마다의 한도를 지킨다', () => {
  const over = { title: long, reason: long, agency: long, date: '2026-12-19', link: `https://example.com/${'*'.repeat(150)}` };
  const models = modelsOf(today, {
    digest: [long, long, long], upcoming: { items: many(6).map(() => ({ name: long, company: 'Google', when: long, change: long, url: 'https://blog.google/x', kind: 'press' })) },
    news: many(20).map((_, n) => ({ title: long, titleKo: `${n} ${long}`, company: { name: 'OpenAI' }, date: today, url: `https://openai.com/${n}` })),
  });
  const notes = Array.from({ length: 8 }, () => ({ text: long, short: long }));
  for (const plan of [
    { daily: { ...daily, models }, newBenefits: group(many(200, over), many(100, over, 500)), closing: many(40, over, 900) },
    { daily: { ...daily, models }, newBenefits: null, closing: [] },
    { daily: null, newBenefits: group(many(1, over)), closing: [] },
  ]) {
    const message = composeDaily(plan, { notes });
    checkDiscord(renderDiscord(message));
    checkSlack(renderSlack(message));
    checkKakao(renderKakao(message));
  }
  const list = composeList({ month: '2026-12', first: false, resumed: false, pending: 3, ...group(many(300, over), many(50, over, 500)) });
  checkDiscord(renderDiscord(list));
  checkSlack(renderSlack(list));
  checkKakao(renderKakao(list));
});

test('이달의 목록은 돈이 되는 것부터 정한 수만큼 싣고, 나머지는 건수로 적는다', () => {
  const match = [...many(20, (n) => ({ title: `돈 사업 ${n}호`, tier: 'money' })), ...many(30, (n) => ({ title: `서비스 사업 ${n}호`, tier: 'support' }), 100), ...many(9, (n) => ({ title: `견학 사업 ${n}호`, tier: 'info' }), 200)];
  const check = [...many(40, (n) => ({ title: `확인 사업 ${n}호`, verdict: 'check', tier: 'money' }), 300), ...many(7, (n) => ({ title: `확인 서비스 ${n}호`, verdict: 'check', tier: 'support' }), 400)];
  const message = composeList({ month: '2026-12', first: false, resumed: false, pending: 0, ...group(match, check) });
  assert.match(message.lead, /맞는 것 59건\(돈이 되는 것 20건\), 확인할 것 47건/);
  assert.match(message.notes[0].text, /서비스와 대출 7건, 견학과 안내 9건은 결과 페이지에/);
  const shown = [...match.slice(0, 12), ...match.slice(20, 28), ...check.slice(0, 8)];
  for (const render of [renderDiscord, renderSlack]) {
    const pages = render(message);
    const text = links(pages);
    assert.deepEqual(pages.flatMap((page) => page.ids), shown.map((item) => item.id));
    for (const rest of [8, 22, 32]) assert.ok(text.includes(`그 밖에 ${rest}건`), String(rest));
    assert.ok(!text.includes('견학 사업'));
    assert.equal(text.split('원문을 확인해 주세요').length - 1, 1);
  }
});

test('자료 글의 호출, 꾸밈, 링크 문법이 작동하지 않는다', () => {
  const title = '@everyone <!channel> <@123> **굵게** [눌러요](https://bad.example) `코드` ~~취소~~ _기울임_';
  const plan = { daily, newBenefits: group([benefit(1, { title, reason: title })]), closing: [] };
  const message = composeDaily(plan);
  const card = renderDiscord(message)[0].body.embeds[0].description;
  assert.ok(!/@everyone/.test(card));
  assert.ok(!/(?<!\\)\*\*굵게/.test(card));
  assert.ok(card.includes('\\[눌러요\\]'));
  assert.ok(!card.includes('https://bad.example'));
  assert.equal(escapeDiscord('1. 첫째'), '1\\. 첫째');
  assert.equal(escapeDiscord('# 제목'), '\\# 제목');

  const { body } = renderSlack(message)[0];
  const text = JSON.stringify(body);
  assert.ok(!text.includes('<!channel>') && !text.includes('<@123>') && !text.includes('https://bad.example'));
  assert.ok(text.includes('&lt;!channel&gt;'));
  assert.ok(body.blocks.filter((block) => block.type === 'section').every((block) => block.text.verbatim === true));
  assert.equal(escapeSlack('1월~3월 SWE_bench _기울임_'), '1월∼3월 SWE_bench ˍ기울임ˍ');
});

test('파일 주소는 링크가 되지 않는다', () => {
  const message = composeDaily({ daily, newBenefits: group([benefit(1, { link: 'file:///C:/page.html' })]), closing: [] });
  assert.ok(!links(renderDiscord(message)).includes('file:'));
  assert.ok(!links(renderSlack(message)).includes('file:'));
});

test('첫 줄만 읽어도 건수와 가장 급한 것을 안다', () => {
  const closing = [benefit(1, { title: '청년월세 지원', date: '2026-12-20' })].map((item) => ({ ...item, daysLeft: 3 }));
  const message = composeDaily({ daily, newBenefits: group([benefit(2)], [benefit(3, { verdict: 'check' })]), closing });
  const expected = '곧 마감 1건, 새 지원금 2건: 청년월세 지원 (3일 남음)';
  assert.equal(renderDiscord(message)[0].body.content, expected);
  assert.equal(renderSlack(message)[0].body.text, expected);
  const [ai, money] = renderKakao(message).map((page) => page.body.text.split('\n'));
  assert.equal(ai[0], '12월 17일 AI 브리핑');
  assert.deepEqual(money.slice(0, 4), ['12월 17일 지원금', '', '곧 마감 1건, 새 지원금 2건', '- 청년월세 지원 (D-3)']);
  assert.ok(money.includes('- 가상 지원사업 2') && money.includes('- 가상 지원사업 3'));
});

test('지원금이 없는 날은 AI 소식이 첫 줄이고 같은 줄을 되풀이하지 않는다', () => {
  const message = composeDaily({ daily, newBenefits: null, closing: [] });
  const [{ body }] = renderDiscord(message);
  assert.equal(body.content, 'OpenAI가 Beta 4를 모든 사용자에게 공개했습니다.');
  assert.ok(!body.embeds[0].description.includes(body.content));
  assert.ok(!links([{ body }]).includes('지원금'));
  assert.ok(!renderKakao(message)[0].body.text.includes('지원금'));
});

test('규칙으로 만든 요약이 소식 제목과 같으면 한 번만 싣는다', () => {
  const models = modelsOf(today, { digest: { lines: ['새로 올라온 모델은 없습니다.', 'OpenAI: Beta 4를 모든 사용자에게 공개', 'Anthropic: Alpha 앱에 파일 찾기 기능 추가'] } });
  const text = renderText(composeDaily({ daily: { ...daily, models }, newBenefits: null, closing: [] }));
  assert.equal(text.split('Beta 4를 모든 사용자에게 공개').length - 1, 1);
  assert.equal(text.split('파일 찾기 기능 추가').length - 1, 1);
});

test('발표 글에 이름이 나온 새 모델은 따로 적지 않는다', () => {
  const company = { name: 'OpenAI' };
  const newModels = ['Beta 4', 'Beta 4 Mini'].map((name) => ({ name, company, releasedAt: today, link: 'https://openrouter.ai/x' }));
  const text = renderText(composeDaily({ daily: { ...daily, models: modelsOf(today, { newModels }) }, newBenefits: null, closing: [] }));
  assert.ok(text.includes('새 모델: OpenAI Beta 4 Mini'));
  assert.ok(!/OpenAI Beta 4 \(/.test(text));
});

test('없는 날, 받지 못한 날, 키가 없는 날의 글이 다르다', () => {
  const text = (over) => renderText(composeDaily({ daily: { ...daily, ...over }, newBenefits: null, closing: [] }));
  const texts = [text({}), text({ benefits: 'failed' }), text({ benefits: 'no-key', first: true }), text({ empty: true }), text({ waiting: 12 })];
  assert.equal(new Set(texts).size, 5);
  assert.match(texts[1], /받지 못해/);
  assert.equal(text({ benefits: 'no-key', first: false }), texts[0]);
  const kakao = renderKakao(composeDaily({ daily: { ...daily, benefits: 'failed' }, newBenefits: null, closing: [] }));
  assert.match(kakao[0].body.text, /받지 못했습니다/);
});

test('융자는 돈이 되는 지원으로 적지 않는다', () => {
  const text = renderText(composeDaily({ daily, closing: [], newBenefits: group([
    benefit(1, { kinds: ['현금(융자)'], isMoney: false }), benefit(2, { kinds: ['서비스(의료)', '현금'], isMoney: true }),
  ]) }));
  assert.ok(!text.includes('융자'));
  assert.equal(text.split(', 현금,').length - 1, 1);
});

test('카카오톡은 새 지원금이 많아도 건수가 맞고 맞는 것이 먼저다', () => {
  const match = many(150, (n) => ({ title: `맞는 지원사업 ${n}호` }));
  const check = many(50, { verdict: 'check', title: '확인할 사업' }, 500);
  const rows = renderKakao(composeDaily({ daily, newBenefits: group(match, check), closing: [] }))[1].body.text.split('\n');
  assert.equal(rows[2], '새 지원금 200건');
  assert.equal(rows[3], '- 맞는 지원사업 0호', '맞는 것이 먼저');
});

test('카카오톡은 날짜 제목과 짧은 줄로 보내고 글을 자르지 않는다', () => {
  const models = modelsOf(today, { news: [
    { title: 'x', titleKo: `${'아주 긴 제목 '.repeat(10)}`, company: { name: 'Google' }, date: today, url: 'https://blog.google/a' },
    { title: 'y', titleKo: 'Google, 음악 생성 모델 Lyria 4 공개', company: { name: 'Google' }, date: today, url: 'https://blog.google/b' },
  ] });
  const message = composeDaily({ daily: { ...daily, models }, newBenefits: group([benefit(1, { title: `${'아주 긴 지원사업 '.repeat(8)}(경산시)` })]), closing: [] },
    { notes: [{ text: '막힌 곳 1곳. 경산시 고시공고', short: '막힌 곳 1곳: 경산시 고시공고', quiet: true }] });
  const text = checkKakao(renderKakao(message));
  assert.deepEqual(text.split('\n'), [
    '12월 17일 AI 브리핑', '',
    '- 최신 모델: Alpha 2.1 (Anthropic)',
    '- 출시 예정 1개: Gamma 5',
    '- 소식: Google, 음악 생성 모델 Lyria 4 공개',
    '',
    '12월 17일 지원금', '',
    '새 지원금 1건',
  ], '너무 긴 이름은 자르지 않고 빼며, 건수는 남는다');
  assert.ok(!text.includes('…'));
  assert.ok(!text.includes('막힌 곳'), '출처 하나가 막힌 것은 디스코드에만');
});

test('카카오톡 목록은 달 제목, 건수, 이름과 남은 날이다', () => {
  const monthly = { month: '2026-12', first: true, resumed: false, pending: 0,
    match: [benefit(1, { title: '청년 일경험 지원' }), { ...benefit(2, { title: '항공산업분야 취업지원 프로그램(경산)', date: '2026-12-29' }), daysLeft: 12 }],
    check: [benefit(3, { verdict: 'check', title: '확인할 사업' })] };
  const text = checkKakao(renderKakao(composeList(monthly)));
  assert.deepEqual(text.split('\n'), ['12월 지원금', '', '조건 맞음 2건, 확인 필요 1건', '- 청년 일경험 지원', '- 항공산업분야 취업지원 프로그램(경산) (D-12)', '- 확인할 사업']);
});

test('카카오톡 단추는 디스코드 채널을 열고, 디스코드가 없으면 정부24를 연다', async () => {
  const link = { url: 'https://discord.com/channels/1/2', label: '디스코드 열기', button: '디스코드 열기' };
  const [{ body }] = renderKakao(composeDaily({ daily, newBenefits: null, closing: [] }, { link }));
  assert.equal(body.button_title, '디스코드 열기');
  assert.equal(body.link.web_url, 'https://discord.com/channels/1/2');
  assert.equal(renderKakao(composeDaily({ daily, newBenefits: null, closing: [] }))[0].body.button_title, '정부24 열기');
  const hook = 'https://discord.com/api/webhooks/1234567890/sample';
  const answer = (json, ok = true) => async () => (ok ? Response.json(json) : new Response('no', { status: 404 }));
  assert.equal((await discordChannelLink({ DISCORD_WEBHOOK_URL: hook }, { fetch: answer({ guild_id: '111111111111', channel_id: '222222222222' }) })).url, 'https://discord.com/channels/111111111111/222222222222');
  assert.equal((await discordChannelLink({ DISCORD_WEBHOOK_URL: hook }, { fetch: answer({}, false), sleep: async () => {} })).url, 'https://discord.com/app');
  assert.equal(await discordChannelLink({ DISCORD_WEBHOOK_URL: '' }), null);
});

test('AI 소식을 받지 못해도 글은 나간다', () => {
  for (const models of [null, undefined, {}, { status: 'failed', digest: [], news: null }]) {
    const message = composeDaily({ daily: { ...daily, models }, newBenefits: null, closing: [] });
    checkDiscord(renderDiscord(message));
    checkSlack(renderSlack(message));
    assert.match(checkKakao(renderKakao(message)), /받지 못했습니다/);
  }
});

test('디스코드는 공식 소식을 빠짐없이 싣고, 넘치면 다음 글로 잇는다', () => {
  const news = Array.from({ length: 25 }, (_, n) => ({ title: `News ${n}`, titleKo: `소식 제목 ${n}번, 꽤 긴 설명이 붙은 한국어 제목입니다`, kind: '새 기능', what: '하는 일', company: { name: 'OpenAI' }, date: today, url: `https://openai.com/news/${n}` }));
  const pages = renderDiscord(composeDaily({ daily: { ...daily, models: modelsOf(today, { news }) }, newBenefits: null, closing: [] }));
  checkDiscord(pages);
  const all = JSON.stringify(pages.map((page) => page.body));
  for (let n = 0; n < 25; n += 1) assert.ok(all.includes(`https://openai.com/news/${n}`), `소식 ${n}`);
  assert.ok(all.includes('새 기능'));
});

test('카카오톡 소식 줄은 이름표와 하는 일을 붙인다', () => {
  const news = [{ title: 'x', titleKo: 'OpenAI, ChatGPT가 Mac 화면을 보고 조작하는 Skydive 공개', short: 'Skydive', kind: '새 기능', what: 'Mac 화면을 보고 조작', company: { name: 'OpenAI' }, date: today, url: 'https://openai.com/a' }];
  const text = checkKakao(renderKakao(composeDaily({ daily: { ...daily, models: modelsOf(today, { news }) }, newBenefits: null, closing: [] })));
  assert.ok(text.split('\n').includes('- 새 기능: OpenAI Skydive, Mac 화면을 보고 조작'), text);
});

test('오늘의 이슈는 카카오톡 맨 위 한 줄과 디스코드 카드로 간다', () => {
  const issues = { status: 'ok', items: [{ name: 'OpenAI Skydive', title: 'Skydive', url: 'https://openai.com/index/meet-skydive/', hnUrl: 'https://news.ycombinator.com/item?id=1', points: 1689, comments: 1477, what: 'Mac 화면을 보고 조작', good: '편하다는 평', worry: '보안 걱정', geeknews: { title: 'Skydive', url: 'https://news.hada.io/topic?id=1' }, by: 'ai' }] };
  const message = composeDaily({ daily: { ...daily, models: modelsOf(today, { issues }) }, newBenefits: null, closing: [] });
  const kakao = checkKakao(renderKakao(message)).split('\n');
  assert.equal(kakao[0], '12월 17일 AI 브리핑');
  assert.equal(kakao[2], '- 이슈: OpenAI Skydive, Mac 화면을 보고 조작 (댓글 1,477개)');
  const pages = renderDiscord(message);
  checkDiscord(pages);
  const card = pages[0].body.embeds.find((embed) => embed.title === '오늘의 이슈');
  assert.ok(card.description.includes('좋게 본 점: 편하다는 평') && card.description.includes('걱정한 점: 보안 걱정'));
  assert.ok(card.description.includes('(https://news.ycombinator.com/item?id=1)') && card.description.includes('GeekNews'));
});
