// AI 소식을 모아 하나의 결과로 만든다. 결과의 모양은 이 폴더의 README.md에 있다.
//
// gather: 인터넷에서 받기 → build: 견주고 고르고 AI에게 묻기
// 마지막으로 확인한 모델과 가격은 여기서 저장하지 않고 nextState로 돌려준다.
// 알림을 보낸 뒤에 saveModelsState로 적어야, 보내지 못한 날의 새 모델이 다음 실행에서 사라지지 않는다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as coreHttp from '../core/http.js';
import { CONFIG_DIR, ROOT } from '../core/paths.js';
import { createIssues } from '../core/issues.js';
import { openStore } from '../core/store.js';
import { addDays, daysBetween, now as koreaTime } from '../core/time.js';
import { createCache, remember } from './cache.js';
import { compareWithLast, MODELS_URL, newestFirst, readCatalog } from './openrouter.js';
import { attachScores, ATTRIBUTIONS, benchmarksSign, compareScores, EPOCH_INDEX_URL, isPublicBenchmark, loadArtificialAnalysis, loadEpochBenchmarks, loadExchangeRate, readEpochIndex } from './scores.js';
import { collectIssues } from './issues.js';
import { describeNews, loadNews, selectRecent } from './news.js';
import { collectSelfReported } from './selfreport.js';
import { collectUpcoming } from './upcoming.js';
import { recommend } from './recommend.js';
import { makeDigest } from './digest.js';
import { markPeers, pickBestAndValue, pickFeatured, pickNewest } from './pick.js';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export function loadModelsConfig(dir = CONFIG_DIR) {
  return { ...readJson(join(dir, 'models.json')), news: readJson(join(dir, 'feeds.json')) };
}

function openStores(stores = {}) {
  return {
    state: stores.modelsState ?? openStore('models-state', {}),
    cache: stores.modelsCache ?? openStore('models-cache', {}),
  };
}

// 알림을 보낸 뒤에 부른다. nextState가 없으면(모델 목록을 받지 못한 날) 지난 기록을 그대로 둔다.
export function saveModelsState(nextState, stores) {
  if (nextState) openStores(stores).state.set(nextState);
}

async function gather({ settings, config, http, issues, cache }) {
  const later = '잠시 뒤 다시 실행하면 대부분 풀립니다.';
  const aaKey = settings.AA_API_KEY;
  const { benchmarks } = config.scores;
  const sign = benchmarksSign(benchmarks);
  const [catalog, epochIndex, epochBenchmarks, aa, fx, news] = await Promise.all([
    remember({ cache, key: 'catalog', hours: 0, issues, name: '모델 목록(OpenRouter)', fix: later }, async () => readCatalog(await http.getJson(MODELS_URL, { timeoutMs: 60_000 }), config)),
    remember({ cache, key: 'epoch-index', hours: 6, issues, name: '종합 점수(Epoch AI)', fix: later }, async () => readEpochIndex(await http.getText(EPOCH_INDEX_URL, { timeoutMs: 60_000 }))),
    remember({ cache, key: 'epoch-benchmarks', hours: 6, issues, name: '분야별 점수(Epoch AI)', fix: later, usable: (value) => value?.sign === sign }, async () => ({ sign, scores: await loadEpochBenchmarks(http, benchmarks) })),
    aaKey ? remember({ cache, key: 'aa', hours: 6, issues, name: '종합 점수(Artificial Analysis)', fix: '키가 맞는지 AA_API_KEY를 확인해 주세요. 하루 요청 한도를 넘었다면 내일 다시 받습니다.' }, () => loadArtificialAnalysis(http, aaKey)) : { value: null },
    remember({ cache, key: 'fx', hours: 12, issues, name: '환율', fix: later }, () => loadExchangeRate(http)),
    loadNews(http, config.news, issues),
  ]);
  return { catalog, epochIndex, epochBenchmarks: { ...epochBenchmarks, value: epochBenchmarks.value?.scores ?? null }, aa, fx, news };
}

const brief = ({ id, name, company, releasedAt, price, link }) => ({ id, name, company, releasedAt, price, link });

// 화면에 쓰지 않는 값을 빼고 모델 하나를 내놓는다.
const present = ({ embeddedIndex, releasedExact, ...model }) => model;

