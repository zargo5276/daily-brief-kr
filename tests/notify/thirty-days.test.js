// 30일을 날짜만 바꿔 가며 실행해, 채널마다 빠지거나 두 번 간 알림이 없는지 센다.
// NOTIFY_SIM=1을 주면 날마다 무엇이 갔는지 표로 보여 준다.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addDays, daysBetween } from '../../src/core/time.js';
import { channelsDue, sendNotifications } from '../../src/notify/index.js';
import { TOKEN, allChannels, benefit, benefitsOf, day, fakeMessengers, memoryStores, modelsOf } from './helpers.js';

const START = '2026-12-17';
const dateOf = (n) => addDays(START, n);
const id = (n) => `gov24:${String(n).padStart(6, '0')}`;

// from: 자료에 올라온 날, date: 마감일, judged: 판정이 끝난 날, mark: 신청함이나 숨김으로 표시한 날
const CATALOG = [
  { n: 1, from: 0 }, { n: 2, from: 0, date: dateOf(2) }, { n: 3, from: 0, date: dateOf(11) }, { n: 4, from: 0, verdict: 'check' },
  { n: 5, from: 0, date: dateOf(20) }, { n: 6, from: 0 }, { n: 7, from: 0 }, { n: 8, from: 0 }, { n: 9, from: 0 }, { n: 10, from: 0 }, { n: 11, from: 0 },
  { n: 12, from: 0, judged: 4 }, // 첫날에는 판정하지 못함
  { n: 13, from: 0, mark: 0 }, // 이미 신청함
  { n: 14, from: 2 }, { n: 15, from: 2, verdict: 'check' },
  { n: 16, from: 5 }, // 디스코드가 첫 실행에 실패한 날
  { n: 17, from: 8 }, // 실행하지 않은 날
  { n: 18, from: 10 }, // 자료를 받지 못한 날
  { n: 19, from: 12, date: dateOf(14) }, // 새로 찾았는데 마감이 임박
  { n: 20, from: 15 }, // 달이 바뀐 날
  { n: 21, from: 18 }, // 카카오톡이 하루 종일 실패한 날
  { n: 22, from: 21 }, // 디스코드가 답을 주지 않은 날
  { n: 23, from: 24, date: dateOf(27), mark: 25 }, // 알린 뒤 신청함
];
const SKIPPED = 8; // 컴퓨터를 켜지 않은 날. 3번 지원금의 마감 사흘 전이기도 하다
const DISCORD_FAILS = 5;
const NO_DATA = 10;
const KAKAO_DOWN = 18;
const DISCORD_SILENT = 21;

const name = (n) => `가상지원${String(n).padStart(2, '0')}호`;
function catalogOn(n) {
  const items = CATALOG.filter((row) => row.from <= n && (!row.date || row.date >= dateOf(n))).map((row) => benefit(row.n, {
    title: name(row.n), date: row.date, verdict: row.verdict ?? 'match', pending: (row.judged ?? 0) > n,
    daysLeft: row.date ? daysBetween(dateOf(n), row.date) : null,
  }));
  const marks = Object.fromEntries(CATALOG.filter((row) => row.mark !== undefined && row.mark <= n).map((row) => [id(row.n), { status: 'applied' }]));
  return { items, marks };
}

// 받은 글을 사람이 읽듯 나눈다: 어느 묶음에 어떤 이름이 있는지.
function readPost({ channel, body }) {
  const text = channel === 'kakao' ? body.text
    : [body.content, ...body.embeds.map((embed) => `${embed.title}\n${embed.description}`)].join('\n');
  const names = text.match(/가상지원\d\d호/g) ?? [];
  if (/^(지금 신청할 수 있는 지원금|\d+월 지원금 목록|\d+월 지원금\n)/.test(text)) return { kind: 'list', names: [...new Set(names)] };
  // 카카오톡은 건수와 첫 이름만 싣는다. 이름 대신 건수로 견준다.
  if (channel === 'kakao') {
    const count = (label) => Number(new RegExp(`${label} (\\d+)건`).exec(text)?.[1] ?? 0);
    return { kind: 'daily', closingCount: count('곧 마감'), freshCount: count('새 지원금'), ai: /- (최신 모델|새 모델)/.test(text) };
  }
  const after = (heading) => {
    const at = text.search(new RegExp(`^\\*?${heading} \\d+건`, 'm'));
    return at < 0 ? [] : text.slice(at).split(/^\*?(?:AI 소식 \d|새 지원금 \d|알림$)/m).filter(Boolean)[0].match(/가상지원\d\d호/g) ?? [];
  };
  return { kind: 'daily', closing: [...new Set(after('곧 마감'))], fresh: [...new Set(freshPart(text))], ai: text.includes('AI 소식 ') };
}
function freshPart(text) {
  const part = /^\*?새 지원금 \d+건[^]*?(?=^\*?AI 소식 \d)/m.exec(text.split('\n').slice(1).join('\n'));
  return part?.[0].match(/가상지원\d\d호/g) ?? [];
}

