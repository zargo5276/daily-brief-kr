// AI 모델 화면: 카드 세 장(가장 최근, 가성비, 가장 좋은), 회사별 가장 새 모델, 용도별 추천, 값 막대와 값-점수 그림,
// 접어 둔 전체 표, 소식, 출시 예정. 회사는 로고 그림 없이 이름과 색 점(companyMark)으로만 적는다.
import { dollars, html, number, outLink, section, shortDate, tag, withParticle, won } from './layout.js';
import { priceBars, valueMap } from './charts.js';
import { icon, taskIcon } from './icons.js';
import { aiNotice, companyMark, modelNotice } from './parts.js';

const LEVELS = { free: '무료', cheap: '싼 편', mid: '보통', high: '비싼 편' };

function title({ status, newModels, newest, firstRun }) {
  if (newModels.length) return `새 AI 모델 ${newModels.length}개가 나왔습니다`;
  // 오늘 목록을 받지 못했거나 처음이면 새 모델이 없다고 말할 수 없다.
  if (newest) return `${firstRun || status === 'stale' ? '' : '새로 나온 모델은 없고, '}가장 최근 모델은 ${newest.name}입니다`;
  return 'AI 모델 목록을 받지 못했습니다';
}

const monthly = (model, rate) => (model.monthly ? `한 달 ${model.monthly.usd === 0 ? '무료' : `${rate ? won(model.monthly.usd, rate) : dollars(model.monthly.usd)}쯤`}` : '');

// 카드 세 장. 한 모델이 두 자리를 차지하면 이름표를 합친다. 가장 좋은 모델이 주인공이라 어두운 칸에 둔다.
function pickCards({ best, value, newest }, rate) {
  const roles = [['newest', '가장 최근 모델', newest, 'clock-arrow-up'], ['value', '값에 견줘 가장 나은 모델', value, 'badge-dollar-sign'], ['best', '지금 가장 좋은 모델', best, 'crown']].filter(([, , model]) => model);
  if (!roles.length) return null;
  const cards = [];
  for (const [key, label, model, mark] of roles) {
    const same = cards.find((card) => card.model.id === model.id);
    if (same) {
      same.labels.push(label);
      if (key === 'best') Object.assign(same, { key, mark });
    } else cards.push({ key, labels: [label], model, mark });
  }
  const why = (card) => (card.key === 'best' ? card.model.reason ?? best?.reason : card.key === 'value' ? value?.reason : `${shortDate(card.model.releasedAt)}에 나왔습니다.`);
  return html`<ul class="model-cards" aria-label="가장 최근, 가성비, 가장 좋은 모델">${cards.map((card) => html`<li class="model-card${card.key === 'best' && ' night'}">
<p class="kicker">${icon(card.mark, { size: 20 })}${card.labels.join(', ')}</p>
<h2>${outLink(card.model.link, card.model.name)}</h2>
<p class="co-line">${companyMark(card.model.company)}${card.model.company.name}${card.key !== 'newest' && card.model.releasedAt && html`<span class="muted">${shortDate(card.model.releasedAt)}</span>`}</p>
<p>${why(card)}</p>
<p class="muted small">${[card.model.price && `100만 토큰 출력 ${dollars(card.model.price.output)}`, monthly(card.model, rate)].filter(Boolean).join('. ')}</p>
</li>`)}</ul>`;
}

// 큰 회사마다 가장 새 모델 하나
function companyRow({ featured = [] }, rate) {
  const groups = featured.filter(({ company }) => company.tier === 'main' && company);
  if (groups.length < 2) return null;
  return section({
    id: 'companies', title: '회사마다 가장 새 모델',
    body: html`<ul class="company-row">${groups.map(({ company, models: [model] }) => html`<li class="co-${String(company.key).replace(/[^\w-]/g, '')}"><p class="co-line">${companyMark(company)}${company.name}</p><b>${outLink(model.link, model.name)}</b><p class="muted small">${[shortDate(model.releasedAt) && `${shortDate(model.releasedAt)} 등록`, model.price?.output > 0 && `출력 ${dollars(model.price.output)}${rate ? ` (${won(model.price.output, rate)})` : ''}`].filter(Boolean).join('. ')}</p></li>`)}</ul>`,
  });
}

