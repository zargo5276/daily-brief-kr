// 알림의 입구. 채널마다 계획을 따로 세우고, 따로 보내고, 따로 적는다.
import { createHash } from 'node:crypto';
import { acquireLock } from '../core/lock.js';
import { getPaths } from '../core/paths.js';
import { addSecret, safeReason } from '../core/redact.js';
import { openStore as openFileStore } from '../core/store.js';
import { daysBetween, now as currentTime } from '../core/time.js';
import { discord } from './discord.js';
import { kakao } from './kakao.js';
import { composeAlert, composeDaily, composeList, composePrograms } from './messages.js';
import { outbox, saveToOutbox } from './outbox.js';
import { applyRecords, dailyRecords, listRecords, planNotifications, programRecords } from './plan.js';
import { dayLabel } from './text.js';

export { planNotifications } from './plan.js';

// 카카오톡을 먼저 보낸다. 막히는 일이 가장 잦아서, 그 사정을 뒤에 가는 채널의 글에 함께 적을 수 있다.
const CHANNELS = [kakao, discord];
export const CHANNEL_NAMES = CHANNELS.map((channel) => channel.name);
const STORE = 'notify';
const EMPTY = { lastSent: null, channels: {}, notices: {} };
const TRIES_PER_DAY = 5;

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// 기록에는 주소 대신 지문을 적는다. 주소가 바뀌었는지만 알면 된다.
const fingerprint = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

const SECRET_SETTINGS = ['DISCORD_WEBHOOK_URL', 'KAKAO_REST_API_KEY', 'KAKAO_CLIENT_SECRET'];

function createContext(options) {
  // 설정이 환경 변수를 거치지 않고 들어와도 오류 글에서 가려지게 한다.
  for (const key of SECRET_SETTINGS) addSecret(options.settings[key]);
  return {
    settings: options.settings,
    now: options.now ?? currentTime(),
    openStore: options.openStore ?? openFileStore,
    outboxDir: options.outboxDir ?? getPaths().outboxDir,
    fetch: options.fetch,
    sleep: options.sleep ?? sleepFor,
    at: options.at ?? Date.now,
    timeoutMs: options.timeoutMs,
  };
}

// 보낼 채널과, 쉬는 채널의 이유. 보낼 곳이 하나도 없으면 파일로 남긴다.
function chooseChannels({ settings, openStore }, state, only) {
  const ready = [];
  const resting = [];
  for (const channel of CHANNELS) {
    if (only && channel.name !== only) continue;
    const base = { channel: channel.name, label: channel.label, sent: 0 };
    if (!channel.isSet(settings)) {
      if (only) resting.push({ ...base, status: 'off', reason: `${channel.label} 설정이 비어 있습니다.`, fix: '.env에 그 채널의 값을 넣어 주세요.' });
      continue;
    }
    const missing = channel.missing?.(openStore);
    const blocked = state.channels[channel.name]?.blocked;
    if (missing) resting.push({ ...base, status: 'off', ...missing });
    else if (blocked?.address === fingerprint(channel.address(settings, openStore))) {
      resting.push({ ...base, status: 'blocked', reason: blocked.reason, fix: blocked.fix });
    } else ready.push(channel);
  }
  return { ready: ready.length || only ? ready : [outbox], resting };
}

const pageLink = (settings) => (settings.PUBLISH === '1' && settings.PAGES_BASE_URL
  ? { url: `${settings.PAGES_BASE_URL}/`, label: '페이지에서 자세히 보기' }
  : null);

// 오늘 아직 보낼 채널이 남았는지. 하루에 여러 번 실행해도 자료를 다시 받기 전에 이것으로 끝낼 수 있다.
export function channelsDue({ settings, now = currentTime(), openStore = openFileStore }) {
  const state = readState(openStore);
  return chooseChannels({ settings, openStore }, state).ready.map((channel) => channel.name).filter((name) => {
    const { doneOn, tries } = state.channels[name] ?? {};
    return doneOn !== now.date && !(tries?.date === now.date && tries.count >= TRIES_PER_DAY);
  });
}

function readState(openStore) {
  return { ...structuredClone(EMPTY), ...openStore(STORE, EMPTY).get() };
}

