// 카카오톡 "나에게 보내기"를 쓰기 위한 로그인. 브라우저에서 동의하면 토큰을 data 폴더에 저장한다.
//
//   node src/cli.js kakao-login          로그인한다
//   node src/cli.js kakao-login --test   로그인한 계정으로 확인 글 한 통을 보낸다
//
// 끝 코드: 0 성공, 1 실패(거절, 시간 초과, 포트 막힘 등), 2 설정 부족
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { DEFAULT_KAKAO_REDIRECT, loadEnv, readSettings } from '../src/core/env.js';
import { log as defaultLog } from '../src/core/log.js';
import { openStore as openFileStore } from '../src/core/store.js';
import { sendTest } from '../src/notify/index.js';
import { TOKEN_STORE, explainToken, tokenRequest, toToken } from '../src/notify/kakao.js';

const AUTHORIZE_URL = 'https://kauth.kakao.com/oauth/authorize';
const CONSOLE_URL = 'https://developers.kakao.com/console/app';
const TIMEOUT_MS = 5 * 60_000;
// 포트가 막혔을 때 권할 번호. Windows가 예약하는 범위는 컴퓨터마다 달라서, 실제로 열어 본 뒤 되는 것을 권한다.
const OTHER_PORTS = [28475, 18474, 23847, 8474];

class LoginError extends Error {
  constructor(message, fix = '', code = 1) {
    super(message);
    this.fix = fix;
    this.code = code;
  }
}

function readRedirect(settings) {
  const address = settings.KAKAO_REDIRECT_URI || DEFAULT_KAKAO_REDIRECT;
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new LoginError('KAKAO_REDIRECT_URI가 주소의 모양이 아닙니다.', `.env에서 지우면 ${DEFAULT_KAKAO_REDIRECT}을 씁니다.`, 2);
  }
  // 로그인 결과를 이 컴퓨터가 직접 받아야 하므로 바깥 주소는 쓸 수 없다.
  const hosts = { localhost: '127.0.0.1', '127.0.0.1': '127.0.0.1', '[::1]': '::1' };
  if (url.protocol !== 'http:' || !hosts[url.hostname] || url.search || url.hash) {
    throw new LoginError('KAKAO_REDIRECT_URI는 이 컴퓨터를 가리켜야 합니다.', `${DEFAULT_KAKAO_REDIRECT}처럼 http://localhost:포트/경로 모양으로 적어 주세요.`, 2);
  }
  return { address, host: hosts[url.hostname], hostname: url.hostname, port: Number(url.port || 80), path: url.pathname };
}

const listen = (server, port, host) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen({ port, host, exclusive: true }, () => {
    server.off('error', reject);
    resolve();
  });
});

async function findOpenPort(host, taken) {
  for (const port of OTHER_PORTS) {
    if (port === taken) continue;
    const probe = createServer();
    try {
      await listen(probe, port, host);
      await new Promise((resolve) => probe.close(resolve));
      return port;
    } catch {
      // 이 번호도 막혔다. 다음 번호를 본다.
    }
  }
  return OTHER_PORTS[0];
}

export async function explainPort(error, redirect, platform = process.platform) {
  const { port, host } = redirect;
  if (!['EACCES', 'EADDRINUSE'].includes(error.code)) {
    return new LoginError(`로그인 결과를 받을 ${port}번 포트를 열지 못했습니다(${error.code ?? '이유 모름'}).`, '잠시 뒤 다시 해 주세요.');
  }
  const other = await findOpenPort(host, port);
  const next = `http://${redirect.hostname}:${other}${redirect.path}`;
  const move = [
    '다른 번호로 바꾸는 방법',
    `  1. .env에 KAKAO_REDIRECT_URI=${next} 를 적습니다.`,
    `  2. 카카오 앱(${CONSOLE_URL})의 카카오 로그인 > Redirect URI에 같은 주소를 더합니다.`,
    '  3. 이 로그인을 다시 실행합니다.',
  ].join('\n');
  if (error.code === 'EADDRINUSE') {
    const find = platform === 'win32' ? `netstat -ano | findstr :${port}` : `lsof -i :${port}`;
    return new LoginError(`다른 프로그램이 ${port}번 포트를 쓰고 있습니다.`,
      `열어 둔 로그인 창이 또 있으면 닫고 다시 해 주세요. 무엇이 쓰는지는 터미널에서 ${find} 로 볼 수 있습니다.\n${move}`);
  }
  const why = platform === 'win32'
    ? `Windows가 이 번호를 예약해 두면 아무 프로그램도 쓰지 않아도 열리지 않습니다. 예약된 범위는 터미널에서 netsh interface ipv4 show excludedportrange protocol=tcp 로 볼 수 있습니다.`
    : '1024보다 작은 번호는 관리자만 열 수 있습니다.';
  return new LoginError(`컴퓨터가 ${port}번 포트를 여는 것을 막았습니다.`, `${why}\n${move}`);
}

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // 열지 못해도 주소를 화면에 적어 두었다.
  child.unref();
}

