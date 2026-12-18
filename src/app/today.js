// 마지막으로 만든 결과를 화면에 보일 모양으로 바꾸고, 신청함·숨김과 질문의 답을 적는다.
import { QUESTIONS_PER_DAY, applyAnswer } from '../benefits/questions.js';
import { loadProfile, saveProfile } from '../core/profile.js';
import { openStore } from '../core/store.js';
import { daysBetween } from '../core/time.js';
import { deadlineWords, safeUrl } from '../site/layout.js';
import { changeApp, isOutdated, readApp } from './status.js';
import { AppError } from './server.js';
import { KEY_REFUSED, benefitIssue, isKeyRejected, readVerdict } from './verdicts.js';
import { forScreen } from './words.js';

export const readLatest = () => openStore('latest', {}).get();
const readMarks = () => openStore('marks', {}).get();
const list = (value) => (Array.isArray(value) ? value : []);
const TIERS = new Set(['money', 'support', 'info']);
const tierOf = ({ tier }) => (TIERS.has(tier) ? tier : 'support');
const REASONS = new Set(['situation', 'guess', 'ai', 'rule', 'user']);

// AI가 답하지 못해 판정이 남은 것. 확인 필요에 둔 것과 짐작으로 뺀 것 모두에 있을 수 있고, 다음에 만들 때 다시 묻는다.
const aiIssue = (latest) => list(latest.issues).find(({ name }) => name === '지원금 AI 판정') ?? null;
export const isUnfinished = (latest) => Boolean(aiIssue(latest)) || [latest.benefits?.items, latest.benefits?.excluded].some((items) => list(items).some((item) => item.pending));

function present(item, today) {
  const date = item.deadline?.date ?? null;
  // 남은 날은 만든 날이 아니라 지금을 기준으로 다시 센다.
  const daysLeft = date ? daysBetween(today, date) : null;
  return {
    id: item.id, title: item.title, agency: item.agency, tier: tierOf(item), verdict: item.verdict, pending: Boolean(item.pending), reason: item.reason,
    link: safeUrl(item.link), kinds: list(item.kinds), place: item.scope?.level === 'nation' ? '전국' : item.scope?.name ?? '',
    due: deadlineWords({ deadline: item.deadline, daysLeft }), dated: daysLeft !== null, over: daysLeft !== null && daysLeft < 0,
  };
}

// 정부 자료를 받지 못한 까닭. 키 때문이면 기다려도 풀리지 않으므로 키를 다시 넣게 한다.
function describeTrouble(latest, settings) {
  const issue = latest.benefits?.status === 'failed' ? benefitIssue(latest) : null;
  if (!issue) return null;
  if (!isKeyRejected(issue)) return { kind: 'other', text: forScreen(issue.reason), fix: forScreen(issue.fix) };
  const fixed = readVerdict('DATA_GO_KR_KEY', settings, latest)?.result !== 'rejected';
  return fixed ? { kind: 'fixed', text: '그때 쓴 키를 공공데이터포털이 받아들이지 않았습니다. 그 뒤에 키를 바꾸거나 다시 확인했습니다.', fix: '위의 "다시 만들기"를 눌러 주세요.' } : { kind: 'key', ...KEY_REFUSED, detail: issue.reason };
}

// 질문은 하루에 두 개까지. 답한 뒤 다시 만들면 새 질문이 생기므로 오늘 답한 수를 빼고 보인다.
function openQuestions(latest, { loaded, app, now }) {
  if (!loaded.ready) return [];
  const answered = app.asked.date === now.date ? app.asked.keys : [];
  return list(latest.benefits?.questions)
    .filter(({ key }) => !Object.hasOwn(loaded.profile.answers, key) && !answered.includes(key))
    .slice(0, Math.max(0, QUESTIONS_PER_DAY - answered.length));
}

