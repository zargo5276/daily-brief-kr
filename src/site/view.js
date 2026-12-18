// 받은 결과를 화면에 쓸 모양으로 고른다. HTML은 만들지 않는다.
//
// 공개 페이지(mode: 'public')에 개인 조건이 들어가지 않는 까닭은 여기 있다. 공개용은 지원금 판정 결과를
// 아예 넘겨받지 않고, 누구의 조건도 들어 있지 않은 "지원금 찾기" 자료에서 전국 지원금을 따로 고른다.
// 판정 결과의 목록만 실어도 사는 곳과 나이와 처지가 드러나기 때문이다.
import { parseDeadline } from '../benefits/deadline.js';
import { TIERS } from '../benefits/tier.js';
import { addDays, daysBetween } from '../core/time.js';
import { toPublicModels } from '../models/index.js';

export const SOON_DAYS = 3; // 알림의 "곧 마감"과 같은 기준
const NEAR_DAYS = 30;
const FRESH_DAYS = 7;
const PUBLIC_LIST = 40;

// 견학이나 입장료 할인 같은 것(tier: info)은 돈이나 생활에 도움이 되는 것이 하나라도 있으면 첫 화면을 차지하지 않는다. 지원금 목록에는 그대로 있다.
const usefulFirst = (items) => {
  const useful = items.filter((item) => item.tier !== 'info');
  return useful.length ? useful : items;
};
const byDeadline = (a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity);

// 날이 지나도 맞도록 남은 날은 마감일에서 다시 센다. 어제 목록을 오늘 보일 때 필요하다.
function recount(item, today) {
  const date = item.deadline?.status === 'dated' ? item.deadline.date : null;
  return { ...item, daysLeft: date ? daysBetween(today, date) : item.daysLeft ?? null };
}

// 등급이나 뺀 까닭이 적히지 않은 자료(전에 받아 둔 목록)도 어느 묶음에서든 보이게 한다.
const withTier = (item) => (TIERS.includes(item.tier) ? item : { ...item, tier: 'support' });
const REASONS = new Set(['situation', 'guess', 'ai', 'rule', 'user']);
const withReason = (item) => ({ ...withTier(item), by: REASONS.has(item.by) ? item.by : 'rule' });

const isOpen = (item) => item.deadline?.status !== 'closed' && !(item.daysLeft !== null && item.daysLeft < 0);

function privateBenefits(benefits, day) {
  const today = day.date;
  const old = benefits?.status === 'failed' && benefits.previous?.items?.length ? benefits.previous : null;
  const source = old ?? benefits ?? {};
  const items = (source.items ?? []).map((item) => recount(item, today)).filter(isOpen)
    .map((item) => ({ ...withTier(item), isNew: !old && Boolean(item.registeredAt) && item.registeredAt >= addDays(today, -FRESH_DAYS) }));
  const of = (verdict) => items.filter((item) => item.verdict === verdict);
  const match = of('match');
  return {
    kind: 'mine',
    status: benefits?.status ?? 'failed',
    asOf: source.asOf ?? null,
    stale: Boolean(old),
    items, match, check: of('check'),
    pending: items.filter((item) => item.pending).length,
    pendingOut: old ? 0 : (benefits?.excluded ?? []).filter((item) => item.pending).length,
    near: usefulFirst(match.filter((item) => item.daysLeft !== null && item.daysLeft <= NEAR_DAYS)).sort(byDeadline),
    // 확인만 하면 되는 것도 마감이 코앞이면 첫 화면에 올린다. 놓치면 되돌릴 수 없다.
    nearCheck: of('check').filter((item) => item.tier !== 'info' && item.daysLeft !== null && item.daysLeft <= 7).sort(byDeadline),
    fresh: items.filter((item) => item.isNew),
    excluded: old ? [] : (benefits?.excluded ?? []).map(withReason),
    marked: old ? [] : benefits?.marked ?? [],
    questions: old ? [] : benefits?.questions ?? [],
    counts: benefits?.counts ?? null,
  };
}