test('30일 동안 빠지거나 두 번 간 알림이 없다', async () => {
  let dayNo = 0;
  let round = 0;
  const server = await fakeMessengers((channel) => {
    if (channel === 'discord' && dayNo === DISCORD_FAILS && round === 0) return { status: 500, body: { message: 'server_error' } };
    if (channel === 'kakao' && dayNo === KAKAO_DOWN) return { status: 500, body: { msg: 'internal', code: -1 } };
    if (channel === 'discord' && dayNo === DISCORD_SILENT) return 'drop';
    return undefined;
  });
  const { openStore } = memoryStores({ 'kakao-token': TOKEN });
  const outboxDir = mkdtempSync(join(tmpdir(), 'brief-sim-'));
  const settings = allChannels();
  const posts = [];
  const runs = [];

  try {
    for (dayNo = 0; dayNo < 30; dayNo += 1) {
      if (dayNo === SKIPPED) continue;
      const { items, marks } = catalogOn(dayNo);
      // 예약이 하루에 세 번 부른다. 할 일이 남은 채널만 다시 간다.
      for (round = 0; round < 3; round += 1) {
        const now = day(dateOf(dayNo), `${String(7 + round * 4).padStart(2, '0')}:10`);
        const due = channelsDue({ settings, now, openStore });
        const before = server.got.length;
        const result = await sendNotifications({
          settings, now, marks, models: modelsOf(dateOf(dayNo)), openStore, outboxDir, fetch: server.fetch, sleep: async () => {},
          benefits: dayNo === NO_DATA ? { status: 'failed', items: [] } : benefitsOf(items),
          at: () => Date.parse(`${dateOf(dayNo)}T00:00:00Z`),
        });
        const arrived = server.got.slice(before).filter((post) => post.channel !== 'token' && (post.ok || (post.channel === 'discord' && dayNo === DISCORD_SILENT)));
        if (due.length === 0) assert.equal(arrived.length, 0, `${dateOf(dayNo)} ${round + 1}번째 실행`);
        for (const post of arrived) posts.push({ dayNo, round, channel: post.channel, ...readPost(post), notes: JSON.stringify(post.body) });
        runs.push({ dayNo, round, states: result.results.map((item) => `${item.channel}:${item.status}`).join(' ') });
      }
    }
  } finally {
    server.close();
    rmSync(outboxDir, { recursive: true, force: true });
  }

  if (process.env.NOTIFY_SIM) {
    for (const post of posts) {
      const parts = post.kind === 'list' ? [`목록 ${post.names.length}건(${post.names.join(' ').replaceAll('가상지원', '')})`]
        : [post.ai ? 'AI 소식' : '짧은 알림', post.fresh.length ? `새 지원금 ${post.fresh.join(' ')}` : '', post.closing.length ? `곧 마감 ${post.closing.join(' ')}` : ''];
      console.log(`${dateOf(post.dayNo)} ${post.round + 1}번째 ${post.channel.padEnd(7)} ${parts.filter(Boolean).join(' / ')}`);
    }
  }

  const pending = new Set(CATALOG.filter((row) => row.judged).map((row) => row.n));
  // 카카오톡: 이름 하나하나 대신, 한 달 동안 알린 새 지원금과 마감의 합이 디스코드와 같은지 본다(빠지거나 두 번 간 것이 없다).
  const sum = (channel, key) => posts.filter((post) => post.channel === channel && post.kind === 'daily').reduce((total, post) => total + post[key], 0);
  const discordDaily = posts.filter((post) => post.channel === 'discord' && post.kind === 'daily');
  assert.equal(sum('kakao', 'freshCount'), discordDaily.reduce((total, post) => total + post.fresh.length, 0), 'kakao: 새 지원금 건수의 합');
  assert.equal(sum('kakao', 'closingCount'), discordDaily.reduce((total, post) => total + post.closing.length, 0), 'kakao: 마감 건수의 합');

  for (const channel of ['kakao', 'discord']) {
    const mine = posts.filter((post) => post.channel === channel);
    const days = Array.from({ length: 30 }, (_, n) => n).filter((n) => n !== SKIPPED && !(channel === 'kakao' && n === KAKAO_DOWN));
    const daily = mine.filter((post) => post.kind === 'daily' && post.ai);
    assert.deepEqual(daily.map((post) => post.dayNo), days, `${channel}: AI 소식은 날마다 한 번`);

    const lists = mine.filter((post) => post.kind === 'list');
    assert.deepEqual([...new Set(lists.map((post) => post.dayNo))], [0, 15], `${channel}: 목록은 첫날과 달이 바뀐 날`);

    if (channel === 'kakao') continue;
    // 첫날 목록에 있던 것은 "새 지원금"으로 오지 않고, 그 뒤에 나온 것은 새 지원금, 마감 임박, 달이 바뀐 날 목록 가운데 한 곳에 처음 나온다.
    for (const row of CATALOG) {
      const fresh = mine.filter((post) => post.fresh?.includes(name(row.n)));
      const closing = mine.filter((post) => post.closing?.includes(name(row.n)));
      const label = `${channel} ${name(row.n)}`;
      const inFirstList = row.from === 0 && !pending.has(row.n) && row.mark !== 0;
      const onListDay = row.from === 15;
      const newAndUrgent = row.n === 19 || row.n === 23;
      assert.equal(fresh.length, inFirstList || onListDay || newAndUrgent || row.mark === 0 ? 0 : 1, `${label}: 새 지원금`);
      assert.equal(closing.length, row.date && row.verdict !== 'check' ? 1 : 0, `${label}: 마감`);
      for (const post of closing) assert.ok(daysBetween(dateOf(post.dayNo), row.date) <= 3 && daysBetween(dateOf(post.dayNo), row.date) >= 0, label);
      if (row.mark === 0) assert.ok(!mine.some((post) => post.notes.includes(name(row.n))), `${label}: 신청한 것은 나오지 않는다`);
      for (const post of mine) assert.ok(!post.notes.includes(name(row.n)) || post.dayNo >= Math.max(row.from, row.judged ?? 0), `${label}: 판정 전에 나오지 않는다`);
    }
    if (channel !== 'kakao') assert.ok(lists.filter((post) => post.dayNo === 15).flatMap((post) => post.names).includes(name(20)));

    const when = (n) => mine.find((post) => post.fresh?.includes(name(n)) || post.closing?.includes(name(n)))?.dayNo;
    assert.equal(when(12), 4, `${channel}: 판정이 끝난 날 알린다`);
    assert.equal(when(17), 9, `${channel}: 건너뛴 날의 것은 다음 날`);
    assert.equal(when(18), 11, `${channel}: 자료를 받지 못한 날의 것은 다음 날`);
    assert.equal(when(21), 18, `${channel}: 실패한 날의 것은 다음 날`);
    assert.equal(when(22), 21, `${channel}: 답을 듣지 못한 글은 다시 보내지 않는다`);
    assert.equal(when(5), 17, `${channel}: 마감 3일 전`);
    assert.equal(when(3), 9, `${channel}: 사흘 전에 쉬었으면 이틀 전에 알린다`);
  }
  // 디스코드가 첫 실행에 실패한 날: 그날 두 번째 실행에서 한 번만 가고, 카카오톡은 첫 실행에 간 뒤 다시 가지 않는다.
  const roundsOn = (channel) => [...new Set(posts.filter((post) => post.channel === channel && post.dayNo === DISCORD_FAILS).map((post) => post.round))];
  assert.deepEqual(roundsOn('discord'), [1]);
  assert.deepEqual(roundsOn('kakao'), [0]);
  assert.ok(posts.find((post) => post.channel === 'discord' && post.dayNo === DISCORD_SILENT + 1).notes.includes('도착했는지 확인하지 못했습니다'));
  assert.ok(posts.some((post) => post.channel !== 'kakao' && post.dayNo === KAKAO_DOWN && post.notes.includes('카카오톡으로 보내지 못했습니다')));
});
