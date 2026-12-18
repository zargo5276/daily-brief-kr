// 청년 프로그램(교육, 행사, 모임, 공모)을 청년센터 사이트에서 모으고, 내 조건으로 신청할 수 있는지 가른다.
//
//   읽기   프로그램이 config/programs.json의 사이트에서 모집 중인 글의 목록을 읽고, 처음 보는 글만 본문까지 연다.
//   가르기 Claude가 본문을 읽고 맞음(match), 확인 필요(check), 안 맞음(no)으로 가른다. 지역 칸은 틀리게 적힌
//          글이 있어("대구전체"라고 적힌 다른 시의 행사) 글자 맞추기가 아니라 본문의 대상 문장으로 판단해야 한다.
//   기록   판정은 글마다 저장해 두고, 제목이나 본문이 바뀌지 않으면 다시 묻지 않는다.
//
// 기관 서버에 부담을 주지 않으려고 요청 사이에 쉬고, robots.txt가 막은 주소는 읽지 않는다.
import { createHash } from 'node:crypto';
import { allowsRobots, isFirewallPage } from '../benefits/boards.js';
import { describeForAi } from '../core/profile.js';
import { addDays, daysBetween, isDate } from '../core/time.js';
import { cleanAnswer } from '../models/text.js';
import { KINDS } from './sources.js';

const REST_MS = 300;
const BODIES_PER_RUN = 160; // 처음 실행에서 모집 중인 글을 모두 열 수 있을 만큼
const BATCH = 10;
const FORGET_DAYS = 120;
const SHOW_WITHOUT_DEADLINE = 30; // 마감일을 못 찾은 글은 올라온 지 이만큼까지만 보인다
export const VERDICTS = ['match', 'check', 'no'];

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hashOf = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

const SCHEMA = {
  type: 'object',
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['n', 'verdict', 'reason', 'deadline', 'target', 'summary'],
        properties: {
          n: { type: 'integer' },
          verdict: { type: 'string', enum: VERDICTS },
          reason: { type: 'string' },
          deadline: { type: 'string' },
          target: { type: 'string' },
          summary: { type: 'string' },
        },
      },
    },
  },
};

const SYSTEM = `청년 프로그램의 모집 글을 읽고, 아래에 적힌 사람이 신청할 수 있는지 가른다.
글마다 여섯 가지를 답한다.
- n: 글의 번호 그대로.
- verdict: match(조건에 맞아 신청할 수 있음), check(글만으로는 알 수 없음), no(맞지 않음).
- reason: 그렇게 가른 이유 한 줄. 40자 안쪽.
- deadline: 신청 마감일 YYYY-MM-DD. 모집기간 칸이 주어졌으면 그것을 쓴다. 글에 마감이 없으면 빈 글. 연도가 없으면 올린 날짜로 정한다.
- target: 글에 적힌 모집 대상을 40자 안쪽으로 옮긴다. 적혀 있지 않으면 빈 글.
- summary: 무엇을 하는 프로그램인지 30자 안쪽, 명사로 끝낸다.
가르는 법.
- 지역: "○○구(집·회사·학교)", "○○ 거주", "○○ 소재"처럼 그 지역에 살거나 다니는 사람만 받으면, 이 사람의 사는 곳과 그 밖의 사정에 그 지역이 없을 때 no. 이 사람이 그 지역 안에 살면(예: 포항시는 경상북도 안) 지역으로는 맞다. "누구나", "타지역 가능"은 지역으로는 맞다.
- 지역 칸(예: 대구전체)은 올린 사람이 고른 분류라 틀릴 수 있다. 본문의 대상 문장을 먼저 본다.
- 나이 조건이 있으면 나이와 견준다.
- 청년이 아닌 사람(아동, 어르신, 기관, 강사, 직원)을 뽑는 글은 no.
- 대상이 적혀 있지 않고 장소가 이 사람이 사는 곳과 다른 시·도이면 check.
- 대상 조건은 맞아도 다른 시·도까지 직접 가야 하는 행사(온라인이 아님)이면 check.
- 모집 글이 아닌 것(운영시간, 휴관, 채용, 주의 안내)은 no.
- 마감일이 오늘보다 앞이거나 행사가 이미 끝났으면 deadline에 그 날짜를 적는다. 날짜 없이 "11월 클래스"처럼 지난 달만 적혀 있으면 그 달의 마지막 날을 적는다. verdict는 대상으로만 가른다.
지킬 것.
- 주어진 글에 있는 것만 쓴다. 과장하는 말과 느낌표를 쓰지 않는다.`;

function pick(source, profile) {
  const sido = profile?.finder?.sido ?? '';
  return !source.regions?.length || source.regions.includes('전국') || source.regions.includes(sido);
}

