// 지원금 찾기의 전체 흐름. 결과의 모양은 아래 collectBenefits의 설명에 있다.
//
//   받기 → 사는 곳과 개인 대상으로 거르기 → 조건표와 글로 판정 → 게시판 더하기 → 남은 것만 AI에게 묻기 → 정렬
//
// 뺀 것은 이유와 함께 excluded에 남긴다. 잘못 뺐는지 사람이 살펴볼 수 있어야 하기 때문이다.
// 다른 지역의 것과 개인이 받는 것이 아닌 것은 수천 건이라 수만 센다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as coreHttp from '../core/http.js';
import { createIssues } from '../core/issues.js';
import { log as defaultLog } from '../core/log.js';
import { CONFIG_DIR, ROOT } from '../core/paths.js';
import { openStore } from '../core/store.js';
import { addDays, now as koreaTime } from '../core/time.js';
import { collectBoards } from './boards.js';
import { buildFinder, finderStore } from './finder.js';
import { withApply } from './apply.js';
import { fetchDetails, fetchGov24, toBenefit } from './gov24.js';
import { asksAgain, fromRule, judgeBenefits } from './judge.js';
import { buildPerson } from './person.js';
import { pickQuestions } from './questions.js';
import { agencyScope, buildRegionIndex, homeOf, namedElsewhere, scopeMatches } from './regions.js';
import { isForPeople, judgeByRules } from './rules.js';

export { buildCalendar } from './calendar.js';
export { loadFinder } from './finder.js';
export { applyAnswer } from './questions.js';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
export function loadBenefitsConfig(dir = CONFIG_DIR) {
  return { boards: readJson(join(dir, 'boards.json')), medianIncome: readJson(join(dir, 'median-income.json')) };
}

const openStores = (stores = {}) => ({
  judgments: stores.judgments ?? openStore('judgments', {}),
  boards: stores.boards ?? openStore('boards', {}),
  marks: stores.marks ?? openStore('marks', {}),
  finder: stores.finder ?? finderStore(),
});

const RANK = { match: 0, check: 1, no: 2 };
const TIER = { money: 0, support: 1, info: 2 };
// 해당 먼저, 그 안에서 돈, 생활에 도움이 되는 것, 그 밖의 것 차례, 그다음 두 주 안에 마감하는 것, 이 사람에게 잘 맞는 것 차례.
const SOON = 14;
const soon = ({ daysLeft }) => (daysLeft !== null && daysLeft !== undefined && daysLeft <= SOON ? daysLeft : Infinity);
export function sortBenefits(items) {
  return [...items].sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || (TIER[a.tier] ?? 1) - (TIER[b.tier] ?? 1)
    || soon(a) - soon(b) || (b.fit ?? 0) - (a.fit ?? 0) || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || (b.registeredAt ?? '').localeCompare(a.registeredAt ?? '') || 0);
}

// pending은 AI에게 물었지만 답을 받지 못한 것. 다음 실행에서 다시 묻는다.
const leftOut = (benefit, reason, by, situation) => ({ ...(benefit.pending ? { pending: true } : {}), id: benefit.id, title: benefit.title, agency: benefit.agency, link: benefit.link, tier: benefit.tier, reason, by, ...(situation ? { situation } : {}) });

// 게시판 글은 조건표가 없어, 보조금24의 한 줄처럼 만들어 같은 규칙으로 본다.
const asService = (benefit) => ({ 서비스명: benefit.title, 지원대상: benefit.target, 선정기준: '', 지원내용: benefit.content, 지원유형: '', 서비스분야: '', 사용자구분: '' });

