// 첫 화면: 오늘 할 일을 한눈에. 결론 한 줄과 큰 단추, 숫자 칸, 분야 단추, 마감이 가까운 것, 오늘의 AI.
// 글은 줄이고 자세한 것은 지원금과 AI 모델 화면으로 보낸다.
import { fieldIcon, icon } from './icons.js';
import { dateWithDay, deadlineWords, html, notice, number, outLink, verdictTag } from './layout.js';
import { aiNotice, benefitHref, benefitNotice, canFilter, companyMark, fieldsOf, modelNotice, pendingNotice, stats } from './parts.js';
import { SOON_DAYS } from './view.js';

const NEXT_UP = 4;
const FRESH = 6;
const FIELDS = 7; // "전체"와 합쳐 휴대폰에서 네 칸씩 두 줄

// 남은 날: 날짜가 있으면 D-3처럼, 없으면 상시나 기한 확인.
const dday = (item) => (item.daysLeft !== null && item.daysLeft !== undefined && item.daysLeft >= 0 && item.deadline?.status !== 'always' ? (item.daysLeft === 0 ? '오늘' : `D-${item.daysLeft}`) : deadlineWords(item).big);
const urgent = (item) => item.daysLeft !== null && item.daysLeft !== undefined && item.daysLeft <= 7;

// 오늘의 결론 한 문장
export function headline({ benefits, models }) {
  const open = benefits.kind === 'open';
  const soon = benefits.near.filter((item) => item.daysLeft <= SOON_DAYS);
  const what = open ? '전국 지원금' : '지원금';
  if (soon.length) {
    const [first] = soon;
    const when = first.daysLeft === 0 ? '오늘' : first.daysLeft === 1 ? '내일' : `${first.daysLeft}일 뒤`;
    return soon.length === 1 ? `${when} 마감하는 ${what}이 1건 있습니다` : `${SOON_DAYS}일 안에 마감하는 ${what}이 ${soon.length}건 있습니다`;
  }
  const { nearCheck } = benefits;
  if (nearCheck[0]?.daysLeft <= SOON_DAYS) return `${SOON_DAYS}일 안에 확인해 볼 지원금이 ${nearCheck.filter((item) => item.daysLeft <= SOON_DAYS).length}건 있습니다`;
  const fresh = benefits.fresh.length;
  if (fresh) return `급한 마감은 없고, 새 지원금이 ${fresh}건 올라왔습니다`;
  const made = models.newModels?.length ?? 0;
  const calm = benefits.status === 'ok' ? '급한 마감은 없고, ' : '';
  if (made) return `${calm}새 AI 모델 ${made}개가 나왔습니다`;
  if (benefits.near.length) return `가장 가까운 마감은 ${benefits.near[0].daysLeft}일 뒤입니다`;
  if (benefits.status === 'ok') return '오늘 서둘러 할 일은 없습니다';
  return models.digest?.length ? '오늘의 AI 소식을 모았습니다' : '오늘은 자료를 받지 못했습니다';
}

// ---- 맨 위: 결론과 큰 단추
function hero(view) {
  const { benefits, day } = view;
  const open = benefits.kind === 'open';
  const numbers = benefits.kind === 'mine' && benefits.items.length
    ? `조건이 맞는 것 ${number(benefits.match.length)}건, 확인하면 받을 수도 있는 것 ${number(benefits.check.length)}건`
    : '';
  const go = open
    ? [benefits.status === 'ok' && html`<a class="button primary big" href="finder.html">${icon('search')}내 조건으로 지원금 찾기</a>`, html`<a class="button big" href="models.html">${icon('cpu')}오늘의 AI 보기</a>`]
    : [html`<a class="button primary big" href="benefits.html">${icon('wallet')}내 지원금 보기</a>`, html`<a class="button big" href="models.html">${icon('cpu')}오늘의 AI 보기</a>`];
  // 처음 온 사람에게 무엇을 하는 곳인지 한 줄로 알린다.
  return html`<div class="hero">${open && html`<p class="hero-about">AI 모델 소식과 정부 지원금을 매일 아침 정리합니다</p>`}<h1>${headline(view)}</h1>
<p>${day.label}${numbers && html`. ${numbers}`}</p>
<p class="hero-go">${go}</p></div>`;
}

