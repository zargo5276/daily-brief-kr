// 지금 이 순간의 AI 소식을 세 줄로 만든다. 모델 목록과 공식 소식만 보므로 키가 필요 없다.
//
// 결과는 공개 페이지에 실린다. 그래서 아래에서 고른 칸만 새로 담고, 모델의 점수는 하나도 옮기지 않는다
// (모델 목록에는 다시 내놓으면 안 되는 Artificial Analysis 점수가 섞여 온다). 주인의 조건과 지원금은 이 파일이 불러오지 않는다.
import * as coreHttp from '../core/http.js';
import { createIssues } from '../core/issues.js';
import { now as koreaTime } from '../core/time.js';
import { loadModelsConfig } from '../models/index.js';
import { loadNews, selectRecent } from '../models/news.js';
import { MODELS_URL, readCatalog } from '../models/openrouter.js';
import { cleanAnswer, clip, onlyKnownNumbers, withPeriod } from '../models/text.js';

// 주인의 사용량이 누를 때마다 나간다. 짧은 글 하나를 다듬는 일이라 가장 적게 쓰는 모델로 정해 둔다.
export const LIVE_MODEL = 'haiku';
const DAY = 24 * 60 * 60_000;
const SHOWN = 3;
const LINE_WIDTH = 120;

const SCHEMA = {
  type: 'object', required: ['lines', 'titles'],
  properties: {
    lines: { type: 'array', items: { type: 'string' } },
    titles: { type: 'array', items: { type: 'object', required: ['n', 'title'], properties: { n: { type: 'integer' }, title: { type: 'string' } } } },
  },
};
const SYSTEM = `지금 막 확인한 AI 소식을 한국어로 짧게 전한다. 읽는 사람은 AI를 일상에서 쓰는 사람이고 개발자가 아니다.
- lines에 정확히 세 줄. 첫 줄은 주요 회사가 24시간 안에 낸 새 모델의 수, 둘째 줄은 가장 최근 모델과 그 값, 셋째 줄은 눈에 띄는 공식 소식.
- 한 줄은 60자 안쪽의 한 문장이고 "~습니다"로 끝낸다. 번호나 기호로 시작하지 않는다.
- 값은 지금 파는 값이므로 "~달러입니다"처럼 현재로 쓴다.
- titles에는 공식 소식의 n마다 하나씩, 무슨 일인지 알 수 있는 한국어 제목을 쓴다. 45자 안쪽. 소식을 하나도 빠뜨리지 않는다.
- 제품과 모델의 이름은 원래 글자대로 쓴다. 숫자는 자료에 적힌 그대로만 쓰고, 자료에 없는 것을 더하지 않는다.`;

const dayWords = (date) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
const priceWords = (output) => (output === null ? '' : output === 0 ? '무료' : `100만 토큰 출력 ${output}달러`);

// 지난 실행의 기록 없이, 목록에 올라온 시각과 발표일로 센다. 설정에 적은 회사의 글 모델만 센다. 뒤늦게 올라온 옛 모델은 새 모델로 세지 않는다.
export function pickFacts({ catalog, items, config, now }) {
  const nowMs = Date.parse(now.iso);
  const within = (days) => catalog.text.filter((model) => {
    const age = nowMs - Date.parse(model.listedAt);
    return age >= -DAY && age <= days * DAY && Date.parse(model.releasedAt) >= nowMs - (days + 7) * DAY;
  });
  const newest = catalog.text.filter((model) => model.releasedExact && !model.special && !model.editionOf).slice(0, SHOWN); // 이미 최신순이다
  const news = selectRecent(items, { today: now.date, days: 7, companies: config.companies }).filter((item) => item.company.tier === 'main').slice(0, SHOWN);
  return {
    counts: { total: catalog.all.length, day: within(1).length, week: within(7).length },
    models: newest.map(({ name, company, releasedAt, price }) => ({ name, company: company.name, date: releasedAt, output: price.output })),
    news: news.map(({ title, company, date, url }) => ({ title, original: title, company: company.name, date, url })),
  };
}

