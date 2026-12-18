// 알림 검사가 함께 쓰는 지어낸 자료와, 메신저 세 곳을 흉내 내는 로컬 서버. 바깥으로는 아무것도 보내지 않는다.
import { createServer } from 'node:http';
import { readSettings } from '../../src/core/env.js';
import { addDays, now } from '../../src/core/time.js';

// 실제로 없는 주소와 키다. 글자 모양만 맞췄다.
export const SECRETS = {
  DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1234567890/sample-Discord_webhook-part',
  SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T00000000/B00000000/sampleSlackWebhookPart',
  KAKAO_REST_API_KEY: '0123456789abcdef0123456789abcdef',
  KAKAO_CLIENT_SECRET: 'sampleKakaoClientSecretValue',
};
export const settingsWith = (values = {}) => readSettings(values);
export const allChannels = () => settingsWith(SECRETS);

export const day = (date, time = '07:10') => now(`${date}T${time}:00+09:00`);

export function memoryStores(initial = {}) {
  const files = new Map(Object.entries(initial));
  const openStore = (name, fallback = {}) => ({
    get: () => structuredClone(files.get(name) ?? fallback),
    set: (value) => files.set(name, structuredClone(value)),
  });
  return { openStore, files };
}

export const TOKEN = {
  accessToken: 'sample-access-token-1', accessExpiresAt: '2099-01-01T00:00:00.000Z',
  refreshToken: 'sample-refresh-token-1', refreshExpiresAt: '2099-01-01T00:00:00.000Z', savedAt: '2026-01-01T00:00:00.000Z',
};

export function benefit(n, over = {}) {
  const { date = null, ...rest } = over;
  return {
    id: `gov24:${String(n).padStart(6, '0')}`, source: 'gov24', title: `가상 지원사업 ${n}`, agency: '가상시청',
    verdict: 'match', pending: false, reason: '나이와 사는 곳이 맞습니다.', by: 'rule', unknown: [],
    kinds: ['현금'], isMoney: true, link: `https://www.gov.kr/portal/rcvfvrSvc/dtlEx/${n}`,
    deadline: date ? { status: 'dated', date, text: date } : { status: 'always', date: null, text: '상시신청' },
    daysLeft: null, ...rest,
  };
}
export const benefitsOf = (items, over = {}) => ({ status: 'ok', items, excluded: [], questions: [], ...over });

const anthropic = { key: 'anthropic', name: 'Anthropic', tier: 'main' };
const openai = { key: 'openai', name: 'OpenAI', tier: 'main' };
export function modelsOf(date, over = {}) {
  return {
    status: 'ok',
    newest: { id: 'a/1', name: 'Alpha 2.1', company: anthropic, releasedAt: addDays(date, -4), link: 'https://openrouter.ai/a/1' },
    newModels: [], prices: [], news: [
      { title: 'Introducing Beta 4', titleKo: 'Beta 4를 모든 사용자에게 공개', short: 'Beta 4 공개', company: openai, date, url: 'https://openai.com/index/beta-4' },
      { title: 'Alpha adds file search', titleKo: 'Alpha 앱에 파일 찾기 기능 추가', short: 'Alpha 파일 찾기', company: anthropic, date: addDays(date, -1), url: 'https://www.anthropic.com/news/alpha-files' },
    ],
    upcoming: { status: 'ok', items: [{ name: 'Gamma 5', company: { name: 'Google' }, when: '내년 초', change: '긴 영상을 이해하는 힘이 커집니다', url: 'https://blog.google/gamma-5', kind: 'official' }] },
    digest: { lines: [`OpenAI가 Beta 4를 모든 사용자에게 공개했습니다.`, 'Anthropic은 Alpha 앱에 파일을 찾는 기능을 더했습니다.', '가격이 바뀐 모델은 없습니다.'], by: 'ai' },
    ...over,
  };
}

// fetch가 열지 않는 포트(옛 서비스의 번호). 남는 번호를 받다 보면 가끔 걸린다.
export const BLOCKED_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

// 디스코드, 슬랙, 카카오를 흉내 낸다. answer(channel, body, n)가 값을 돌려주면 그대로 답하고, 'drop'이면 받고 나서 끊는다.
export async function fakeMessengers(answer = () => undefined) {
  const got = [];
  let refreshes = 0;
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url, 'http://local');
    const host = request.headers['x-original-host'];
    const channel = host === 'kauth.kakao.com' ? 'token' : host === 'kapi.kakao.com' ? 'kakao' : host === 'hooks.slack.com' ? 'slack' : 'discord';
    // 카카오톡 단추에 걸 채널 주소를 웹후크 주소로 묻는 요청. 보낸 글이 아니므로 세지 않는다.
    if (request.method === 'GET' && channel === 'discord') {
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify({ guild_id: '111111111111', channel_id: '222222222222' }));
    }
    const body = channel === 'token' ? Object.fromEntries(new URLSearchParams(raw))
      : channel === 'kakao' ? JSON.parse(new URLSearchParams(raw).get('template_object')) : JSON.parse(raw);
    const entry = { channel, body, url, headers: request.headers, ok: false };
    got.push(entry);
    const custom = answer(channel, body, got.filter((item) => item.channel === channel).length);
    response.setHeader('Connection', 'close');
    if (custom === 'drop') return request.socket.destroy();
    if (custom === 'silent') return undefined;
    if (custom) {
      response.writeHead(custom.status, custom.headers ?? { 'Content-Type': 'application/json' });
      return response.end(typeof custom.body === 'string' ? custom.body : JSON.stringify(custom.body ?? {}));
    }
    entry.ok = true;
    if (channel === 'slack') return response.end('ok');
    response.setHeader('Content-Type', 'application/json');
    if (channel === 'token') {
      refreshes += 1;
      return response.end(JSON.stringify({ access_token: `sample-access-token-r${refreshes}`, token_type: 'bearer', expires_in: 21_599 }));
    }
    return response.end(JSON.stringify(channel === 'kakao' ? { result_code: 0 } : { id: '1' }));
  });
  const listen = () => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await listen();
  while (BLOCKED_PORTS.has(server.address().port)) {
    await new Promise((resolve) => server.close(resolve));
    await listen();
  }
  const base = `http://127.0.0.1:${server.address().port}`;
  // 프로그램이 부르는 진짜 주소를 로컬 서버로 돌린다.
  const route = (address, options) => {
    const url = new URL(address);
    return fetch(base + url.pathname + url.search, { ...options, headers: { ...options.headers, 'x-original-host': url.host } });
  };
  return { got, fetch: route, of: (channel) => got.filter((item) => item.channel === channel), close: () => { server.closeAllConnections(); server.close(); } };
}

// 짝이 없는 대리 글자(이모지를 반으로 자른 흔적)가 있는지 본다.
export const hasBrokenEmoji = (text) => !text.isWellFormed() || /^‍|‍…/.test(text);