// 보낼 글을 채널마다 만든다. records는 그 글이 간 뒤에 적을 것이다.
function buildPages(channel, plan, { notes, link }) {
  const pages = [];
  if (plan.daily || plan.newBenefits || plan.closing.length) {
    const message = composeDaily(plan, { notes, link });
    for (const page of channel.render(message)) pages.push({ ...page, lead: message.lead, records: dailyRecords(plan), hasNotes: true });
  }
  if (plan.monthly && plan.monthly.match.length + plan.monthly.check.length) {
    const message = composeList(plan.monthly, { link });
    const rendered = channel.render(message);
    rendered.forEach((page, index) => {
      const last = index === rendered.length - 1;
      pages.push({ ...page, lead: message.lead, records: listRecords(plan.monthly, page.ids, last) });
    });
  }
  if (plan.programs) {
    // 여러 쪽이면 마지막 쪽이 간 뒤에 적는다. 중간에 멈추면 다음 실행에서 처음부터 다시 보낸다.
    const message = composePrograms(plan.programs, { link });
    const rendered = channel.render(message);
    rendered.forEach((page, index) => {
      pages.push({ ...page, lead: message.lead, records: index === rendered.length - 1 ? programRecords(plan.programs) : {} });
    });
  }
  return pages;
}

function commonNotes({ claude, notes = [] }) {
  const all = notes.map((note) => (typeof note === 'string' ? { text: note, short: note } : note));
  if (claude?.blocked) {
    all.push({
      text: `AI를 쓰지 못해 정해진 규칙으로만 정리했습니다. ${safeReason(claude.blocked.reason)} ${safeReason(claude.blocked.fix ?? '')}`.trim(),
      short: 'AI 없이 규칙으로만 정리했습니다.',
    });
  }
  return all;
}

// 보내지 않고, 지금 보낸다면 나갈 글을 그대로 보여 준다.
export function previewNotifications(options) {
  const context = createContext(options);
  const state = readState(context.openStore);
  const extra = { notes: commonNotes(options), link: pageLink(context.settings) };
  return chooseChannels(context, state, options.only).ready.map((channel) => {
    const plan = planNotifications({ ...options, now: context.now, state: state.channels[channel.name] });
    const parts = buildPages(channel, plan, extra).map((page) => {
      const text = channel.toText(page.body);
      return { text, length: text.length };
    });
    return { channel: channel.name, label: channel.label, parts };
  });
}

// options: settings, benefits, models, marks, claude, notes, only, force, now
//   검사용: openStore, outboxDir, fetch, sleep, at, timeoutMs
// 돌려주는 값: {delivered, results: [{channel, label, status, sent, reason, fix}], problems: [{name, reason, fix}], outboxFile}
//   status: sent | saved(파일로 남김) | unsure | failed | blocked(고칠 때까지 쉼) | already(오늘 이미 보냄) | off(연결 안 함)
//           | busy(다른 실행이 보내는 중)
export async function sendNotifications(options) {
  const context = createContext(options);
  const store = context.openStore(STORE, EMPTY);
  // 예약 실행과 손으로 누른 실행이 겹치면 둘 다 "아직 안 보냄"을 읽는다. 먼저 시작한 쪽만 보낸다.
  const unlock = store.file ? acquireLock(`${store.file}.lock`) : () => {};
  if (!unlock) return finish([{ channel: 'all', label: '알림', status: 'busy', sent: 0, reason: '다른 실행이 지금 알림을 보내고 있습니다.', fix: '' }], context);
  try {
    return await sendAll(options, context, store);
  } finally {
    unlock();
  }
}

