// 신청할 때 필요한 것: 물어볼 곳, 신청하는 사이트, 준비할 서류.
// 판정에는 쓰지 않는다. 판정에 쓰는 글에 섞으면 전화번호만 바뀌어도 AI에게 다시 묻게 된다.

const NOTHING = /^[\s○ㅇ\-·*]*(?:해당\s*(?:사항)?\s*없음|없음|불필요|-)?[\s.]*$/;
const MAX_CONTACTS = 2;
const AREA = { 서울: '02', 경기: '031', 인천: '032', 강원: '033', 충남: '041', 대전: '042', 충북: '043', 세종: '044', 부산: '051', 울산: '052', 대구: '053', 경북: '054', 경남: '055', 전남: '06[12]', 광주: '062', 전북: '063', 제주: '064' };
const LONG_SIDO = { 충청남: '충남', 충청북: '충북', 경상북: '경북', 경상남: '경남', 전라남: '전남', 전라북: '전북' };
// 담당자 이름이 적힌 곳이 있다. 사람 이름을 옮기지 않도록, 짧은 낱말은 아래 이름으로 끝날 때만 부서나 기관으로 본다.
// "원", "국", "소"로 끝나는 세 글자는 사람 이름일 수 있어 자주 쓰는 것만 따로 적는다.
const SHORT_OFFICE = /(?:[과팀처청]|센[터타]|은행|학교|공단|공사|병원|시설부|관리부|운영부|기획부|원무부|복지부|교육부|사무국|우체국|보건소|지소|의료원|교육원|고객|상담|안내)$/;
const PERSON = /^담당자?\s?[가-힣]{2,4}$|(?:주무관|주임|대리|과장|팀장|계장|실장|국장|부장|차장|소장|원장|사원|선생님?|담당자|씨|님)$/;
// 010으로 시작하는 번호는 개인 전화일 수 있어 싣지 않는다.
const PHONE = /(?<!\d)(?:0(?!1\d)\d{1,2}-?\d{3,4}-?\d{4}|1\d{3}-?\d{4}|1\d{2,3})(?!\d)/;

const clean = (text) => String(text ?? '').replace(/\r\n?/g, '\n').trim();

function docsOf(text) {
  const value = clean(text);
  return NOTHING.test(value) ? '' : value;
}

function officeOf(text) {
  const name = text.replace(/\([^)]*\)?/g, ' ').replaceAll(new RegExp(PHONE, 'g'), ' ').replace(/국번\s*없이/g, ' ').replace(/[\s:,~-]+$/, '').replace(/\s+/g, ' ').trim();
  const last = name.split(/[\s,·]/).at(-1);
  if (!/[가-힣]/.test(last) || name.length > 40 || PERSON.test(name)) return '';
  return last.length > 4 || SHORT_OFFICE.test(last) ? name : '';
}

// "고객센터/1551-1212||운영팀/031-000-0000" → [{ name: '고객센터', phone: '1551-1212' }, ...]
// 전국 사업은 지역마다 하나씩 열 곳 넘게 적혀 있기도 하다. 그때는 내 지역의 번호와 전국 대표번호만 싣는다.
export function contactsOf(text, sido = '') {
  const found = new Map();
  for (const one of clean(text).split('||')) {
    const phone = (one.split('/').slice(1).join('/').match(PHONE) ?? one.match(PHONE))?.[0];
    if (!phone || found.has(phone)) continue;
    found.set(phone, { name: officeOf(one.split('/')[0]), phone });
  }
  const all = [...found.values()];
  if (all.length <= MAX_CONTACTS) return all;
  const area = AREA[LONG_SIDO[sido.slice(0, 3)] ?? sido.slice(0, 2)];
  const mine = all.filter(({ phone }) => area && new RegExp(`^${area}`).test(phone));
  const nation = all.filter(({ phone }) => phone.startsWith('1'));
  const oneOffice = new Set(all.map(({ phone }) => phone.split('-')[0])).size === 1;
  return [...mine, ...nation, ...(oneOffice && !mine.length ? all : [])].slice(0, MAX_CONTACTS);
}

// 주소 칸에 "www.minwon.go.kr"처럼 앞부분이 빠졌거나 설명이 적힌 것이 있다.
export function siteOf(text) {
  const value = clean(text).split(/\s|\|\|/)[0];
  const url = /^https?:\/\//i.test(value) ? value : /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/|$)/i.test(value) ? `https://${value}` : '';
  if (!URL.canParse(url)) return null;
  const { hostname, username, password } = new URL(url);
  return hostname.includes('.') && !username && !password ? { url, name: hostname.replace(/^www\./, '') } : null;
}

export function applyInfo(detail, sido) {
  if (!detail) return null;
  const info = { contacts: contactsOf(detail.문의처, sido), site: siteOf(detail.온라인신청사이트URL), docs: docsOf(detail.구비서류), checkedDocs: docsOf(detail.공무원확인구비서류) };
  return info.contacts.length || info.site || info.docs || info.checkedDocs ? info : null;
}

// 지원금마다 신청 안내를 붙인다. 안내가 없는 것은 그대로 둔다.
export function withApply(items, details, sido) {
  return items.map((item) => {
    const apply = applyInfo(details.get(item.id.replace(/^gov24:/, '')), sido);
    return apply ? { ...item, apply } : item;
  });
}
