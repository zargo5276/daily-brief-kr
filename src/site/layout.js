// 모든 화면이 함께 쓰는 바탕: 머리와 꼬리, 꼬리표, 안내 칸, 날짜와 값의 표기.
// 결과 페이지(src/site)와 관리 화면(src/app)이 같은 모양을 쓰도록 여기 한 곳에만 둔다.
//
// 쓰는 법은 이 폴더의 README.md에 있다.
import { esc, html, outLink, safeUrl } from './html.js';

export { esc, html, outLink, safeUrl };

export const SITE_NAME = '데일리 브리핑';
export const PAGES = Object.freeze([
  { key: 'home', file: 'index.html', label: '오늘' },
  { key: 'benefits', file: 'benefits.html', label: '지원금' },
  { key: 'models', file: 'models.html', label: 'AI 모델' },
  { key: 'finder', file: 'finder.html', label: '지원금 찾기', short: '찾기' },
  { key: 'days', file: 'days.html', label: '지난 날짜', below: true }, // 메뉴가 아니라 꼬리에 둔다
]);

// 파일을 두 번 눌러 열면 주소가 file:이다. 그때 'self'를 알아듣지 못하는 브라우저가 있어 file:을 함께 적는다.
// 페이지가 http로 열렸을 때는 브라우저가 file: 파일을 막으므로 넓어지는 것이 없다.
const CSP = {
  'default-src': "'none'", 'script-src': "'self' file:", 'style-src': "'self' file:", 'font-src': "'self' file:", 'img-src': "'self' file: data:",
  'base-uri': "'none'", 'form-action': "'none'",
};
export const contentPolicy = (extra = {}) => Object.entries({ ...CSP, ...extra }).map(([name, value]) => `${name} ${value}`).join('; ');

/**
 * 화면 한 장을 글로 만든다.
 *   title, description  창 제목과 설명
 *   current             PAGES의 key. 지금 보는 곳을 표시한다
 *   body                html`...`로 만든 내용
 *   root                assets와 다른 페이지로 가는 앞부분('', '../', '/')
 *   nav                 메뉴를 바꿀 때. [{key, href, label, short}]
 *   scripts, styles     더 실을 스크립트와 모양 파일의 주소(root 뒤에 붙는다)
 *   strip               맨 위에 까는 한 줄 알림(예시 화면이라는 것 등)
 *   footer              꼬리에 넣을 내용
 *   policy              Content-Security-Policy에서 바꿀 줄 {'connect-src': "'self'"}
 *   head                head에 더 넣을 html
 */
