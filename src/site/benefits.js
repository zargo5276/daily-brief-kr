// 지원금 화면: 해당, 확인 필요, 빠진 것과 이유.
import { TIERS } from '../benefits/tier.js';
import { KIDS, MARRY } from '../core/profile.js';
import { fieldIcon, icon } from './icons.js';
import { html, notice, number, outLink, section, shortDate, tag } from './layout.js';
import { aiNotice, anchorOf, benefitNotice, benefitRow, canFilter, fieldsOf, pendingNotice, stats } from './parts.js';

const TIER_WORDS = { money: '돈이 되는 지원', support: '생활에 도움이 되는 서비스와 대출', info: '견학과 안내' };

// 거르는 일은 스크립트가 하므로, 스크립트가 꺼진 브라우저에서는 site.css가 숨긴다. 그때는 목록이 처음부터 모두 나온다.
// 보는 순서: 추천 순(돈이 되는 것부터, 그 안에서 마감 순), 마감 빠른 순, 새로 올라온 순.
function filters(items, excluded = []) {
  if (!canFilter(items.length + excluded.length)) return null;
  const fields = fieldsOf(items);
  const fresh = items.some((item) => item.isNew);
  return html`<div class="filters block" data-filters role="search" aria-label="지원금 찾기">
${fields.length > 1 && html`<div class="field-buttons" role="group" aria-label="분야">
<button type="button" data-field="" aria-pressed="true"><span class="field-mark">${icon('layout-grid')}</span>전체 <span class="count">${number(items.length)}</span></button>
${fields.map(([name, count]) => html`<button type="button" data-field="${name}" aria-pressed="false"><span class="field-mark">${icon(fieldIcon(name))}</span>${name} <span class="count">${number(count)}</span></button>`)}</div>`}
<div class="line">
<div class="field search"><label for="search" class="sr">이름이나 기관으로 찾기</label>${icon('search', { size: 20 })}<input id="search" type="search" autocomplete="off" placeholder="이름이나 기관으로 찾기"></div>
<div class="sort" role="group" aria-label="보는 순서" data-sort-buttons hidden><button type="button" data-sort="" aria-pressed="true">추천 순</button><button type="button" data-sort="due" aria-pressed="false">마감 빠른 순</button>${fresh && html`<button type="button" data-sort="new" aria-pressed="false">새로 올라온 순</button>`}</div>
</div>
<div class="line chips">
<label class="choice"><input type="checkbox" id="dated">30일 안에 마감하는 것만</label>
${fresh && html`<label class="choice"><input type="checkbox" id="new">새로 올라온 것만</label>`}
</div>
<p class="muted" role="status" data-shown></p>
</div>`;
}

const rows = (items, label) => html`<ul class="rows" data-list aria-label="${label}">${items.map(benefitRow)}</ul>`;
const none = (id) => html`<p class="muted" data-none="${id}" hidden>여기에는 없습니다.</p>`;
// 찾는 동안에는 스크립트가 건수를 찾은 수로 바꾼다.
const counted = (name, items) => html`${name} <span class="nowrap"><span data-count>${number(items.length)}</span>건</span>`;
const fold = (label, body) => html`<details class="fold"><summary>${label}</summary><div class="fold-body">${body}</div></details>`;

// 돈이 되는 지원을 먼저 펼쳐 보이고 나머지는 접어 둔다. 돈이 되는 것이 없으면 그다음 것을 펼친다.
function tierBlocks(id, items) {
  const groups = TIERS.map((tier) => [TIER_WORDS[tier], items.filter((item) => item.tier === tier)]).filter(([, own]) => own.length);
  return html`<div data-group="${id}">${groups.map(([name, own], at) => (at === 0
    ? html`<div class="tier" data-part><h3 class="tier-title">${counted(name, own)}</h3>${rows(own, name)}</div>`
    : html`<div data-part>${fold(counted(name, own), rows(own, name))}</div>`))}${none(id)}</div>`;
}

