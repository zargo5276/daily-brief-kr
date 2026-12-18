import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { openStore as openFileStore } from '../../src/core/store.js';
import { channelsDue, notifyFailure, previewNotifications, sendNotifications, sendTest } from '../../src/notify/index.js';
import { SECRETS, TOKEN, allChannels, benefit, benefitsOf, day, fakeMessengers, memoryStores, modelsOf, settingsWith } from './helpers.js';

const today = '2026-12-17';
let outboxDir;
let server;
beforeEach(() => { outboxDir = mkdtempSync(join(tmpdir(), 'brief-outbox-')); });
afterEach(() => {
  server?.close();
  server = null;
  rmSync(outboxDir, { recursive: true, force: true });
});

const discordOnly = () => settingsWith({ DISCORD_WEBHOOK_URL: SECRETS.DISCORD_WEBHOOK_URL });
const kakaoOnly = () => settingsWith({ KAKAO_REST_API_KEY: SECRETS.KAKAO_REST_API_KEY, KAKAO_CLIENT_SECRET: SECRETS.KAKAO_CLIENT_SECRET });
async function start(answer) {
  server = await fakeMessengers(answer);
  const waits = [];
  const stores = memoryStores({ 'kakao-token': TOKEN });
  const run = (over = {}) => sendNotifications({
    settings: allChannels(), benefits: benefitsOf([benefit(1)]), models: modelsOf(today), now: day(today),
    openStore: stores.openStore, outboxDir, fetch: server.fetch, sleep: async (ms) => { waits.push(ms); }, at: () => Date.parse('2026-12-17T00:00:00Z'), ...over,
  });
  return { run, waits, stores };
}
const statuses = (result) => Object.fromEntries(result.results.map((item) => [item.channel, item.status]));
const noSecrets = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const secret of [...Object.values(SECRETS), 'sample-Discord_webhook-part', 'sample-access-token', 'sample-refresh-token']) {
    assert.ok(!text.includes(secret), '비밀 값이 글에 들어 있다');
  }
};

test('두 채널에 보내고, 같은 날 다시 실행하면 보내지 않는다', async () => {
  const { run, stores } = await start();
  assert.deepEqual(statuses(await run()), { kakao: 'sent', discord: 'sent' });
  const before = server.got.length;
  const again = await run();
  assert.deepEqual(statuses(again), { kakao: 'already', discord: 'already' });
  assert.equal(again.delivered, true);
  assert.equal(server.got.length, before);
  assert.deepEqual(channelsDue({ settings: allChannels(), now: day(today), openStore: stores.openStore }), []);
  assert.deepEqual(channelsDue({ settings: allChannels(), now: day('2026-12-18'), openStore: stores.openStore }), ['kakao', 'discord']);
  assert.equal(server.of('discord')[0].url.searchParams.get('wait'), 'true');
});

test('한 채널이 실패해도 나머지는 가고, 다음 실행은 실패한 채널만 보낸다', async () => {
  let down = true;
  const { run, stores } = await start((channel) => (channel === 'kakao' && down ? { status: 500, body: { msg: 'server_error', code: -1 } } : undefined));
  const first = await run();
  assert.deepEqual(statuses(first), { kakao: 'failed', discord: 'sent' });
  assert.match(server.of('discord')[0].body.embeds.at(-1).description, /카카오톡으로 보내지 못했습니다/);
  assert.deepEqual(channelsDue({ settings: allChannels(), now: day(today), openStore: stores.openStore }), ['kakao']);
  const failedTries = server.of('kakao').length;
  down = false;
  assert.deepEqual(statuses(await run()), { kakao: 'sent', discord: 'already' });
  assert.equal(server.of('kakao').filter((item) => item.ok).length, 2);
  assert.equal(server.of('kakao').length, failedTries + 2);
  assert.equal(server.of('discord').length, 2); // 첫날은 매일 소식과 목록 두 통
  noSecrets(first);
});