async function build(raw, { config, claude, http, issues, cache, last, now, settings = {}, withIssues = true }) {
  const today = now.date;
  const { limits } = config;
  const catalog = raw.catalog.value;
  const newsItems = selectRecent(raw.news.items, { today, days: config.news.days, companies: config.companies });

  const models = catalog.text;
  const selfReported = await issues.run('회사 발표 점수', async () => {
    // 어느 칸이 비었는지 보려면 다른 점수를 먼저 붙여 봐야 한다.
    const trial = structuredClone(models);
    attachScores(trial, { epochIndex: raw.epochIndex.value, epochBenchmarks: raw.epochBenchmarks.value, aa: null }, config);
    return collectSelfReported({ http, claude, cache, models: trial, items: raw.news.items, config, today });
  }, []);
  const { unmatched } = attachScores(models, { epochIndex: raw.epochIndex.value, epochBenchmarks: raw.epochBenchmarks.value, aa: raw.aa.value, selfReported }, config);
  models.sort(newestFirst);
  markPeers(models, limits);

  // 오늘 목록을 받지 못해 전의 목록을 쓰는 날에는 새 모델과 가격 변동을 말할 수 없다.
  const compared = raw.catalog.stale ? { firstRun: false, newIds: [], changes: [], prices: null } : compareWithLast(models, last, { today, ...limits }, daysBetween);
  const scoreDiff = compareScores(models, last?.scores ?? null, raw.aa.stale ? null : raw.aa.value?.version);
  const byId = new Map(models.map((model) => [model.id, model]));
  const tierFirst = (a, b) => (a.major ? 0 : 1) - (b.major ? 0 : 1) || newestFirst(a, b);
  const newModels = compared.newIds.map((id) => byId.get(id)).sort(tierFirst);
  const recentModels = models.filter((model) => model.releasedAt >= addDays(today, -7)).sort(tierFirst);
  const priceChanges = compared.changes.map(({ id, before }) => ({ ...brief(byId.get(id)), before, after: byId.get(id).price }));

  const newest = pickNewest(models);
  const byEpoch = pickBestAndValue(models, 'overall', { today, limits });
  const byIndex = pickBestAndValue(models, 'index', { today, limits });
  const main = byIndex.best ? byIndex : byEpoch;

  const [news, upcoming, picks, hot] = await Promise.all([
    describeNews(newsItems, { claude, cache }),
    collectUpcoming({ http, claude, cache, catalog, config, issues, today, topNames: models.filter((model) => model.scores.overall).sort((a, b) => b.scores.overall.value - a.scores.overall.value).slice(0, 3).map((model) => model.name) }),
    recommend(catalog, { claude, cache, config, today }),
    withIssues
      ? issues.run('오늘의 이슈', () => collectIssues({ http, claude, cache, config, issues, today }), { status: 'failed', items: [] }, { fix: '다음 실행에서 다시 찾습니다.' })
      : { status: 'off', items: [] },
  ]);
  const newsFailed = raw.news.total > 0 && raw.news.failed === raw.news.total;
  const plain = (model) => !model.special && !model.editionOf;
  const digest = await makeDigest({ firstRun: compared.firstRun, newest, newModels: newModels.filter(plain), news, priceChanges, newsFailed }, { claude, cache });

  const fx = raw.fx.value;
  const used = ['openrouter', ...(raw.epochIndex.value || raw.epochBenchmarks.value ? ['epoch'] : []), ...(models.some((model) => model.scores.index) ? ['aa'] : []), ...(fx ? [fx.source] : [])];
  return {
    status: raw.catalog.stale ? 'stale' : 'ok',
    date: today,
    asOf: raw.catalog.stale ? koreaTime(raw.catalog.at).date : today,
    firstRun: compared.firstRun,
    newest: newest ? present(newest) : null,
    newModels: newModels.map(present),
    recentModels: recentModels.map(present),
    featured: pickFeatured(models, config.companies).map((group) => ({ ...group, models: group.models.map(present) })),
    best: main.best,
    value: main.value,
    publicPicks: byEpoch,
    prices: { changes: priceChanges, fx: fx ? { ...fx, stale: Boolean(raw.fx.stale) } : null },
    retiring: models.filter((model) => model.expiresAt && model.expiresAt >= today && model.expiresAt <= addDays(today, 30)).map((model) => ({ ...brief(model), expiresAt: model.expiresAt, daysLeft: daysBetween(today, model.expiresAt) })),
    upcoming,
    news,
    issues: hot,
    newsStatus: newsFailed ? 'failed' : raw.news.failed > 0 ? 'partial' : 'ok',
    scores: {
      columns: scoreColumns(models, config),
      indexVersion: raw.aa.value?.version ?? null,
      versionChanged: scoreDiff.versionChanged,
      changes: scoreDiff.changes,
    },
    recommend: picks,
    digest: digest.lines,
    digestBy: digest.by,
    unmatched,
    attributions: used.map((key) => ({ key, ...ATTRIBUTIONS[key] })),
    nextState: raw.catalog.stale ? null : { lastCheck: now.iso, prices: compared.prices, scores: scoreDiff.next },
  };
}

