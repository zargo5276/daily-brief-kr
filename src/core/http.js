// 인터넷에서 받고 보내는 유일한 곳.
// 오류 글은 알림과 페이지에 실리므로, 주소의 물음표 뒤와 비밀 값을 여기서 먼저 지운다.
import { redact, safeReason } from './redact.js';

export const USER_AGENT = 'daily-brief-kr/0.1 (Node.js)';
const DEFAULT_TIMEOUT = 20_000;
const MAX_WAIT = 60_000;
const BACKOFF = [1_000, 3_000];

export class HttpError extends Error {
  constructor(message, { status = 0, body = null, retryAfterMs = null, code = '' } = {}) {
    super(safeReason(message));
    this.name = 'HttpError';
    this.status = status; // 0이면 답을 받지 못한 것이다.
    this.body = body;
    this.retryAfterMs = retryAfterMs;
    this.code = code;
  }
}

const NETWORK_REASONS = {
  ENOTFOUND: '주소를 찾지 못했습니다. 인터넷 연결을 확인해 주세요.',
  EAI_AGAIN: '주소를 찾지 못했습니다. 인터넷 연결을 확인해 주세요.',
  ECONNREFUSED: '서버가 연결을 받지 않습니다.',
  ECONNRESET: '연결이 중간에 끊겼습니다.',
  UND_ERR_SOCKET: '연결이 중간에 끊겼습니다.',
  UND_ERR_CONNECT_TIMEOUT: '연결하는 데 너무 오래 걸립니다.',
  CERT_HAS_EXPIRED: '그 사이트의 보안 인증서가 만료됐습니다.',
};

const STATUS_REASONS = {
  400: '요청이 잘못됐다고 답했습니다',
  401: '키를 받아들이지 않았습니다',
  403: '접근을 막았습니다',
  404: '그 주소에 자료가 없습니다',
  429: '요청이 너무 많다고 답했습니다',
};

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    throw new HttpError('주소의 모양이 잘못됐습니다.', { code: 'BAD_URL' });
  }
}

function retryAfter(headers) {
  const value = headers.get('retry-after');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function explain(body, text) {
  const detail = body && typeof body === 'object'
    ? body.msg ?? body.message ?? body.error_description ?? body.error?.message ?? body.error ?? ''
    : /^\s*</.test(text) ? '' : text;
  const short = typeof detail === 'string' ? detail.replace(/\s+/g, ' ').trim().slice(0, 150) : '';
  return short ? `: ${short}` : '';
}

function decode(bytes, headers, encoding) {
  const declared = encoding ?? /charset=["']?([\w-]+)/i.exec(headers.get('content-type') ?? '')?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

// opts: method, headers, body, timeoutMs, retries, encoding, redirect, fetch와 sleep(검사용)
// 답이 2xx가 아니면 HttpError를 던진다.
export async function request(url, opts = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = DEFAULT_TIMEOUT, retries = 2, encoding, redirect = 'follow' } = opts;
  const doFetch = opts.fetch ?? globalThis.fetch;
  const sleep = opts.sleep ?? sleepFor;
  const host = hostOf(url);

  for (let attempt = 0; ; attempt += 1) {
    const last = attempt >= retries;
    let response;
    let bytes;
    try {
      response = await doFetch(url, {
        method, body, redirect,
        headers: { 'User-Agent': USER_AGENT, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
      const code = timedOut ? 'TIMEOUT' : error.cause?.code ?? error.code ?? '';
      // 보내기는 상대가 이미 받았을 수 있어 다시 하지 않는다. 같은 알림이 두 번 가는 것을 막는다.
      if (!last && method === 'GET' && !timedOut) {
        await sleep(BACKOFF[attempt] ?? BACKOFF.at(-1));
        continue;
      }
      const reason = timedOut
        ? `${Math.round(timeoutMs / 1000)}초 안에 답이 없습니다.`
        : NETWORK_REASONS[code] ?? `연결하지 못했습니다${code ? ` (${code})` : ''}.`;
      throw new HttpError(`${host}: ${reason}`, { code });
    }

    if (response.ok) return { status: response.status, headers: response.headers, bytes, text: () => decode(bytes, response.headers, encoding) };

    const waitMs = retryAfter(response.headers);
    // 429는 받지 않았다는 답이라 보내기도 다시 해 볼 수 있다. 5xx는 이미 처리했을 수 있다.
    const canRetry = response.status === 429 || (response.status >= 500 && method === 'GET');
    if (canRetry && !last && (waitMs ?? 0) <= MAX_WAIT) {
      await sleep(waitMs ?? BACKOFF[attempt] ?? BACKOFF.at(-1));
      continue;
    }
    const text = redact(decode(bytes, response.headers, encoding));
    const parsed = parseJson(text);
    const reason = STATUS_REASONS[response.status] ?? (response.status >= 500 ? '서버에 문제가 있습니다' : '거절했습니다');
    throw new HttpError(`${host}: ${reason} (${response.status})${explain(parsed, text)}`, {
      status: response.status,
      body: parsed ?? text.slice(0, 2_000),
      retryAfterMs: waitMs,
    });
  }
}

export async function getText(url, opts = {}) {
  return (await request(url, opts)).text();
}

export async function getBytes(url, opts = {}) {
  return (await request(url, opts)).bytes;
}

export async function getJson(url, opts = {}) {
  const response = await request(url, { ...opts, headers: { Accept: 'application/json', ...opts.headers } });
  const value = parseJson(response.text());
  if (value === undefined) {
    throw new HttpError(`${hostOf(url)}: JSON이 아닌 답이 왔습니다.`, { status: response.status, code: 'NOT_JSON' });
  }
  return value;
}

async function send(url, body, contentType, opts) {
  const headers = { ...(contentType ? { 'Content-Type': contentType } : {}), ...opts.headers };
  const response = await request(url, { ...opts, method: opts.method ?? 'POST', body, headers });
  const text = response.text();
  // 슬랙은 JSON이 아니라 ok라는 글자를, 디스코드는 빈 답을 돌려주기도 한다.
  return text === '' ? null : parseJson(text) ?? text;
}

export function postJson(url, body, opts = {}) {
  return send(url, JSON.stringify(body), 'application/json; charset=utf-8', opts);
}

// 카카오처럼 폼으로 받는 곳에 쓴다. fields는 {이름: 값}.
export function postForm(url, fields, opts = {}) {
  return send(url, new URLSearchParams(fields).toString(), 'application/x-www-form-urlencoded;charset=utf-8', opts);
}

// 파일을 붙일 때 쓴다. Content-Type의 경계 글자는 fetch가 정한다.
export function postMultipart(url, formData, opts = {}) {
  return send(url, formData, null, opts);
}
