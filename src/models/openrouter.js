// 모델 목록과 가격. 여러 회사의 새 모델이 한곳에 올라오는 OpenRouter의 공개 API를 쓴다. 키가 필요 없다.
import { isDate } from '../core/time.js';
import { tidy } from './text.js';
import { nameKey } from './match.js';

export const MODELS_URL = 'https://openrouter.ai/api/v1/models?output_modalities=all';

// 같은 모델을 다른 조건으로 파는 번호(:free, :batch, :tee)와 별칭(~)은 새 모델이 아니다.
const isVariant = (id) => id.startsWith('~') || id.includes(':');

const perMillion = (value) => {
  const price = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(price) ? null : Number((price * 1e6).toPrecision(8));
};

// 발표한 날. 번호 끝의 날짜가 목록에 올라온 날보다 정확하다.
function releaseOf(slug, listedAt) {
  const full = /-(20\d{2})(\d{2})(\d{2})$/.exec(slug ?? '');
  if (full && isDate(`${full[1]}-${full[2]}-${full[3]}`)) return { releasedAt: `${full[1]}-${full[2]}-${full[3]}`, exact: true };
  const month = /-(2[3-9])(0[1-9]|1[0-2])$/.exec(slug ?? '');
  // "2502"처럼 달까지만 적힌 것은 화면의 날짜로 쓰지 않고, 옛 모델인지 가리는 데만 쓴다.
  if (month && `20${month[1]}-${month[2]}` < listedAt.slice(0, 7)) return { releasedAt: `20${month[1]}-${month[2]}-01`, exact: false };
  return { releasedAt: listedAt, exact: true };
}

export function monthlyCost(price, rule) {
  if (!price || price.input === null || price.output === null) return null;
  const uses = rule.perDay * rule.days;
  const usd = (price.input * uses * rule.inputTokens + price.output * uses * rule.outputTokens) / 1e6;
  const level = usd === 0 ? 'free' : usd < rule.cheapBelow ? 'cheap' : usd < rule.midBelow ? 'mid' : 'high';
  return { usd: Number(usd.toPrecision(6)), level };
}

// 같은 날이면 값이 비싼 쪽(대개 그 회사의 대표 모델)을 앞에 둔다.
export const newestFirst = (a, b) => b.releasedAt.localeCompare(a.releasedAt)
  || (b.price.output ?? 0) - (a.price.output ?? 0)
  || a.name.length - b.name.length;

// 받은 목록을 {text, image, all}로. text는 글만 내는 모델, image는 그림을 내는 모델이고 둘 다 최신순이다.
export function readCatalog(body, config) {
  if (!Array.isArray(body?.data) || body.data.length === 0) throw new Error('모델 목록이 비어 있거나 모양이 바뀌었습니다.');
  const special = new Set(config.specialized?.words ?? []);
  const isSpecial = (key) => [...special].some((word) => `-${key}-`.includes(`-${word}-`));
  const text = [];
  const image = [];
  const all = [];
  for (const item of body.data) {
    const id = String(item?.id ?? '');
    const listed = Number(item?.created);
    if (!id || isVariant(id) || !(listed > 0)) continue;
    all.push({ id, name: tidy(item.name) });
    const company = config.companies.find((one) => one.prefixes.some((prefix) => id.startsWith(prefix)));
    if (!company) continue;
    const outputs = item.architecture?.output_modalities ?? [];
    const isText = outputs.length === 1 && outputs[0] === 'text';
    const isImage = outputs.includes('image');
    if (!isText && !isImage) continue;
    const price = { input: perMillion(item.pricing?.prompt), output: perMillion(item.pricing?.completion) };
    if (price.input < 0 || price.output < 0) continue;
    const listedAt = new Date(listed * 1000).toISOString();
    const { releasedAt, exact } = releaseOf(item.canonical_slug, listedAt.slice(0, 10));
    const model = {
      id,
      name: tidy(item.name).replace(/^[^:]{1,40}:\s+/, ''),
      company: { key: company.key, name: company.name, tier: company.tier },
      releasedAt,
      releasedExact: exact,
      listedAt,
      price,
      monthly: isText ? monthlyCost(price, config.monthly) : null,
      context: Number(item.context_length) || null,
      openWeight: typeof item.is_open_weight === 'boolean' ? item.is_open_weight : null,
      expiresAt: item.expiration_date ? String(item.expiration_date).slice(0, 10) : null,
      special: isSpecial(nameKey(id)),
      link: `https://openrouter.ai/${id}`,
    };
    if (isText) {
      const index = item.benchmarks?.artificial_analysis?.intelligence_index;
      text.push({ ...model, scores: {}, embeddedIndex: Number.isFinite(index) ? index : null });
    } else if (!/preview/i.test(id)) image.push(model);
  }
  if (text.length === 0) throw new Error('config/models.json에 적은 회사의 모델이 하나도 없습니다.');
  markEditions(text);
  return { text: text.sort(newestFirst), image: image.sort(newestFirst), all };
}

// "X"와 "X Pro"가 같은 날 같은 값으로 올라오면 뒤의 것은 앞 모델의 다른 판이다. 주요 모델 표에서 자리를 차지하지 않게 표시한다.
function markEditions(models) {
  for (const model of models) {
    const base = models.find((other) => other !== model && other.company.key === model.company.key && other.releasedAt === model.releasedAt
      && other.price.output === model.price.output && model.name.startsWith(`${other.name} `));
    model.editionOf = base?.id ?? null;
  }
}

// 지난 실행과 견준다. 지난 기록이 없으면 처음이므로 아무것도 새 모델이라고 하지 않는다.
export function compareWithLast(models, last, { today, newWithinDays, minPriceChange }, daysBetween) {
  const firstRun = !last?.lastCheck || !last.prices || Object.keys(last.prices).length === 0;
  const prices = { ...(firstRun ? {} : last.prices) };
  const newIds = [];
  const changes = [];
  for (const model of models) {
    const before = prices[model.id];
    if (!firstRun && !before) {
      // 설정에 회사를 더했거나 옛 모델이 뒤늦게 올라온 것은 새 모델이 아니다.
      const age = daysBetween(model.releasedAt, today);
      const listedAfter = Date.parse(model.listedAt) > Date.parse(last.lastCheck) - 3 * 86_400_000;
      if (age !== null && age <= newWithinDays && listedAfter) newIds.push(model.id);
    }
    // 공개된 모델은 여러 업체가 팔아 최저가가 날마다 흔들린다. 만든 회사가 값을 정하는 모델만 가격 변동으로 알린다.
    if (before && model.openWeight !== true) {
      const moved = ['input', 'output'].some((side, i) => {
        const [from, to] = [before[i], model.price[side]];
        return from !== null && to !== null && Math.abs(to - from) > minPriceChange * Math.max(from, 1e-9);
      });
      if (moved) changes.push({ id: model.id, before: { input: before[0], output: before[1] } });
      // 작은 차이는 기준값을 바꾸지 않고 둔다. 조금씩 여러 번 올라도 합이 커지면 알리게 된다.
      else continue;
    }
    if (model.price.input !== null || model.price.output !== null) prices[model.id] = [model.price.input, model.price.output];
  }
  return { firstRun, newIds, changes, prices };
}