const OUT_GROUPS = [
  { by: 'situation', name: '이런 일이 있다면 받을 수 있는 것', note: '겪은 일이 있어야 받는 지원입니다. 해당하는 일이 있으면 펼쳐 보세요.' },
  { by: 'guess', name: '프로그램이 짐작해서 뺀 것', note: '글에 나온 낱말로 짐작한 것이니 한번 훑어보세요.' },
  { by: 'ai', name: 'AI가 맞지 않는다고 본 것' },
  { by: 'rule', name: '나이, 지역, 신청 기간처럼 분명히 다른 것' },
  { by: 'user', name: '받고 싶지 않은 종류로 적어 둔 것' },
];

function outList(items) {
  const sorted = [...items].sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));
  return html`<ul class="plain-list" data-list>${sorted.map(({ title, agency, reason, link, pending }) => html`<li><div data-name>${outLink(link, title)}${agency && html` <span class="hint">${agency}</span>`}${pending && html` ${tag('판정 대기')}`}</div>${reason && html`<p class="reason">${reason}</p>`}</li>`)}</ul>`;
}

function situations(items) {
  const groups = Map.groupBy(items, ({ situation }) => situation || '그 밖의 일이 있다면');
  return html`<div class="inner">${[...groups].sort((a, b) => b[1].length - a[1].length).map(([name, own]) => html`<div data-part>${fold(counted(name, own), outList(own))}</div>`)}</div>`;
}

// 뺀 것은 누가 왜 뺐는지로 나눈다. 다시 볼 만한 것이 위에 온다.
function excludedBlock({ excluded, counts }, { ai }) {
  const outside = [[counts?.otherRegion, '다른 지역의 것'], [counts?.notForPeople, '개인이 아니라 기업이나 단체가 받는 것']].filter(([count]) => count > 0).map(([count, name]) => `${name} ${number(count)}건`).join(', ');
  if (!excluded.length && !outside) return null;
  const groups = OUT_GROUPS.map((group) => ({ ...group, items: excluded.filter(({ by }) => by === group.by) })).filter(({ items }) => items.length);
  return section({
    id: 'excluded',
    title: excluded.length ? `조건이 달라 뺀 것 ${number(excluded.length)}건` : '조건이 달라 뺀 것은 없습니다',
    note: `${excluded.length ? '왜 뺐는지로 나눴습니다. 잘못 뺀 것이 있으면 내 조건을 고치고 다시 만들어 주세요. ' : ''}${outside && `${counts.total > 0 ? `정부 자료 ${number(counts.total)}건 가운데 ` : ''}${outside}은 여기에 적지 않았습니다.`}`,
    body: excluded.length > 0 && html`<details class="out-fold" data-out-fold><summary>왜 뺐는지 ${groups.length}갈래로 나눠 보기</summary><div data-group="excluded">${groups.map(({ by, name, note, items }) => html`<div data-part>${fold(counted(name, items), html`${note && html`<p class="muted">${note}${by === 'guess' && ai && ' AI를 켜면 Claude가 이것을 다시 읽어 봅니다.'}</p>`}${by === 'situation' ? situations(items) : outList(items)}`)}</div>`)}${none('excluded')}</div></details>`,
  });
}

function markedBlock(marked) {
  if (!marked.length) return null;
  const words = { applied: '신청함', hidden: '숨김' };
  return section({
    id: 'marked',
    title: `신청했거나 숨긴 것 ${marked.length}건`,
    note: html`위 목록과 알림에는 나오지 않습니다. 표시는 start 폴더의 2-setup을 두 번 누르면 열리는 화면에서 지웁니다. <code>node src/cli.js open</code>`,
    body: html`<details><summary>이름 보기</summary><ul class="plain-list">${marked.map(({ title, agency, link, mark }) => html`<li><b>${words[mark?.status] ?? '표시함'}</b> ${outLink(link, title)} <span class="muted small">${agency}${shortDate(mark?.at) && `. ${shortDate(mark.at)}에 표시`}</span></li>`)}</ul></details>`,
  });
}