async function select({ services, conditions, boardItems, home, index, person, profile, claude, issues, today, stores, medianIncome, model, log }) {
  const counts = { total: services.length, notForPeople: 0, otherRegion: 0 };
  const entries = [];
  for (const service of services) {
    const table = conditions.get(service.서비스ID) ?? null;
    if (!isForPeople(service, table)) {
      counts.notForPeople += 1;
      continue;
    }
    const scope = agencyScope(service, index);
    if (!scopeMatches(scope, home, { nation: home.nation })) {
      counts.otherRegion += 1;
      continue;
    }
    entries.push({ benefit: toBenefit(service, table, scope, today), rule: judgeByRules(service, table, person, { elsewhere: namedElsewhere(service, scope, home, index) }) });
  }
  for (const benefit of boardItems) entries.push({ benefit, rule: judgeByRules(asService(benefit), null, person) });

  const excluded = [];
  const alive = [];
  for (const entry of entries) {
    const { benefit, rule } = entry;
    // 짐작으로 뺀 것은 AI가 다시 보도록 남긴다. AI가 꺼져 있으면 아래에서 by: 'guess'로 빠진다.
    if (rule.status === 'fail' && !asksAgain(rule, profile)) excluded.push(leftOut(benefit, rule.reasons.join(' / '), rule.by, rule.situation));
    else if (benefit.deadline.status === 'closed') excluded.push(leftOut(benefit, `신청 기간이 끝남(${benefit.deadline.date})`, 'rule'));
    else alive.push(entry);
  }

  // 신청했거나 숨긴 것은 판정이 필요 없으므로 AI에게 묻지 않는다.
  const marks = stores.marks.get();
  const isMarked = ({ benefit }) => Object.hasOwn(marks, benefit.id);
  const judged = await judgeBenefits({ entries: alive.filter((entry) => !isMarked(entry)), profile, claude, issues, today, store: stores.judgments, medianIncome, model, log });
  for (const item of judged) if (item.verdict === 'no') excluded.push(leftOut(item, item.reason, item.by, item.situation));

  const items = sortBenefits(judged.filter((item) => item.verdict !== 'no'));
  const questions = pickQuestions([
    ...items.map((item) => ({ unknown: item.unknown, open: item.verdict === 'check' })),
    ...entries.filter(({ rule }) => rule.status === 'fail').map(({ rule }) => ({ assumed: rule.assumed })),
  ], profile);
  return { items, excluded, questions, counts, marked: alive.filter(isMarked).map((entry) => ({ ...fromRule(entry), mark: marks[entry.benefit.id] })) };
}

/**
 * 돌려주는 것
 *   status     'ok' | 'no-key'(키가 없어 꺼져 있음) | 'failed'(받지 못함)
 *   items      해당과 확인 필요. 보여 줄 차례로 늘어놓았다. apply: {contacts, site, docs, checkedDocs}에 신청할 때 필요한 것이 붙는다
 *   excluded   뺀 것 [{id, title, agency, link, tier, reason, by, situation?}]. by는
 *                rule       나이, 지역, 성별, 신청 기간처럼 확실한 것
 *                guess      글의 낱말로 짐작한 것. AI가 꺼져 있거나 아직 보지 못했다. 사람이 훑어볼 만하다
 *                ai         AI가 아니라고 한 것
 *                situation  겪은 일이 있어야 받는 것. situation에 "화재를 겪었다면"처럼 적힌다
 *                user       받고 싶지 않은 종류
 *   marked     신청했거나 숨긴 것. items와 같은 모양에 mark: {status, at}가 붙는다
 *   questions  답하면 가장 많이 가려지는 질문 두 개까지 [{key, text, options, input, example, affects}]
 *   counts     {total, notForPeople, otherRegion}
 *   asOf       자료를 받은 날
 */
