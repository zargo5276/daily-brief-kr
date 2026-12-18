// 신청 기한 읽기. 보조금24의 신청기한 글과 지역 게시판 본문이 같은 규칙을 쓴다.
//
// 결과의 status
//   always   언제나 신청할 수 있거나, 예산이 남아 있는 동안 받거나, 신청이 필요 없다
//   dated    마감일을 확실히 읽었다
//   closed   해가 적힌 마감일이 모두 지났다
//   unknown  글은 있지만 마감일로 읽지 못했다
// 짐작한 날짜는 만들지 않는다. 틀린 마감일은 받을 수 있는 지원을 놓치게 한다.
import { daysBetween, isDate } from '../core/time.js';

const ALWAYS = /상시|(?<!접)수시|연중|연간\s*계속|소진\s*시|소진될?\s*때|신청\s*(?:이|은)?\s*불?필요\s*(?:없|하지)|신청\s*불(?:필)?요|신청\s*절차\s*(?:가\s*)?없|신청\s*없이|(?:별도|개인)\s*신청\s*(?:기간|절차)?\s*없|자동\s*(?:지급|감면|적용)/;
const YEARLY = /매년|매해|해마다|정기\s*신청|연\s*\d\s*회/;
// 다음 일정을 아직 정하지 않았다는 말. 적힌 날짜가 모두 지났어도 끝났다고 볼 수 없다.
const MORE_TO_COME = /미정|추후|별도\s*(?:공고|공지|안내)|하반기\s*~|이후\s*(?:모집|접수|신청|공고)/;
// "12월 31일까지 태어난 아기"의 날짜는 대상의 조건이지 신청 마감일이 아니다.
const BIRTH_AFTER = /^[\s)]*(?:까지|이전|이후)?(?:에|의)?\s*(?:출생|태어|전입|혼인|결혼|임신|사망|퇴직)/;
// 신청과 상관없는 날짜 앞에 붙는 말. 신청이나 접수라는 말이 함께 있으면 무시하지 않는다.
const OTHER_PERIOD = /발표|선정|지급|사용\s*기[간한]|교육\s*기간|운영\s*기간|사업\s*기간|이용\s*기간|활동\s*기간|근무\s*기간|지원\s*기간|행사|공고\s*기간|게시\s*기간|출생|전입|발생|심사|면접|수령|추첨|입주\s*(?:예정|시기)/;
// 날짜가 신청 기간이 아니라 보험이나 사고의 기간인 글, 기간이 지난 뒤에도 더 받는 글은 날짜로 판단하지 않는다.
const NOT_A_WINDOW = /사고|보험\s*기간|청구|추가\s*모집|미달/;
const APPLY = /신청|접수|모집|공모|응모|참가|원서/;

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// 요일, 시각, 벌어진 띄어쓰기를 걷어 내어 날짜만 남긴다.
export function cleanDateText(text) {
  return String(text ?? '')
    .replace(/&nbsp;|\u00a0/g, ' ')
    .replace(/[～∼〜–—]/g, '~')
    .replace(/[‘’`´]/g, "'")
    .replace(/\(\s*[월화수목금토일](?:요일)?\s*[,/]?\s*\)/g, ' ')
    .replace(/\(\s*[월화수목금토일](?:요일)?\s*[,/]?\s*(\d{1,2}\s*[:시])/g, ' $1')
    .replace(/(?:오전|오후|낮|밤)?\s*\d{1,2}\s*:\s*\d{2}(?:\s*:\s*\d{2})?/g, ' ')
    .replace(/(?:오전|오후|낮|밤)?\s*(?<![\d.])\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?(?!\s*[도군구·])/g, ' ')
    .replace(/(20\d{2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})/g, '$1.$2.$3')
    .replace(/[ \t]+/g, ' ');
}

const DATE = new RegExp([
  String.raw`(?<!\d)(?<y1>20\d{2})\s*(?:[./]|년(?:도)?)\s*(?<m1>\d{1,2})\s*(?:[./]|월)\s*(?<d1>\d{1,2})(?!\d)\s*(?:일|\.)?`,
  String.raw`(?<!\d)(?<y2>20\d{2})(?<m2>[01]\d)(?<d2>[0-3]\d)(?!\d)`,
  String.raw`'(?<y3>\d{2})\s*(?:[./]|년)\s*(?<m3>\d{1,2})\s*(?:[./]|월)\s*(?<d3>\d{1,2})(?!\d)\s*(?:일|\.)?`,
  String.raw`(?<![\d.])(?<y4>2\d)\s*[./]\s*(?<m4>\d{1,2})\s*[./]\s*(?<d4>\d{1,2})(?![\d])\s*\.?`,
  String.raw`(?<![\d.])(?<m5>\d{1,2})\s*월\s*(?<d5>\d{1,2})\s*일`,
  String.raw`(?<![\d.])(?<m6>\d{1,2})\s*[./]\s*(?<d6>\d{1,2})(?![\d%])\s*\.?`,
  String.raw`(?<!\d)(?<y7>20\d{2})\s*(?:\.|-|년(?:도)?)\s*(?<m7>\d{1,2})(?!\d)\s*(?:월|\.)?`,
  String.raw`(?<=~\s*)(?<d8>\d{1,2})\s*일`,
  String.raw`(?<=~\s*)(?<m9>\d{1,2})\s*월`,
].join('|'), 'g');

// 글에서 날짜를 차례로 찾는다. 해가 없으면 앞 날짜의 해, 그것도 없으면 baseYear를 쓰고 yearGiven을 false로 둔다.
export function findDates(text, baseYear) {
  const source = cleanDateText(text);
  const found = [];
  for (const match of source.matchAll(DATE)) {
    const g = match.groups;
    const prev = found.at(-1);
    const joined = prev && /^\s*(?:부터)?\s*~\s*$/.test(source.slice(prev.end, match.index));
    let y = Number(g.y1 ?? g.y2 ?? g.y7) || (g.y3 ?? g.y4 ? 2000 + Number(g.y3 ?? g.y4) : 0);
    const m = Number(g.m1 ?? g.m2 ?? g.m3 ?? g.m4 ?? g.m5 ?? g.m6 ?? g.m7 ?? g.m9) || (joined ? prev.m : 0);
    const monthOnly = g.m7 !== undefined || g.m9 !== undefined;
    if (monthOnly && g.m9 !== undefined && !(joined && prev.monthOnly)) continue;
    let yearGiven = Boolean(y);
    if (!y) {
      // "2026.12.28 ~ 1.6"처럼 이어진 날짜의 달이 작아지면 해가 넘어간 것이다.
      y = joined ? prev.y + (m < prev.m ? 1 : 0) : baseYear;
      yearGiven = joined ? prev.yearGiven : false;
    }
    if (!y || m < 1 || m > 12) continue;
    const d = monthOnly ? lastDay(y, m) : Number(g.d1 ?? g.d2 ?? g.d3 ?? g.d4 ?? g.d5 ?? g.d6 ?? g.d8);
    const date = iso(y, m, d);
    if (!isDate(date)) continue;
    found.push({ date, y, m, monthOnly, yearGiven, joined: Boolean(joined), start: match.index, end: match.index + match[0].length });
  }
  return { source, dates: found };
}

// 끝나는 날만 고른다: 물결표 뒤, 또는 "까지"가 붙은 날짜.
function endDates({ source, dates }) {
  const ends = [];
  let from = 0;
  dates.forEach((item, i) => {
    const before = source.slice(0, item.start);
    const after = source.slice(item.end, item.end + 14);
    const next = dates[i + 1];
    const startsRange = /^\s*(?:부터)?\s*~/.test(after) || /^\s*부터/.test(after);
    const isEnd = !startsRange && !BIRTH_AFTER.test(after) && (/(?:~|부터)\s*$/.test(before) || /^[\s)]*(?:한|까지|이전|마감|\(?\s*마감|내\b)/.test(after)
      || /(?:기한|마감일?|마감일자)\s*[:：]?\s*$/.test(before) || (item.monthOnly && item.yearGiven && !/^\s*(?:이후|~|중?\s*예정)/.test(after)));
    if (isEnd) {
      const head = item.joined ? dates[i - 1].start : item.start;
      const label = source.slice(Math.max(from, head - 40), head).split(/[\n○●□■◦▶※]|\s-\s/).at(-1);
      // 시작은 해가 있고 이미 지났는데 끝이 "소진 시"로 열려 있는 것과 구별하려고 시작일도 남긴다.
      ends.push({ ...item, label, begin: item.joined ? dates[i - 1].date : null });
      from = item.end;
    }
    if (!next) return;
  });
  return ends;
}

const result = (status, date, text) => ({ status, date, text });

/**
 * 신청기한 글을 읽는다.
 * type은 보조금24의 신청기한유형, today는 YYYY-MM-DD, writtenAt은 그 글을 마지막으로 고친 날이다.
 */
export function parseDeadline(text, { type = '', today, writtenAt = null } = {}) {
  const original = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (type === '상시신청') return result('always', null, original || '상시신청');
  if (!original) return result('unknown', null, '');

  const year = Number(today.slice(0, 4));
  // 지난해에 적은 "12월 31일까지"는 올해 것인지 알 수 없다.
  const writtenYear = writtenAt ? Number(writtenAt.slice(0, 4)) : year;
  const yearly = YEARLY.test(original);
  const parsed = findDates(text, yearly ? year : writtenYear);
  const all = endDates(parsed);
  const applying = all.filter((item) => !OTHER_PERIOD.test(item.label) || APPLY.test(item.label));
  const trusted = applying.filter((item) => item.yearGiven || item.y >= year);
  const open = trusted.filter((item) => item.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const always = ALWAYS.test(original);

  if (NOT_A_WINDOW.test(original)) return result(always ? 'always' : 'unknown', null, original);
  if (open.length && !(always && open.every((item) => !item.yearGiven))) return result('dated', open[0].date, original);
  if (always) {
    // 시작한 해가 지난해 이전이면 그 예산은 이미 끝났을 수 있다.
    const stale = parsed.dates.some((item) => item.yearGiven) && parsed.dates.every((item) => !item.yearGiven || item.y < year);
    return result(stale ? 'unknown' : 'always', null, original);
  }
  if (applying.length && !yearly && !MORE_TO_COME.test(original) && applying.every((item) => item.yearGiven && item.date < today)) {
    const later = parsed.dates.some((item) => item.date >= today);
    if (!later) return result('closed', applying.map((item) => item.date).sort().at(-1), original);
  }
  return result('unknown', null, original);
}

const BOARD_LINE = /(?:접수|신청|모집|공모|응모|참가|참여|원서\s*(?:교부\s*(?:및|·)\s*)?접수)\s*(?:서?\s*(?:접수|제출))?\s*(?:기\s*간|기\s*한|일\s*시|일\s*정|마\s*감\s*일?)|(?:원서|서류)?\s*접\s*수\s*[:：]/g;
const NEXT_ITEM = /\n\s*(?:\d{1,2}\s*[.)]|[가-하]\s*[.)]|[○●□■◦▶※❍◎])|[※☞]|\s(?:접수|신청)\s*(?:방법|장소|처)\s*[:：]?/;

