// 계획을 사람이 읽을 글로 바꾼다. 채널의 모양(카드, 블록, 글자 수)은 여기서 정하지 않는다.
//
// Message = {
//   kind: 'daily' | 'list' | 'programs' | 'alert',
//   title, lead,                 lead는 첫 줄. 휴대폰 알림에서 이 줄만 읽어도 무슨 일인지 알아야 한다
//   counts, aiLead,              짧은 채널이 쓰는 건수만 적은 첫 줄과 AI 소식 한 줄
//   sections: [{tone: 'urgent'|'benefit'|'ai'|'note', title, lines, items: [{id, label, title, link, meta, note, shortWhen, check}], more}],
//   notes: [{text, short, quiet}], 알려야 하지만 소식은 아닌 것. quiet는 짧은 채널(카카오톡)에 싣지 않는다
//   link: {url, label, button} | null
//   brief: 짧은 채널이 쓰는 재료. 날짜, 모델 이름, 출시 예정 이름, 소식 제목, 지원금 건수와 이름
// }
import { tierOf } from './plan.js';
import { clip, dayLabel, hasText, plainWords } from './text.js';

const DAILY_MATCH = 10;
const DAILY_CHECK = 5;
// 달마다 가는 목록은 휴대폰에서 끝까지 읽을 만큼만 싣고, 나머지는 건수로 적는다.
const LIST = { money: 12, support: 8, check: 8 };
const ORIGINAL = '자료와 자동 판정은 틀릴 수 있습니다. 신청하기 전에 원문을 확인해 주세요.';

const MONEY = /^(현금|이용권)(?!\(융자\))/;

export function whenText(benefit) {
  const { deadline, daysLeft } = benefit;
  if (daysLeft !== null && daysLeft !== undefined) {
    const day = deadline?.date ? dayLabel(deadline.date, { weekday: false }) : '';
    if (daysLeft === 0) return '오늘 마감';
    if (daysLeft === 1) return '내일 마감';
    if (daysLeft <= 14 || !day) return `${daysLeft}일 남음${day ? `, ${day}까지` : ''}`;
    return `${day}까지`;
  }
  if (deadline?.status === 'always') return '상시 접수';
  return '마감일은 원문 확인';
}

function shortWhen(benefit) {
  const { deadline, daysLeft } = benefit;
  if (daysLeft === 0) return '오늘 마감';
  if (daysLeft === 1) return '내일 마감';
  if (daysLeft > 14 && deadline?.date) return `${Number(deadline.date.slice(5, 7))}/${Number(deadline.date.slice(8, 10))}까지`;
  if (daysLeft !== null && daysLeft !== undefined) return `${daysLeft}일 남음`;
  return deadline?.status === 'always' ? '상시' : '';
}

function benefitItem(benefit, { withNote = true } = {}) {
  const check = benefit.verdict === 'check';
  const money = benefit.isMoney ? (benefit.kinds ?? []).find((kind) => MONEY.test(kind)) ?? '현금성 지원' : '';
  return {
    id: benefit.id,
    title: clip(plainWords(benefit.title), 80),
    link: benefit.link,
    meta: [benefit.isNew ? '새로 찾음' : '', whenText(benefit), money, withNote ? clip(plainWords(benefit.agency), 40) : ''].filter(Boolean),
    note: withNote && hasText(benefit.reason) ? `${check && !/^확인/.test(plainWords(benefit.reason)) ? '확인 필요: ' : ''}${clip(plainWords(benefit.reason), 110)}` : '',
    shortWhen: shortWhen(benefit),
    daysLeft: benefit.daysLeft ?? null,
    check,
  };
}

const total = (group) => group.match.length + group.check.length;

function newSection(group) {
  const shown = [...group.match.slice(0, DAILY_MATCH), ...group.check.slice(0, DAILY_CHECK)];
  const checks = group.check.length ? ` (확인 필요 ${group.check.length}건 포함)` : '';
  return {
    tone: 'benefit', title: `새 지원금 ${total(group)}건${checks}`, lines: [ORIGINAL],
    items: shown.map((item) => benefitItem(item)), more: total(group) - shown.length,
  };
}

function headline(plan) {
  const parts = [];
  if (plan.closing.length) parts.push(`곧 마감 ${plan.closing.length}건`);
  if (plan.newBenefits) parts.push(`새 지원금 ${total(plan.newBenefits)}건`);
  if (!parts.length) return null;
  const counts = parts.join(', ');
  const first = plan.closing[0] ?? plan.newBenefits.match[0] ?? plan.newBenefits.check[0];
  const when = shortWhen(first);
  return { counts, lead: `${counts}: ${clip(plainWords(first.title), 50)}${when ? ` (${when})` : ''}` };
}

