// 새 모델, 가장 최근, 최고, 가성비를 고른다. 모두 순수 함수다.
import { daysBetween } from '../core/time.js';

// 종합 점수에서 1위에 가까운 정도. AA 지수는 0부터 시작해 비율로 견줄 수 있지만,
// Epoch 지수는 기준 모델을 130으로 둔 눈금이라 비율에 뜻이 없어 점수 차이로 견준다.
const SCALES = {
  index: { near: (value, top, limits) => value >= top * limits.valueRatio, describe: (value, top) => `1위 점수의 ${Math.round((value / top) * 100)}%` },
  overall: { near: (value, top, limits) => top - value <= limits.valueGap, describe: (value, top) => (top - value < 1 ? '1위와 거의 같은 점수' : `1위와 ${Math.round(top - value)}점 차이`) },
};

// "다른 회사도 쓸 만한 큰 모델"인지. 공개할 수 있는 Epoch 점수로만 정해, 공개 페이지에서도 같은 결과가 나온다.
export function markPeers(models, limits) {
  const top = Math.max(...models.filter((model) => model.company.tier === 'main').map((model) => model.scores.overall?.value ?? -Infinity));
  for (const model of models) {
    const score = model.scores.overall?.value;
    model.major = model.company.tier === 'main' || (Number.isFinite(top) && score !== undefined && top - score <= limits.peerGap);
  }
}

const isCandidate = (model, today, limits) => {
  const age = daysBetween(model.releasedAt, today);
  return !model.special && age !== null && age <= limits.candidateDays && (!model.expiresAt || model.expiresAt > today);
};

export function pickNewest(models) {
  const list = models.filter((model) => model.major && !model.special && !model.editionOf);
  return list[0] ?? models.find((model) => model.major) ?? null;
}

// 점수 하나(scoreKey)로 최고와 가성비를 고른다.
export function pickBestAndValue(models, scoreKey, { today, limits }) {
  const scale = SCALES[scoreKey];
  const list = models
    .filter((model) => isCandidate(model, today, limits) && model.scores[scoreKey] && model.monthly?.usd > 0)
    .sort((a, b) => b.scores[scoreKey].value - a.scores[scoreKey].value || b.releasedAt.localeCompare(a.releasedAt) || a.monthly.usd - b.monthly.usd);
  const best = list[0];
  if (!best) return { best: null, value: null };
  const top = best.scores[scoreKey].value;
  // 1위와 점수가 비슷하다고 할 수 있는 모델 가운데, 점수에 견준 값이 가장 싼 것.
  const worth = (model) => model.scores[scoreKey].value / model.monthly.usd;
  const value = list.slice(1)
    .filter((model) => model.monthly.usd < best.monthly.usd && scale.near(model.scores[scoreKey].value, top, limits))
    .sort((a, b) => worth(b) - worth(a))[0] ?? null;
  const entry = (model, reason) => ({ id: model.id, name: model.name, company: model.company, releasedAt: model.releasedAt, price: model.price, monthly: model.monthly, link: model.link, score: model.scores[scoreKey], scoreKey, reason });
  if (!value) return { best: entry(best, '종합 점수가 가장 높습니다.'), value: null };
  const times = Math.round(best.monthly.usd / value.monthly.usd);
  const cheaper = times >= 2 ? `값은 ${times}분의 1쯤` : '값은 더 쌉니다';
  return {
    best: entry(best, '종합 점수가 가장 높습니다.'),
    value: entry(value, `${scale.describe(value.scores[scoreKey].value, top)}, ${cheaper}${times >= 2 ? '입니다' : ''}.`),
  };
}

// 회사마다 가장 새로운 모델. 주요 회사는 셋, 그 밖의 회사는 하나.
export function pickFeatured(models, companies) {
  return companies
    .map((company) => ({
      company: { key: company.key, name: company.name, tier: company.tier },
      models: models.filter((model) => model.company.key === company.key && !model.editionOf && !model.special).slice(0, company.tier === 'main' ? 3 : 1),
    }))
    .filter((group) => group.models.length > 0);
}
