// 무엇을 알릴지 정한다. 파일을 읽거나 보내지 않으므로 날짜와 기록을 바꿔 가며 시험할 수 있다.
//
// state는 채널 하나의 기록이다. 채널마다 따로 두므로, 한 채널이 실패해도 그 채널만 다음에 이어서 받고
// 나중에 더한 채널은 "새 지원금 수백 건"이 아니라 목록으로 시작한다.
//
//   lastDaily     AI 소식을 마지막으로 보낸 날
//   monthly       지원금 목록을 마지막으로 보낸 달. 없으면 아직 첫 목록을 받지 못한 채널이다
//   list          보내다 만 목록 {month, ids}. 이미 간 것은 다시 보내지 않는다
//   waitingSince  판정이 끝나지 않아 목록을 미루기 시작한 날
//   seen          알린 지원금 {id: 자료에서 마지막으로 본 날}
//   closed        마감을 알린 지원금 {id: 그때의 마감일}. 마감이 미뤄지면 다시 알린다
//   programs      청년 프로그램 {seen: {id: 알린 날}, monthly: 목록을 마지막으로 보낸 달}. 지원금과 같은 방식이다
import { daysBetween } from '../core/time.js';

export const CLOSING_DAYS = 3;
export const MAX_LIST_WAIT_DAYS = 3;
const FORGET_AFTER_DAYS = 90;

export function daysLeftOf(benefit, today) {
  const date = benefit.deadline?.date;
  if (date) return daysBetween(today, date);
  return typeof benefit.daysLeft === 'number' ? benefit.daysLeft : null;
}

// money 돈이 되는 것, support 서비스와 대출, info 견학과 안내
export const tierOf = ({ tier, isMoney }) => tier ?? (isMoney ? 'money' : 'support');
const TIERS = ['money', 'support', 'info'];
// 견학이나 시설 안내 때문에 휴대폰을 울리지 않는다. 달마다 가는 목록에 건수로만 적는다.
const isWorthTelling = (item) => tierOf(item) !== 'info';