// 답을 하나 주면 판정이 분명해지는 물음. 첫 화면에서 옮겨 와 목록 아래에 둔다.
function questionBlock({ questions = [] }) {
  const sorted = [...questions].sort((a, b) => b.affects - a.affects);
  if (!sorted.length) return null;
  return section({
    id: 'ask', title: `답을 하나 주면 지원금 ${number(sorted[0].affects)}건의 판정이 분명해집니다`,
    body: html`<ul class="plain-list">${sorted.map(({ text, affects }) => html`<li>${text} <span class="muted nowrap">${number(affects)}건</span></li>`)}</ul>
<p class="block-note">답은 start 폴더의 2-setup을 두 번 누르면 열리는 화면에서 합니다. 내 컴퓨터의 조건 파일에만 저장됩니다. <code>node src/cli.js open</code></p>`,
  });
}

// 지금 쓰는 조건을 꼬리표로. 소득은 싣지 않는다.
function conditionTags(mine) {
  if (!mine) return null;
  const words = [
    [mine.sido, mine.sgg].filter(Boolean).join(' '),
    mine.age !== null && mine.age !== undefined && `만 ${mine.age}세`,
    mine.marry === MARRY.single ? '미혼' : mine.marry === MARRY.married ? '기혼' : '',
    mine.kids === KIDS.none ? '자녀 없음' : mine.kids === KIDS.yes ? '자녀 있음' : '',
    ...mine.person, ...mine.home,
  ].filter(Boolean);
  return words.length ? html`<ul class="cond-tags" aria-label="지금 쓰는 조건">${words.map((word) => html`<li>${word}</li>`)}</ul>` : null;
}

// 옆 칸: 마감이 가까운 5건과 읽는 법
function sideBlock(items) {
  const near = items.filter((item) => item.daysLeft !== null && item.daysLeft !== undefined && item.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 5);
  return html`<aside class="side" aria-label="마감이 가까운 것과 읽는 법">
${near.length > 0 && html`<section class="night side-near" aria-labelledby="side-near"><h2 id="side-near">${icon('calendar-clock', { size: 20 })}마감이 가까운 것</h2><ul>${near.map((item) => html`<li><a href="#${anchorOf(item.id)}"><span class="name">${item.title}</span><b class="dday${item.daysLeft <= 7 && ' urgent'}">${item.daysLeft === 0 ? '오늘' : `D-${item.daysLeft}`}</b></a></li>`)}</ul></section>`}
<section class="card side-help" aria-labelledby="side-help"><h2 id="side-help">${icon('info', { size: 20 })}이 화면 읽는 법</h2><ol><li>${tag('해당', 'match')} 적은 조건이 다 맞습니다.</li><li>${tag('확인 필요', 'check')} "확인할 것"만 원문에서 보면 됩니다.</li><li>신청은 각 카드의 원문 단추에서 합니다.</li></ol></section>
</aside>`;
}

