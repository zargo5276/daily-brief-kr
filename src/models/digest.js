// 하루를 세 줄로 줄인다. 알림의 맨 위에 실린다.
import { cleanAnswer, clip, onlyKnownNumbers, withPeriod } from './text.js';

const LINE_WIDTH = 100;

const SCHEMA = { type: 'object', required: ['lines'], properties: { lines: { type: 'array', items: { type: 'string' } } } };

const SYSTEM = `오늘의 AI 소식을 한국어 세 줄로 줄인다. 읽는 사람은 AI를 일상에서 쓰는 사람이다.
- lines에 정확히 세 줄. 한 줄은 50자 안쪽의 한 문장이고 "~습니다"로 끝낸다.
- 주어진 자료에 있는 것만 쓴다. 날짜와 숫자는 자료에 적힌 그대로만 쓴다. 뜻을 풀이하거나 전망하지 않는다.
- 새 모델이 있으면 첫 줄에 쓴다. 그다음은 쓰는 사람에게 중요한 것부터. 같은 일을 두 줄에 나눠 쓰지 않는다.
- 새 모델이 없으면 "가장 최근 모델"이 새로 나왔다고 쓰지 않는다.
- 번호나 기호로 시작하지 않는다.`;

const shortDate = (date) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;

const listNames = (items, max) => items.slice(0, max).map((item) => item.name).join(', ') + (items.length > max ? ` 외 ${items.length - max}개` : '');

export function digestByRule({ firstRun, newest, newModels, news, priceChanges, newsFailed }) {
  const first = newModels.length > 0
    ? `새 모델 ${newModels.length}개: ${listNames(newModels, 3)}`
    : newest ? `${firstRun ? '' : '새로 올라온 모델은 없습니다. '}가장 최근 주요 모델은 ${newest.company.name} ${newest.name}(${shortDate(newest.releasedAt)})입니다.` : '모델 목록을 받지 못했습니다.';
  const lead = news[0];
  const second = lead
    ? `${lead.company.name}: ${lead.titleKo ?? lead.title}`
    : newsFailed ? '공식 소식을 받지 못했습니다.' : '지난 며칠 동안 새로 올라온 공식 소식이 없습니다.';
  const third = priceChanges.length > 0
    ? `가격이 바뀐 모델 ${priceChanges.length}개: ${listNames(priceChanges, 3)}`
    : news[1] ? `${news[1].company.name}: ${news[1].titleKo ?? news[1].title}` : firstRun ? '가격 변동은 다음 실행부터 알려 드립니다.' : '가격이 바뀐 모델은 없습니다.';
  return [first, second, third].map((line) => clip(line, LINE_WIDTH));
}

// {lines, by}. 셋 다 비면 AI에게 묻지 않는다. 쓸 것이 없는데 물으면 없는 일을 지어낼 수 있다.
export async function makeDigest(facts, { claude, cache }) {
  const fallback = { lines: digestByRule(facts), by: 'rule' };
  const { newest, newModels, news, priceChanges } = facts;
  if (!claude.enabled || (newModels.length === 0 && news.length === 0 && priceChanges.length === 0)) return fallback;
  const source = JSON.stringify({
    새_모델_수: newModels.length,
    새_모델: newModels.slice(0, 8).map((model) => ({ 회사: model.company.name, 이름: model.name, 나온_날: shortDate(model.releasedAt) })),
    가장_최근_모델: newest ? { 회사: newest.company.name, 이름: newest.name, 나온_날: shortDate(newest.releasedAt) } : null,
    가격이_바뀐_모델: priceChanges.slice(0, 5).map((change) => ({ 이름: change.name, '100만 토큰 출력 가격(달러)': `${change.before.output} → ${change.after.output}` })),
    공식_소식: news.slice(0, 6).map((item) => ({ 회사: item.company.name, 날짜: shortDate(item.date), 제목: item.titleKo ?? item.title, 중요도: ['', '낮음', '보통', '높음'][item.importance] })),
  }, null, 1);
  // 같은 날 다시 실행해도 자료가 같으면 저장한 답을 쓴다.
  const kept = cache?.get('digest')?.value;
  if (kept?.source === source) return { lines: kept.lines, by: 'ai' };
  const reply = await claude.ask({ label: '세 줄 요약', system: SYSTEM, schema: SCHEMA, prompt: source, timeoutMs: 90_000 });
  const lines = (reply?.lines ?? []).map((line) => cleanAnswer(line, LINE_WIDTH + 20)).filter(Boolean).map(withPeriod);
  const good = lines.length === 3 && lines.every((line) => /[가-힣]/.test(line) && !line.endsWith('…') && onlyKnownNumbers(line, source));
  if (!good) return fallback;
  cache?.set('digest', { source, lines });
  return { lines, by: 'ai' };
}
