// 결과 페이지끼리 함께 쓰는 조각: 지원금 한 줄, 숫자 칸, 회사 표시, 상태 안내, 꼬리.
import { icon } from './icons.js';
import { deadlineWords, html, notice, number, outLink, shortDate, tag, verdictTag } from './layout.js';

const NEAR_DAYS = 30;

// 지원금 화면은 10건이 넘을 때만 분야 단추와 찾기 칸을 그린다. 첫 화면의 분야 단추도 같은 규칙을 따른다.
export const canFilter = (count) => count > 10;

// 건수가 많은 분야부터. 하나뿐이면 거르는 단추가 필요 없다.
export function fieldsOf(items) {
  const counts = new Map();
  for (const item of items) counts.set(item.field || '그 밖', (counts.get(item.field || '그 밖') ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
}

// ---- 숫자 칸: 누르면 그 목록으로 간다
export function stats({ benefits }) {
  if (benefits.status !== 'ok' || !benefits.items.length) return null;
  const soon = (list) => list.filter((item) => item.daysLeft !== null && item.daysLeft <= NEAR_DAYS).length;
  const cards = benefits.kind === 'mine'
    ? [
      { name: '해당', value: benefits.match.length, href: 'benefits.html#match', mark: 'circle-check', tone: 'ok' },
      { name: '확인 필요', value: benefits.check.length, href: 'benefits.html#check', mark: 'circle-help', tone: 'check' },
      { name: '새로 올라옴', value: benefits.fresh.length, href: 'benefits.html#fresh', mark: 'bell-ring', tone: '' },
      { name: '30일 안 마감', value: soon(benefits.items), href: 'benefits.html#dated', mark: 'calendar-clock', tone: 'bad' },
    ]
    : [
      { name: '전국 지원금', value: benefits.items.length, href: 'benefits.html', mark: 'landmark', tone: '' },
      { name: '30일 안 마감', value: benefits.near.length, href: 'benefits.html', mark: 'calendar-clock', tone: 'bad' },
      benefits.total && { name: '지원금 찾기에 담긴 것', value: benefits.total, href: 'finder.html', mark: 'search', tone: '' },
    ].filter(Boolean);
  return html`<ul class="stats" aria-label="오늘의 숫자">${cards.map(({ name, value, href, mark, tone }) => html`<li><a class="stat ${tone}" href="${href}"><span class="stat-name">${icon(mark, { size: 20 })}${name}</span><b>${number(value)}<span>건</span></b></a></li>`)}</ul>`;
}

// 회사는 글자 이름과 회사 색 점으로만 알린다. 로고 그림은 쓰지 않는다.
export const companyMark = (company) => html`<span class="co co-${String(company?.key ?? 'other').replace(/[^\w-]/g, '')}" aria-hidden="true"></span>`;


const OPEN = 'node src/cli.js open';

// 주소 뒤에 붙는 이름. 알림과 첫 화면에서 그 지원금으로 바로 간다.
export const anchorOf = (id) => `b-${String(id).replace(/[^\w-]/g, '-')}`;
export const benefitHref = (item, root = '') => `${root}benefits.html#${anchorOf(item.id)}`;

const sourceName = (item) => (item.source === 'board' ? '게시판에서 보기' : '정부24에서 보기');

// 남은 날. 날짜가 있으면 D-3처럼 크게, 없으면 상시나 기한 확인.
export function dueCell(item) {
  const { big, small, urgent } = deadlineWords(item);
  const calm = item.daysLeft === null || item.daysLeft === undefined;
  const word = !calm && item.daysLeft > 1 && /^\d+일$/.test(big) ? `D-${item.daysLeft}` : big;
  return html`<div class="due${urgent && ' urgent'}${calm && ' calm'}"><b>${word}${!calm && item.daysLeft > 1 && html`<span class="sr"> 남음</span>`}</b>${small && html`<span>${small}</span>`}</div>`;
}

const WHY = { match: '맞는 조건', check: '확인할 것' };
// 규칙의 이유에는 "맞는 조건:"이 이미 붙어 있을 수 있다. 한 번만 적는다.
const plainReason = (text) => String(text ?? '').replace(/(^|\/ )(?:맞는 조건|확인할 것):\s*/g, '$1').trim();

// 물어볼 전화와 신청하는 사이트. 확인이 필요한 것은 전화 한 통이면 끝나는 일이 많아 펼치지 않아도 보이게 한다.
function askLine({ apply }) {
  if (!apply?.contacts.length && !apply?.site) return null;
  const calls = apply.contacts.map(({ name, phone }, at) => html`<span>${at === 0 && html`<b>문의</b> `}${name && `${name} `}<a href="tel:${phone.replaceAll('-', '')}">${phone}</a></span>`);
  return html`<p class="meta ask">${calls}${apply.site && html`<span><b>신청</b> ${outLink(apply.site.url, apply.site.name)}</span>`}</p>`;
}

// 지원금 카드 한 장. 펼치지 않아도 보이는 것은 분야, 이름, 기관, 남은 날, 이유 한 줄, 원문 단추.
// 확인이 필요한 것은 문의 전화도 바로 보인다(전화 한 통이면 끝나는 일이 많다). 나머지는 "자세히"에 접는다.
export function benefitRow(item) {
  const long = [['대상', item.target], ['기준', item.criteria], ['내용', item.content], ['신청 기한', item.deadline?.text], ['신청 방법', item.howto], ['준비할 서류', item.apply?.docs], ['내지 않아도 되는 서류 (담당자가 직접 확인)', item.apply?.checkedDocs]].filter(([, text]) => text);
  const reason = plainReason(item.reason);
  const ask = askLine(item);
  const askOpen = item.verdict !== 'match';
  return html`<li class="row" id="${anchorOf(item.id)}" data-field="${item.field || '그 밖'}" data-days="${item.daysLeft ?? ''}" data-new="${item.isNew ? 1 : ''}" data-reg="${item.registeredAt ?? ''}">
${dueCell(item)}
<div class="row-main">
${(item.field || item.isNew || item.pending) && html`<p class="row-tags">${item.field && tag(item.field)}${item.isNew && tag('새로', 'line')}${item.pending && tag('판정 대기')}</p>`}
<h3 data-name>${item.title}</h3>
<p class="meta"><span data-name>${item.agency}</span>${item.kinds?.length > 0 && html`<span>${item.kinds.slice(0, 3).join(', ')}</span>`}</p>
${item.summary && html`<p class="sum">${item.summary}</p>`}
${reason && html`<p class="why${item.verdict === 'match' && ' ok'}"><b>${item.pending ? '아직 AI가 판정하지 못함' : WHY[item.verdict]}</b> ${reason}</p>`}
${askOpen && ask}
${(long.length > 0 || (!askOpen && ask)) && html`<details><summary>${item.apply?.docs ? '대상, 내용, 준비할 서류' : '대상과 내용'}${!askOpen && ask && ', 문의처'} 보기</summary>${!askOpen && ask}<dl>${long.map(([name, text]) => html`<div><dt>${name}</dt><dd>${text}</dd></div>`)}</dl></details>`}
</div>
${item.link && outLink(item.link, sourceName(item), { className: 'button go' })}
</li>`;
}

// 지원금 쪽의 상태. 무엇이 빠졌고 다음에 무엇을 하면 되는지 말한다. 할 말이 없으면 null.
export function benefitNotice({ benefits, issues }) {
  if (benefits.kind === 'open') {
    if (benefits.status === 'ok') return null;
    return notice({ title: '아직 지원금 자료가 없습니다', text: '이 페이지를 만드는 프로그램이 정부 자료를 한 번 받으면 여기에 나타납니다.', next: '그때까지는 정부24(plus.gov.kr)에서 직접 찾을 수 있습니다.' });
  }
  const cause = issues.find(({ name }) => /지원금/.test(name));
  if (benefits.status === 'no-key') {
    return notice({ title: '지원금 찾기가 꺼져 있습니다', text: '공공데이터포털(data.go.kr)에서 "대한민국 공공서비스(혜택) 정보"의 무료 인증키를 받아 넣으면, 조건에 맞는 지원금을 날마다 찾습니다.', next: '키는 start 폴더의 2-setup을 두 번 누르면 열리는 화면에서 넣습니다.', command: OPEN });
  }
  if (benefits.status === 'no-profile') {
    return notice({ tone: 'warn', title: '조건이 없어 지원금을 찾지 않았습니다', text: '태어난 해와 사는 곳만 넣어도 찾기 시작합니다. 다른 사람의 조건으로 대신 찾지는 않습니다.', next: '조건은 start 폴더의 2-setup을 두 번 누르면 열리는 화면에서 넣습니다.', command: OPEN });
  }
  if (benefits.status === 'failed') {
    const next = cause?.fix || '잠시 뒤 다시 실행해 주세요.';
    return benefits.stale
      ? notice({ tone: 'bad', title: `오늘은 지원금 자료를 받지 못해 ${shortDate(benefits.asOf)} 목록을 보여 줍니다`, text: html`${cause?.reason} 남은 날은 오늘에 맞춰 다시 셌고, 그 뒤에 새로 나온 지원금은 빠져 있습니다.`, next })
      : notice({ tone: 'bad', title: '오늘은 지원금 자료를 받지 못했습니다', text: html`${cause?.reason} 맞는 지원금이 없다는 뜻이 아닙니다. 전에 받아 둔 목록도 아직 없습니다.`, next });
  }
  if (!benefits.items.length) {
    return notice({ tone: 'warn', title: '지금 조건에 맞는 지원금이 없습니다', text: html`자료는 정상으로 받았습니다.${benefits.excluded.length > 0 && ` 조건이 달라 뺀 것이 ${number(benefits.excluded.length)}건 있습니다.`}`, next: '뺀 이유를 살펴보고, 틀린 조건이 있으면 start 폴더의 2-setup을 두 번 누르면 열리는 화면에서 고칩니다.', command: OPEN });
  }
  return null;
}

export function aiNotice({ ai, benefits }) {
  if (!ai) return null;
  const held = benefits.kind === 'mine' && benefits.check.length > 0 ? ' 지원금은 정부 조건표와 글의 낱말로만 가려서 "확인 필요"가 많을 수 있습니다.' : '';
  if (ai === 'off') return notice({ title: 'AI 없이 만든 결과입니다', text: `소식의 한국어 제목과 출시 예정은 빠집니다.${held}`, next: 'Claude Code에 로그인하고 AI를 켜면 채워집니다. 켜는 곳은 start 폴더의 2-setup을 두 번 누르면 열리는 화면에 있습니다.', command: OPEN });
  return notice({ tone: 'warn', title: 'AI를 쓰지 못해 규칙으로만 만들었습니다', text: `${ai.reason}${held}`, next: ai.fix || '다음 실행에서 다시 시도합니다.' });
}

export function pendingNotice({ benefits, ai }) {
  const { pending = 0, pendingOut = 0 } = benefits;
  if (!(pending + pendingOut) || ai) return null;
  const where = [pending && `${number(pending)}건은 "확인 필요"에 넣어 두었고 알림으로는 보내지 않았습니다.`, pendingOut && `${number(pendingOut)}건은 규칙이 짐작으로 뺀 것이라 "뺀 것"에 표시해 두었습니다.`].filter(Boolean).join(' ');
  return notice({ tone: 'warn', title: `${number(pending + pendingOut)}건은 아직 판정을 기다리고 있습니다`, text: `AI의 답을 받지 못한 지원금입니다. ${where}`, next: '다음에 실행할 때 이것만 다시 묻습니다.' });
}

export function modelNotice({ models }) {
  if (models.status === 'failed') return notice({ tone: 'bad', title: 'AI 모델 목록을 받지 못했습니다', text: '받아 둔 목록도 아직 없어 모델과 가격은 비어 있습니다. 공식 소식은 따로 받으므로 아래에 있을 수 있습니다.', next: '인터넷 연결을 확인하고 잠시 뒤 다시 실행해 주세요.' });
  if (models.status === 'stale') return notice({ tone: 'bad', title: `오늘은 AI 모델 목록을 받지 못해 ${shortDate(models.asOf)} 목록을 보여 줍니다`, text: '그 뒤에 나온 모델과 바뀐 가격은 빠져 있습니다.', next: '다음 실행에서 다시 받습니다.' });
  return null;
}

// 휴대폰에서는 앞의 한 문장만 보인다.
export const demoStrip = html`예시 화면입니다. 이름과 값은 모두 지어낸 것입니다.<span class="strip-more"> 내 자료로 보려면 start 폴더의 2-setup을 두 번 누르세요.</span>`;

export function pageFooter({ day, benefits, models, issues, mode, demo }) {
  const credits = (models.attributions ?? []).map(({ text, url }) => outLink(url, text));
  const gov = demo ? null : outLink('https://www.data.go.kr/data/15113968/openapi.do', `지원금: 공공데이터포털 "대한민국 공공서비스(혜택) 정보"${benefits.asOf ? ` (${shortDate(benefits.asOf, { year: true })}에 받음)` : ''}`);
  return html`${issues.length > 0 && html`<details><summary>오늘 막힌 곳 ${issues.length}곳</summary><ul class="plain-list">${issues.map(({ name, reason, fix }) => html`<li><b>${name}</b> ${reason}${fix && html` <span>${fix}</span>`}</li>`)}</ul></details>`}
<p>${shortDate(day.date, { year: true })}에 만든 페이지입니다.${mode === 'private' && !demo && ' 내 조건이 들어 있으니 그대로 공유하지 마세요.'} 조건과 마감일은 신청하기 전에 원문에서 다시 확인해 주세요.</p>
<ul>${gov && benefits.asOf && html`<li>${gov}</li>`}${credits.map((one) => html`<li>${one}</li>`)}</ul>`;
}

export { verdictTag };