function recommendBlock({ recommend }, rate) {
  const tasks = recommend?.tasks ?? [];
  if (!tasks.length) return null;
  const use = recommend.assumption;
  const name = (one) => html`<b>${outLink(one.link, one.name)}</b>`;
  return section({
    id: 'recommend',
    title: '하려는 일을 고르면 어울리는 모델을 보여 줍니다',
    note: `${recommend.by === 'ai' ? 'AI가 점수와 값을 보고 골랐습니다.' : '점수와 값으로 정한 규칙이 골랐습니다.'} 참고용입니다.`,
    body: html`<div data-tasks><div class="tasks" role="group" aria-label="하려는 일" hidden>${tasks.map(({ key, label }, i) => html`<button type="button" data-task="${key}" aria-pressed="${i === 0 ? 'true' : 'false'}">${icon(taskIcon(key), { size: 20 })}${label}</button>`)}</div>
<div aria-live="polite">${tasks.map(({ key, label, desc, kind, picks: [first, ...rest] }) => html`<div class="answer" data-answer="${key}">
<div class="top-pick"><p class="muted">${label}: ${desc}</p>${name(first)}<p>${first.reason}</p>
<p class="muted small co-line">${companyMark(first.company)}${[first.company.name, kind === 'image' ? '그림을 만드는 모델' : LEVELS[first.monthly?.level], kind !== 'image' && monthly(first, rate)].filter(Boolean).join(', ')}</p></div>
${rest.length > 0 && html`<ol start="2" aria-label="다음으로 어울리는 모델">${rest.map((one) => html`<li>${name(one)} <span class="muted small">${[one.company.name, LEVELS[one.monthly?.level]].filter(Boolean).join(', ')}</span><br>${one.reason}</li>`)}</ol>`}
</div>`)}</div></div>
${use && html`<p class="muted small more">한 달 값은 하루 ${use.perDay}번, 한 번에 ${number(use.inputTokens)}토큰을 넣고 ${number(use.outputTokens)}토큰을 받는다고 본 어림값입니다. 토큰은 AI가 글을 세는 단위입니다. 앱의 월 구독료와는 다릅니다.</p>`}`,
  });
}

// 표와 그림에 올릴 모델. 같은 것이 여러 묶음에 있으면 한 번만.
export function tableModels({ featured = [], newModels = [], recentModels = [] }) {
  const all = new Map(featured.flatMap(({ models }) => models.map((model) => [model.id, model])));
  for (const model of [...newModels, ...recentModels]) if (model.major && !model.editionOf && !model.special && !all.has(model.id)) all.set(model.id, model);
  return [...all.values()];
}

// 값과 점수를 함께 놓은 그림. 점수가 있는 모델이 넷 이상일 때만.
function mapBlock(models) {
  const { best, value, scores } = models;
  const list = tableModels(models).filter((model) => model.monthly?.usd > 0);
  const column = scores.columns.find((one) => one.key === best?.scoreKey) ?? scores.columns.find((one) => ['index', 'overall'].includes(one.key));
  const scored = column ? list.filter((model) => model.scores[column.key]) : [];
  if (scored.length < 4) return null;
  const picks = new Set([best?.id, value?.id].filter(Boolean));
  return section({
    id: 'map',
    title: best && value ? `${withParticle(value.name, '은/는')} 점수가 ${best.name}에 가까우면서 더 쌉니다` : '위에 있을수록 점수가 높고 왼쪽에 있을수록 쌉니다',
    note: `세로는 ${column.label} 점수(${column.name}), 가로는 한 달 어림값(달러)입니다. 가로는 값이 몇 배씩 커지는 눈금입니다.`,
    body: html`<figure class="chart">${valueMap(scored.map((model) => ({ name: model.name, company: model.company.name, x: model.monthly.usd, y: model.scores[column.key].value, pick: picks.has(model.id) })), { label: column.label })}</figure>`,
  });
}

// 출력 가격 막대. 비싼 것부터 10개, 막대는 회사 색.
function priceBlock(models) {
  const { best, value, prices } = models;
  const picks = new Set([best?.id, value?.id].filter(Boolean));
  const priced = tableModels(models).filter((model) => model.price?.output > 0).sort((a, b) => b.price.output - a.price.output).slice(0, 10);
  if (priced.length < 2) return null;
  const times = Math.round(priced[0].price.output / priced.at(-1).price.output);
  return section({
    id: 'bars',
    title: times >= 2 ? `가장 비싼 모델은 가장 싼 모델의 ${times}배입니다` : '모델마다의 출력 가격',
    note: `100만 토큰을 받을 때의 값입니다. 막대 색은 회사입니다.${prices.fx ? '' : ' 오늘은 환율을 받지 못해 달러로만 적었습니다.'}`,
    body: priceBars(priced.map((model) => ({ name: model.name, company: model.company, value: model.price.output, text: dollars(model.price.output), sub: won(model.price.output, prices.fx?.krwPerUsd), pick: picks.has(model.id) }))),
  });
}

