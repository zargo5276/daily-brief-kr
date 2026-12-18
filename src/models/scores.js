// 모델의 점수와 환율.
// 점수마다 어디서 왔는지(source)와 공개 페이지에 실어도 되는지(publicOk)를 붙인다.
import { daysBetween } from '../core/time.js';
import { parseCsv } from './text.js';
import { unzipText } from './zip.js';
import { createMatcher, nameKey } from './match.js';

export const EPOCH_INDEX_URL = 'https://epoch.ai/data/eci_scores.csv';
export const EPOCH_ZIP_URL = 'https://epoch.ai/data/benchmark_data.zip';
export const AA_URL = 'https://artificialanalysis.ai/api/v2/language/models/free';
export const FX_URL = 'https://api.frankfurter.dev/v2/rates?base=USD&quotes=KRW';
export const FX_BACKUP_URL = 'https://open.er-api.com/v6/latest/USD';

export const ATTRIBUTIONS = {
  openrouter: { name: 'OpenRouter', text: '모델 목록과 가격: OpenRouter', url: 'https://openrouter.ai/models', publicOk: true },
  epoch: { name: 'Epoch AI', text: "Epoch AI, 'Capabilities & benchmarking'. epoch.ai/benchmarks (CC BY 4.0)", url: 'https://epoch.ai/benchmarks', publicOk: true },
  aa: { name: 'Artificial Analysis', text: 'Source: Artificial Analysis (artificialanalysis.ai)', url: 'https://artificialanalysis.ai', publicOk: false },
  frankfurter: { name: 'Frankfurter', text: '환율: Frankfurter', url: 'https://frankfurter.dev', publicOk: true },
  erapi: { name: 'ExchangeRate-API', text: 'Rates By Exchange Rate API', url: 'https://www.exchangerate-api.com', publicOk: true },
};

const AA_MAX_PAGES = 10;

const toNumber = (value) => {
  const number = value === '' || value === null || value === undefined ? NaN : Number(value);
  return Number.isFinite(number) ? number : null;
};

// Epoch의 종합 지수. [{name, value, releasedAt, org}]
export function readEpochIndex(csv) {
  const rows = parseCsv(csv)
    .map((row) => ({ name: row['Display name'] || row.Model, value: toNumber(row.eci), releasedAt: row.date || null, org: row.Organization ?? '' }))
    .filter((row) => row.name && row.value !== null);
  if (rows.length === 0) throw new Error('Epoch AI 종합 점수의 모양이 바뀌었습니다.');
  return rows;
}

// 공개 페이지에 실어도 되는 시험인지. 설정에 "public": true라고 적은 것만 된다.
// Epoch AI가 밖에서 모은 자료(_external.csv)는 원래 주인의 조건을 따르므로 설정이 잘못되어도 공개하지 않는다.
export const isPublicBenchmark = (benchmark) => benchmark.public === true && !/_external\.csv$/i.test(benchmark.file ?? '');

// 시험 목록의 표식. 같은 칸에 다른 시험을 넣으면 달라져, 전에 저장한 다른 시험의 점수를 새 칸에 쓰지 않게 한다.
export const benchmarksSign = (benchmarks) => benchmarks.map((one) => [one.key, one.name, one.file, one.column, isPublicBenchmark(one)].join('|')).join('\n');