function scoreColumns(models, config) {
  const has = (key) => models.some((model) => model.scores[key]);
  const { overall, benchmarks } = config.scores;
  return [
    { key: 'index', label: overall.label, name: 'Artificial Analysis Intelligence Index', explain: overall.explain, source: 'aa', publicOk: false, unit: '점' },
    { key: 'overall', label: has('index') ? `${overall.label}(Epoch)` : overall.label, name: 'Epoch Capabilities Index', explain: `${overall.explain}. Claude 3.5 Sonnet이 130, GPT-5가 150인 눈금`, source: 'epoch', publicOk: true, unit: '점' },
    ...benchmarks.map((one) => ({ key: one.key, label: one.label, name: one.name, explain: one.explain, source: 'epoch', publicOk: isPublicBenchmark(one), unit: '%' })),
  ].filter((column) => has(column.key));
}

const EMPTY = {
  firstRun: false, newest: null, newModels: [], recentModels: [], featured: [], best: null, value: null, publicPicks: { best: null, value: null },
  prices: { changes: [], fx: null }, retiring: [], scores: { columns: [], indexVersion: null, versionChanged: false, changes: [] },
  recommend: { by: 'rule', tasks: [], assumption: null }, unmatched: [], attributions: [], nextState: null,
};

export async function collectModels({ settings = {}, config = loadModelsConfig(), claude = { enabled: false }, issues = createIssues(), now = koreaTime(), stores, http = coreHttp }) {
  const opened = openStores(stores);
  const cache = createCache(opened.cache, Date.parse(now.iso));
  const raw = await gather({ settings, config, http, issues, cache });
  if (!raw.catalog.value) return buildWithoutCatalog(raw, { config, claude, http, issues, cache, now });
  return build(raw, { config, claude, http, issues, cache, last: opened.state.get(), now, settings });
}

// 모델 목록을 한 번도 받지 못했어도 소식과 출시 예정은 보여 줄 수 있다.
async function buildWithoutCatalog(raw, { config, claude, http, issues, cache, now }) {
  const items = selectRecent(raw.news.items, { today: now.date, days: config.news.days, companies: config.companies });
  const [news, upcoming] = await Promise.all([
    describeNews(items, { claude, cache }),
    collectUpcoming({ http, claude, cache, catalog: { all: [] }, config, issues, today: now.date }),
  ]);
  const newsFailed = raw.news.total > 0 && raw.news.failed === raw.news.total;
  const digest = await makeDigest({ firstRun: false, newest: null, newModels: [], news, priceChanges: [], newsFailed }, { claude, cache });
  return { ...EMPTY, status: 'failed', date: now.date, asOf: null, upcoming, news, newsStatus: newsFailed ? 'failed' : raw.news.failed > 0 ? 'partial' : 'ok', digest: digest.lines, digestBy: digest.by };
}

// 공개 페이지에 실어도 되는 것만 남긴다. publicOk가 false인 값은 어디에 들어 있든 빠진다.
export function toPublicModels(result) {
  const clean = (value) => {
    if (Array.isArray(value)) return value.filter((item) => item?.publicOk !== false).map(clean);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item?.publicOk !== false).map(([key, item]) => [key, clean(item)]));
  };
  const { nextState, unmatched, publicPicks, ...rest } = result;
  const shown = clean({ ...rest, best: publicPicks.best, value: publicPicks.value });
  for (const column of shown.scores.columns) if (column.key === 'overall') column.label = column.label.replace('(Epoch)', '');
  return { ...shown, scores: { ...shown.scores, indexVersion: null, versionChanged: false } };
}