const page = (title, text) => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<body style="font:16px/1.6 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body></html>`;

function reply(response, status, title, text) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' });
  response.end(page(title, text));
}

const same = (a, b) => {
  const [left, right] = [Buffer.from(String(a ?? '')), Buffer.from(String(b ?? ''))];
  return left.length === right.length && timingSafeEqual(left, right);
};

// 잠깐 서버를 열고 카카오가 돌려주는 코드를 기다린다. finish는 코드를 토큰으로 바꾸는 일이고, 그 결과를 브라우저에 보여 준다.
async function waitForLogin({ settings, redirect, timeoutMs, openUrl, log, finish }) {
  const state = randomBytes(24).toString('base64url');
  const startPath = redirect.path === '/start' ? '/login' : '/start';
  const authorize = new URL(AUTHORIZE_URL);
  authorize.search = new URLSearchParams({
    response_type: 'code', client_id: settings.KAKAO_REST_API_KEY, redirect_uri: redirect.address, scope: 'talk_message', state,
  });

  let settle;
  const outcome = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  outcome.catch(() => {}); // 기다리기 전에 실패해도 처리하지 않은 오류가 되지 않게 한다.
  let used = false;

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (request.method !== 'GET') return reply(response, 405, '열 수 없는 주소입니다', '');
    if (url.pathname === startPath) {
      // 앱 키가 든 카카오 주소를 터미널에 적지 않으려고 이 컴퓨터의 짧은 주소를 거친다.
      response.writeHead(302, { Location: authorize.href, 'Cache-Control': 'no-store', Connection: 'close' });
      return response.end();
    }
    if (url.pathname !== redirect.path) return reply(response, 404, '없는 주소입니다', '');
    // state가 다르면 이 프로그램이 시작한 로그인이 아니다. 남이 만든 링크로 다른 계정이 이어지는 것을 막는다.
    if (!same(url.searchParams.get('state'), state)) {
      log.warn('시작한 로그인과 맞지 않는 요청이 와서 무시했습니다. 방금 열린 창에서 로그인해 주세요.');
      return reply(response, 400, '이 로그인은 쓸 수 없습니다', '오래된 창이거나 다른 곳에서 온 요청입니다. 터미널에 적힌 주소를 다시 열어 주세요.');
    }
    if (used) return reply(response, 409, '이미 처리한 로그인입니다', '터미널에서 결과를 확인해 주세요.');
    used = true;
    try {
      const refused = url.searchParams.get('error');
      if (refused) {
        throw refused === 'access_denied'
          ? new LoginError('카카오 동의를 취소했습니다.', '다시 실행해 "동의하고 계속하기"를 눌러 주세요.')
          : new LoginError(`카카오가 로그인을 거절했습니다(${refused.replace(/[^\w-]/g, '').slice(0, 40)}).`, `카카오 앱 설정(${CONSOLE_URL})에서 카카오 로그인과 동의항목을 확인해 주세요.`);
      }
      const code = url.searchParams.get('code');
      if (!code) throw new LoginError('카카오가 확인 코드를 주지 않았습니다.', '처음부터 다시 로그인해 주세요.');
      const result = await finish(code);
      reply(response, 200, '카카오톡 연결을 마쳤습니다', '이 창을 닫아도 됩니다.');
      settle.resolve(result);
    } catch (error) {
      reply(response, 400, '카카오톡을 연결하지 못했습니다', '이유와 고치는 방법을 터미널에 적었습니다. 이 창은 닫아도 됩니다.');
      settle.reject(error);
    }
  });

  try {
    await listen(server, redirect.port, redirect.host);
  } catch (error) {
    throw await explainPort(error, redirect);
  }

  const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
  const timer = setTimeout(() => settle.reject(new LoginError(`${minutes}분 동안 로그인을 기다렸지만 끝나지 않았습니다.`, '다시 실행하고 브라우저에서 동의까지 마쳐 주세요. 카카오 화면에 KOE로 시작하는 오류가 보였다면 카카오 앱의 Redirect URI와 동의항목을 확인해 주세요.')), timeoutMs);
  const startUrl = `http://${redirect.hostname}:${redirect.port}${startPath}`;
  log.info(`브라우저에서 카카오 로그인을 엽니다. 열리지 않으면 이 주소를 직접 열어 주세요: ${startUrl}`);
  log.info(`${minutes}분 동안 기다립니다. 그만두려면 Ctrl+C를 누르세요.`);
  try {
    openUrl(startUrl);
    return await outcome;
  } finally {
    clearTimeout(timer);
    server.close();
    setTimeout(() => server.closeAllConnections(), 300).unref();
  }
}