export function composeDaily(plan, { notes = [], link = null } = {}) {
  const { daily, newBenefits, closing } = plan;
  const ai = daily ? aiContent(daily.models) : null;
  const head = headline(plan);
  const sections = [];
  if (closing.length) {
    sections.push({
      tone: 'urgent', title: `곧 마감 ${closing.length}건`, lines: [],
      items: closing.slice(0, DAILY_MATCH).map((item) => benefitItem(item)), more: Math.max(0, closing.length - DAILY_MATCH),
    });
  }
  if (newBenefits) sections.push(newSection(newBenefits));
  if (ai) {
    // 지원금이 없는 날은 요약의 첫 줄이 글의 첫 줄이 되므로 카드에는 나머지만 싣는다.
    const section = {
      tone: 'ai', title: `AI 소식 ${dayLabel(daily.date)}`, lines: head ? [ai.lead, ...ai.lines] : ai.lines, shortLines: ai.shortLines, items: ai.items, more: 0,
    };
    if (ai.issues.length) sections.push({ tone: 'issue', title: '오늘의 이슈', lines: [], items: ai.issues, more: 0 });
    if (section.lines.length || section.items.length) sections.push(section);
    if (ai.news.length) sections.push({ tone: 'news', title: `공식 소식 ${ai.news.length}건`, lines: [], items: ai.news, more: 0 });
  }
  return {
    kind: 'daily', title: daily ? `${dayLabel(daily.date)} 소식` : '지원금 소식',
    lead: head?.lead ?? ai?.lead ?? '새 소식이 없습니다.',
    counts: head?.counts ?? null, aiLead: ai?.lead ?? '',
    sections, notes: [...statusNotes(daily), ...notes].map(({ text, short, quiet }) => ({ text: clip(plainWords(text), 700), short: clip(plainWords(short), 60), quiet: Boolean(quiet) })), link,
    brief: {
      date: daily?.date ?? null,
      ai: daily ? aiBrief(daily.models) : null,
      closing: closing.length ? { count: closing.length, items: closing.slice(0, 10).map((item) => benefitItem(item, { withNote: false })) } : null,
      fresh: newBenefits ? { count: total(newBenefits), items: [...newBenefits.match, ...newBenefits.check].slice(0, 10).map((item) => benefitItem(item, { withNote: false })) } : null,
    },
  };
}

// 카카오톡처럼 짧은 채널이 쓰는 AI 소식의 재료. 문장이 아니라 이름과 제목만 담는다.
function aiBrief(models) {
  if (!models || models.status === 'failed' || (!models.newest && !models.newModels?.length && !models.news?.length)) return { failed: true };
  const upcoming = Array.isArray(models.upcoming) ? models.upcoming : models.upcoming?.items ?? [];
  return {
    failed: false,
    newModels: (models.newModels ?? []).map((model) => ({ name: plainWords(model.name), company: companyName(model.company) })),
    newest: models.newest ? { name: plainWords(models.newest.name), company: companyName(models.newest.company) } : null,
    upcoming: upcoming.map((model) => plainWords(model.name)).filter(Boolean),
    issues: (models.issues?.items ?? []).map((item) => ({ name: plainWords(item.name), what: plainWords(item.what ?? ''), comments: Number(item.comments ?? 0) })),
    news: (models.news ?? []).slice(0, NEWS).map((item) => ({
      kind: item.kind || '소식',
      company: companyName(item.company),
      short: hasText(item.short) ? plainWords(item.short) : '',
      what: hasText(item.what) ? plainWords(item.what) : '',
      titles: [item.titleKo, item.short].filter(hasText).map((title) => plainWords(withCompany(item.company, title))),
    })).filter(({ titles }) => titles.length),
  };
}

function statusNotes(daily) {
  if (!daily) return [];
  if (daily.benefits === 'failed') {
    return [{ text: '지원금 자료를 받지 못해 오늘은 새 지원금을 확인하지 못했습니다. 내일 다시 확인합니다.', short: '지원금 자료를 받지 못했습니다.' }];
  }
  if (daily.benefits === 'no-key' && daily.first) {
    return [{ text: '지원금 알림은 꺼져 있습니다. .env에 DATA_GO_KR_KEY(공공데이터포털 인증키)를 넣으면 시작됩니다.', short: '지원금 알림은 키를 넣으면 시작됩니다.' }];
  }
  if (daily.waiting) {
    return [{ text: `지원금 ${daily.waiting}건의 판정이 남아 있어 이달의 목록은 판정이 끝난 뒤에 보냅니다.`, short: '지원금 목록은 판정 뒤에 보냅니다.' }];
  }
  if (daily.empty) {
    return [{ text: '지금 조건에 맞는 지원금이 없습니다. 새로 나오면 알립니다.', short: '지금 조건에 맞는 지원금이 없습니다.' }];
  }
  return [];
}

