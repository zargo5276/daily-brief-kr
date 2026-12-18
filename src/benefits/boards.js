// 시·도청과 시·군·구청의 고시공고 게시판에서 지원 공고를 찾는다. 정부 자료에 늦게 오르거나 오르지 않는 것이 있다.
//
// 게시판은 config/boards.json에 한 줄씩 더한다. 목록이 <table>이면 칸의 이름으로 읽으므로 곳마다 코드를 쓰지 않는다.
// 기관 서버에 부담을 주지 않으려고 하루에 목록은 한 쪽, 본문은 스무 건까지만 열고 요청 사이에 쉰다.
// robots.txt가 막은 주소는 읽지 않고 첨부 파일은 받지 않는다.
import { createHash } from 'node:crypto';
import * as coreHttp from '../core/http.js';
import { addDays, daysBetween, isDate } from '../core/time.js';
import { daysLeft, parseBoardDeadline } from './deadline.js';
import { tierOf } from './tier.js';

export const RECENT_DAYS = 14; // 이보다 오래된 글은 새로 열지 않는다
const FORGET_DAYS = 60;
const SHOW_WITHOUT_DEADLINE = 30; // 마감일을 못 찾은 글은 올라온 지 이만큼까지만 보인다
const BODIES_PER_DAY = 20;
const REST_MS = 300;
const MAX_PAGES = 8; // pageUrl이 있는 게시판은 14일 안의 글이 이어지는 동안 이만큼까지 넘겨 본다
const BODY_MAX = 1_500;
const BODY_MIN = 30; // 이보다 짧으면 본문이 그림이나 첨부로만 있는 글이다

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- HTML 읽기

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', ndash: '–', mdash: '—', sim: '~', times: '×' };
export function decodeEntities(text) {
  return String(text ?? '').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (whole, decimal, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? whole;
    const code = decimal ? Number(decimal) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

const withoutCode = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
const plain = (html) => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const attribute = (tag, name) => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return found ? decodeEntities(found[1] ?? found[2] ?? found[3]).trim() : '';
};

const cleanTitle = (text) => text.replace(/^\s*(?:새\s?글|NEW)\s+|\s*(?:새\s?글|NEW|첨부\s*파일(?:\s*있음)?)\s*$/gi, ' ').replace(/\s+/g, ' ').trim();

const COLUMN = {
  title: /제\s*목|공고명/,
  date: /(?:등록|작성|게시|게재|공고).*일/,
  dept: /부서|작성자|담당/,
};

// 제목 칸이 있는 표를 찾아 칸의 자리를 정한다. 설정에 적은 이름이 바뀌었으면 글자로 다시 찾는다.
function findColumns(cells, wanted = {}) {
  const squash = (text) => text.replace(/\s+/g, '');
  const at = {};
  for (const key of ['title', 'date', 'dept']) {
    const exact = wanted[key] ? cells.findIndex((cell) => squash(cell) === squash(wanted[key])) : -1;
    at[key] = exact >= 0 ? exact : cells.findIndex((cell) => COLUMN[key].test(cell) && !/기간/.test(cell));
  }
  return at.title >= 0 && at.date >= 0 ? at : null;
}

function readDate(text) {
  const found = /(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/.exec(text);
  const date = found ? `${found[1]}-${found[2].padStart(2, '0')}-${found[3].padStart(2, '0')}` : '';
  return isDate(date) ? date : null;
}

function readLink(cell, board) {
  const tag = /<a\b[^>]*>/i.exec(cell)?.[0] ?? '';
  const script = attribute(tag, 'onclick') || (/^javascript:/i.test(attribute(tag, 'href')) ? attribute(tag, 'href') : '');
  const number = /\(\s*['"]?([\w-]+)['"]?/.exec(script)?.[1] ?? '';
  const href = attribute(tag, 'href');
  const candidates = [
    attribute(tag, 'data-action'),
    /^(?:#|javascript:|$)/i.test(href) ? '' : href,
    board.linkTemplate && number ? board.linkTemplate.replace('{id}', encodeURIComponent(number)) : '',
  ];
  for (const candidate of candidates) {
    if (!candidate || !URL.canParse(candidate, board.url)) continue;
    const url = new URL(candidate, board.url);
    // 게시판이 다른 사이트로 보내는 링크는 따라가지 않는다.
    if (/^https?:$/.test(url.protocol) && url.host === new URL(board.url).host) return { link: url.href, number, direct: true };
  }
  return { link: board.url, number, direct: false };
}

// 글의 열쇠. 주소에는 쪽 번호나 검색 조건이 섞일 수 있어 날짜가 아닌 가장 긴 번호만 쓴다.
function keyOf({ link, direct, number, title, date }, board) {
  if (number && /\d{3,}/.test(number)) return number;
  if (direct) {
    const listing = new URL(board.url);
    const values = [...new URL(link).searchParams].filter(([name, value]) => listing.searchParams.get(name) !== value && /\d{3,}/.test(value) && !/^\d{4}-\d{2}-\d{2}$/.test(value) && !/page|cnt|size/i.test(name));
    if (values.length) return values.sort((a, b) => b[1].length - a[1].length)[0][1];
  }
  return createHash('sha256').update(`${title}|${date}`).digest('hex').slice(0, 12);
}

export function readBoardList(html, board) {
  const source = withoutCode(html);
  for (const [table] of source.matchAll(/<table\b[\s\S]*?<\/table\s*>/gi)) {
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr\s*>|<tr\b|<\/table)/gi)].map(([, row]) => [...row.matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)(?=<\/t[hd]\s*>|<t[hd]\b|$)/gi)].map(([, , cell]) => cell));
    const head = rows.findIndex((cells) => findColumns(cells.map(plain), board.columns));
    if (head < 0) continue;
    const at = findColumns(rows[head].map(plain), board.columns);
    const posts = [];
    for (const cells of rows.slice(head + 1)) {
      const title = cleanTitle(plain(cells[at.title] ?? ''));
      const date = readDate(plain(cells[at.date] ?? ''));
      if (!title || !date) continue;
      const post = { title, date, dept: at.dept >= 0 ? plain(cells[at.dept] ?? '') : '', ...readLink(cells[at.title], board) };
      posts.push({ ...post, key: keyOf(post, board) });
    }
    if (posts.length) return posts;
  }
  return [];
}

