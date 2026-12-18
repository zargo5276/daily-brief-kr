// 하는 일마다 어울리는 모델을 셋까지 고른다. 처음 쓰는 사람을 위한 안내다.
// 공개 페이지에도 같은 결과를 싣도록, 공개할 수 있는 점수(Epoch AI와 회사 발표)만 근거로 쓴다.
import { createHash } from 'node:crypto';
import { daysBetween } from '../core/time.js';
import { cleanAnswer, numbersIn, withPeriod } from './text.js';
import { nameKey } from './match.js';

const PICKS = 3;
const LEVELS = { free: '무료', cheap: '싼 편', mid: '보통', high: '비싼 편' };

const SCHEMA = {
  type: 'object',
  required: ['tasks'],
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'picks'],
        properties: {
          key: { type: 'string' },
          picks: { type: 'array', items: { type: 'object', required: ['name', 'reason'], properties: { name: { type: 'string' }, reason: { type: 'string' } } } },
        },
      },
    },
  },
};

const SYSTEM = `AI를 처음 써 보는 사람에게 하는 일마다 어울리는 모델을 골라 준다.
- 일마다 3개를 순위대로 고른다. name은 표에 적힌 이름 그대로 쓴다.
- 그림 일은 그림 모델 표에서만, 다른 일은 글 모델 표에서만 고른다.
- 되도록 서로 다른 회사에서 고른다. 실력이 비슷하면 더 최근 모델을 고른다.
- 점수가 빈칸인 것은 아직 재지 않았다는 뜻이지 나쁘다는 뜻이 아니다.
- 표에 칸이 없는 분야는 종합 점수로 고르고, 그 분야의 점수가 높다고 말하지 않는다.
- 일상 질문과 요약·번역은 값을 먼저 보되 종합 점수가 너무 낮은 것은 고르지 않는다.
- 그림 모델은 점수가 없다. 순위나 점수를 지어내지 않고 나온 때와 이름에서 알 수 있는 것만 말한다.
- reason은 45자 안쪽의 한국어 한 문장이고 "~습니다"로 끝낸다. 처음 쓰는 사람이 알아들을 말로 쓴다. 숫자, "토큰", "벤치마크", "추론" 같은 말을 쓰지 않는다. 표로 알 수 없는 것은 말하지 않는다.`;

// 추천에 올릴 모델. 주요 회사는 최신 여섯, 그 밖의 회사는 최신 둘.
export function candidates(catalog, { today, limits, companies }) {
  const fresh = (model) => !model.special && !model.editionOf && daysBetween(model.releasedAt, today) <= limits.candidateDays;
  const perCompany = (list, main, other) => companies.flatMap((company) => list.filter((model) => model.company.key === company.key && fresh(model)).slice(0, company.tier === 'main' ? main : other));
  return { text: perCompany(catalog.text, 6, 2).filter((model) => model.monthly), image: perCompany(catalog.image, 3, 1).sort((a, b) => b.releasedAt.localeCompare(a.releasedAt)).slice(0, 8) };
}

const publicScore = (model, key) => (model.scores[key]?.publicOk === true ? model.scores[key].value : null);

function tableFor(pool, benchmarks) {
  // 공개할 수 있는 점수가 하나도 없는 시험은 칸을 만들지 않는다.
  const shown = benchmarks.filter(({ key }) => pool.text.some((model) => publicScore(model, key) !== null));
  return {
    글: pool.text.map((model) => ({
      이름: model.name, 회사: model.company.name, 나온날: model.releasedAt, 값: LEVELS[model.monthly.level],
      종합: publicScore(model, 'overall'), ...Object.fromEntries(shown.map((one) => [one.label, publicScore(model, one.key)])),
    })),
    그림: pool.image.map((model) => ({ 이름: model.name, 회사: model.company.name, 나온날: model.releasedAt })),
  };
}

const present = (model, reason, kind) => ({
  id: model.id, name: model.name, company: model.company, releasedAt: model.releasedAt, reason,
  price: kind === 'image' ? null : model.price, monthly: kind === 'image' ? null : model.monthly, link: model.link,
});

// AI가 고른 것을 표와 견준다. 글 쓰는 일 가운데 하나라도 비면 전체를 쓰지 않는다.
export function checkPicks(reply, pool, tasks) {
  const result = [];
  for (const task of tasks) {
    const list = pool[task.kind];
    const seen = new Set();
    const picks = [];
    for (const row of reply?.tasks?.find((one) => one.key === task.key)?.picks ?? []) {
      const model = list.find((one) => nameKey(one.name) === nameKey(row.name));
      const reason = withPeriod(cleanAnswer(row.reason, 120));
      if (!model || seen.has(model.id) || !/[가-힣]/.test(reason)) continue;
      // 이유에는 모델 이름에 든 숫자만 있을 수 있다.
      const names = list.map((one) => one.name).filter((name) => reason.includes(name)).join(' ');
      if (!numbersIn(reason).every((value) => numbersIn(names).includes(value))) continue;
      seen.add(model.id);
      picks.push(present(model, reason, task.kind));
      if (picks.length === PICKS) break;
    }
    if (picks.length > 0) result.push({ ...publicTask(task), picks });
    else if (task.kind === 'text') return null;
  }
  return result;
}