export function readToday({ now, settings = {} }) {
  const latest = readLatest();
  if (!latest.date) return { made: false };
  const loaded = loadProfile();
  const app = readApp();
  const marks = readMarks();
  const { benefits = {}, models = {} } = latest;

  const known = new Map();
  for (const item of [...list(benefits.items), ...list(benefits.marked)]) known.set(item.id, present(item, now.date));
  const shown = [...known.values()].filter((item) => !Object.hasOwn(marks, item.id) && !item.over);
  const waiting = shown.filter((item) => item.pending).length;
  const waitingOut = list(benefits.excluded).filter((item) => item.pending).length;
  const marked = Object.entries(marks).map(([id, mark]) => ({
    id, status: mark?.status, at: mark?.at ?? '', title: known.get(id)?.title ?? mark?.title ?? '지금 목록에는 없는 지원금', link: known.get(id)?.link ?? '', due: known.get(id)?.due ?? null,
  })).sort((a, b) => b.at.localeCompare(a.at));

  return {
    made: true, date: latest.date, label: latest.label, at: latest.at, isToday: latest.date === now.date, outdated: isOutdated({ loaded, app }),
    status: benefits.status,
    match: shown.filter((item) => item.verdict === 'match'),
    check: shown.filter((item) => item.verdict === 'check'),
    marked,
    excluded: list(benefits.excluded).map((item) => ({
      title: item.title, agency: item.agency, reason: item.reason, link: safeUrl(item.link), tier: tierOf(item), by: REASONS.has(item.by) ? item.by : 'rule', ...(item.situation ? { situation: item.situation } : {}), ...(item.pending ? { pending: true } : {}),
    })),
    unfinished: isUnfinished(latest) ? { count: waiting + waitingOut, out: waitingOut, reason: aiIssue(latest)?.reason ?? '', fix: forScreen(aiIssue(latest)?.fix) } : null,
    counts: benefits.counts ?? null,
    previous: benefits.previous?.items ? { asOf: benefits.previous.asOf, items: list(benefits.previous.items).filter((item) => !Object.hasOwn(marks, item.id)).map((item) => present(item, now.date)).filter((item) => !item.over) } : null,
    questions: openQuestions(latest, { loaded, app, now }),
    digestBy: models.digestBy ?? null,
    digest: list(models.digest?.lines ?? models.digest).filter((line) => typeof line === 'string'),
    modelsStatus: models.status,
    // 지원금을 받지 못한 이유는 위쪽 상자에 보이므로 막힌 곳 목록에서는 뺀다.
    trouble: describeTrouble(latest, settings),
    issues: list(latest.issues).filter((issue) => benefits.status !== 'failed' || issue !== benefitIssue(latest)).map((issue) => ({ ...issue, reason: forScreen(issue.reason), fix: forScreen(issue.fix) })),
  };
}

// 신청함, 숨김, 되돌리기. 마지막 결과에 있거나 이미 표시한 지원금만 받는다.
export function setMark({ id, status }, { now }) {
  if (!['applied', 'hidden', 'none'].includes(status)) throw new AppError('모르는 표시입니다.');
  const { benefits = {} } = readLatest();
  const marks = readMarks();
  const item = [...list(benefits.items), ...list(benefits.marked), ...list(benefits.previous?.items)].find((one) => one.id === id);
  if (typeof id !== 'string' || (!item && !Object.hasOwn(marks, id))) throw new AppError('마지막 결과에 없는 지원금입니다.', { fix: '화면을 새로 고쳐 주세요.' });
  if (status === 'none') delete marks[id];
  else marks[id] = { status, at: now.iso, title: item?.title ?? marks[id]?.title };
  openStore('marks', {}).set(marks);
}

export function answerQuestion({ key, value }, { now }) {
  const loaded = loadProfile();
  // 견본이나 깨진 파일에 답을 더해 저장하면 남의 조건이 내 조건이 된다.
  if (!loaded.ready) throw new AppError('먼저 내 조건을 저장해 주세요.', { status: 409 });
  const app = readApp();
  if (!openQuestions(readLatest(), { loaded, app, now }).some((question) => question.key === key)) throw new AppError('지금 묻고 있는 질문이 아닙니다.', { fix: '화면을 새로 고쳐 주세요.' });
  if (typeof value !== 'string' || value.length > 200) throw new AppError('답을 읽지 못했습니다.');
  let next;
  try {
    next = applyAnswer(loaded.profile, key, value, { year: now.year });
  } catch (error) {
    throw new AppError(error.message);
  }
  saveProfile(next);
  const keys = app.asked.date === now.date ? app.asked.keys : [];
  changeApp({ asked: { date: now.date, keys: [...keys, key] } });
}

export function removeAnswer({ key }) {
  const loaded = loadProfile();
  if (!loaded.ready || typeof key !== 'string' || !Object.hasOwn(loaded.profile.answers, key)) throw new AppError('지울 답이 없습니다.');
  const { [key]: gone, ...answers } = loaded.profile.answers;
  saveProfile({ ...loaded.profile, answers });
}