test('하루에 다섯 번 실패하면 그날은 그만둔다', async () => {
  const { run, stores } = await start((channel) => (channel === 'discord' ? { status: 500 } : undefined));
  for (let n = 0; n < 5; n += 1) {
    assert.equal(channelsDue({ settings: discordOnly(), now: day(today), openStore: stores.openStore }).length, 1);
    await run({ settings: discordOnly() });
  }
  assert.deepEqual(channelsDue({ settings: discordOnly(), now: day(today), openStore: stores.openStore }), []);
});

test('429는 시키는 만큼 기다렸다가 한 번만 들어가게 다시 보낸다', async () => {
  const { run, waits } = await start((channel, _, n) => {
    if (channel === 'discord' && n === 1) return { status: 429, body: { message: 'rate limited', retry_after: 1.25, global: false } };
    if (channel === 'kakao' && n === 1) return { status: 429, headers: { 'Retry-After': '3' }, body: 'rate_limited' };
    return undefined;
  });
  assert.deepEqual(statuses(await run()), { kakao: 'sent', discord: 'sent' });
  assert.ok(waits.includes(1250) && waits.includes(3000), waits.join());
  assert.equal(server.of('discord').filter((item) => item.ok).length, 2);
  assert.equal(server.of('kakao').filter((item) => item.ok).length, 2);
});

test('너무 오래 기다리라고 하면 다음 실행으로 미룬다', async () => {
  const { run, waits } = await start((channel) => (channel === 'discord' ? { status: 429, body: { retry_after: 600 } } : undefined));
  const result = await run({ settings: discordOnly() });
  assert.equal(statuses(result).discord, 'failed', JSON.stringify(result));
  assert.ok(waits.every((ms) => ms < 60_000));
});

test('받은 뒤 연결이 끊긴 글은 다시 보내지 않고, 남긴 파일을 다음 글에서 알린다', async () => {
  const { run } = await start((channel, _, n) => (channel === 'discord' && n === 1 ? 'drop' : undefined));
  const settled = { monthly: '2026-12', lastDaily: '2026-12-16', seen: {} };
  const stores = memoryStores({ notify: { channels: { discord: settled }, notices: {} } });
  const options = { settings: discordOnly(), openStore: stores.openStore };
  const result = await run(options);
  assert.equal(statuses(result).discord, 'unsure');
  assert.equal(result.problems.length, 1);
  assert.deepEqual(statuses(await run(options)), { discord: 'already' });
  assert.equal(server.of('discord').length, 1);
  const [file] = readdirSync(outboxDir);
  assert.match(readFileSync(join(outboxDir, file), 'utf8'), /가상 지원사업 1/);
  await run({ ...options, now: day('2026-12-18') });
  assert.equal(server.of('discord').length, 2);
  assert.ok(server.of('discord')[1].body.embeds.at(-1).description.includes('도착했는지 확인하지 못했습니다'));
  assert.ok(!JSON.stringify(server.of('discord')[1].body.embeds[0]).includes('가상 지원사업 1'));
});

test('답이 늦어 끊은 글도 다시 보내지 않는다', async () => {
  const { run } = await start((channel) => (channel === 'kakao' ? 'silent' : undefined));
  const result = await run({ settings: kakaoOnly(), timeoutMs: 500 });
  assert.equal(statuses(result).kakao, 'unsure');
  assert.equal(server.of('kakao').length, 1);
});

test('보내는 도중에 프로그램이 꺼졌으면 다음 실행이 그 글을 다시 보내지 않는다', async () => {
  const { run } = await start();
  const stores = memoryStores({ notify: { notices: {}, channels: { discord: {
    monthly: '2026-12', lastDaily: '2026-12-16', seen: {},
    sending: { date: today, lead: '새 지원금 1건', text: '보내던 글', records: { lastDaily: today, seen: ['gov24:000001'], closed: {} } },
  } } } });
  await run({ settings: discordOnly(), openStore: stores.openStore });
  assert.equal(server.of('discord').length, 0);
  const record = stores.files.get('notify').channels.discord;
  assert.equal(record.sending, undefined);
  assert.equal(record.unsure.lead, '새 지원금 1건');
  assert.equal(record.doneOn, today);
});