// AI가 없거나 답을 쓸 수 없을 때의 세 줄. 어느 것도 비지 않는다.
export function linesByRule({ counts, models, news }) {
  const [newest] = models;
  const price = newest ? priceWords(newest.output) : '';
  return [
    counts.day ? `주요 회사의 새 모델이 24시간 안에 ${counts.day}개 나왔습니다.` : `24시간 안에 나온 주요 회사의 새 모델은 없습니다. 지난 7일 동안에는 ${counts.week}개였습니다.`,
    newest ? `가장 최근 모델은 ${newest.company} ${newest.name}입니다(${dayWords(newest.date)}${price && `, ${price}`}).` : '가장 최근 모델을 확인하지 못했습니다.',
    news[0] ? `${news[0].company} 소식: ${news[0].title}` : '지난 7일 동안 새로 올라온 공식 소식이 없습니다.',
  ].map((line) => clip(line, LINE_WIDTH));
}

async function askLines(facts, claude) {
  const source = JSON.stringify({
    '24시간_안의_주요_회사_새_모델_수': facts.counts.day, '7일_안의_주요_회사_새_모델_수': facts.counts.week,
    가장_최근_모델: facts.models.map((one) => ({ 회사: one.company, 이름: one.name, 나온_날: dayWords(one.date), 값: priceWords(one.output) || '모름' })),
    공식_소식: facts.news.map((one, at) => ({ n: at + 1, 회사: one.company, 날짜: dayWords(one.date), 제목: one.original })),
  }, null, 1);
  const answer = await claude.ask({ label: '지금 소식', model: LIVE_MODEL, system: SYSTEM, schema: SCHEMA, prompt: source, timeoutMs: 90_000 });
  const korean = (text) => /[가-힣]/.test(text) && !text.endsWith('…');
  const lines = (answer?.lines ?? []).map((line) => withPeriod(cleanAnswer(line, LINE_WIDTH)));
  // 자료의 "24시간", "7일"은 항목 이름에만 있으므로 숫자를 견줄 글에는 들어 있다.
  const good = lines.length === 3 && lines.every((line) => korean(line) && onlyKnownNumbers(line, source));
  // 제목은 번호로 잇는다. 차례로 이으면 하나가 빠졌을 때 다른 소식에 붙는다. 번호가 겹치면 어느 것인지 알 수 없어 쓰지 않는다.
  const titles = facts.news.map((one, at) => {
    const [found, ...more] = (answer?.titles ?? []).filter(({ n }) => n === at + 1);
    const clean = more.length ? '' : cleanAnswer(found?.title, 100);
    return korean(clean) && onlyKnownNumbers(clean, one.original) ? clean : '';
  });
  return { lines: good ? lines : null, titles };
}

/** 결과 하나를 돌려준다. 모양은 supabase/functions/live/index.js의 cleanResult와 같다. 모델 목록을 받지 못하면 오류를 던진다. */
export async function makeLive({ claude = { enabled: false }, http = coreHttp, config = loadModelsConfig(), now = koreaTime(), clock = Date.now } = {}) {
  const started = clock();
  const [body, { items }] = await Promise.all([
    http.getJson(MODELS_URL, { timeoutMs: 60_000 }),
    loadNews(http, config.news, createIssues()),
  ]);
  const facts = pickFacts({ catalog: readCatalog(body, config), items, config, now });
  const { lines, titles } = claude.enabled ? await askLines(facts, claude) : { lines: null, titles: [] };
  return {
    version: 1,
    at: now.iso,
    digest: lines ?? linesByRule(facts),
    by: lines ? 'ai' : 'rule',
    counts: facts.counts,
    models: facts.models,
    news: facts.news.map((one, at) => ({ ...one, title: titles[at] || one.title })),
    used: { seconds: Math.round((clock() - started) / 1000), tokens: (claude.usage?.input ?? 0) + (claude.usage?.output ?? 0) },
  };
}
