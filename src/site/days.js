// 지난 날짜: 기록(history.js)에서 날마다 화면을 다시 만든다. 그래서 모양을 고쳐도 지난 페이지가 함께 바뀐다.
import { dateWithDay, html, number, outLink, section, shortDate, verdictTag } from './layout.js';
import { KEEP_DAYS } from './history.js';

const summaryOf = (one) => one.digest?.[0] ?? (one.benefits ? '지원금만 있습니다.' : '받은 자료가 없습니다.');
const counts = ({ benefits }) => (benefits && benefits.match !== undefined ? `해당 ${number(benefits.match)}건, 확인 필요 ${number(benefits.check)}건` : '');

export function daysPage(days) {
  const [, ...past] = days;
  return {
    title: '지난 날짜',
    description: '지난 날의 AI 소식과 지원금',
    body: html`<div class="lead"><h1>${past.length ? `지난 소식 ${number(past.length)}일 치를 다시 볼 수 있습니다` : '지난 소식은 내일부터 여기에 쌓입니다'}</h1>
<p>날마다 그날의 AI 소식과 마감이 가까웠던 지원금을 남깁니다. ${KEEP_DAYS}일이 지난 것은 지웁니다.</p></div>
<ol class="days block">${days.map((one, at) => html`<li><a href="days/${one.date}.html">${shortDate(one.date, { year: one.date.slice(0, 4) !== days[0].date.slice(0, 4) })}${at === 0 && ' (가장 최근)'}</a><div>${summaryOf(one)}${counts(one) && html`<br><span class="muted small">${counts(one)}</span>`}</div></li>`)}</ol>`,
  };
}

const table = (items, caption) => html`<table class="stack"><caption class="sr">${caption}</caption><thead><tr><th scope="col">지원금</th><th scope="col">기관</th><th scope="col">마감</th>${items.some((item) => item.verdict) && html`<th scope="col">판정</th>`}</tr></thead>
<tbody>${items.map((item) => html`<tr><th scope="row">${outLink(item.link, item.title)}</th><td data-label="기관">${item.agency}</td><td data-label="마감" class="nowrap">${dateWithDay(item.until) || '정해지지 않음'}</td>${item.verdict && html`<td data-label="판정">${verdictTag(item.verdict)}</td>`}</tr>`)}</tbody></table>`;

export function dayPage(one, { older, newer }) {
  const { benefits } = one;
  return {
    title: `${shortDate(one.date, { year: true })} 소식`,
    description: summaryOf(one),
    body: html`<div class="lead"><h1>${shortDate(one.date, { year: true })}의 소식</h1><p>그날 본 그대로입니다. 마감일이 지났을 수 있습니다.</p></div>
${one.digest?.length > 0 && section({ id: 'digest', title: 'AI 소식', body: html`<ol class="plain-list">${one.digest.map((line) => html`<li>${line}</li>`)}</ol>` })}
${one.models?.length > 0 && section({ id: 'new-models', title: `새로 나온 모델 ${one.models.length}개`, body: html`<ul class="plain-list">${one.models.map((model) => html`<li>${outLink(model.link, model.name)} <span class="muted small">${model.company}</span></li>`)}</ul>` })}
${benefits?.near?.length > 0 && section({ id: 'near', title: '마감이 가까웠던 지원금', note: counts(one) && `그날 ${counts(one)}을 찾았습니다.`, body: table(benefits.near, '마감이 가까웠던 지원금') })}
${benefits?.fresh?.length > 0 && section({ id: 'fresh', title: '새로 올라온 지원금', body: table(benefits.fresh, '새로 올라온 지원금') })}
${!benefits && html`<p class="block muted">이날은 지원금 자료가 없습니다.</p>`}
${one.news?.length > 0 && section({ id: 'news', title: '공식 소식', body: html`<ul class="news">${one.news.map((item) => html`<li><span class="muted">${shortDate(item.date)}</span><div>${outLink(item.url, item.title)}<br><span class="muted small">${item.company}</span></div></li>`)}</ul>` })}
<p class="more block">${older && html`<a class="button" href="${older.date}.html">이전 날 ${shortDate(older.date)}</a>`}${newer && html`<a class="button" href="${newer.date}.html">다음 날 ${shortDate(newer.date)}</a>`}<a class="button" href="../days.html">날짜 목록</a></p>`,
  };
}