// 공고 본문에서 접수 기간을 찾아 끝나는 날을 읽는다. 해가 없으면 글이 올라온 해로 본다.
export function parseBoardDeadline(body, { today, postedAt }) {
  const text = String(body ?? '');
  for (const match of text.matchAll(BOARD_LINE)) {
    const rest = text.slice(match.index + match[0].length, match.index + match[0].length + 160);
    const piece = rest.slice(0, rest.search(NEXT_ITEM) >= 0 ? rest.search(NEXT_ITEM) : undefined);
    const ends = endDates(findDates(piece, Number((postedAt ?? today).slice(0, 4))));
    if (!ends.length) {
      if (ALWAYS.test(piece)) return result('always', null, shorten(match[0] + piece));
      continue;
    }
    const last = ends.map((item) => {
      // 12월에 올라온 글의 "1월 6일까지"는 다음 해다.
      if (!item.yearGiven && postedAt && item.date < postedAt) return iso(item.y + 1, item.m, item.date.slice(8) === '29' && item.m === 2 ? 28 : Number(item.date.slice(8)));
      return item.date;
    });
    const open = last.filter((date) => date >= today).sort();
    const date = open[0] ?? last.sort().at(-1);
    return result(open.length ? 'dated' : 'closed', date, shorten(match[0] + piece));
  }
  return result('unknown', null, '');
}

const shorten = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 100);

export function daysLeft(deadline, today) {
  return deadline?.status === 'dated' ? daysBetween(today, deadline.date) : null;
}