export function wantsTitle(title, words) {
  const squash = (text) => text.replace(/\s+/g, '');
  const text = squash(title);
  const has = (list) => (list ?? []).some((word) => text.includes(squash(word)));
  return has(words.include) && !has(words.exclude);
}

// 공고문은 글자를 벌려 쓴다("12 월 3 일", "접 수 기 간"). 날짜와 자주 쓰는 말만 붙인다.
function tidy(text) {
  return text
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/(\d)\s+(년|월|일|시|분|세|명)(?=[\s.,()~:]|$)/g, '$1$2')
    .replace(/\(\s+([월화수목금토일])\s+\)/g, '($1)')
    .replace(/(접|신|모)\s(수|청|집)\s+(기)\s?(간|한)/g, '$1$2$3$4')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// 본문이 든 상자의 이름. 게시판 프로그램마다 다르지만 대개 이 모양이다(view_cont, view_body, p-table__content).
const CONTENT_BOX = /<(div|td|section|article)\b(?=[^>]*(?:\s(?:class|id)\s*=\s*["'][^"']*(?:view|board|bbs|table)[\w-]*(?:cont(?:ent)?s?|body|text|txt)\b|\stitle\s*=\s*["']내용["']))[^>]*>/gi;

// 여는 꼬리표와 짝이 맞는 닫는 꼬리표까지 잘라 낸다.
function boxAt(source, open) {
  const tag = new RegExp(`<(/?)${open[1]}\\b[^>]*>`, 'gi');
  tag.lastIndex = open.index + open[0].length;
  let depth = 1;
  for (let found = tag.exec(source); found; found = tag.exec(source)) {
    depth += found[1] ? -1 : 1;
    if (!depth) return source.slice(open.index + open[0].length, found.index);
  }
  return '';
}

// 본문 페이지에서 글만 남긴다. 본문 상자를 찾지 못하면 제목 뒤부터 이전 글, 목록 앞까지를 본문으로 본다.
export function readBoardBody(html, title) {
  let source = withoutCode(html);
  const boxes = [...source.matchAll(CONTENT_BOX)].map((open) => boxAt(source, open)).filter((box) => !/<(?:nav|header|footer)\b/i.test(box));
  if (boxes.length) source = boxes.sort((a, b) => plain(b).length - plain(a).length)[0];
  source = source.replace(/<(header|footer|nav|aside|form|select|button)\b[\s\S]*?<\/\1\s*>/gi, (block, tag) => (/^(?:form)$/i.test(tag) && plain(block).length > 200 ? block : ' '));
  const text = tidy(decodeEntities(source
    .replace(/<head\b[\s\S]*?<\/head\s*>/i, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h\d|\/dd|\/dt|\/table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')));
  const squashed = title.replace(/\s+/g, '');
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  // 제목은 머리말과 본문 위에 되풀이된다. 마지막으로 나온 짧은 줄 다음이 본문이다.
  let start = 0;
  lines.forEach((line, i) => {
    const bare = line.replace(/\s+/g, '');
    if (squashed.length >= 4 && bare.includes(squashed) && bare.length <= squashed.length + 30 && i < lines.length - 1) start = i + 1;
  });
  const rest = lines.slice(start);
  const end = rest.findIndex((line) => /^(?:이전\s*글?|다음\s*글?|목록(?:으로)?(?:\s*보기)?|만족도\s*조사|이\s*페이지에서|현재\s*페이지|저작권|copyright|공공누리|QR\s*CODE)(?:\s|$|[:：])/i.test(line));
  const body = (end >= 0 ? rest.slice(0, end) : rest)
    .filter((line) => !/^(?:첨부\s*파일|파일|등록일|작성일|작성자|조회수?|공고번호|고시공고번호|게재기간|바로\s*보기|다운로드|미리\s*보기|인쇄|공유|닫기|열기)\s*[:：]?\s*(?:[\d.\-/~ :]*)$/.test(line) && !/^(?:담당\s*부서|고시공고번호|공고번호)/.test(line) && !/\.(?:hwpx?|pdf|docx?|xlsx?|zip|jpe?g|png)\b/i.test(line))
    .join('\n');
  return [...body].slice(0, BODY_MAX).join('').trim();
}

const TARGET_LINE = /(?:모\s*집|지\s*원|신\s*청|참\s*가|참\s*여|응\s*모|응\s*시|입\s*주)\s*(?:대\s*상(?:자)?|자\s*격)(?:\s*(?:및|·)\s*\S{1,6})?\s*[:：]?/g;
export function findTarget(body) {
  for (const match of body.matchAll(TARGET_LINE)) {
    const rest = body.slice(match.index + match[0].length, match.index + match[0].length + 400);
    const stop = rest.search(/\n\s*(?:\d{1,2}\s*[.)]|[가-하]\s*[.)]|[■□◆])/);
    // 제목만 있고 내용이 다음 줄의 번호로 시작하는 공고가 있어, 첫 줄이 비면 더 읽는다.
    const piece = stop > 15 ? rest.slice(0, stop) : rest.slice(0, 350);
    if (piece.trim().length >= 6) return piece.trim();
  }
  return [...body].slice(0, 350).join('');
}

// ---- robots.txt

// 우리 이름이나 별표에 걸린 줄만 본다. 가장 길게 맞는 규칙이 이긴다(RFC 9309).
export function allowsRobots(text, url) {
  const groups = [];
  let agents = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const [, name, value] = /^\s*([\w-]+)\s*:\s*([^#]*)/.exec(raw) ?? [];
    if (!name) continue;
    const field = name.toLowerCase();
    if (field === 'user-agent') {
      if (!agents || agents.rules.length) groups.push(agents = { names: [], rules: [] });
      agents.names.push(value.trim().toLowerCase());
    } else if (agents && (field === 'allow' || field === 'disallow')) agents.rules.push({ allow: field === 'allow', path: value.trim() });
  }
  const own = groups.filter(({ names }) => names.some((name) => name.startsWith('daily-brief-kr')));
  const rules = (own.length ? own : groups.filter(({ names }) => names.includes('*'))).flatMap(({ rules: list }) => list).filter(({ path }) => path);
  const { pathname, search } = new URL(url);
  const target = pathname + search;
  const matches = ({ path }) => new RegExp(`^${path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '\u0000').replace(/\$/g, '\\$').replace('\u0000', '$')}`).test(target);
  const best = rules.filter(matches).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return best ? best.allow : true;
}

async function robotsFor(board, record, { http, today }) {
  const age = record.robots ? daysBetween(record.robots.at, today.date) : null;
  if (age !== null && age >= 0 && age < 7) return record.robots.text;
  let text = '';
  try {
    text = await http.getText(new URL('/robots.txt', board.url).href, { retries: 0 });
    if (/^\s*</.test(text)) text = ''; // 없는 주소에 오류 페이지를 보내는 곳
  } catch (error) {
    // 파일이 없으면 막지 않은 것이다. 서버가 답하지 않으면 이번에는 읽지 않는다.
    if (!(error.status >= 400 && error.status < 500)) throw error;
  }
  record.robots = { at: today.date, text: text.slice(0, 20_000) };
  return record.robots.text;
}

// 기관 웹 방화벽이 돌려주는 짧은 차단 쪽. 예: "The request / response that are contrary to the Web firewall security policies have been blocked."
export function isFirewallPage(html) {
  const text = String(html ?? '');
  return text.length < 20_000 && /web\s*firewall|security polic(?:y|ies) have been blocked|웹\s*방화벽|보안\s*정책에\s*의해\s*차단/i.test(text);
}

// ---- 하루치 읽기

async function readBoard(board, record, { http, issues, today, words, sleep }) {
  const robots = await robotsFor(board, record, { http, today });
  if (!allowsRobots(robots, board.url)) {
    issues.add({ name: board.name, reason: '이 게시판은 robots.txt로 자동 읽기를 막고 있어 읽지 않았습니다.', fix: 'config/boards.json에서 이 게시판을 지우거나 주소를 확인해 주세요.' });
    return;
  }
  await sleep(REST_MS);
  const page = await http.getText(board.url);
  const posts = readBoardList(page, board);
  // 기관의 웹 방화벽이 이 서버(해외 서버가 많다)를 막은 것이다. 게시판이 바뀐 것이 아니고 고칠 것도 없으니 알리지 않는다.
  if (!posts.length && isFirewallPage(page)) {
    record.blocked = { at: today.date, why: 'firewall' };
    return;
  }
  delete record.blocked;
  // 하루에 한 쪽보다 많이 올라오는 게시판은 다음 쪽도 본다. 쪽 끝의 글이 14일보다 오래되면 멈춘다.
  if (board.pageUrl && posts.length) {
    const seen = new Set(posts.map((post) => post.key));
    for (let number = 2; number <= MAX_PAGES && posts.at(-1).date >= addDays(today.date, -RECENT_DAYS); number += 1) {
      await sleep(REST_MS);
      const more = readBoardList(await http.getText(board.pageUrl.replace('{page}', String(number))), board).filter((post) => !seen.has(post.key));
      if (!more.length) break;
      more.forEach((post) => seen.add(post.key));
      posts.push(...more);
    }
  }
  if (!posts.length) {
    issues.add({ name: board.name, reason: '글을 하나도 읽지 못했습니다. 게시판의 모양이 바뀐 것 같습니다.', fix: '브라우저로 게시판을 열어 보고, config/boards.json의 주소와 칸 이름(columns)을 고쳐 주세요.' });
    return;
  }

  const since = addDays(today.date, -RECENT_DAYS);
  const own = { include: [...(words.include ?? []), ...(board.include ?? [])], exclude: [...(words.exclude ?? []), ...(board.exclude ?? [])] };
  let opened = 0;
  let unreadable = 0;
  for (const post of posts) {
    // 위에 고정된 옛 글이 있어도 멈추지 않고 그 줄만 건너뛴다.
    if (post.date < since || record.posts[post.key]?.done) continue;
    const entry = { title: post.title, date: post.date, dept: post.dept, link: post.link };
    if (!wantsTitle(post.title, own)) {
      record.posts[post.key] = { date: post.date, done: true, wanted: false };
      continue;
    }
    if (!post.direct || !allowsRobots(robots, post.link)) {
      record.posts[post.key] = { ...entry, done: true, wanted: true, body: '' };
      continue;
    }
    if (opened >= BODIES_PER_DAY) continue; // 남은 것은 다음 날 연다
    opened += 1;
    await sleep(REST_MS);
    try {
      const body = readBoardBody(await http.getText(post.link, { retries: 0 }), post.title);
      const readable = body.length >= BODY_MIN;
      if (!readable) unreadable += 1;
      // 본문을 못 읽은 글은 제목만으로 보여 주되, 다음 실행에서 다시 연다.
      record.posts[post.key] = { ...entry, done: readable, wanted: true, body: readable ? body : '' };
    } catch {
      unreadable += 1;
      record.posts[post.key] = { ...entry, done: false, wanted: true, body: '' };
    }
  }
  if (unreadable) issues.add({ name: board.name, reason: `글 ${unreadable}건의 본문을 읽지 못해 제목만으로 판정했습니다.`, fix: '본문이 첨부 파일에만 있는 글일 수 있습니다. 원문을 열어 확인해 주세요.' });
}

const hashOf = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

function toBenefit(board, key, post, scope, today) {
  const deadline = parseBoardDeadline(post.body, { today: today.date, postedAt: post.date });
  const target = post.body ? findTarget(post.body) : '';
  const tier = tierOf({ title: post.title });
  return {
    id: `board:${board.id}:${key}`, source: 'board', title: post.title, agency: board.agency, agencyType: scope.level === 'sigungu' ? '시군구' : '광역시도', scope,
    summary: '', target, criteria: '', content: post.body, howto: '', kinds: [], field: '지역 공고',
    deadline, daysLeft: daysLeft(deadline, today.date), tier, isMoney: tier === 'money',
    link: post.link, registeredAt: post.date, hash: hashOf(post.title, post.body), conditions: null,
  };
}

// 내 지역의 게시판을 읽어 지원금 목록으로 돌려준다. 기록(store)에는 읽은 글과 뺀 글의 번호가 남는다.
export async function collectBoards({ config, home, index, issues, today, store, http = coreHttp, sleep = sleepFor }) {
  const mine = (config?.boards ?? []).map((board) => {
    const entry = index.byName.get([board.region?.sido, board.region?.sigungu].filter(Boolean).join(' '));
    return entry && home.codes.has(entry.code) ? { board, scope: { level: entry.level, code: entry.code, name: entry.name } } : null;
  }).filter(Boolean);
  if (!mine.length) return [];

  const records = { ...store.get() };
  await Promise.all(mine.map(({ board }) => {
    const record = records[board.id] = { robots: records[board.id]?.robots ?? null, posts: { ...records[board.id]?.posts } };
    return issues.run(board.name, () => readBoard(board, record, { http, issues, today, words: config.words ?? {}, sleep }), null, { fix: '내일 다시 읽습니다. 계속되면 config/boards.json의 주소를 브라우저로 열어 확인해 주세요.' });
  }));
  for (const record of Object.values(records)) {
    for (const [key, post] of Object.entries(record.posts ?? {})) if (!(daysBetween(post.date, today.date) <= FORGET_DAYS)) delete record.posts[key];
  }
  store.set(records);

  const items = [];
  for (const { board, scope } of mine) {
    for (const [key, post] of Object.entries(records[board.id].posts)) {
      if (!post.wanted) continue;
      const benefit = toBenefit(board, key, post, scope, today);
      if (benefit.deadline.status === 'unknown' && daysBetween(post.date, today.date) > SHOW_WITHOUT_DEADLINE) continue;
      items.push(benefit);
    }
  }
  return items;
}