export function composeList(monthly, { link = null } = {}) {
  const { match, check, first, resumed, pending } = monthly;
  const month = `${Number(monthly.month.slice(5, 7))}월`;
  const title = first ? '지금 신청할 수 있는 지원금' : `${month} 지원금 목록`;
  const of = (list, tier) => list.filter((benefit) => tierOf(benefit) === tier);
  const fresh = [...match, ...check].filter((benefit) => benefit.isNew && tierOf(benefit) !== 'info').length;
  const extra = resumed ? ' (지난번에 이어서)' : fresh ? ` (새로 찾은 ${fresh}건 포함)` : '';
  const money = of(match, 'money');
  const counts = `${title}: 맞는 것 ${match.length}건${money.length ? `(돈이 되는 것 ${money.length}건)` : ''}, 확인할 것 ${check.length}건${extra}`;
  const section = (name, list, limit, withNote = false) => ({
    tone: 'benefit', title: `${name} ${list.length}건`, lines: [],
    items: list.slice(0, limit).map((benefit) => benefitItem(benefit, { withNote })), more: Math.max(0, list.length - limit),
  });
  const sections = [
    section('돈이 되는 지원', money, LIST.money),
    section('서비스와 대출', of(match, 'support'), LIST.support),
    section('확인하면 받을 수도 있는 돈', of(check, 'money'), LIST.check, true),
  ].filter(({ items }) => items.length);
  const notes = [];
  const rest = [[of(check, 'support').length, '확인이 필요한 서비스와 대출'], [of([...match, ...check], 'info').length, '견학과 안내']].filter(([count]) => count);
  if (rest.length) notes.push({ text: `${rest.map(([count, name]) => `${name} ${count}건`).join(', ')}은 결과 페이지에 있습니다.`, short: '' });
  if (pending) notes.push({ text: `아직 판정하지 못한 ${pending}건은 판정한 날 새 지원금으로 알립니다.`, short: '' });
  notes.push({ text: ORIGINAL, short: '' });
  const brief = { month, match: match.length, check: check.length, items: sections.flatMap((one) => one.items) };
  return { kind: 'list', title, lead: counts, counts, aiLead: '', sections, notes, link, brief };
}

// ---- 청년 프로그램 ----

const PROGRAMS = { match: 30, check: 15 };

function programItem(item, { withNote = true } = {}) {
  const when = whenText({ deadline: item.deadline ? { date: item.deadline } : null, daysLeft: item.daysLeft });
  const note = [item.summary, item.target && `대상: ${item.target}`, item.reason && `${item.verdict === 'check' ? '확인 필요: ' : ''}${item.reason}`]
    .filter(hasText).map((part) => plainWords(part)).join(' / ');
  return {
    id: item.id,
    title: clip(plainWords(item.title), 80),
    link: item.link,
    meta: [when, clip(plainWords(item.org || item.source || ''), 30), item.activity ? `활동 ${item.activity}` : ''].filter(Boolean),
    note: withNote ? clip(note, 200) : '',
    short: hasText(item.summary) ? clip(plainWords(item.summary), 40) : '',
    daysLeft: item.daysLeft ?? null,
    check: item.verdict === 'check',
  };
}

// 청년 프로그램은 지원금과 따로 한 통으로 보낸다. 처음과 매월 1일에는 모집 중인 것 전부, 그 밖의 날에는 새로 올라온 것.
export function composePrograms(programs, { link = null } = {}) {
  const { match, check, mode, first, month } = programs;
  const title = mode === 'new' ? '새 청년 프로그램' : first ? '지금 모집 중인 청년 프로그램' : `${Number(month.slice(5, 7))}월 모집 중인 청년 프로그램`;
  const counts = `${title}: 조건 맞음 ${match.length}건, 확인 필요 ${check.length}건`;
  const section = (name, list, limit) => ({
    tone: 'program', title: `${name} ${list.length}건`, lines: [],
    items: list.slice(0, limit).map((item) => programItem(item)), more: Math.max(0, list.length - limit),
  });
  const sections = [section('조건 맞음', match, PROGRAMS.match), section('확인 필요', check, PROGRAMS.check)].filter(({ items }) => items.length);
  const also = (programs.elsewhere ?? []).map(({ name, url }) => ({ label: name, url }));
  const notes = [{ text: ORIGINAL, short: '' }];
  return {
    kind: 'programs', title, date: programs.date ?? null, lead: counts, counts, aiLead: '', sections, notes, link,
    also: also.length ? { text: '이곳의 정보도 확인해 보세요', links: also } : null,
    brief: {
      title: mode === 'new' ? '청년 프로그램' : title,
      counts: `조건 맞음 ${match.length}건, 확인 필요 ${check.length}건`,
      items: [...match, ...check].slice(0, 10).map((item) => programItem(item, { withNote: false })),
      also: also.map(({ label }) => label.replace(/\(.*\)$/, '')),
    },
  };
}