async function sendAll(options, context, store) {
  const { settings, now } = context;
  const state = readState(context.openStore);
  const save = () => store.set(state);
  const { ready: channels, resting } = chooseChannels(context, state, options.only);
  const alerts = resting.filter((result) => result.status === 'blocked')
    .map((result) => channelAlert(CHANNELS.find((channel) => channel.name === result.channel), { ...result, gone: true }));
  const results = [...resting];
  const opened = new Map();
  const common = commonNotes(options);

  for (const channel of channels) {
    const result = { channel: channel.name, label: channel.label, status: 'already', sent: 0 };
    results.push(result);
    const record = (state.channels[channel.name] ??= {});
    const keep = (next) => {
      state.channels[channel.name] = next;
      save();
    };

    recoverInterrupted(record, channel, context);
    if (record.doneOn === now.date && !options.force) continue;
    delete record.blocked; // 주소가 바뀌었거나 다시 로그인한 채널이다.

    const ready = await channel.open(context);
    if (ready.warning) alerts.push({ ...ready.warning, from: channel.name, everyDays: Infinity });

    const plan = planNotifications({ ...options, now, state: record });
    let current = { ...plan.kept };
    const told = alerts.filter((alert) => alert.from !== channel.name && isFresh(state, alert, now.date));
    // 카카오톡은 단추로 디스코드 채널을 연다. 다른 채널은 공개 페이지가 있으면 그것을 건다.
    const pages = buildPages(channel, plan, {
      link: ready.link ?? pageLink(settings),
      notes: [...common, ...(record.unsure ? [unsureNote(record.unsure)] : []), ...told.map(alertNote)],
    });

    let stopped = ready.ok ? null : { outcome: 'failed', ...ready };
    for (const [index, page] of (stopped ? [] : pages).entries()) {
      context.journal = {
        begin: () => keep({ ...current, sending: { date: now.date, lead: page.lead, text: channel.toText(page.body), records: page.records } }),
        end: () => keep(current),
      };
      const answer = await sendPage(channel, page.body, context);
      if (answer.outcome !== 'sent') {
        stopped = answer;
        if (answer.outcome === 'unsure') {
          current = applyRecords(current, page.records, now.date);
          current.unsure = rememberUnsure({ date: now.date, lead: page.lead, text: channel.toText(page.body) }, channel, context);
          if (index === pages.length - 1) current.doneOn = now.date;
        }
        break;
      }
      result.sent += 1;
      current = applyRecords(current, page.records, now.date);
      if (page.hasNotes) {
        delete current.unsure;
        for (const alert of told) state.notices[alert.key] = now.date;
      }
      if (index === pages.length - 1) current.doneOn = now.date;
      keep(current);
      if (index < pages.length - 1) await context.sleep(Math.max(channel.gapMs, answer.pauseMs ?? 0));
    }
    context.journal = undefined;
    if (!pages.length && !stopped) {
      // 보낼 것이 없는 채널. 맞는 지원금이 하나도 없는 달의 목록은 보낸 것으로 친다.
      if (plan.monthly) current = applyRecords(current, listRecords(plan.monthly, [], true), now.date);
      current.doneOn = now.date;
    }

    if (stopped) {
      const tries = record.tries?.date === now.date ? record.tries.count : 0;
      current.tries = { date: now.date, count: tries + 1 };
      Object.assign(result, { status: stopped.outcome, reason: safeReason(stopped.reason), fix: stopped.fix ?? '' });
      if (stopped.outcome === 'unsure') {
        result.fix = `두 번 가지 않도록 다시 보내지 않습니다. 글은 outbox 폴더의 ${current.unsure.file}에 있습니다.`;
      } else {
        if (stopped.gone) current.blocked = { address: fingerprint(channel.address(settings, context.openStore)), reason: result.reason, fix: result.fix };
        alerts.push(channelAlert(channel, { ...result, gone: stopped.gone }));
      }
    } else {
      delete current.tries;
      delete state.notices[`failed-${channel.name}`];
      delete state.notices[`blocked-${channel.name}`];
      result.status = channel === outbox ? 'saved' : 'sent';
      opened.set(channel.name, channel);
    }
    keep(current);
  }

  if (results.some((result) => ['sent', 'saved', 'unsure'].includes(result.status) || result.sent)) state.lastSent = now.date;
  await tellOthers(alerts, opened, state, context);
  forgetNotices(state, now.date);
  save();
  return finish(results, context);
}

function finish(results, context) {
  return {
    delivered: results.some((result) => result.sent > 0 || ['sent', 'saved', 'unsure', 'already'].includes(result.status)),
    results,
    problems: results
      .filter((result) => ['failed', 'blocked', 'unsure'].includes(result.status))
      .map(({ label, reason, fix }) => ({ name: `${label} 알림`, reason, fix })),
    outboxFile: context.outboxFile ?? null,
  };
}

// ---- 막힌 채널의 사정을 다른 채널로 알리기 ----

function channelAlert(channel, result) {
  return {
    key: `${result.gone ? 'blocked' : 'failed'}-${channel.name}`, from: channel.name, everyDays: result.gone ? 7 : 1,
    reason: `${channel.toward} 보내지 못했습니다. ${result.reason}`, fix: result.fix,
  };
}
const alertNote = ({ reason, fix }) => ({ text: `${reason} ${fix}`.trim(), short: reason });

function isFresh(state, alert, today) {
  const last = state.notices[alert.key];
  return !last || daysBetween(last, today) >= alert.everyDays;
}