// ---- 분야 단추: 지원금 화면을 그 분야로 걸러 연다
function fieldButtons({ benefits }) {
  if (benefits.status !== 'ok' || benefits.items.length < 2) return null;
  // 지원금 화면에 분야 단추가 없으면 눌러도 걸러지지 않으므로 그리지 않는다.
  const listed = benefits.kind === 'open' ? benefits.near.length + benefits.popular.length : benefits.items.length + (benefits.excluded?.length ?? 0);
  if (!canFilter(listed)) return null;
  const fields = fieldsOf(benefits.items);
  if (fields.length < 2) return null;
  const shown = fields.slice(0, FIELDS);
  return html`<nav class="fields" aria-label="분야별 지원금">
<a href="benefits.html"><span class="field-mark">${icon('layout-grid')}</span>전체<span class="count">${number(benefits.items.length)}</span></a>
${shown.map(([name, count]) => html`<a href="benefits.html#field=${encodeURIComponent(name)}"><span class="field-mark">${icon(fieldIcon(name))}</span>${name}<span class="count">${number(count)}</span></a>`)}
</nav>`;
}

// ---- 마감이 가까운 것
function firstBenefit(item, open) {
  const { small } = deadlineWords(item);
  const size = item.daysLeft === 1 ? '내일' : dday(item);
  return html`<div class="first${item.daysLeft > 7 && ' calm'}">
<p class="count">${size}</p>
<div>
<h3>${item.title}</h3>
<p class="muted">${item.agency}. ${small}${item.daysLeft > 1 && ' 신청'}</p>
${(item.summary || item.content) && html`<p class="sum">${item.summary || item.content}</p>`}
${open ? outLink(item.link, '원문에서 신청 방법 보기', { className: 'button primary' }) : html`<a class="button primary" href="${benefitHref(item)}">조건과 신청 방법 보기</a>`}
</div></div>`;
}

function nextUp(items) {
  return html`<ul class="next-up">${items.map((item) => html`<li><a href="${benefitHref(item)}"><b class="dday${urgent(item) && ' urgent'}">${dday(item)}</b><span><span class="name">${item.title}</span>${item.verdict === 'check' && html` ${verdictTag('check')}`}<span class="muted small">${item.agency}. ${dateWithDay(item.deadline.date)}까지</span></span>${icon('chevron-right', { size: 20, className: 'go' })}</a></li>`)}</ul>`;
}

function deadlines(view) {
  const { benefits } = view;
  const open = benefits.kind === 'open';
  const blocked = benefitNotice(view);
  const near = [...benefits.near, ...benefits.nearCheck];
  if (!near.length) {
    const count = benefits.items.length;
    return html`<section class="card" aria-labelledby="near-title"><h2 id="near-title">${icon('calendar-clock')}마감이 가까운 지원금</h2>
<div class="notices">${blocked ?? notice({
    title: '30일 안에 마감하는 지원금은 없습니다',
    text: open ? `전국 지원금 ${number(count)}건은 상시로 받거나 마감이 멉니다.` : `조건이 맞는 ${number(benefits.match.length)}건은 상시로 받거나 마감이 멉니다.${benefits.check.length ? ` 확인이 필요한 것은 ${number(benefits.check.length)}건입니다.` : ''}`,
    next: html`<a href="benefits.html">지원금 목록 보기</a>`,
  })}</div></section>`;
  }
  // 크게 보이는 것은 해당하는 것 가운데 가장 급한 것. 나머지는 날짜순으로 섞는다.
  const [first, ...others] = near;
  const rest = others.sort((a, b) => a.daysLeft - b.daysLeft);
  const shown = rest.slice(0, NEXT_UP);
  // 확인이 필요한 것이 더 급하면, 크게 보이는 것이 가장 급한 것으로 읽히지 않게 나눠 말한다.
  const sooner = open ? [] : shown.filter((item) => item.daysLeft < first.daysLeft);
  const later = shown.filter((item) => !sooner.includes(item));
  const title = open ? '마감이 가까운 전국 지원금' : sooner.length ? '조건이 맞는 것 가운데 가장 급한 지원금' : '마감이 가까운 지원금';
  return html`<section class="card" aria-labelledby="near-title"><h2 id="near-title">${icon('calendar-clock')}${title}</h2>
${firstBenefit(first, open)}
${sooner.length > 0 && html`<h3 class="next-title">더 급하지만 조건을 확인해야 하는 지원금</h3>${nextUp(sooner)}`}
${later.length > 0 && html`${sooner.length > 0 && html`<h3 class="next-title">그다음에 마감하는 지원금</h3>`}${nextUp(later)}`}
<p class="card-more"><a href="benefits.html">${open ? '전국 지원금 더 보기' : `지원금 ${number(benefits.items.length)}건 모두 보기`}</a></p>
</section>`;
}