test('연결조차 되지 않은 글은 가지 않은 것이 확실하므로 다시 보낸다', async () => {
  const { run, waits } = await start();
  let calls = 0;
  const flaky = (url, options) => {
    calls += 1;
    if (calls < 3) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    return server.fetch(url, options);
  };
  assert.equal(statuses(await run({ settings: discordOnly(), fetch: flaky })).discord, 'sent');
  assert.deepEqual(waits.slice(0, 2), [2000, 5000]);
});

test('여러 통짜리 목록이 중간에 막히면 나머지만 이어서 보낸다', async () => {
  let blockAt = 3;
  const { run } = await start((channel, _, n) => (channel === 'discord' && n === blockAt ? { status: 500 } : undefined));
  const items = Array.from({ length: 20 }, (_, n) => benefit(n, { title: `가상 지원사업 ${n}호`, tier: n < 12 ? 'money' : 'support', link: `https://example.go.kr/${'a'.repeat(500)}/${n}` }));
  const options = { settings: discordOnly(), benefits: benefitsOf(items) };
  assert.equal(statuses(await run(options)).discord, 'failed');
  blockAt = -1;
  assert.equal(statuses(await run(options)).discord, 'sent');
  const text = JSON.stringify(server.of('discord').filter((item) => item.ok).map((item) => item.body.embeds));
  for (const item of items) assert.equal(text.split(`[${item.title}]`).length - 1, 1, item.title);
  assert.equal(server.of('discord').filter((item) => item.ok && item.body.embeds[0].title.startsWith('AI 소식')).length, 1);
});