export async function collectBenefits({ settings = {}, profile, config = loadBenefitsConfig(), claude = { enabled: false }, issues = createIssues(), now = koreaTime(), stores, http = coreHttp, sleep, log = defaultLog }) {
  const empty = (status) => ({ status, items: [], excluded: [], marked: [], questions: [], counts: { total: 0, notForPeople: 0, otherRegion: 0 }, asOf: null });
  if (!settings.DATA_GO_KR_KEY) return empty('no-key');

  const opened = openStores(stores);
  const raw = await issues.run('정부 지원금 자료(보조금24)', () => fetchGov24({ key: settings.DATA_GO_KR_KEY, http }));
  if (!raw) return empty('failed');

  const index = buildRegionIndex(raw.services);
  const home = homeOf(profile, index);
  for (const reason of home.warnings) issues.add({ name: '사는 곳', reason, fix: '조건 파일(profile.json)의 finder.sido와 finder.sgg를 고쳐 주세요.' });
  if (!home.codes.size) issues.add({ name: '사는 곳', reason: '사는 곳을 알 수 없어 전국 지원금만 찾았습니다.', fix: '조건 파일(profile.json)의 finder.sido와 finder.sgg에 시·도와 시·군·구를 적어 주세요.' });

  await issues.run('지원금 찾기 자료', () => {
    const finder = buildFinder({ ...raw, index, today: now, medianIncome: config.medianIncome });
    if (finder) opened.finder.set(finder); // 자료가 너무 적으면 전에 만든 것을 그대로 둔다
  });
  const boardItems = await issues.run('지역 게시판', () => collectBoards({ config: config.boards, home, index, issues, today: now, store: opened.boards, http, sleep }), []);

  const person = buildPerson(profile, { today: now, medianIncome: config.medianIncome });
  const result = await select({ ...raw, boardItems, home, index, person, profile, claude, issues, today: now, stores: opened, medianIncome: config.medianIncome, model: settings.CLAUDE_MODEL, log });
  const details = await issues.run('문의처와 준비 서류', () => fetchDetails({ key: settings.DATA_GO_KR_KEY, http }), new Map(), { fix: '지원금 목록은 그대로입니다. 다음 실행에서 다시 받습니다.' });
  return { status: 'ok', ...result, items: withApply(result.items, details, profile?.finder?.sido), asOf: now.date };
}

const memoryStore = () => {
  let value = {};
  return { get: () => value, set: (next) => { value = next; } };
};

// 예시 실행. 인터넷과 AI를 쓰지 않고 demo/benefits.json의 지어낸 지원금을 실제와 같은 길로 돌린다.
// 지역과 기관도 지어낸 것이라, 사는 곳은 이름이 아니라 예시 자료에 적힌 코드로 정한다.
export async function collectDemoBenefits({ now = koreaTime(), issues = createIssues(), file = join(ROOT, 'demo', 'benefits.json'), log = defaultLog } = {}) {
  const demo = readJson(file);
  const { medianIncome } = loadBenefitsConfig();
  const day = (text) => String(text).replace(/\{([+-]?\d+)\}/g, (whole, days) => addDays(now.date, Number(days)).replaceAll('-', '.'));
  const services = demo.benefits.map(({ 조건: table, 등록: registered = -90, ...service }) => ({
    ...service, 신청기한: day(service.신청기한), 등록일시: addDays(now.date, registered).replaceAll('-', ''), 수정일시: addDays(now.date, registered).replaceAll('-', ''),
  }));
  const conditions = new Map(demo.benefits.map(({ 서비스ID: id, 조건: table }) => [id, expandConditions(table)]));
  const index = buildRegionIndex(services);
  const home = { ...demo.home, codes: new Set(demo.home.codes), warnings: [], nation: true };
  // 태어난 해를 나이로 적어 두어, 몇 해 뒤에 실행해도 같은 결과가 나온다.
  const profile = { ...demo.profile, birthYear: now.year - demo.age };
  const person = buildPerson(profile, { today: now, medianIncome });
  const result = await select({ services, conditions, boardItems: [], home, index, person, profile, claude: { enabled: false }, issues, today: now, stores: { judgments: memoryStore(), marks: memoryStore() }, medianIncome, model: '', log });
  return { status: 'ok', demo: true, ...result, items: withApply(result.items, new Map(services.map((service) => [service.서비스ID, service]))), asOf: now.date, profile };
}

// 예시 자료에는 켜진 조건만 적고, 적지 않은 묶음은 제한이 없는 것으로 채운다.
function expandConditions(table = {}) {
  const groups = [['JA0101', 'JA0102'], ['JA0201', 'JA0202', 'JA0203', 'JA0204', 'JA0205'], ['JA0322'], ['JA0410']];
  const own = { JA0110: table.나이?.[0] ?? 0, JA0111: table.나이?.[1] ?? 120 };
  const codes = table.코드 ?? [];
  for (const code of codes) own[code] = 'Y';
  const covered = (group) => group.some((code) => codes.includes(code)) || (group[0] === 'JA0322' && codes.some((code) => /^JA03/.test(code))) || (group[0] === 'JA0410' && codes.some((code) => /^JA04/.test(code)));
  for (const group of groups) if (!covered(group)) for (const code of group) own[code] = 'Y';
  return own;
}