async function robotsFor(url, cache, http) {
  const host = new URL(url).host;
  if (!cache.has(host)) {
    let text = '';
    try {
      text = await http.getText(new URL('/robots.txt', url).href, { retries: 0, timeoutMs: 15_000 });
      if (/^\s*</.test(text)) text = '';
    } catch (error) {
      if (!(error.status >= 400 && error.status < 500)) throw error;
    }
    cache.set(host, text);
  }
  return cache.get(host);
}

// 게시판이 붙이는 머리표([공지], [홍보])는 알림 줄의 자리만 차지한다.
const tidyTitle = (title) => title.replace(/^\s*\[(?:공지|홍보|공고|안내|알림|모집)\]\s*/, '').trim() || title;

// 한 사이트의 모집 중인 글 목록. 쪽을 넘기는 사이트는 새 글이 없을 때까지 본다.
async function readSource(source, { http, sleep, robots }) {
  const kind = KINDS[source.kind];
  if (!kind) throw new Error(`읽는 법(kind) "${source.kind}"을 모릅니다.`);
  const rules = await robotsFor(source.url, robots, http);
  if (!allowsRobots(rules, source.url)) return { status: 'robots', items: [] };
  const items = [];
  const seen = new Set();
  for (let page = 1; page <= kind.maxPages; page += 1) {
    const url = page === 1 ? source.url : kind.pageUrl(source, page);
    if (page > 1 && !allowsRobots(rules, url)) break;
    await sleep(REST_MS);
    const html = await http.getText(url);
    const found = kind.readList(html, source).map((item) => ({ ...item, title: tidyTitle(item.title) })).filter((item) => !seen.has(item.key));
    if (page === 1 && !found.length) return { status: isFirewallPage(html) ? 'blocked' : 'empty', items: [] };
    if (!found.length) break;
    found.forEach((item) => seen.add(item.key));
    items.push(...found);
  }
  return { status: 'ok', items, rules };
}

function checkAnswer(row, today) {
  const verdict = VERDICTS.includes(row.verdict) ? row.verdict : 'check';
  const deadline = isDate(row.deadline) && daysBetween(today, row.deadline) < 400 ? row.deadline : '';
  return { verdict, reason: cleanAnswer(row.reason, 80) || '', deadline, target: cleanAnswer(row.target, 80) || '', summary: cleanAnswer(row.summary, 60) || '' };
}

async function judge(posts, { claude, profile, today, log }) {
  const answers = new Map();
  const person = describeForAi(profile);
  for (let start = 0; start < posts.length; start += BATCH) {
    const batch = posts.slice(start, start + BATCH);
    const prompt = `오늘은 ${today}이다.\n\n신청하려는 사람:\n${person}\n\n모집 글 ${batch.length}건이다. 모두 답한다.\n\n${JSON.stringify(batch.map((post, index) => ({
      n: index + 1, 제목: post.title, 기관: post.org, 올린_날: post.postedAt || '', 모집기간: [post.applyStart, post.applyEnd].filter(Boolean).join(' ~ '),
      활동기간: post.activity || '', 지역_칸: post.region || '', 본문: post.body || '(본문이 그림으로만 되어 있음)',
    })), null, 1)}`;
    log?.info?.(`청년 프로그램 판정 ${start + 1}~${start + batch.length}번째 / ${posts.length}건`);
    const reply = await claude.ask({ label: '청년 프로그램', system: SYSTEM, prompt, schema: SCHEMA, timeoutMs: 240_000 });
    for (const row of reply?.items ?? []) {
      const post = batch[row.n - 1];
      if (post) answers.set(post, checkAnswer(row, today));
    }
  }
  return answers;
}