export function page({ title, description = '', current = '', body, root = '', nav, scripts = [], styles = [], strip = null, footer = null, policy = {}, head = null, home = 'index.html' }) {
  const items = nav ?? PAGES.filter(({ below }) => !below).map(({ key, file, label, short }) => ({ key, href: `${root}${file}`, label, short }));
  const below = nav ? [] : PAGES.filter(({ below: under }) => under);
  return `<!doctype html>\n${html`<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${contentPolicy(policy)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${title === SITE_NAME ? title : `${title} - ${SITE_NAME}`}</title>
${description && html`<meta name="description" content="${description}">`}
<link rel="icon" href="${root}assets/icon.svg">
<link rel="stylesheet" href="${root}assets/site.css">
${styles.map((href) => html`<link rel="stylesheet" href="${root}${href}">`)}
<script src="${root}assets/theme.js"></script>
${head}
</head>
<body>
<a class="skip" href="#main">본문으로 바로 가기</a>
${strip && html`<div class="strip"><div class="wrap">${strip}</div></div>`}
<header class="top"><div class="wrap">
<a class="brand" href="${root}${home}">${SITE_NAME}</a>
<nav aria-label="주 메뉴">${items.map(({ key, href, label, short }) => html`<a href="${href}"${key === current && html` aria-current="page"`}>${short ? html`<span class="long">${label}</span><span class="short" aria-hidden="true">${short}</span>` : label}</a>`)}</nav>
<button type="button" class="theme" data-theme-button hidden></button>
</div></header>
<main id="main" class="wrap" tabindex="-1">
${body}
</main>
<footer class="bottom"><div class="wrap">${below.length > 0 && html`<p class="below">${below.map(({ key, file, label }) => html`<a href="${root}${file}"${key === current && html` aria-current="page"`}>${label} 보기</a>`)}</p>`}${footer}</div></footer>
<script src="${root}assets/site.js"></script>
${scripts.map((src) => html`<script src="${root}${src}"></script>`)}
</body>
</html>`}\n`;
}

// ---- 함께 쓰는 조각

export const VERDICTS = Object.freeze({ match: '해당', check: '확인 필요', no: '해당 안 됨' });

// 판정 꼬리표. 색과 글을 늘 함께 쓴다.
export const verdictTag = (verdict) => html`<span class="tag ${verdict}">${VERDICTS[verdict] ?? verdict}</span>`;
export const tag = (text, kind = '') => html`<span class="tag ${kind}">${text}</span>`;

// 안내 칸. tone: info(알림), warn(확인할 것), bad(실패). next에는 다음에 할 일을 적는다.
export function notice({ tone = 'info', title, text = null, next = null, command = null, className = '' }) {
  return html`<div class="notice ${tone} ${className}"${tone === 'bad' && html` role="status"`}>
<p class="notice-title">${title}</p>
${text && html`<p>${text}</p>`}
${(next || command) && html`<p class="next">${next}${command && html` <code>${command}</code>`}</p>`}
</div>`;
}

// 섹션 하나. 제목은 결론을 말하는 문장으로 쓴다.
export function section({ id = '', title, note = null, body, className = '', action = null }) {
  return html`<section class="block ${className}"${id && html` id="${id}" aria-labelledby="${id}-title"`}>
<div class="block-head"><h2${id && html` id="${id}-title"`}>${title}</h2>${action}</div>
${note && html`<p class="block-note">${note}</p>`}
${body}
</section>`;
}

// ---- 날짜와 값의 표기

export function shortDate(date, { year = false } = {}) {
  const found = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  return found ? `${year ? `${found[1]}년 ` : ''}${Number(found[2])}월 ${Number(found[3])}일` : '';
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
export function dateWithDay(date) {
  const text = shortDate(date);
  return text ? `${text}(${WEEKDAYS[new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay()]})` : '';
}

// 남은 날을 큰 글씨로 쓸 말. 마감을 읽지 못한 것과 상시는 다르다.
export function deadlineWords({ deadline = {}, daysLeft = null } = {}) {
  if (deadline.status === 'always') return { big: '상시', small: '언제든 신청', urgent: false };
  if (deadline.status === 'closed' || (daysLeft !== null && daysLeft < 0)) return { big: '마감', small: deadline.date ? `${dateWithDay(deadline.date)}에 끝남` : '', urgent: false };
  if (daysLeft === null) return { big: '기한 확인', small: '원문에서 확인', urgent: false };
  return { big: daysLeft === 0 ? '오늘' : daysLeft === 1 ? '내일' : `${daysLeft}일`, small: deadline.date ? `${dateWithDay(deadline.date)}까지` : '', urgent: daysLeft <= 7 };
}

export const number = (value) => Number(value).toLocaleString('ko-KR');

// 100만 토큰 값. 0은 무료, 1달러 미만은 세 자리, 그 위는 두 자리.
export function dollars(value) {
  if (value === null || value === undefined) return '';
  if (value === 0) return '무료';
  return `$${value < 1 ? value.toFixed(3).replace(/0$/, '') : value.toFixed(2)}`;
}
export const won = (usd, rate, unit = 100) => (rate && usd !== null && usd !== undefined ? (usd === 0 ? '0원' : `${number(Math.max(unit, Math.round((usd * rate) / unit) * unit))}원`) : '');

// 받침에 맞춰 조사를 고른다. 한글로 끝나지 않으면 뒤의 것을 쓴다.
export function withParticle(word, pair) {
  const [closed, open] = pair.split('/');
  const code = String(word).charCodeAt(String(word).length - 1) - 0xac00;
  return `${word}${code >= 0 && code <= 11171 && code % 28 ? closed : open}`;
}