// ---- 오늘의 AI
// 글과 단추의 상태는 client/live.js가 정한다. 스크립트가 돌지 않으면 보이지 않는다.
function livePanel({ url, key }) {
  return html`<div class="live" data-live data-url="${url}" data-key="${key}" hidden>
<h3>지금 소식 받기</h3>
<p data-at="say"></p>
<p class="muted" data-at="note" hidden></p>
<p data-at="clock" hidden></p>
<div class="live-buttons"><button type="button" class="live-go" data-at="go"></button><button type="button" class="plain" data-at="out" hidden>로그아웃</button></div>
<div data-at="result" hidden></div>
<p class="sr" role="status" data-at="voice"></p>
</div>`;
}

function modelPicks({ newest, best, value }) {
  const picks = [
    newest && ['가장 최근', newest],
    best && best.id !== newest?.id && ['가장 좋은', best],
    value && value.id !== best?.id && value.id !== newest?.id && ['가성비', value],
  ].filter(Boolean);
  if (!picks.length) return null;
  return html`<ul class="picks">${picks.map(([label, model]) => html`<li><span class="pick-label">${label}</span><span class="pick-name">${companyMark(model.company)}${model.name}</span><span class="pick-co">${model.company?.name}</span></li>`)}</ul>`;
}

function aiPanel({ models }, live) {
  const lines = models.digest ?? [];
  return html`<section class="night" aria-labelledby="ai-title"><h2 id="ai-title">${icon('newspaper')}오늘의 AI</h2>
${modelPicks(models)}
${lines.length ? html`<ol>${lines.map((line) => html`<li>${line}</li>`)}</ol>` : html`<p class="muted">오늘은 AI 소식을 받지 못했습니다. 잠시 뒤 다시 실행해 주세요.</p>`}
<p class="night-go"><a class="button on-night" href="models.html">모델, 가격, 용도별 추천 보기</a></p>
${live && livePanel(live)}
</section>`;
}

// ---- 새로 올라온 것
function freshList({ benefits }) {
  const fresh = benefits.fresh;
  if (!fresh.length) return null;
  return html`<section class="block" id="fresh" aria-labelledby="fresh-title"><div class="block-head"><h2 id="fresh-title">최근 7일 안에 올라온 지원금 ${number(fresh.length)}건</h2>${fresh.length > FRESH && html`<a href="benefits.html#fresh">모두 보기</a>`}</div>
<ul class="tiles">${fresh.slice(0, FRESH).map((item) => html`<li><a class="tile" href="${benefitHref(item)}"><span class="tile-top">${verdictTag(item.verdict)}<b class="dday${urgent(item) && ' urgent'}">${dday(item)}</b></span><span class="name">${item.title}</span><span class="muted small">${item.agency}${item.deadline?.date && html`. ${dateWithDay(item.deadline.date)}까지`}</span></a></li>`)}</ul>
</section>`;
}

// ---- 지원금 찾기 입구
function finderCard({ benefits }) {
  if (benefits.kind === 'open' && benefits.status !== 'ok') return null;
  return html`<section class="block finder-card" aria-labelledby="finder-title"><span class="finder-mark">${icon('search', { size: 28 })}</span>
<div><h2 id="finder-title">조건 다섯 가지로 다른 지원금도 찾아보세요</h2><p class="muted">사는 곳, 나이, 결혼, 자녀, 하는 일. 고른 조건은 이 기기에만 남습니다.</p></div>
<a class="button" href="finder.html">지원금 찾기</a></section>`;
}

export function homePage(view, { live = null } = {}) {
  const { benefits } = view;
  const open = benefits.kind === 'open';
  // 오늘 것이 아니라는 말은 목록보다 먼저, 덜 급한 사정은 맨 아래에 둔다.
  const first = [benefits.near.length + benefits.nearCheck.length > 0 && benefitNotice(view), view.models.digest?.length > 0 && modelNotice(view)].filter(Boolean);
  const last = [aiNotice(view), pendingNotice(view)].filter(Boolean);
  return {
    title: '오늘 할 일', description: open ? '마감이 가까운 전국 지원금과 오늘의 AI 소식' : '조건에 맞는 지원금과 오늘의 AI 소식',
    body: html`${hero(view)}
${first.length > 0 && html`<div class="notices">${first}</div>`}
${stats(view)}
${fieldButtons(view)}
<div class="today">${deadlines(view)}${aiPanel(view, live)}</div>
${freshList(view)}
${finderCard(view)}
${last.length > 0 && html`<div class="notices block">${last}</div>`}`,
    ...(live ? { scripts: ['assets/live.js'], styles: ['assets/live.css'], policy: { 'connect-src': live.url } } : {}),
  };
}