// 분야별 점수. {reasoning: [{name, value}]} 같은 모델이 세기마다 여러 줄이면 가장 높은 값 하나만 남긴다.
export function readEpochBenchmarks(files, benchmarks) {
  // 시험 자료에는 "kimi-k3-together_max" 같은 실행 이름이 적혀 있고, 사람이 아는 이름은 다른 파일에 있다.
  const names = new Map(parseCsv(files['model_metadata.csv'] ?? '').filter((row) => row.model_version).map((row) => [row.model_version, row.model_group || row.display_name]));
  const result = {};
  for (const benchmark of benchmarks) {
    const { key, file, column } = benchmark;
    const ownOnly = isPublicBenchmark(benchmark);
    const best = new Map();
    for (const row of parseCsv(files[file] ?? '')) {
      const version = row['Model version'] ?? '';
      // 다른 모델로 넘겨 답하게 한 실행은 그 모델의 점수가 아니다.
      if (!version || /fallback/i.test(version)) continue;
      // 출처(Source)가 적힌 줄은 밖에서 가져온 값이다. 공개하는 시험에는 Epoch AI가 잰 줄만 쓴다.
      if (ownOnly && Object.entries(row).some(([name, text]) => /^source/i.test(name) && text)) continue;
      const score = toNumber(row[column]);
      if (score === null || score < 0 || score > 1) continue;
      const name = names.get(version) || version.replace(/_.*$/, '');
      const value = Math.round(score * 1000) / 10;
      const id = nameKey(name);
      if (!best.has(id) || best.get(id).value < value) best.set(id, { name, value, releasedAt: row['Release date'] || null, org: row.Organization ?? '' });
    }
    result[key] = [...best.values()];
  }
  if (Object.values(result).every((list) => list.length === 0)) throw new Error('Epoch AI 분야별 점수의 모양이 바뀌었습니다.');
  return result;
}

export async function loadEpochBenchmarks(http, benchmarks) {
  const bytes = await http.getBytes(EPOCH_ZIP_URL, { timeoutMs: 60_000 });
  return readEpochBenchmarks(unzipText(bytes, ['model_metadata.csv', ...benchmarks.map((one) => one.file)]), benchmarks);
}

// Artificial Analysis의 종합 지수. 쪽마다 한 번씩 요청하며 하루 한도는 100번이다.
export async function loadArtificialAnalysis(http, key) {
  const rows = [];
  let version = null;
  for (let page = 1; page <= AA_MAX_PAGES; page += 1) {
    const body = await http.getJson(`${AA_URL}?page=${page}`, { headers: { 'x-api-key': key }, timeoutMs: 60_000 });
    if (!Array.isArray(body?.data)) throw new Error('Artificial Analysis 답의 모양이 바뀌었습니다.');
    version ??= body.intelligence_index_version ?? null;
    for (const item of body.data) {
      const value = toNumber(item.evaluations?.artificial_analysis_intelligence_index);
      // null은 재지 않았다는 뜻이다. 0으로 바꾸지 않고 버린다.
      if (value !== null) rows.push({ name: item.name, slug: item.slug, value, releasedAt: item.release_date ?? null, org: item.model_creator?.name ?? '' });
    }
    if (!body.pagination?.has_more) break;
  }
  if (rows.length === 0) throw new Error('Artificial Analysis 점수가 비어 있습니다.');
  return { version, rows };
}

// 원화 환산에 쓸 환율. {krwPerUsd, date, source}
export async function loadExchangeRate(http) {
  const sane = (rate) => Number.isFinite(rate) && rate > 100 && rate < 10_000;
  let first;
  try {
    const body = await http.getJson(FX_URL);
    const row = Array.isArray(body) ? body.find((one) => one.quote === 'KRW') : null;
    if (sane(row?.rate)) return { krwPerUsd: row.rate, date: row.date, source: 'frankfurter' };
    first = new Error('환율 값이 없습니다.');
  } catch (error) {
    first = error;
  }
  const body = await http.getJson(FX_BACKUP_URL);
  // 이곳은 잘못된 요청에도 200으로 답하므로 result를 본다.
  if (body?.result !== 'success' || !sane(body.rates?.KRW)) throw first;
  return { krwPerUsd: body.rates.KRW, date: new Date(body.time_last_update_unix * 1000).toISOString().slice(0, 10), source: 'erapi' };
}