function minePage(view, { calendar, mine }) {
  const { benefits } = view;
  const { match, check, items } = benefits;
  const title = match.length ? `조건이 맞는 지원금이 ${number(match.length)}건 있습니다`
    : check.length ? `확인하면 받을 수도 있는 지원금이 ${number(check.length)}건 있습니다`
      : benefits.status === 'ok' ? '조건에 맞는 지원금을 찾지 못했습니다' : '지원금을 아직 보여 드릴 수 없습니다';
  const notices = [benefitNotice(view), items.length > 0 && aiNotice(view), pendingNotice(view)].filter(Boolean);
  const dated = match.filter((item) => item.deadline?.status === 'dated').length;
  return {
    title: '지원금',
    description: '조건에 맞는 정부 지원금과 마감일',
    body: html`<div class="hero"><h1>${title}</h1>
${items.length > 0 && html`<p>${match.length > 0 && check.length > 0 && `확인하면 받을 수도 있는 것이 ${number(check.length)}건 더 있습니다. `}정부 조건표와 글에서 읽은 것이라 실제 자격과 다를 수 있습니다.</p>`}
${conditionTags(mine)}
<p class="hero-go"><a class="button primary" href="finder.html">${icon('search', { size: 20 })}내 조건으로 바꿔 찾기</a>${calendar && html`<a class="button" href="${calendar}" download>${icon('calendar-plus', { size: 20 })}마감일 ${dated}건을 달력에 넣기(.ics)</a>`}</p></div>
${notices.length > 0 && html`<div class="notices">${notices}</div>`}
${stats(view)}
<div class="with-side"><div class="main-col">
${filters(items, benefits.excluded)}
${items.length > 0 && section({
    id: 'match', title: match.length ? `조건이 맞는 지원금 ${number(match.length)}건` : '조건이 모두 맞는 지원금은 아직 없습니다', className: 'match',
    note: match.length ? '적어 준 조건으로 보면 받을 수 있습니다. 신청하기 전에 원문을 꼭 확인해 주세요.' : '"확인 필요"에 받을 수 있는 것이 있을 수 있습니다.',
    body: match.length > 0 && tierBlocks('match', match),
  })}
${check.length > 0 && section({ id: 'check', title: `확인 필요한 지원금 ${number(check.length)}건`, note: '적지 않은 조건이 있어 정하지 못한 것입니다. "확인할 것"만 원문에서 보면 됩니다.', body: tierBlocks('check', check), className: 'check' })}
${markedBlock(benefits.marked)}
${questionBlock(benefits)}
${excludedBlock(benefits, view)}
</div>${items.length > 0 && sideBlock(items)}</div>`,
    scripts: items.length + benefits.excluded.length ? ['assets/benefits.js'] : [],
  };
}

// 공개용: 누구의 조건과도 맞추지 않은 전국 지원금.
function openPage(view) {
  const { benefits, day } = view;
  const { near, popular } = benefits;
  const all = [...near, ...popular];
  const old = benefits.asOf && benefits.asOf !== day.date && notice({ tone: 'warn', title: `${shortDate(benefits.asOf)}에 받은 자료입니다`, text: '그 뒤에 새로 나온 지원금은 빠져 있습니다.' });
  const blocked = benefitNotice(view);
  return {
    title: '지원금',
    description: '마감이 가까운 전국 지원금',
    body: html`<div class="hero"><h1>${near.length ? `30일 안에 마감하는 전국 지원금이 ${near.length}건 있습니다` : '전국에서 신청할 수 있는 지원금'}</h1>
${all.length > 0 && html`<p>나이, 소득, 사는 곳과 맞춰 보지 않은 목록입니다. 조건을 넣으면 지역 지원금까지 골라 줍니다.</p><p class="hero-go"><a class="button primary" href="finder.html">${icon('search', { size: 20 })}내 조건으로 지원금 찾기</a></p>`}</div>
${(blocked || old) && html`<div class="notices">${blocked}${old}</div>`}
${filters(all)}
${near.length > 0 && section({ id: 'near', title: '마감이 가까운 것', body: html`<div data-group="near"><div data-part>${rows(near, '마감이 가까운 지원금')}</div>${none('near')}</div>` })}
${popular.length > 0 && section({ id: 'popular', title: '사람들이 많이 찾아본 것', note: '정부24에서 많이 본 순서입니다.', body: html`<div data-group="popular"><div data-part>${rows(popular, '많이 본 지원금')}</div>${none('popular')}</div>` })}`,
    scripts: all.length ? ['assets/benefits.js'] : [],
  };
}

export const benefitsPage = (view, options = {}) => (view.benefits.kind === 'open' ? openPage(view) : minePage(view, options));