// 예시 실행. 인터넷과 AI를 쓰지 않고, demo/models.json의 지어낸 자료를 실제와 같은 길로 돌린다.
export async function collectDemoModels({ now = koreaTime(), issues = createIssues(), file = join(ROOT, 'demo', 'models.json') } = {}) {
  const demo = readJson(file);
  const base = loadModelsConfig();
  const config = { ...base, companies: demo.companies, sites: demo.sites };
  const on = (daysAgo) => addDays(now.date, -daysAgo);
  const memory = { value: {}, get() { return this.value; }, set(next) { this.value = next; } };
  const cache = createCache(memory, Date.parse(now.iso));

  const listing = demo.models.map((model) => ({
    id: model.id, name: model.name, canonical_slug: `${model.id}-${on(model.daysAgo).replaceAll('-', '')}`,
    created: Date.parse(`${on(model.daysAgo)}T01:00:00Z`) / 1000, context_length: model.context ?? null, is_open_weight: model.open ?? false,
    pricing: { prompt: model.input / 1e6, completion: model.output / 1e6 },
    architecture: { output_modalities: [model.kind === 'image' ? 'image' : 'text'] },
  }));
  const rows = (key) => demo.models.filter((model) => model.scores?.[key] !== undefined).map((model) => ({ name: model.name, value: model.scores[key], releasedAt: on(model.daysAgo), org: '' }));
  const catalog = readCatalog({ data: listing }, config);
  const last = {
    lastCheck: new Date(Date.parse(now.iso) - 86_400_000).toISOString(),
    prices: Object.fromEntries(demo.models.filter((model) => !model.isNew).map((model) => [model.id, model.before ?? [model.input, model.output]])),
    scores: null,
  };
  const news = demo.news.map((item) => ({ title: item.title, summary: item.summary, url: item.url, company: item.company, source: '예시 소식', date: on(item.daysAgo), at: `${on(item.daysAgo)}T00:00:00Z` }));
  const answers = {
    '출시 예정 찾기': { models: demo.upcoming.map((item) => ({ ...item, published: on(item.daysAgo) })) },
    '용도별 추천': { tasks: demo.recommend },
    '세 줄 요약': { lines: demo.digest },
  };
  const claude = {
    enabled: true, blocked: null, failures: [],
    async ask({ label, prompt }) {
      if (label !== '소식 제목') return answers[label] ?? null;
      // 소식은 걸러지고 다시 늘어놓이므로, 질문에 나온 차례대로 번호를 붙여 답한다.
      const order = [...demo.news].filter((item) => prompt.includes(item.title)).sort((a, b) => prompt.indexOf(a.title) - prompt.indexOf(b.title));
      return { items: order.map((item, i) => ({ n: i + 1, title: item.titleKo, short: item.short, importance: item.importance })) };
    },
  };
  const pages = new Map(demo.upcoming.map((item) => [item.url, `${item.page} ${'예시 글 '.repeat(120)}`]));
  const http = { getText: async (url) => pages.get(url) ?? '' };
  const ready = (value) => ({ value, at: null, stale: false });
  const result = await build({
    catalog: ready(catalog),
    epochIndex: ready(rows('overall')),
    epochBenchmarks: ready(Object.fromEntries(config.scores.benchmarks.map(({ key }) => [key, rows(key)]))),
    aa: ready(null),
    fx: ready({ krwPerUsd: demo.krwPerUsd, date: now.date, source: 'frankfurter' }),
    news: { items: news, failed: 0, total: 1 },
  }, { config, claude, http, issues, cache, last, now, withIssues: false });
  // 지어낸 값이 실제 기관의 점수로 보이거나 없는 페이지로 이어지지 않게 한다.
  const relabel = (value) => {
    if (Array.isArray(value)) return value.map(relabel);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === 'source' && item === 'epoch' ? 'demo' : key === 'link' ? '' : relabel(item)]));
  };
  const shown = relabel(result);
  shown.scores.columns = shown.scores.columns.map((column) => ({ ...column, name: '예시 점수', explain: '예시로 지어낸 점수' }));
  return { ...shown, demo: true, attributions: [{ key: 'demo', name: '예시 자료', text: '모델 이름, 값, 점수, 소식은 모두 예시로 지어낸 것입니다.', url: '', publicOk: true }], nextState: null };
}