test('없어진 웹후크에는 주소를 바꿀 때까지 다시 보내지 않고, 다른 채널로 알린다', async () => {
  const { run, stores } = await start((channel) => (channel === 'discord' ? { status: 404, body: { message: 'Unknown Webhook', code: 10015 } } : undefined));
  const first = await run();
  assert.equal(statuses(first).discord, 'failed');
  assert.equal(server.of('discord').length, 1);
  const alerts = () => server.of('kakao').filter((item) => JSON.stringify(item.body).includes('디스코드로 보내지 못했습니다')).length;
  assert.equal(alerts(), 1);
  assert.equal(statuses(await run({ now: day('2026-12-18') })).discord, 'blocked');
  assert.equal(server.of('discord').length, 1);
  assert.equal(alerts(), 1);
  const changed = settingsWith({ ...SECRETS, DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/99/sample-other-part' });
  assert.ok(channelsDue({ settings: changed, now: day('2026-12-18'), openStore: stores.openStore }).includes('discord'));
});

test('웹후크 모양이 틀리면 보내지 않고, 이유에 주소가 없다', async () => {
  const { run } = await start();
  const address = 'https://discord.com.example.net/api/webhooks/1/secretpart';
  const result = await run({ settings: settingsWith({ DISCORD_WEBHOOK_URL: address }) });
  assert.equal(statuses(result).discord, 'failed');
  assert.equal(server.got.length, 0);
  assert.ok(!JSON.stringify(result).includes('secretpart'));
});

test('상대가 주소와 토큰을 되돌려 주며 실패해도 어디에도 남지 않는다', async () => {
  const echo = `${Object.values(SECRETS).join(' ')} sample-access-token-r1 sample-refresh-token-1`;
  const { run, stores } = await start((channel) => (channel === 'token' ? undefined : { status: 400, body: { message: echo, msg: echo, code: -1 } }));
  const result = await run();
  assert.deepEqual(statuses(result), { kakao: 'failed', discord: 'failed' });
  noSecrets(result);
  noSecrets(stores.files.get('notify'));
});

test('인터넷 오류 글에 주소가 들어 있어도 새지 않는다', async () => {
  const { run, stores } = await start();
  const broken = (url) => { throw new TypeError(`Failed to fetch ${url}`); };
  const result = await run({ fetch: broken });
  noSecrets(result);
  noSecrets(stores.files.get('notify'));
});

test('카카오 토큰을 보내기 전에 갱신하고, 새 갱신 토큰이 없으면 쓰던 것을 남긴다', async () => {
  const { run, stores } = await start();
  await run();
  const token = stores.files.get('kakao-token');
  assert.equal(token.accessToken, 'sample-access-token-r1');
  assert.equal(token.refreshToken, TOKEN.refreshToken);
  assert.equal(token.refreshExpiresAt, TOKEN.refreshExpiresAt);
  assert.equal(server.of('token')[0].body.client_secret, SECRETS.KAKAO_CLIENT_SECRET);
  assert.equal(server.of('kakao')[0].headers.authorization, 'Bearer sample-access-token-r1');
});

test('새 갱신 토큰은 보내기에 실패해도 저장되어 있다', async () => {
  const { run, stores } = await start((channel) => (channel === 'token'
    ? { status: 200, body: { access_token: 'sample-access-token-9', expires_in: 100, refresh_token: 'sample-refresh-token-9', refresh_token_expires_in: 5_184_000 } }
    : channel === 'kakao' ? { status: 500, body: {} } : undefined));
  await run();
  const token = stores.files.get('kakao-token');
  assert.equal(token.refreshToken, 'sample-refresh-token-9');
  assert.equal(token.refreshExpiresAt, '2027-02-15T00:00:00.000Z');
});

test('카카오가 토큰이 지났다고 하면 한 번만 갱신해 다시 보낸다', async () => {
  const { run } = await start((channel, _, n) => (channel === 'kakao' && n === 1 ? { status: 401, body: { msg: 'expired', code: -401 } } : undefined));
  assert.equal(statuses(await run()).kakao, 'sent');
  assert.equal(server.of('token').length, 2);
});

test('카카오 로그인이 끊기면 다른 채널에 할 일을 알리고, 다시 로그인하면 이어진다', async () => {
  let expired = true;
  const { run, stores } = await start((channel) => (channel === 'token' && expired
    ? { status: 400, body: { error: 'invalid_grant', error_code: 'KOE322', error_description: 'expired_or_invalid_refresh_token' } } : undefined));
  const first = await run();
  assert.equal(statuses(first).kakao, 'failed');
  assert.match(JSON.stringify(server.of('discord')[0].body), /kakao-login을 두 번 눌러 다시 로그인/);
  assert.equal(statuses(await run({ now: day('2026-12-18') })).kakao, 'blocked');
  assert.equal(server.of('token').length, 1);
  expired = false;
  stores.files.set('kakao-token', { ...TOKEN, savedAt: '2026-12-18T01:00:00.000Z' });
  assert.equal(statuses(await run({ now: day('2026-12-19') })).kakao, 'sent');
});

test('카카오 로그인의 남은 기간이 짧으면 다른 채널에 단계마다 한 번 알린다', async () => {
  const { run, stores } = await start();
  const warned = [];
  stores.files.set('kakao-token', { ...TOKEN, refreshExpiresAt: '2027-01-01T00:00:00.000Z' });
  for (let n = 17; n <= 31; n += 1) {
    const before = server.of('discord').length;
    await run({ now: day(`2026-12-${n}`), at: () => Date.parse(`2026-12-${n}T00:00:00Z`) });
    const texts = JSON.stringify(server.of('discord').slice(before).map((item) => item.body));
    if (texts.includes('카카오 로그인이')) warned.push(n);
  }
  assert.deepEqual(warned, [18, 25, 29, 31]);
});

test('로그인하지 않은 카카오는 조용히 쉬고, 보낼 곳이 없으면 파일로 남긴다', async () => {
  const { run } = await start();
  const { openStore } = memoryStores();
  const settings = settingsWith({ KAKAO_REST_API_KEY: SECRETS.KAKAO_REST_API_KEY });
  const result = await run({ settings, openStore });
  assert.deepEqual(statuses(result), { kakao: 'off', outbox: 'saved' });
  const text = readFileSync(result.outboxFile, 'utf8');
  assert.match(text, /지금 신청할 수 있는 지원금/);
  assert.match(text, /AI 소식 12월 17일/);
  assert.equal(server.got.length, 0);
  assert.deepEqual(statuses(await run({ settings, openStore })), { kakao: 'off', outbox: 'already' });
  assert.equal(readdirSync(outboxDir).length, 1);
});

test('나중에 더한 채널은 새 지원금이 아니라 목록으로 시작한다', async () => {
  const { run } = await start();
  await run({ settings: kakaoOnly() });
  await run({ settings: allChannels(), now: day('2026-12-18') });
  assert.match(server.of('discord')[1].body.content, /^지금 신청할 수 있는 지원금/);
});

test('미리 보기는 보내거나 적지 않는다', async () => {
  const { stores } = await start();
  const before = structuredClone([...stores.files]);
  const parts = previewNotifications({ settings: allChannels(), benefits: benefitsOf([benefit(1)]), models: modelsOf(today), now: day(today), openStore: stores.openStore });
  assert.deepEqual(parts.map((item) => item.channel), ['kakao', 'discord']);
  assert.ok(parts.every((item) => item.parts.length === 2 && item.parts[0].length > 0));
  assert.deepEqual([...stores.files], before);
  assert.equal(server.got.length, 0);
});

test('한 채널만 골라 보낼 수 있고, 설정하지 않은 채널이면 이유를 돌려준다', async () => {
  const { run } = await start();
  assert.deepEqual(statuses(await run({ only: 'kakao' })), { kakao: 'sent' });
  const result = await run({ only: 'discord', settings: settingsWith({}) });
  assert.deepEqual(statuses(result), { discord: 'off' });
  assert.equal(result.delivered, false);
});

test('AI가 막힌 날은 그 이유를 글에 적는다', async () => {
  const { run } = await start();
  await run({ claude: { blocked: { reason: 'Claude 사용 한도를 다 썼습니다.', fix: '몇 시간 뒤 풀립니다.' } } });
  assert.match(server.of('discord')[0].body.embeds.at(-1).description, /사용 한도를 다 썼습니다\. 몇 시간 뒤/);
});

test('만들다 멈춘 이유는 같은 날 한 번만 알린다', async () => {
  const { stores } = await start();
  const options = { settings: discordOnly(), now: day(today), openStore: stores.openStore, fetch: server.fetch };
  const error = new Error(`읽지 못했습니다 ${SECRETS.DISCORD_WEBHOOK_URL}`);
  assert.deepEqual(await notifyFailure({ ...options, error }), { told: true, repeated: false });
  assert.equal((await notifyFailure({ ...options, error })).repeated, true);
  assert.equal(server.of('discord').length, 1);
  noSecrets(server.of('discord')[0].body);
});

test('연결 시험은 한 통만 보내고 알린 기록을 바꾸지 않는다', async () => {
  const { stores } = await start();
  const options = { settings: allChannels(), openStore: stores.openStore, fetch: server.fetch };
  assert.deepEqual(await sendTest({ ...options, channel: 'kakao' }), { ok: true });
  assert.equal(server.of('kakao').length, 1);
  assert.equal(stores.files.has('notify'), false);
  assert.equal((await sendTest({ settings: settingsWith({}), channel: 'discord' })).ok, false);
});

test('실제 파일에 적고, 다른 실행이 보내는 중이면 보내지 않는다', async () => {
  const { run } = await start();
  const openStore = (name, fallback) => openFileStore(name, fallback, { dir: join(outboxDir, 'data') });
  const options = { settings: discordOnly(), openStore };
  const [one, two] = await Promise.all([run(options), run(options)]);
  assert.deepEqual([one.results[0].status, two.results[0].status].sort(), ['busy', 'sent']);
  assert.equal(server.of('discord').length, 2);
  noSecrets(readFileSync(join(outboxDir, 'data', 'notify.json'), 'utf8'));
  // 꺼진 프로그램이 남긴 잠금은 무시한다.
  writeFileSync(join(outboxDir, 'data', 'notify.json.lock'), '99999999');
  assert.equal((await run({ ...options, now: day('2026-12-18') })).results[0].status, 'sent');
});