// 모델에 점수를 붙이고, 붙이지 못한 이름을 돌려준다.
export function attachScores(models, { epochIndex, epochBenchmarks, aa, selfReported = [] }, config) {
  const matcher = createMatcher(models, config.aliases);
  const byId = new Map(models.map((model) => [model.id, model]));
  const unmatched = [];
  const publicKeys = new Set(['overall', ...config.scores.benchmarks.filter(isPublicBenchmark).map(({ key }) => key)]);

  const put = (rows, key, source, label) => {
    const publicOk = publicKeys.has(key);
    for (const row of rows ?? []) {
      const model = matcher.find(row.name, row.slug);
      if (!model) {
        unmatched.push({ source, score: label, name: row.name, key: nameKey(row.name), org: row.org, releasedAt: row.releasedAt, value: row.value, publicOk });
        continue;
      }
      if (source === 'epoch') correctRelease(model, row.releasedAt);
      const kept = model.scores[key];
      if (!kept || kept.value < row.value) model.scores[key] = { value: row.value, source, publicOk };
    }
  };

  put(epochIndex, 'overall', 'epoch', '종합');
  for (const { key, label } of config.scores.benchmarks) put(epochBenchmarks?.[key], key, 'epoch', label);
  put(aa?.rows, 'index', 'aa', 'Artificial Analysis 종합');
  for (const model of models) {
    // 모델 목록에 딸려 오는 점수도 같은 곳이 잰 값이라 같은 조건을 붙인다. 키가 없거나 아직 빠진 모델에만 쓴다.
    if (!model.scores.index && model.embeddedIndex !== null) model.scores.index = { value: model.embeddedIndex, source: 'aa', via: 'openrouter', publicOk: false };
    delete model.embeddedIndex;
  }
  for (const { id, key, value, url } of selfReported) {
    const model = byId.get(id);
    if (model && !model.scores[key]) model.scores[key] = { value, source: 'company', publicOk: publicKeys.has(key), url };
  }
  return { unmatched: summarizeUnmatched(unmatched, config.companies) };
}

// 모델 번호 끝의 날짜는 발표일보다 며칠 이를 때가 있다. Epoch AI가 적은 발표일이 더 늦으면 그것을 쓴다.
// 목록에 올라온 날보다도 훨씬 늦으면 이름만 같고 나중에 고친 모델일 수 있어 그대로 둔다.
function correctRelease(model, date) {
  const gap = daysBetween(model.releasedAt, date);
  if (gap > 0 && (gap <= 3 || date <= model.listedAt.slice(0, 10))) model.releasedAt = date;
}

// 못 이은 이름 가운데 사람이 볼 만한 것만 남긴다. 다루는 회사의, 최근 1년 안에 나온 모델이다.
function summarizeUnmatched(list, companies) {
  const keyOf = (org) => companies.find((one) => [one.name, ...(one.aliases ?? [])].some((name) => org.toLowerCase().includes(name.toLowerCase())))?.key;
  const newest = list.reduce((max, one) => (one.releasedAt > max ? one.releasedAt : max), '');
  const since = newest ? `${Number(newest.slice(0, 4)) - 1}${newest.slice(4)}` : '';
  const merged = new Map();
  for (const one of list) {
    const company = keyOf(one.org);
    if (!company || !one.releasedAt || one.releasedAt < since) continue;
    const found = merged.get(one.key) ?? { name: one.name.replace(/\s*\([^)\d]*\)\s*$/, ''), key: one.key, company, releasedAt: one.releasedAt, scores: [] };
    if (!found.scores.some(({ label }) => label === one.score)) found.scores.push({ label: one.score, publicOk: one.publicOk });
    merged.set(one.key, found);
  }
  return [...merged.values()].sort((a, b) => b.releasedAt.localeCompare(a.releasedAt)).slice(0, 30);
}

// 어제와 견준 종합 점수의 변화. 지수의 버전이 바뀌면 모든 점수가 함께 움직이므로 견주지 않는다.
export function compareScores(models, last, version) {
  const measured = models.filter((model) => model.scores.index && !model.scores.index.via);
  // 키가 없거나 받지 못한 날에는 지난 기록을 그대로 둔다.
  if (version === null || version === undefined || measured.length === 0) return { changes: [], versionChanged: false, next: last ?? null };
  const values = Object.fromEntries(measured.map((model) => [model.id, model.scores.index.value]));
  const next = { version, values };
  if (!last?.values) return { changes: [], versionChanged: false, next };
  if (last.version !== version) return { changes: [], versionChanged: true, next };
  const changes = measured
    .filter((model) => Number.isFinite(last.values[model.id]) && last.values[model.id] !== model.scores.index.value)
    .map((model) => ({ id: model.id, name: model.name, before: last.values[model.id], after: model.scores.index.value, source: 'aa', publicOk: false }));
  return { changes, versionChanged: false, next };
}