function scoreCell(model, column) {
  const score = model.scores[column.key];
  if (!score) return html`<td class="num" data-label="${column.label}"><span class="muted">-<span class="sr"> 점수 없음</span></span></td>`;
  return html`<td class="num" data-label="${column.label}"><span>${score.value.toFixed(1)}${column.unit === '%' && '%'}${score.source === 'company' && html`<span class="sub">${outLink(score.url, '회사가 잰 값')}</span>`}</span></td>`;
}

function priceTable(models) {
  const { columns } = models.scores;
  const groups = new Map();
  for (const model of tableModels(models)) {
    if (!groups.has(model.company.key)) groups.set(model.company.key, { key: model.company.key, name: model.company.name, list: [] });
    groups.get(model.company.key).list.push(model);
  }
  if (!groups.size) return null;
  const { fx } = models.prices;
  const fresh = new Set(models.newModels.map((model) => model.id));
  const price = (value, label) => html`<td class="num" data-label="${label}"><span>${dollars(value) || '-'}${fx && value > 0 && html`<span class="sub">${won(value, fx.krwPerUsd)}</span>`}</span></td>`;
  return section({
    id: 'prices',
    title: '회사마다 최근 모델의 값과 점수',
    note: `값은 100만 토큰 기준입니다. ${fx ? `1달러를 ${number(Math.round(fx.krwPerUsd))}원(${shortDate(fx.date)}${fx.stale ? '. 오늘 환율을 받지 못해 전의 값' : ''})으로 계산했습니다.` : '오늘은 환율을 받지 못해 달러로만 적었습니다.'}`,
    body: html`<details class="table-fold"><summary>${icon('table-2', { size: 20 })}전체 표 보기 (${number(tableModels(models).length)}개 모델)</summary><table class="cells"><caption class="sr">모델마다의 값과 점수</caption><thead><tr><th scope="col">모델</th><th scope="col">나온 날</th><th scope="col" class="num">입력</th><th scope="col" class="num">출력</th>${columns.map(({ label }) => html`<th scope="col" class="num">${label}</th>`)}</tr></thead>
${[...groups.values()].map(({ key, name, list }) => html`<tbody><tr class="group"><th scope="rowgroup" colspan="${4 + columns.length}"><span class="co-line">${companyMark({ key })}${name}</span></th></tr>
${list.map((model) => html`<tr><th scope="row">${outLink(model.link, model.name)}${fresh.has(model.id) && html` ${tag('새로', 'line')}`}</th><td data-label="나온 날" class="nowrap">${shortDate(model.releasedAt)}</td>${price(model.price?.input, '입력')}${price(model.price?.output, '출력')}${columns.map((column) => scoreCell(model, column))}</tr>`)}</tbody>`)}</table></details>
${columns.length > 0 ? html`<details class="more"><summary>점수가 뜻하는 것</summary><ul class="plain-list">${columns.map(({ label, name, explain }) => html`<li><b>${label}</b> ${name}. ${explain}</li>`)}</ul></details>` : html`<p class="muted small more">오늘은 점수 자료를 받지 못해 값만 적었습니다.</p>`}`,
  });
}

function changesBlock({ prices }) {
  const { changes, fx } = prices;
  if (!changes.length) return null;
  const [first] = changes;
  const way = first.after.output < first.before.output ? '내렸습니다' : first.after.output > first.before.output ? '올랐습니다' : '바뀌었습니다';
  const cell = (one, side, label) => html`<td class="num" data-label="${label}"><span>${dollars(one.before[side])}에서 <b>${dollars(one.after[side])}</b></span></td>`;
  return section({
    id: 'changes',
    title: changes.length === 1 ? `${first.name} 값이 ${way}` : `값이 바뀐 모델이 ${changes.length}개 있습니다`,
    note: '지난번에 확인했을 때와 견준 100만 토큰의 값입니다.',
    body: html`<table class="stack"><caption class="sr">값이 바뀐 모델</caption><thead><tr><th scope="col">모델</th><th scope="col" class="num">입력</th><th scope="col" class="num">출력</th>${fx && html`<th scope="col" class="num">지금 출력(원)</th>`}</tr></thead><tbody>${changes.map((one) => html`<tr><th scope="row">${outLink(one.link, one.name)} <span class="muted small">${one.company.name}</span></th>${cell(one, 'input', '입력')}${cell(one, 'output', '출력')}${fx && html`<td class="num" data-label="지금 출력(원)">${won(one.after.output, fx.krwPerUsd)}</td>`}</tr>`)}</tbody></table>`,
  });
}

