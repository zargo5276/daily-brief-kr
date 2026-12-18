// 보조금24(공공데이터포털 "대한민국 공공서비스(혜택) 정보")를 받아 지원금 하나의 모양으로 바꾼다.
//
// 키는 주소가 아니라 머리글에 넣는다. 주소는 오류 글이나 기록에 남을 수 있기 때문이다.
// 이 API는 실패하고도 200을 돌려주는 때가 있어, data가 배열인지와 받은 건수를 확인한 뒤에만 쓴다.
import { createHash } from 'node:crypto';
import * as coreHttp from '../core/http.js';
import { daysLeft, parseDeadline } from './deadline.js';
import { tierOf } from './tier.js';

const BASE = 'https://api.odcloud.kr/api/gov24/v3';
const PAGE_SIZE = 1000; // 5000부터는 200과 함께 빈 답이 온다
const MAX_PAGES = 40;
const PARALLEL = 4;
const KEY_FIX = '공공데이터포털(data.go.kr) 마이페이지에서 "대한민국 공공서비스(혜택) 정보"의 활용기간이 남아 있는지, 일반 인증키를 DATA_GO_KR_KEY에 그대로 넣었는지 확인해 주세요. 새로 받은 키는 쓸 수 있을 때까지 시간이 걸릴 수 있습니다.';
const LATER_FIX = '잠시 뒤 다시 실행해 주세요. 계속되면 공공데이터포털(data.go.kr)의 공지에서 점검 중인지 확인해 주세요.';

const fault = (message, fix) => Object.assign(new Error(message), { fix });

async function getPage(http, name, key, page) {
  const url = `${BASE}/${name}?${new URLSearchParams({ page, perPage: PAGE_SIZE, returnType: 'JSON' })}`;
  let body;
  try {
    body = await http.getJson(url, { headers: { Authorization: `Infuser ${key}` }, timeoutMs: 60_000 });
  } catch (error) {
    error.fix ??= [401, 403].includes(error.status) ? KEY_FIX : LATER_FIX;
    throw error;
  }
  if (!Array.isArray(body?.data)) {
    const detail = [body?.msg, body?.returnAuthMsg].filter((text) => typeof text === 'string').join(' ').slice(0, 80);
    throw fault(`공공데이터포털이 자료 대신 안내만 보냈습니다${detail ? `(${detail})` : ''}.`, LATER_FIX);
  }
  return body;
}

// 한 주소의 전체를 받는다. 한 쪽이라도 빠지면 실패로 다룬다.
// 빠진 채로 쓰면 어제 있던 지원금이 사라진 것처럼 보이고, 다음 날 새 지원금으로 다시 알리게 된다.
export async function fetchAll(name, { key, http = coreHttp }) {
  const first = await getPage(http, name, key, 1);
  const total = Number(first.matchCount ?? first.totalCount);
  if (!Number.isFinite(total) || total <= 0) throw fault('공공데이터포털이 보낸 지원금이 0건입니다.', LATER_FIX);
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages > MAX_PAGES) throw fault(`지원금이 ${total.toLocaleString('ko-KR')}건이라 한 번에 받기에 너무 많습니다.`, '프로그램을 새 버전으로 바꿔 주세요.');
  const rows = [first.data];
  let next = 2;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next <= pages) {
      const page = next;
      next += 1;
      rows[page - 1] = (await getPage(http, name, key, page)).data;
    }
  }));
  const byId = new Map(rows.flat().filter((row) => typeof row?.서비스ID === 'string' && row.서비스ID).map((row) => [row.서비스ID, row]));
  // 받는 사이에 자료가 조금 바뀔 수 있어 몇 건의 차이는 넘어간다.
  if (byId.size < total * 0.98) throw fault(`지원금 ${total.toLocaleString('ko-KR')}건 가운데 ${byId.size.toLocaleString('ko-KR')}건만 받았습니다.`, LATER_FIX);
  return [...byId.values()];
}

export async function fetchGov24({ key, http }) {
  const services = await fetchAll('serviceList', { key, http });
  // 조건표가 없으면 나이와 직업을 가리지 못해 천 건 넘게 "확인 필요"가 된다. 그래서 둘 다 있어야 쓴다.
  const conditions = await fetchAll('supportConditions', { key, http });
  return { services, conditions: new Map(conditions.map((row) => [row.서비스ID, row])) };
}

// 신청할 때 필요한 것(문의처, 서류)이 든 자료. 없어도 지원금은 고를 수 있어 따로 받는다.
export async function fetchDetails({ key, http }) {
  return new Map((await fetchAll('serviceDetail', { key, http })).map((row) => [row.서비스ID, row]));
}

const kindsOf = (text) => String(text ?? '').split('||').map((kind) => kind.trim()).filter(Boolean);

const hashOf = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

// 20261117174638 → 2026-11-17
const dateOf = (stamp) => {
  const found = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(String(stamp ?? ''));
  return found ? `${found[1]}-${found[2]}-${found[3]}` : null;
};

export const safeLink = (text, fallback = 'https://plus.gov.kr/') => {
  const value = String(text ?? '').trim();
  const url = /^https?:\/\//i.test(value) ? value : /^www\./i.test(value) ? `https://${value}` : '';
  return URL.canParse(url) ? url : fallback;
};

// 켜진 조건만 남긴다. 조건표 한 줄의 60여 칸 가운데 대부분은 비어 있다.
function compactConditions(conditions) {
  if (!conditions) return null;
  return Object.fromEntries(Object.entries(conditions).filter(([code, value]) => /^JA\d{4}$/.test(code) && value !== null && value !== undefined && value !== ''));
}

export function toBenefit(service, conditions, scope, today) {
  const deadline = parseDeadline(service.신청기한, { type: service.신청기한유형, today: today.date, writtenAt: dateOf(service.수정일시) });
  const kinds = kindsOf(service.지원유형);
  const text = (value) => String(value ?? '').replace(/\r\n?/g, '\n').trim();
  const compact = compactConditions(conditions);
  const tier = tierOf({ title: service.서비스명, kinds, target: text(service.지원대상) });
  return {
    id: `gov24:${service.서비스ID}`,
    source: 'gov24',
    title: text(service.서비스명),
    agency: text(service.소관기관명),
    agencyType: text(service.소관기관유형),
    scope,
    summary: text(service.서비스목적요약),
    target: text(service.지원대상),
    criteria: text(service.선정기준),
    content: text(service.지원내용),
    howto: kindsOf(service.신청방법).join(', '),
    kinds,
    field: text(service.서비스분야),
    deadline,
    daysLeft: daysLeft(deadline, today.date),
    tier,
    isMoney: tier === 'money',
    link: safeLink(service.상세조회URL),
    registeredAt: dateOf(service.등록일시),
    // 판정에 쓰는 글이 바뀌었는지 본다. 신청기한은 날마다 새로 읽으므로 넣지 않는다.
    hash: hashOf(service.서비스명, service.지원대상, service.선정기준, service.지원내용, compact),
    conditions: compact,
  };
}
