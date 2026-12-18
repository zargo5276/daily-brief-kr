// 예시 실행. demo/의 지어낸 자료를 실제와 같은 길로 돌려 site-out/demo/에 페이지를 만든다.
// 인터넷, AI, 키를 쓰지 않고 아무것도 보내지 않는다. data/의 기록과 진짜 결과 페이지도 건드리지 않는다.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { collectDemoBenefits, loadBenefitsConfig } from './benefits/index.js';
import { readSettings } from './core/env.js';
import { createIssues } from './core/issues.js';
import { log as defaultLog } from './core/log.js';
import { ROOT, getPaths } from './core/paths.js';
import { HOME_TRAITS, PERSON_TRAITS } from './core/profile.js';
import { addDays, now as koreaTime } from './core/time.js';
import { collectDemoModels } from './models/index.js';
import { previewNotifications } from './notify/index.js';
import { emptyHistory } from './site/history.js';
import { buildSite } from './site/index.js';

const HELP = `사용법: node src/cli.js demo [--no-open]
  지어낸 자료로 결과 페이지를 만들고 브라우저로 엽니다. 키와 인터넷이 필요 없습니다.
  --no-open  만들기만 하고 열지 않습니다`;

const readDemo = (name) => JSON.parse(readFileSync(join(ROOT, 'demo', name), 'utf8'));
// 예시의 원문 주소는 없는 곳이다. 눌러도 막히지 않게 정부24의 첫 화면으로 잇는다.
const GOV_HOME = 'https://plus.gov.kr/';

const INCOMES = { JA0201: '50% 이하', JA0202: '51~75%', JA0203: '76~100%', JA0204: '101~200%', JA0205: '200% 초과' };
const bits = (codes, all) => all.reduce((sum, code, at) => sum + (codes.includes(code) ? 2 ** at : 0), 0);

// 지원금 찾기 자료를 예시로 만든다. 실제 자료를 만드는 buildFinder는 천 건이 넘어야 만들기 때문에 따로 둔다.
export function demoFinder({ benefits }, { today, medianIncome }) {
  const day = (text) => String(text).replace(/\{([+-]?\d+)\}/g, (whole, days) => addDays(today.date, Number(days)).replaceAll('-', '.'));
  const fields = [];
  const kinds = [];
  const place = (list, value) => (list.includes(value) ? list.indexOf(value) : list.push(value) - 1);
  const parts = { 전국: [] };
  const regions = {};
  for (const one of benefits) {
    const [sido, sigungu] = /^(?:광역시도|시군구)$/.test(one.소관기관유형) ? one.소관기관명.split(' ') : ['전국'];
    if (sido !== '전국') {
      regions[sido] ??= [];
      if (sigungu && !regions[sido].includes(sigungu)) regions[sido].push(sigungu);
    }
    const codes = one.조건?.코드 ?? [];
    const [low, high] = one.조건?.나이 ?? [0, 120];
    (parts[sido] ??= []).push({
      i: one.서비스ID, n: one.서비스명, a: one.소관기관명, s: one.서비스목적요약, t: one.지원대상, c: one.지원내용, d: day(one.신청기한), u: '',
      ...(sigungu ? { g: sigungu } : {}), f: place(fields, one.서비스분야), k: one.지원유형.split('||').map((kind) => place(kinds, kind)),
      r: low <= 0 && high >= 100 ? null : [low, high >= 100 ? null : high], x: 3, m: bits(codes, Object.keys(INCOMES)),
      p: bits(codes, PERSON_TRAITS.map(({ code }) => code)), h: bits(codes, HOME_TRAITS.map(({ code }) => code)), v: one.조회수 ?? 0,
    });
  }
  return {
    meta: {
      asOf: today.date, total: benefits.length, counts: Object.fromEntries(Object.entries(parts).map(([name, list]) => [name, list.length])), regions, fields, kinds,
      incomes: Object.values(INCOMES), person: PERSON_TRAITS.map(({ name }) => name), home: HOME_TRAITS.map(({ name }) => name), medianIncome: medianIncome.years, source: '예시 자료',
    },
    parts: Object.fromEntries(Object.entries(parts).map(([name, list]) => [name, JSON.stringify(list)])),
  };
}