// 매일 소식에 싣지 못한 것만 짧은 글로 따로 보낸다. 받은 채널이 하나 생기면 그만둔다.
async function tellOthers(alerts, opened, state, context) {
  for (const alert of alerts) {
    if (!isFresh(state, alert, context.now.date)) continue;
    for (const channel of opened.values()) {
      if (channel.name === alert.from) continue;
      const link = channel.name === 'kakao' ? context.kakaoLink ?? null : null;
      const result = await sendMessage(channel, composeAlert({ title: alert.reason, lines: [alert.fix], link }), context);
      if (result.outcome === 'failed') continue;
      state.notices[alert.key] = context.now.date;
      break;
    }
  }
}

async function sendPage(channel, body, context) {
  try {
    return await channel.send(body, context);
  } catch (error) {
    return { outcome: 'unsure', reason: safeReason(error) };
  }
}

async function sendMessage(channel, message, context) {
  let result = { outcome: 'sent' };
  for (const page of channel.render(message)) {
    result = await sendPage(channel, page.body, context);
    if (result.outcome !== 'sent') break;
  }
  return result;
}

function forgetNotices(state, today) {
  for (const [key, date] of Object.entries(state.notices)) if (daysBetween(date, today) > 90) delete state.notices[key];
}

// ---- 답을 듣지 못한 글 ----

function rememberUnsure({ date, lead, text }, channel, context) {
  const file = saveToOutbox(text, { dir: context.outboxDir, now: context.now, suffix: `_${channel.name}-확인필요` });
  return { date, lead, file: file.split(/[\\/]/).at(-1) };
}

// 지난 실행이 보내는 도중에 꺼졌으면 갔는지 알 수 없다. 다시 보내지 않고 글만 남긴다.
function recoverInterrupted(record, channel, context) {
  const { sending } = record;
  if (!sending) return;
  Object.assign(record, applyRecords(record, sending.records, sending.date));
  record.unsure = rememberUnsure(sending, channel, context);
  delete record.sending;
}

const unsureNote = ({ date, lead, file }) => ({
  text: `${dayLabel(date)}에 보낸 글이 도착했는지 확인하지 못했습니다("${lead}"). 보이지 않으면 컴퓨터의 outbox 폴더에서 ${file}을 열어 보세요.`,
  short: `${dayLabel(date)} 글의 도착을 확인하지 못했습니다.`,
});

// ---- 실패 알림과 연결 시험 ----

// 만들다 멈췄을 때. 같은 이유는 하루에 한 번만 알린다.
export async function notifyFailure(options) {
  const context = createContext(options);
  const store = context.openStore(STORE, EMPTY);
  const state = readState(context.openStore);
  const reason = safeReason(options.error ?? options.reason);
  const key = `stopped-${fingerprint(reason)}`;
  if (state.notices[key] === context.now.date) return { told: false, repeated: true };
  const message = composeAlert({
    title: `오늘 소식을 만들다 멈췄습니다: ${reason}`,
    lines: [options.fix ?? '다음 실행에서 처음부터 다시 만듭니다. 계속되면 컴퓨터에서 start/more 폴더의 check를 두 번 눌러 점검해 주세요.'],
  });
  let told = false;
  for (const channel of chooseChannels(context, state).ready) {
    if (channel === outbox) continue;
    const ready = await channel.open(context);
    if (ready.ok && (await sendMessage(channel, { ...message, link: ready.link ?? null }, context)).outcome !== 'failed') told = true;
  }
  if (told) store.set({ ...readState(context.openStore), notices: { ...state.notices, [key]: context.now.date } });
  return { told, repeated: false };
}

// 연결을 확인하는 글 한 통. 알린 기록은 바꾸지 않는다.
export async function sendTest(options) {
  const context = createContext(options);
  const channel = CHANNELS.find((item) => item.name === options.channel);
  if (!channel) throw new Error(`모르는 채널입니다: ${options.channel}`);
  if (!channel.isSet(context.settings)) return { ok: false, reason: `${channel.label} 설정이 비어 있습니다.`, fix: '.env에 값을 넣어 주세요.' };
  const missing = channel.missing?.(context.openStore);
  if (missing) return { ok: false, ...missing };
  const ready = await channel.open(context);
  if (!ready.ok) return { ok: false, reason: ready.reason, fix: ready.fix };
  const result = await sendMessage(channel, composeAlert({ title: '연결을 확인하는 글입니다. 이 글이 보이면 매일 소식을 받을 수 있습니다.', link: ready.link ?? null }), context);
  return result.outcome === 'sent' ? { ok: true } : { ok: false, reason: safeReason(result.reason), fix: result.fix ?? '채널에 글이 왔는지 먼저 확인해 주세요.' };
}
