// 회사가 발표문에 적은 점수로 빈칸을 채운다.
// AI는 글에서 숫자를 찾아 주기만 한다. 그 숫자가 시험 이름 가까이에 실제로 적혀 있는지는 프로그램이 다시 본다.
import { nameKey } from './match.js';
import { daysBetween } from '../core/time.js';
import { benchmarksSign } from './scores.js';
import { htmlToText, numbersIn, tidy } from './text.js';

const TEXT_LIMIT = 14_000;

const SCHEMA = {
  type: 'object',
  required: ['scores'],
  properties: {
    scores: {
      type: 'array',
      items: {
        type: 'object',
        required: ['model', 'benchmark', 'value'],
        properties: { model: { type: 'string' }, benchmark: { type: 'string' }, value: { type: 'number' } },
      },
    },
  },
};

const SYSTEM = `AI 모델 발표문에서 시험 점수를 찾는다.
- 글에 숫자로 적힌 점수만 답한다. 계산하거나 짐작하지 않는다.
- model은 글에 적힌 모델 이름, benchmark는 질문에 준 시험 이름 그대로, value는 퍼센트 숫자다.
- 이름이 비슷한 다른 시험(변형판, 도구를 쓴 조건)의 점수는 넣지 않는다.
- 없으면 scores를 빈 목록으로 답한다.`;

// 점수 칸이 빈 모델의 이름이 제목에 있는 글만 읽을 거리로 고른다.
export function choosePosts(items, models, benchmarks, { done, limit, today }) {
  const lacking = models.filter((model) => model.company.tier === 'main' && !model.special && daysBetween(model.releasedAt, today) <= 60 && benchmarks.some(({ key }) => !model.scores[key]));
  return items
    .filter((item) => {
      const age = daysBetween(item.date, today);
      return age !== null && age <= 30 && !done.has(item.url) && lacking.some((model) => model.company.key === item.company && `-${nameKey(item.title)}-`.includes(`-${nameKey(model.name)}-`));
    })
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}

// 시험 이름이 나온 자리의 앞뒤만 잘라 모은다. 점수표가 긴 글의 뒤쪽에 있어도 놓치지 않는다.
function partsAround(text, mentions) {
  const lower = text.toLowerCase();
  const spans = [];
  for (const word of mentions) {
    for (let at = lower.indexOf(word.toLowerCase()); at >= 0; at = lower.indexOf(word.toLowerCase(), at + word.length)) spans.push([Math.max(0, at - 1_200), Math.min(text.length, at + 1_200)]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged.map(([from, to]) => text.slice(from, to)).join('\n…\n').slice(0, TEXT_LIMIT);
}

export function checkScores(rows, { text, models, benchmarks, company, url }) {
  const clean = tidy(text).toLowerCase();
  const accepted = [];
  for (const row of rows ?? []) {
    const benchmark = benchmarks.find(({ name, mentions }) => [name, ...mentions].some((word) => word.toLowerCase() === tidy(row.benchmark).toLowerCase()));
    const model = models.find((one) => one.company.key === company && [one.name, one.id].some((name) => nameKey(name) === nameKey(row.model)));
    if (!benchmark || !model || !(row.value > 0 && row.value <= 100)) continue;
    const near = benchmark.mentions.some((word) => {
      for (let at = clean.indexOf(word.toLowerCase()); at >= 0; at = clean.indexOf(word.toLowerCase(), at + 1)) {
        if (numbersIn(clean.slice(Math.max(0, at - 1_200), at + 1_200)).includes(String(row.value))) return true;
      }
      return false;
    });
    if (near) accepted.push({ id: model.id, key: benchmark.key, value: Math.round(row.value * 10) / 10, url });
  }
  return accepted;
}

export async function collectSelfReported({ http, claude, cache, models, items, config, today }) {
  const benchmarks = config.scores.benchmarks;
  const sign = benchmarksSign(benchmarks);
  const saved = cache.get('self-reported')?.value;
  const posts = saved?.sign === sign ? saved.posts ?? {} : {};
  if (claude.enabled) {
    const chosen = choosePosts(items, models, benchmarks, { done: new Set(Object.keys(posts)), limit: config.limits.selfReportPostsPerDay, today });
    for (const item of chosen) {
      let text;
      try {
        text = htmlToText(await http.getText(item.url, { timeoutMs: 30_000 }));
      } catch {
        continue; // 읽지 못한 글은 적지 않고 다음 날 다시 본다.
      }
      const excerpt = partsAround(text, benchmarks.flatMap((one) => one.mentions));
      if (!excerpt) {
        posts[item.url] = { date: item.date, scores: [] };
        continue;
      }
      const reply = await claude.ask({
        label: '회사 발표 점수', system: SYSTEM, schema: SCHEMA,
        prompt: `찾을 시험: ${benchmarks.map((one) => one.name).join(', ')}\n글 제목: ${item.title}\n\n<글>\n${excerpt}\n</글>`,
      });
      if (reply) posts[item.url] = { date: item.date, scores: checkScores(reply.scores, { text, models, benchmarks, company: item.company, url: item.url }) };
    }
    const fresh = Object.entries(posts).filter(([, post]) => daysBetween(post.date, today) <= 180);
    cache.set('self-reported', { sign, posts: Object.fromEntries(fresh) });
  }
  return Object.values(posts).flatMap((post) => post.scores);
}