export function composeAlert({ title, lines = [], link = null }) {
  const details = lines.map((line) => clip(plainWords(line), 300)).filter(Boolean);
  return {
    kind: 'alert', title, lead: clip(plainWords(title), 300), counts: null, aiLead: '', notes: [], link,
    sections: details.length ? [{ tone: 'note', title: '고치는 방법', lines: details, shortLines: details, items: [], more: 0 }] : [],
  };
}

// ---- AI 소식 ----

const NEWS = 30; // 3일치 공식 소식. 디스코드에는 모두 싣는다
const NEW_MODELS = 3;
const UPCOMING = 3;

const bare = (line) => clip(plainWords(line).replace(/^(?:[-*•·]|\d+[.)])\s+/, ''), 200);
const letters = (value) => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const mentions = (line, words) => letters(words) !== '' && letters(line).includes(letters(words));
const companyName = (company) => (typeof company === 'string' ? company : company?.name ?? '');
const shortDay = (date) => (date ? dayLabel(date, { weekday: false }) : '');

// 제목 앞에 회사 이름이 이미 있으면 되풀이하지 않는다.
const withCompany = (company, name) => (mentions(name, companyName(company)) ? name : `${companyName(company)} ${name}`.trim());

function aiItem(title, link, meta, note = '') {
  return { title: clip(plainWords(title), 100), link, meta: meta.filter(Boolean).map((part) => clip(plainWords(part), 40)), note: clip(plainWords(note), 120) };
}

function aiContent(models) {
  const digest = models?.digest;
  const all = (Array.isArray(digest) ? digest : digest?.lines ?? []).map(bare).filter(Boolean).slice(0, 3);
  if (!all.length) all.push('오늘은 AI 소식을 받지 못했습니다.');
  const [lead, ...others] = all;

  const news = (models?.news ?? []).slice(0, NEWS).map((item) => ({ ...item, title: item.titleKo || item.title }));
  // 발표 글이 있는 새 모델은 그 글의 제목에 이름이 나오므로 따로 적지 않는다.
  const fresh = (models?.newModels ?? []).filter((model) => !news.some((item) => mentions(item.title, model.name))).slice(0, NEW_MODELS);
  const newest = !models?.newModels?.length && models?.newest && !all.some((line) => mentions(line, models.newest.name)) ? [models.newest] : [];
  const upcoming = (Array.isArray(models?.upcoming) ? models.upcoming : models?.upcoming?.items ?? []).slice(0, UPCOMING);
  const newsItems = news.map(({ title, url, company, date, kind, what }) => {
    const shown = mentions(lead, title) ? `${title} (원문)` : title;
    return aiItem(shown, url, [kind, mentions(shown, companyName(company)) ? '' : companyName(company), shortDay(date)], what);
  });
  const groups = [
    [fresh.length ? '새 모델' : '가장 최근 모델', [...fresh, ...newest].map((model) => aiItem(withCompany(model.company, model.name), model.link, [shortDay(model.releasedAt)]))],
    ['출시 예정', upcoming.map((model) => aiItem(withCompany(model.company, model.name), model.url,
      [model.when || '시기는 아직 모름', model.kind === 'official' ? '공식 발표' : '언론 보도'], model.change))],
  ];
  const items = groups.flatMap(([label, list]) => list.map((item, index) => (index === 0 ? { ...item, label } : item)));
  // 요약 한 줄이 아래에 링크와 함께 나올 제목과 같으면 한 번만 싣는다.
  const lines = others.filter((line) => ![...items, ...newsItems].some((item) => item.title.length > 5 && mentions(line, item.title)));
  return { lead, lines, shortLines: others, items, news: newsItems, issues: issueItems(models) };
}

// 오늘의 이슈: 이름, 하는 일, 좋게 본 점과 걱정한 점, 화제 숫자, 원문과 토론 링크.
const number = (value) => Number(value ?? 0).toLocaleString('ko-KR');
function issueItems(models) {
  return (models?.issues?.items ?? []).map((item) => {
    const notes = [
      item.what && `하는 일: ${item.what}`,
      item.good && `좋게 본 점: ${item.good}`,
      item.worry && `걱정한 점: ${item.worry}`,
    ].filter(Boolean).map((line) => clip(plainWords(line), 200));
    const links = [{ label: '해커뉴스 토론', url: item.hnUrl }, ...(item.geeknews ? [{ label: 'GeekNews', url: item.geeknews.url }] : [])];
    return { title: clip(plainWords(item.name), 80), link: item.url, meta: [`해커뉴스 ${number(item.points)}점`, `댓글 ${number(item.comments)}개`], note: notes.join(' / '), lines: notes, links };
  });
}