function newsBlock({ news, newsStatus }) {
  if (!news.length) {
    const failed = newsStatus !== 'ok';
    return section({
      id: 'news',
      title: failed ? '오늘은 공식 소식을 받지 못했습니다' : '며칠 사이 새로 올라온 공식 소식이 없습니다',
      body: html`<p class="muted">${failed ? '회사 사이트에 접속하지 못했습니다. 소식이 없다는 뜻이 아닙니다. 다음 실행에서 다시 받습니다.' : '회사들이 글을 올리면 여기에 나타납니다.'}</p>`,
    });
  }
  return section({
    id: 'news',
    title: `회사가 직접 올린 소식 ${news.length}건`,
    note: newsStatus === 'partial' && '몇몇 회사의 사이트는 오늘 읽지 못해 빠져 있을 수 있습니다.',
    body: html`<ul class="news">${[...news].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).map((item) => html`<li><span class="muted">${shortDate(item.date)}</span><div>${outLink(item.url, item.titleKo ?? item.title)}<br><span class="muted small co-line">${companyMark(item.company)}${item.company.name}</span></div></li>`)}</ul>`,
  });
}

function upcomingBlock({ upcoming }) {
  if (!upcoming || upcoming.status === 'off') return null;
  if (!upcoming.items.length) {
    return section({
      id: 'upcoming',
      title: upcoming.status === 'failed' ? '출시 예정은 이번에 찾지 못했습니다' : '알려진 출시 예정 모델이 없습니다',
      body: html`<p class="muted">웹에서 근거가 되는 글을 찾으면 여기에 나타납니다. 다음 실행에서 다시 찾습니다.</p>`,
    });
  }
  return section({
    id: 'upcoming',
    title: `곧 나온다고 알려진 모델 ${upcoming.items.length}개`,
    note: `${shortDate(upcoming.asOf)}에 찾은 것입니다.${upcoming.status === 'saved' ? ' 오늘은 새로 찾지 못했습니다.' : ''} 시기와 내용은 바뀔 수 있습니다.`,
    body: html`<ul class="tiles">${upcoming.items.map((item) => html`<li class="tile"><span class="tile-top"><span class="co-line small">${companyMark(item.company)}${item.company.name}</span>${tag(item.kind === 'official' ? '공식' : '보도', item.kind === 'official' ? 'match' : '')}</span><span class="name">${item.name}</span><span><b>${item.when}</b></span><span class="muted small">${item.change || '알려진 것 없음'}</span><span class="small">${outLink(item.url, item.kind === 'official' ? '회사 글 보기' : '보도 보기')}${item.verified === false && html` <span class="muted">(글을 직접 열어 확인하지 못함)</span>`}</span></li>`)}</ul>`,
  });
}

function retiringBlock({ retiring }) {
  if (!retiring?.length) return null;
  return section({
    id: 'retiring',
    title: `곧 쓸 수 없게 되는 모델 ${retiring.length}개`,
    body: html`<ul class="plain-list">${retiring.map((one) => html`<li><b>${one.name}</b> <span class="muted">${one.company.name}</span> ${shortDate(one.expiresAt)}까지(${one.daysLeft}일 남음)</li>`)}</ul>`,
  });
}

export function modelsPage(view) {
  const { models } = view;
  const rate = models.prices?.fx?.krwPerUsd ?? null;
  const notices = [modelNotice(view), aiNotice({ ...view, benefits: { kind: 'none' } })].filter(Boolean);
  const names = models.newModels.slice(0, 3).map(({ name, company }) => `${company.name} ${name}`).join(', ');
  return {
    title: 'AI 모델',
    description: '새 AI 모델, 가격, 용도별 추천과 공식 소식',
    body: html`<div class="hero"><h1>${title(models)}</h1>${names && html`<p>${names}${models.newModels.length > 3 && ` 외 ${models.newModels.length - 3}개`}</p>`}</div>
${notices.length > 0 && html`<div class="notices">${notices}</div>`}
${models.status !== 'failed' && html`${pickCards(models, rate)}${companyRow(models, rate)}${recommendBlock(models, rate)}${changesBlock(models)}${priceBlock(models)}${mapBlock(models)}${priceTable(models)}${retiringBlock(models)}`}
${newsBlock(models)}
${upcomingBlock(models)}`,
    scripts: models.recommend?.tasks?.length ? ['assets/models.js'] : [],
  };
}