// 지원금 찾기 자료의 한 줄을 지원금 하나의 모양으로 바꾼다.
function fromFinder(row, meta, day) {
  const deadline = parseDeadline(row.d, { today: day.date });
  return {
    id: `gov24:${row.i}`, title: row.n, agency: row.a, scope: { level: 'nation', name: '전국' }, summary: row.s, target: row.t, content: row.c,
    kinds: row.k.map((at) => meta.kinds[at]), field: meta.fields[row.f], deadline,
    daysLeft: deadline.date ? daysBetween(day.date, deadline.date) : null, link: finderLink(row), views: row.v,
  };
}

// 정부24의 자세히 보기 주소. 번호만 담긴 줄은 주소로 되돌린다.
export function finderLink(row) {
  if (/^\d+$/.test(row.u)) return `https://plus.gov.kr/portal/benefitV2/benefitTotalSrvcList/benefitSrvcDtl?${new URLSearchParams({ svcSeq: row.u, bnefType: 'all', svcId: row.i })}`;
  return /^https?:\/\//.test(row.u) ? row.u : 'https://plus.gov.kr/';
}

function publicBenefits(finder, day) {
  if (!finder) return { kind: 'open', status: 'none', asOf: null, items: [], near: [], nearCheck: [], fresh: [], popular: [] };
  const rows = JSON.parse(finder.parts['전국'] ?? '[]').map((row) => fromFinder(row, finder.meta, day)).filter(isOpen);
  const near = rows.filter((item) => item.daysLeft !== null && item.daysLeft <= NEAR_DAYS).sort(byDeadline).slice(0, PUBLIC_LIST);
  const shown = new Set(near.map((item) => item.id));
  return {
    kind: 'open', status: 'ok', asOf: finder.meta.asOf, total: finder.meta.total, items: rows, near, nearCheck: [], fresh: [],
    popular: [...rows].sort((a, b) => b.views - a.views).filter((item) => !shown.has(item.id)).slice(0, 20),
  };
}

const EMPTY_MODELS = { status: 'failed', digest: [], news: [], newModels: [], recentModels: [], featured: [], best: null, value: null, newest: null, retiring: [] };

export function readDay({ day, benefits, models, finder, issues = [], mode }) {
  const open = mode === 'public';
  const base = { ...EMPTY_MODELS, ...models };
  // 공개할 수 없는 점수는 여기서 빠진다. 모델 목록을 받지 못한 날에는 뺄 점수도 없다.
  const safe = open && base.publicPicks && base.scores ? toPublicModels(base) : base;
  const { publicPicks, unmatched, nextState, ...shown } = safe;
  return {
    day, mode, demo: Boolean(benefits?.demo || models?.demo),
    benefits: open ? publicBenefits(finder, day) : privateBenefits(benefits, day),
    models: shown,
    // 막힌 이유에는 사는 곳 같은 조건이 섞일 수 있어 공개용에는 싣지 않는다.
    issues: open ? [] : issues,
    ai: open ? null : issues.find(({ name }) => name === 'AI') ?? (shown.upcoming?.status === 'off' ? 'off' : null),
  };
}

// ---- 지난 날짜에 남길 것. 그날 본 것을 다시 열 수 있을 만큼만 담는다.
const KEEP = 30;
const briefBenefit = ({ id, title, agency, verdict, deadline, link }) => ({ id, title, agency, ...(verdict ? { verdict } : {}), until: deadline?.date ?? null, link });

export function snapshot({ day, mode, demo, benefits, models }) {
  return {
    version: 1, date: day.date, label: day.label, mode, demo,
    digest: models.digest ?? [],
    models: (models.newModels ?? []).slice(0, KEEP).map(({ name, company, link }) => ({ name, company: company.name, link })),
    news: (models.news ?? []).slice(0, KEEP).map(({ title, titleKo, company, url, date }) => ({ title: titleKo ?? title, company: company.name, url, date })),
    benefits: ['ok'].includes(benefits.status) ? {
      ...(benefits.kind === 'mine' ? { match: benefits.match.length, check: benefits.check.length } : {}),
      near: benefits.near.slice(0, KEEP).map(briefBenefit),
      fresh: benefits.fresh.slice(0, KEEP).map(briefBenefit),
    } : null,
  };
}