async function login({ settings, openStore, fetch, openUrl, timeoutMs, log, at, vault }) {
  if (!settings.KAKAO_REST_API_KEY) {
    throw new LoginError('KAKAO_REST_API_KEY가 비어 있습니다.', `카카오 개발자 사이트(${CONSOLE_URL})에서 앱을 만들고 REST API 키를 .env에 넣어 주세요.`, 2);
  }
  const redirect = readRedirect(settings);
  await waitForLogin({
    settings, redirect, timeoutMs, openUrl, log,
    async finish(code) {
      let answer;
      try {
        answer = await tokenRequest(settings, { grant_type: 'authorization_code', redirect_uri: redirect.address, code }, { fetch });
      } catch (error) {
        const { reason, fix } = explainToken(error);
        throw new LoginError(reason, fix.startsWith('다음 실행') ? '처음부터 다시 로그인해 주세요.' : fix);
      }
      if (!answer?.access_token || !answer.refresh_token) throw new LoginError('카카오가 토큰을 주지 않았습니다.', '처음부터 다시 로그인해 주세요.');
      if (typeof answer.scope === 'string' && !answer.scope.split(/[\s,]+/).includes('talk_message')) {
        throw new LoginError('카카오톡 메시지 전송에 동의하지 않았습니다.', '카카오 앱의 동의항목에서 "카카오톡 메시지 전송"을 켜고, 다시 로그인할 때 그 항목을 골라 주세요.');
      }
      openStore(TOKEN_STORE, null).set(toToken(answer, null, at()));
    },
  });
  log.ok('카카오톡을 연결했습니다. 토큰은 data 폴더에 저장했고, 소식을 보낼 때마다 새로 받아 이어 갑니다.');
  await sendToGitHub({ settings, openStore, log, vault });
  log.info('확인 글을 받아 보려면 node src/cli.js kakao-login --test 를 실행해 주세요.');
}

// GitHub에서 매일 돌리고 있으면(보관함 암호가 있으면) 새 로그인을 GitHub에도 올린다.
// GitHub의 실행이 날마다 토큰을 새로 받아 두므로, 먼저 GitHub의 기록을 받은 뒤 새 로그인만 그 위에 얹어 올린다.
export async function sendToGitHub({ settings, openStore, log, vault }) {
  if (!settings.STATE_KEY) return;
  const store = openStore(TOKEN_STORE, null);
  const fresh = store.get();
  const later = 'GitHub에도 올리려면 node src/cli.js vault pull --theirs 를 한 뒤 kakao-login을 다시 하거나, 바로 node src/cli.js vault push --mine 을 실행해 주세요.';
  log.info('GitHub에서 매일 돌리고 있어, 새 로그인을 GitHub에도 올립니다.');
  if ((await vault(['pull', '--theirs'], { log })) !== 0) {
    store.set(fresh);
    log.warn(`GitHub의 기록을 받지 못해 올리지 않았습니다. ${later}`);
    return;
  }
  store.set(fresh);
  if ((await vault(['push'], { log })) !== 0) log.warn(`GitHub에 올리지 못했습니다. ${later}`);
}

async function test({ settings, openStore, fetch, log }) {
  const result = await sendTest({ settings, openStore, fetch, channel: 'kakao' });
  if (!result.ok) throw new LoginError(result.reason, result.fix, settings.KAKAO_REST_API_KEY ? 1 : 2);
  log.ok('카카오톡의 "나와의 채팅"으로 확인 글을 보냈습니다. 휴대폰 알림은 울리지 않을 수 있으니 채팅방을 열어 보세요.');
}

export async function main(args = [], options = {}) {
  const context = {
    settings: options.settings ?? readSettings(),
    openStore: options.openStore ?? openFileStore,
    fetch: options.fetch,
    openUrl: options.openUrl ?? openBrowser,
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    log: options.log ?? defaultLog,
    at: options.at ?? Date.now,
    vault: options.vault ?? ((args, deps) => import('./vault.js').then(({ main: run }) => run(args, deps))),
  };
  try {
    await (args.includes('--test') ? test(context) : login(context));
    return 0;
  } catch (error) {
    context.log.error(error instanceof LoginError ? error.message : `카카오 로그인 중에 멈췄습니다: ${error.message}`);
    if (error.fix) context.log.info(error.fix);
    return error.code === 2 ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  process.exitCode = await main(process.argv.slice(2));
}