// 같은 행사가 여러 번 올라오거나 두 사이트에 함께 올라오면 하나만 남긴다.
const sameKey = (item) => `${item.title.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()}|${item.deadline}`;
function dedupe(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = sameKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// 결과: { sources: [{ id, name, status, count }], items: [{ ...글, verdict, reason, deadline, target, summary, by }], closed, elsewhere: [{ name, url }] }
// store가 없으면 판정을 저장하지 않는다(미리 보기). abroad면 해외 서버에서 열리지 않는 사이트(localOnly)를 건너뛰고 주소만 돌려준다.
export async function collectPrograms({ config, profile, http, claude, store, today, issues, useAi = true, abroad = false, sleep = sleepFor, log }) {
  const saved = store?.get() ?? {};
  const judged = { ...(saved.judged ?? {}) };
  const robots = new Map();
  const report = [];
  const posts = [];

  const mine = (config?.sources ?? []).filter((one) => pick(one, profile));
  const elsewhere = abroad ? mine.filter((one) => one.localOnly).map(({ name, url }) => ({ name, url })) : [];
  for (const source of mine.filter((one) => !(abroad && one.localOnly))) {
    const result = await issues.run(source.name, () => readSource(source, { http, sleep, robots }), { status: 'failed', items: [] }, {
      fix: '내일 다시 읽습니다. 계속되면 config/programs.json의 주소를 브라우저로 열어 확인해 주세요.',
    });
    report.push({ id: source.id, name: source.name, status: result.status, count: result.items.length });
    if (result.status === 'empty') issues.add({ name: source.name, reason: '모집 글을 하나도 읽지 못했습니다. 사이트의 모양이 바뀌었거나 모집 중인 글이 없습니다.', fix: '브라우저로 열어 확인해 주세요.' });
    if (result.status === 'robots') issues.add({ name: source.name, reason: '이 사이트는 robots.txt로 자동 읽기를 막고 있어 읽지 않았습니다.', fix: 'config/programs.json에서 지워 주세요.' });
    let opened = 0;
    for (const item of result.items) {
      const id = `${source.id}:${item.key}`;
      const known = judged[id];
      const post = { id, source: source.name, ...item, ...(known?.post ?? {}) };
      // 목록에서 제목이나 마감일이 바뀌었으면 다시 연다.
      const listMark = hashOf(item.title, item.applyEnd ?? '');
      // AI 없이 읽어 둔 글은 본문을 저장하지 않으므로, AI로 가를 때 다시 연다.
      if (!known || known.listMark !== listMark || (useAi && known.by !== 'ai')) {
        if (opened >= BODIES_PER_RUN || !allowsRobots(result.rules, item.link)) {
          posts.push({ ...post, unread: true });
          continue;
        }
        opened += 1;
        await sleep(REST_MS);
        try {
          Object.assign(post, KINDS[source.kind].readPost(await http.getText(item.link, { retries: 1 }), item.link));
          post.title = tidyTitle(post.title);
          post.org ||= item.org;
          post.applyEnd ||= item.applyEnd ?? '';
          post.applyStart ||= item.applyStart ?? '';
          post.listMark = listMark;
        } catch {
          post.unread = true;
        }
      }
      posts.push(post);
    }
  }

  // 새로 읽었거나 아직 판정을 받지 못한 글만 묻는다.
  const fresh = posts.filter((post) => !post.unread && !(judged[post.id]?.listMark === post.listMark && judged[post.id]?.by === 'ai'));
  const answers = useAi && claude?.enabled && fresh.length ? await judge(fresh, { claude, profile, today, log }) : new Map();

  const items = [];
  for (const post of posts) {
    const answer = answers.get(post);
    const before = judged[post.id];
    const keep = answer ?? (before?.listMark === post.listMark ? before.answer : null);
    const result = keep ?? { verdict: 'check', reason: post.unread ? '본문을 읽지 못했습니다' : 'AI 판정을 하지 않았습니다', deadline: '', target: '', summary: '' };
    const by = answer ? 'ai' : keep ? before.by : 'rule';
    const { body, ...stored } = post;
    if (!post.unread) judged[post.id] = { at: today, listMark: post.listMark, by, answer: result, post: { ...stored, unread: undefined } };
    items.push({ ...post, ...result, deadline: post.applyEnd || result.deadline, by });
  }

  for (const [id, entry] of Object.entries(judged)) if (!(daysBetween(entry.at, today) <= FORGET_DAYS)) delete judged[id];
  if (store) store.set({ ...saved, judged });

  // 마감이 지났거나, 마감을 모르는 채 오래된 글은 뺀다.
  const open = dedupe(items.filter((item) => (item.deadline ? item.deadline >= today : !item.postedAt || item.postedAt >= addDays(today, -SHOW_WITHOUT_DEADLINE))));
  return { status: report.some((one) => one.status === 'ok') ? 'ok' : 'failed', sources: report, items: open, closed: items.length - open.length, elsewhere };
}

// 하루 실행이 부르는 입구. 설정 파일을 읽고 판정을 기록에 남긴다.
export async function collectProgramsDaily({ profile, claude, issues, now, openStore, env = process.env, log }) {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { CONFIG_DIR } = await import('../core/paths.js');
  const http = await import('../core/http.js');
  const config = JSON.parse(readFileSync(join(CONFIG_DIR, 'programs.json'), 'utf8'));
  return collectPrograms({
    config, profile, http, claude, store: openStore('programs', { judged: {} }), today: now.date, issues,
    useAi: Boolean(claude?.enabled), abroad: env.GITHUB_ACTIONS === 'true', log,
  });
}
