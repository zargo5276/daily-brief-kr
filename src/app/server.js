// 관리 화면의 서버와 문지기. 이 컴퓨터(127.0.0.1)에서만 열린다.
//
// 이 컴퓨터에만 열려 있어도, 브라우저로 보고 있는 다른 웹 페이지가 몰래 요청을 보낼 수 있다. 그래서 요청마다 네 가지를 본다.
//   1. Host: 다른 이름이 127.0.0.1을 가리키게 바꿔 들어오는 것(DNS rebinding)을 막는다.
//   2. Origin과 Sec-Fetch-Site: 이 화면이 아닌 페이지가 보낸 요청을 막는다.
//   3. 토큰: 실행할 때마다 새로 만든다. 쿠키가 아니라 머리말로 받으므로 브라우저가 저절로 붙여 보내는 일이 없다.
//   4. 방법: 무엇이든 바꾸는 요청은 POST와 JSON만 받는다.
// 주소에서 읽은 글자로 파일을 찾지 않는다. 내보내는 파일은 아래 목록에 있는 것이 전부다.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { redact, safeReason } from '../core/redact.js';

export const HOST = '127.0.0.1';
export const MAX_BODY = 64 * 1024;
const MAX_URL = 2048;
// 앞의 번호가 쓰이고 있으면 다음 번호를, 모두 쓰이면 남는 번호를 쓴다.
const PORTS = [28480, 28481, 18480, 23880, 0];

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:", "connect-src 'self'",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "require-trusted-types-for 'script'", "trusted-types 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
};

const REOPEN = '프로그램 폴더의 start 안에 있는 2-setup을 두 번 누르면 새 창이 열립니다.';

// 이미 켜져 있는 프로그램에 창을 하나 더 열어 달라고 하는 길.
const WINDOW_PATH = '/api/window';
const WINDOW_GAP_MS = 3_000;
// Windows에서는 같은 폴더를 대문자로도 소문자로도 적는다.
const sameFolder = (home) => (process.platform === 'win32' ? resolve(home).toLowerCase() : resolve(home));
const homeMark = (home) => createHash('sha256').update(`daily-brief-kr\n${sameFolder(home)}`).digest('hex');