// 돈이 되는 지원 먼저, 그 안에서 두 주 안에 마감하는 것, 이 사람에게 잘 맞는 것(fit) 차례.
const soon = ({ daysLeft }) => (daysLeft !== null && daysLeft !== undefined && daysLeft <= 14 ? daysLeft : Infinity);
function byUsefulness(a, b) {
  return TIERS.indexOf(tierOf(a)) - TIERS.indexOf(tierOf(b)) || soon(a) - soon(b) || (b.fit ?? 0) - (a.fit ?? 0) || byDeadline(a, b);
}
const byDeadline = (a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || 0;

function readable(benefits, marks, today) {
  const found = new Map();
  let pending = 0;
  for (const raw of benefits.items ?? []) {
    if (!raw?.id || found.has(raw.id) || marks[raw.id]) continue;
    if (raw.pending) {
      pending += 1;
      continue;
    }
    if (raw.verdict !== 'match' && raw.verdict !== 'check') continue;
    const daysLeft = daysLeftOf(raw, today);
    if (raw.deadline?.status === 'closed' || (daysLeft !== null && daysLeft < 0)) continue;
    found.set(raw.id, { ...raw, daysLeft });
  }
  return { items: [...found.values()], pending };
}

const split = (items) => ({
  match: items.filter((item) => item.verdict === 'match'),
  check: items.filter((item) => item.verdict === 'check'),
});

// 청년 프로그램: 처음이거나 달이 바뀌었으면 모집 중인 것 전부, 아니면 처음 보는 것만.
const byProgramDeadline = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999');
function planPrograms(programs, upkeep, today, month) {
  if (programs?.status !== 'ok') return { programs: null, upkeep };
  const kept = upkeep.programs ?? {};
  const seen = {};
  const present = new Set(programs.items.map((item) => item.id));
  for (const [id, last] of Object.entries(kept.seen ?? {})) if (present.has(id) || daysBetween(last, today) <= FORGET_AFTER_DAYS) seen[id] = last;
  const usable = programs.items
    .filter((item) => item.verdict === 'match' || item.verdict === 'check')
    .map((item) => ({ ...item, daysLeft: item.deadline ? daysBetween(today, item.deadline) : null }))
    .sort(byProgramDeadline);
  const list = kept.monthly !== month;
  const chosen = list ? usable : usable.filter((item) => !(item.id in seen));
  const next = { ...upkeep, programs: { ...kept, seen } };
  if (!chosen.length) {
    // 보낼 것이 없는 달의 목록은 보낸 것으로 친다. 그 달에 새로 나오는 것은 새 프로그램으로 알린다.
    if (list) next.programs.monthly = month;
    return { programs: null, upkeep: next };
  }
  return {
    programs: { mode: list ? 'list' : 'new', first: !kept.monthly, month, date: today, match: chosen.filter((item) => item.verdict === 'match'), check: chosen.filter((item) => item.verdict === 'check'), elsewhere: programs.elsewhere ?? [] },
    upkeep: next,
  };
}

export function programRecords(programs) {
  return { programSeen: [...programs.match, ...programs.check].map((item) => item.id), ...(programs.mode === 'list' ? { programMonthly: programs.month } : {}) };
}

export function planNotifications({ benefits, models, programs: programData = null, state = {}, marks = {}, now, force = false }) {
  const today = now.date;
  const month = now.month ?? today.slice(0, 7);
  const planned = planPrograms(programData, keepRecords(state, benefits, today), today, now.month ?? today.slice(0, 7));
  const upkeep = planned.upkeep;
  const first = !upkeep.monthly;

  const daily = force || upkeep.lastDaily !== today
    ? { date: today, models, benefits: benefits?.status ?? 'failed', first: !upkeep.lastDaily, waiting: 0, empty: false }
    : null;
  let newBenefits = null;
  let closing = [];
  let monthly = null;
  let kept = upkeep;

  if (benefits?.status === 'ok') {
    const { items, pending } = readable(benefits, marks, today);
    const seen = upkeep.seen ?? {};
    closing = items
      .filter((item) => item.verdict === 'match' && isWorthTelling(item) && item.daysLeft !== null && item.daysLeft <= CLOSING_DAYS)
      .filter((item) => (upkeep.closed ?? {})[item.id] !== closingKey(item))
      .sort(byDeadline);
    const closingIds = new Set(closing.map((item) => item.id));

    const listDue = upkeep.monthly !== month;
    const mostlyJudged = pending * 10 <= items.length + pending;
    const waited = upkeep.waitingSince ? daysBetween(upkeep.waitingSince, today) : 0;
    const listNow = listDue && (mostlyJudged || waited >= MAX_LIST_WAIT_DAYS);

    if (listNow) {
      const sent = new Set(upkeep.list?.month === month ? upkeep.list.ids : []);
      const rest = items.filter((item) => !sent.has(item.id));
      const isNew = (item) => !first && !(item.id in seen);
      const ordered = rest
        .map((item) => ({ ...item, isNew: isNew(item) }))
        .sort((a, b) => Number(b.isNew) - Number(a.isNew) || byUsefulness(a, b));
      monthly = { month, first, resumed: sent.size > 0, pending, ...split(ordered) };
      if (!rest.length && daily) daily.empty = sent.size === 0;
    } else if (listDue) {
      kept = { ...upkeep, waitingSince: upkeep.waitingSince ?? today };
      if (daily) daily.waiting = pending;
    }

    // 목록을 보내는 날에는 새 지원금이 목록 맨 앞에 "새로" 표시와 함께 들어가므로 따로 보내지 않는다.
    if (!first && !listNow) {
      const fresh = items.filter((item) => !(item.id in seen) && !closingIds.has(item.id) && isWorthTelling(item)).sort(byUsefulness);
      if (fresh.length) newBenefits = split(fresh);
    }
    closing = closing.map((item) => ({ ...item, isNew: !first && !(item.id in seen) }));
  }

  const plan = { daily, newBenefits, closing, monthly, programs: planned.programs, kept };
  let nextState = kept;
  for (const records of allRecords(plan)) nextState = applyRecords(nextState, records, today);
  return { ...plan, nextState };
}

export const closingKey = (item) => item.deadline?.date ?? 'soon';

// 글 하나가 실제로 간 뒤에 적을 것.
export function dailyRecords({ daily, newBenefits, closing, monthly }) {
  const records = { seen: [], closed: {} };
  if (daily) records.lastDaily = daily.date;
  if (newBenefits) records.seen.push(...[...newBenefits.match, ...newBenefits.check].map((item) => item.id));
  for (const item of closing) {
    records.closed[item.id] = closingKey(item);
    // 첫 목록을 받기 전에도 마감 임박은 알린다. 목록에는 그대로 들어가야 하므로 "본 것"으로는 적지 않는다.
    if (item.isNew && !monthly) records.seen.push(item.id);
  }
  if (monthly && !monthly.match.length && !monthly.check.length) records.monthly = monthly.month;
  return records;
}

export function listRecords(monthly, ids, last) {
  const everything = [...monthly.match, ...monthly.check].map((item) => item.id);
  return last ? { seen: everything, monthly: monthly.month } : { seen: ids, list: { month: monthly.month, ids } };
}

function allRecords(plan) {
  const records = [];
  if (plan.daily || plan.newBenefits || plan.closing.length) records.push(dailyRecords(plan));
  if (plan.monthly) records.push(listRecords(plan.monthly, [], true));
  if (plan.programs) records.push(programRecords(plan.programs));
  return records;
}

export function applyRecords(state, records, today) {
  const next = { ...state, seen: { ...state.seen }, closed: { ...state.closed, ...records.closed } };
  for (const id of records.seen ?? []) next.seen[id] = today;
  if (records.lastDaily) next.lastDaily = records.lastDaily;
  if (records.list) {
    const before = state.list?.month === records.list.month ? state.list.ids : [];
    next.list = { month: records.list.month, ids: [...before, ...records.list.ids] };
  }
  if (records.programSeen || records.programMonthly) {
    next.programs = { ...state.programs, seen: { ...state.programs?.seen } };
    for (const id of records.programSeen ?? []) next.programs.seen[id] = today;
    if (records.programMonthly) next.programs.monthly = records.programMonthly;
  }
  if (records.monthly) {
    next.monthly = records.monthly;
    delete next.list;
    delete next.waitingSince;
  }
  return next;
}

// 자료에 아직 있는 지원금은 "마지막으로 본 날"을 오늘로 고치고, 오래 보이지 않은 것은 지운다.
// 게시판이 하루 막혔다고 바로 지우면 다음 날 새 지원금으로 잘못 알린다.
function keepRecords(state, benefits, today) {
  if (benefits?.status !== 'ok') return state;
  const present = new Set([...(benefits.items ?? []), ...(benefits.excluded ?? [])].map((item) => item?.id));
  const seen = {};
  for (const [id, last] of Object.entries(state.seen ?? {})) {
    if (present.has(id)) seen[id] = today;
    else if (daysBetween(last, today) <= FORGET_AFTER_DAYS) seen[id] = last;
  }
  const closed = Object.fromEntries(Object.entries(state.closed ?? {}).filter(([id, date]) => present.has(id) || id in seen || date >= today));
  return { ...state, seen, closed };
}