// 예시의 지난 날짜. 기록 파일 대신 메모리에 두어, 실제 기록에 예시가 섞이지 않는다.
function demoHistory(today) {
  const days = readDemo('days.json').days.map((one) => {
    const date = addDays(today.date, -one.daysAgo);
    const list = (items) => items.map((item, at) => ({ ...item, id: `demo:${one.daysAgo}-${at}`, until: addDays(date, item.until), link: GOV_HOME }));
    return {
      version: 1, date, label: '', mode: 'private', demo: true, digest: one.digest, models: one.models.map((model) => ({ ...model, link: '' })), news: one.news.map((item) => ({ ...item, url: '', date })),
      benefits: { match: one.match, check: one.check, near: list(one.near), fresh: list(one.fresh) },
    };
  });
  return { get: () => ({ ...emptyHistory(), days }), set() {} };
}

// 예시에서는 AI를 부르지 않으므로, AI가 다시 읽고 뺀 것은 자료에 적어 둔 답으로 보인다.
const withAnswers = (excluded, answers = {}) => excluded.map((item) => {
  const reason = item.by === 'guess' && answers[item.id.replace(/^gov24:/, '')];
  return reason ? { ...item, by: 'ai', reason } : item;
});

export async function buildDemo({ now = koreaTime(), outDir = join(getPaths().outDir, 'demo'), log = defaultLog } = {}) {
  const issues = createIssues();
  const demoFile = readDemo('benefits.json');
  const { profile, ...collected } = await collectDemoBenefits({ now, issues, log });
  const benefits = { ...collected, excluded: withAnswers(collected.excluded, demoFile.AI답) };
  const models = await collectDemoModels({ now, issues });
  const withLink = (items) => items.map((item) => ({ ...item, link: GOV_HOME }));
  rmSync(outDir, { recursive: true, force: true });
  const { files } = await buildSite({
    day: now,
    benefits: { ...benefits, demo: true, items: withLink(benefits.items), excluded: withLink(benefits.excluded) },
    models: { ...models, news: models.news.map((item) => ({ ...item, url: '' })), upcoming: { ...models.upcoming, items: models.upcoming.items.map((item) => ({ ...item, url: '' })) } },
    profile, issues: issues.list, mode: 'private', outDir, history: demoHistory(now),
    finder: demoFinder(demoFile, { today: now, medianIncome: loadBenefitsConfig().medianIncome }),
  });
  return { outDir, files, benefits, models, message: demoMessage({ benefits, models, now }) };
}

// 채널을 연결하면 아침마다 받게 될 글. 기록은 메모리에만 두고 보내지 않는다.
function demoMessage({ benefits, models, now }) {
  const openStore = (name, fallback) => ({ get: () => structuredClone(fallback), set() {} });
  const [{ parts } = { parts: [] }] = previewNotifications({ settings: readSettings({}), benefits, models, marks: {}, claude: { blocked: null }, notes: [], now, openStore });
  return parts[0]?.text ?? '';
}

// 기본 브라우저로 연다. 열 수 없는 곳(화면이 없는 서버)이면 주소만 알린다.
export function openInBrowser(url, { platform = process.platform, run = spawn } = {}) {
  const [command, args] = platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  return new Promise((done) => {
    const child = run(command, args, { stdio: 'ignore', detached: true });
    child.once('error', () => done(false));
    child.once('spawn', () => {
      child.unref();
      done(true);
    });
  });
}

export async function main(args = [], { log = defaultLog, open = openInBrowser } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: { 'no-open': { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false } } }));
  } catch {
    log.error('모르는 옵션입니다.');
    log.info(HELP);
    return 2;
  }
  if (values.help) {
    log.info(HELP);
    return 0;
  }
  log.info('지어낸 자료로 예시 페이지를 만듭니다. 인터넷과 AI를 쓰지 않고 아무것도 보내지 않습니다.');
  const { outDir, benefits, models, message } = await buildDemo({ log });
  const count = (verdict) => benefits.items.filter((item) => item.verdict === verdict).length;
  const file = join(outDir, 'index.html');
  log.info(`지원금: 해당 ${count('match')}건, 확인 필요 ${count('check')}건, 뺀 것 ${benefits.excluded.length}건`);
  log.info(`AI 소식: 새 모델 ${models.newModels.length}개, 소식 ${models.news.length}건`);
  if (message) log.info(`\n메신저를 연결하면 이런 글을 받습니다.\n---\n${message}\n---\n`);
  log.info(`페이지: ${file}`);
  if (!values['no-open'] && !(await open(pathToFileURL(file).href))) log.warn('브라우저를 열지 못했습니다. 위의 파일을 직접 열어 주세요.');
  log.info('내 자료로 쓰려면 start 폴더의 2-setup을 두 번 눌러 키와 조건을 넣어 주세요. (명령: node src/cli.js open)');
  return 0;
}