// 같은 폴더의 프로그램이 켜져 있으면 그쪽이 새 창을 열게 하고 true를 준다. 여기로 돌아오는 비밀 값은 없다.
export async function askRunning({ home, ports = PORTS.filter(Boolean), fetch = globalThis.fetch }) {
  const tries = ports.map(async (number) => {
    const address = `http://${HOST}:${number}`;
    const response = await fetch(`${address}${WINDOW_PATH}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(1_500), headers: { Origin: address, 'Content-Type': 'application/json' }, body: JSON.stringify({ home: homeMark(home) }),
    });
    // 방금 연 것도 이미 켜져 있다는 뜻이다.
    return response.status === 200 || response.status === 429;
  });
  return (await Promise.all(tries.map((one) => one.catch(() => false)))).includes(true);
}

// 화면에 그대로 보여 줄 수 있는 오류. status는 HTTP 번호다. ask는 저장하기 전에 사람이 골라야 할 때 싣는다.
export class AppError extends Error {
  constructor(message, { status = 400, fix = '', fields, ask } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.fix = fix;
    this.fields = fields;
    this.ask = ask;
  }
}

// 길이가 달라도 같은 시간이 걸리게 지문끼리 견준다.
function same(a, b) {
  const digest = (value) => createHash('sha256').update(String(value ?? '')).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// 답에 든 모든 글자를 한 번 더 거른다. 어느 부분이 실수로 비밀 값을 담아도 여기서 가려진다.
export function redactDeep(value) {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactDeep(item)]));
  return value;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const tooBig = () => new AppError('보낸 내용이 너무 큽니다.', { status: 413 });
    if (Number(request.headers['content-length']) > MAX_BODY) {
      reject(tooBig());
      return;
    }
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        request.pause();
        reject(tooBig());
      } else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

async function readJson(request) {
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw new AppError('JSON으로 보내야 합니다.', { status: 415 });
  let value;
  try {
    value = JSON.parse(await readBody(request));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('보낸 내용을 읽지 못했습니다.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('보낸 내용의 모양이 다릅니다.');
  return value;
}

// routes: Map('GET /api/state' → async (body) => 값).  files: Map('/app.js' → {type, body}).
// onEnter는 새 창이 연결될 때마다 부른다. 다음에 쓸 주소를 준다.
// onWindow는 같은 폴더의 프로그램을 한 번 더 켰을 때 부른다. 여는 일은 이미 켜져 있는 이쪽이 하므로, 토큰도 번호도 밖으로 나가지 않는다.
export function createAppServer({ routes, files, home = '', onEnter = () => {}, onWindow = null }) {
  const token = randomBytes(32).toString('base64url');
  // 처음 여는 주소에는 토큰 대신 한 번만 쓰는 번호를 붙인다. 브라우저 기록에 남아도 다시 쓸 수 없다.
  let entry = randomBytes(24).toString('base64url');
  let port = 0;
  let lastWindow = -Infinity;
  const address = () => `http://${HOST}:${port}`;

  function send(response, status, body, type = 'application/json; charset=utf-8') {
    if (response.headersSent || response.destroyed) return;
    response.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...(status >= 400 ? { Connection: 'close' } : {}) });
    response.end(body);
  }
  const sendJson = (response, status, value) => send(response, status, JSON.stringify(value));
  // 글자마다 거르면 지원금 수천 건에 몇 초가 걸린다. 통째로 한 번 보고, 걸리는 것이 있을 때만 하나씩 거른다.
  const sendClean = (response, status, value) => {
    const text = JSON.stringify(value);
    send(response, status, redact(text) === text ? text : JSON.stringify(redactDeep(value)));
  };

  function checkSender(request) {
    const { host, origin, 'sec-fetch-site': site } = request.headers;
    if (host !== `${HOST}:${port}`) throw new AppError('이 주소로는 열 수 없습니다.', { status: 403, fix: REOPEN });
    if (origin !== undefined && origin !== address()) throw new AppError('다른 페이지에서 보낸 요청이라 받지 않았습니다.', { status: 403 });
    const isApi = request.url.startsWith('/api/');
    if (isApi && site !== undefined && site !== 'same-origin') throw new AppError('다른 페이지에서 보낸 요청이라 받지 않았습니다.', { status: 403 });
    if (request.method === 'POST' && origin === undefined) throw new AppError('어디에서 보냈는지 알 수 없는 요청이라 받지 않았습니다.', { status: 403 });
  }

  async function handle(request, response) {
    if (!request.url.startsWith('/') || request.url.length > MAX_URL) throw new AppError('주소가 잘못됐습니다.');
    checkSender(request);
    if (!['GET', 'POST'].includes(request.method)) throw new AppError('쓸 수 없는 방법입니다.', { status: 405 });

    const path = request.url.split('?', 1)[0];
    const file = request.method === 'GET' ? files.get(path) : undefined;
    if (file) {
      send(response, 200, file.body, file.type);
      return;
    }
    if (!path.startsWith('/api/')) throw new AppError('없는 주소입니다.', { status: 404 });

    if (`${request.method} ${path}` === 'POST /api/enter') {
      const { code } = await readJson(request);
      if (typeof code !== 'string' || !same(code, entry)) {
        throw new AppError('이미 쓴 주소이거나 지난번 실행의 주소입니다.', { status: 401, fix: REOPEN });
      }
      entry = randomBytes(24).toString('base64url');
      sendJson(response, 200, { token });
      onEnter(`${address()}/#${entry}`);
      return;
    }
    // 토큰이 없어도 되는 또 하나. 받는 것은 폴더의 지문뿐이고, 답에는 아무것도 싣지 않는다. 다른 웹 페이지는 위의 Origin 확인에서 막힌다.
    if (onWindow && `${request.method} ${path}` === `POST ${WINDOW_PATH}`) {
      const { home: asked } = await readJson(request);
      if (typeof asked !== 'string' || !same(asked, homeMark(home))) throw new AppError('다른 폴더의 프로그램입니다.', { status: 409 });
      if (Date.now() - lastWindow < WINDOW_GAP_MS) throw new AppError('방금 열었습니다.', { status: 429 });
      lastWindow = Date.now();
      onWindow(`${address()}/#${entry}`);
      sendJson(response, 200, { ok: true });
      return;
    }
    if (!same(request.headers['x-brief-token'], token)) {
      throw new AppError('이 창은 프로그램과 연결되어 있지 않습니다.', { status: 401, fix: REOPEN });
    }
    const route = routes.get(`${request.method} ${path}`);
    if (!route) throw new AppError('없는 주소입니다.', { status: 404 });
    const body = request.method === 'POST' ? await readJson(request) : {};
    sendClean(response, 200, (await route(body)) ?? { ok: true });
  }

  const server = createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 20_000, headersTimeout: 10_000, keepAliveTimeout: 5_000 }, (request, response) => {
    handle(request, response).catch((error) => {
      const known = error instanceof AppError;
      sendClean(response, known ? error.status : 500, {
        error: known ? error.message : `처리하다 멈췄습니다. ${safeReason(error)}`,
        fix: known ? error.fix : error?.fix ? safeReason(error.fix) : '다시 해 보고, 계속되면 프로그램 폴더의 start/more 안에 있는 check를 두 번 눌러 점검해 주세요.',
        ...(known && error.fields ? { fields: error.fields } : {}),
        ...(known && error.ask ? { ask: error.ask } : {}),
      });
    });
  });
  server.on('clientError', (error, socket) => socket.destroy());

  const listen = (wanted) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: wanted, host: HOST, exclusive: true }, () => {
      server.off('error', reject);
      port = server.address().port;
      resolve();
    });
  });

  return {
    address,
    entryUrl: () => `${address()}/#${entry}`,
    async start(wanted) {
      const list = wanted === undefined ? PORTS : [wanted, ...PORTS];
      for (const [index, number] of list.entries()) {
        try {
          await listen(number);
          return port;
        } catch (error) {
          // 쓰이고 있거나(EADDRINUSE) Windows가 막아 둔 번호(EACCES)면 다음 번호로 간다.
          if (!['EADDRINUSE', 'EACCES'].includes(error.code) || index === list.length - 1) throw error;
        }
      }
      return port;
    },
    stop: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeIdleConnections();
      setTimeout(() => server.closeAllConnections(), 500).unref();
    }),
  };
}