const publicTask = ({ key, label, desc, kind }) => ({ key, label, desc, kind });

const RULE_REASONS = {
  cheap: '종합 점수가 높은 모델 가운데 값이 쌉니다.',
  overall: '종합 점수가 높습니다.',
  reasoning: '어려운 과학 문제를 푸는 시험의 점수가 높습니다.',
  knowledge: '사실을 묻는 시험의 점수가 높습니다.',
  coding: '코드를 쓰는 시험의 점수가 높습니다.',
  newest: '최근에 나온 그림 모델입니다.',
};

// AI 없이 공개할 수 있는 점수와 값으로만 고른다. 일에 맞는 점수를 가진 모델이 셋보다 적으면
// 종합 점수로 고르고, 종합 점수를 가진 모델도 셋보다 적으면 고르지 않는다.
export function pickByRule(pool, tasks) {
  const scored = pool.text.filter((model) => publicScore(model, 'overall') !== null);
  const top = Math.max(...scored.map((model) => model.scores.overall.value));
  const by = (key) => (a, b) => publicScore(b, key) - publicScore(a, key) || b.releasedAt.localeCompare(a.releasedAt);
  return tasks.map((task) => {
    let list = [];
    let rule = task.rule;
    if (task.kind === 'image') list = pool.image;
    else if (scored.length >= PICKS) {
      if (rule === 'cheap') list = scored.filter((model) => top - model.scores.overall.value <= 15).sort((a, b) => a.monthly.usd - b.monthly.usd);
      else {
        if (rule !== 'overall' && scored.filter((model) => publicScore(model, rule) !== null).length < PICKS) rule = 'overall';
        list = scored.filter((model) => publicScore(model, rule) !== null).sort(by(rule));
      }
    }
    // 한 회사가 자리를 다 차지하지 않게 회사마다 하나씩 고르고, 모자라면 나머지에서 채운다.
    const firsts = list.filter((model, i) => list.findIndex((one) => one.company.key === model.company.key) === i);
    const picks = [...firsts, ...list.filter((model) => !firsts.includes(model))].slice(0, PICKS).map((model) => present(model, RULE_REASONS[rule], task.kind));
    return { ...publicTask(task), picks };
  }).filter((task) => task.picks.length > 0);
}

export async function recommend(catalog, { claude, cache, config, today }) {
  const pool = candidates(catalog, { today, limits: config.limits, companies: config.companies });
  const table = tableFor(pool, config.scores.benchmarks);
  const hash = createHash('sha256').update(JSON.stringify([table, config.tasks])).digest('hex').slice(0, 16);
  const kept = cache.get('recommend')?.value;
  const { perDay, days, inputTokens, outputTokens } = config.monthly;
  const result = (by, tasks) => ({ by, tasks, assumption: { perDay, days, inputTokens, outputTokens } });
  // 가격은 오늘 것으로 바꿔야 하므로 저장한 답은 이름과 이유만 쓰고 다시 만든다.
  if (kept?.hash === hash) {
    const tasks = checkPicks({ tasks: kept.tasks }, pool, config.tasks);
    if (tasks) return result('ai', tasks);
  }
  if (claude.enabled && pool.text.length >= PICKS) {
    const reply = await claude.ask({
      label: '용도별 추천', system: SYSTEM, schema: SCHEMA, timeoutMs: 180_000,
      prompt: `할 일: ${JSON.stringify(config.tasks.map(({ key, label, desc, kind }) => ({ key, 일: label, 보기: desc, 표: kind === 'image' ? '그림' : '글' })))}\n\n글 모델 표:\n${table.글.map((row) => JSON.stringify(row)).join('\n')}\n\n그림 모델 표:\n${table.그림.map((row) => JSON.stringify(row)).join('\n')}`,
    });
    const tasks = reply ? checkPicks(reply, pool, config.tasks) : null;
    if (tasks) {
      cache.set('recommend', { hash, tasks: tasks.map((task) => ({ key: task.key, picks: task.picks.map(({ name, reason }) => ({ name, reason })) })) });
      return result('ai', tasks);
    }
  }
  return result('rule', pickByRule(pool, config.tasks));
}
