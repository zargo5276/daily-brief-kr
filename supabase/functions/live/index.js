// "지금 소식 받기"의 서버 함수. Supabase Edge Function으로 올린다(준비하는 법은 ../../README.md).
//
// 부르는 쪽은 둘이고, 둘 다 POST로 JSON을 보낸다.
//   로그인한 사람   {action: 'ask'}                  Authorization: Bearer <Supabase 로그인 토큰>
//   GitHub의 실행   {action: 'start', id}            X-Run-Token: <GitHub가 그 실행에 발급한 신분증>
//                  {action: 'finish', id, result}   result가 null이면 만들지 못한 것
//
// GitHub의 실행은 비밀번호를 갖고 있지 않다. GitHub가 서명한 신분증(OIDC 토큰)으로 "내 비공개 저장소의 live.yml"인지 확인한다.
// 그래서 관리자 키를 GitHub에 옮기지 않아도 되고, 두 곳에 같은 비밀 값을 넣어 둘 필요도 없다.
//
// 넣어야 하는 비밀 값(Edge Functions > Secrets)
//   LIVE_REPO           주인/저장소
//   LIVE_GITHUB_TOKEN   그 저장소 하나의 Actions 쓰기 권한만 있는 세분화된 토큰
//   LIVE_BRANCH         (선택) 기본 가지가 main이 아닐 때만
// SUPABASE_URL과 SUPABASE_SECRET_KEYS는 Supabase가 넣어 준다.
//
// 대시보드에 그대로 붙여 넣을 수 있게 파일 하나로 두고, 바깥 코드를 불러오지 않는다.

const WORKFLOW = 'live.yml';
const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';
const MAX_BODY = 64 * 1024;
const START_WITHIN_MS = 10 * 60_000; // 이보다 오래 기다린 요청은 시작하지 않는다. 화면에서는 이미 실패로 보인다.

// 쿠키를 쓰지 않고 로그인 토큰이 있어야만 답하므로, 다른 사이트의 페이지가 불러도 얻는 것이 없다.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Max-Age': '86400',
};

const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});

// ---- 값 확인하기. 바깥에서 온 것은 모두 여기를 지난다.

export const isId = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);

export function readConfig(env) {
  const url = (env('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  let secret = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try {
    const keys = JSON.parse(env('SUPABASE_SECRET_KEYS') ?? '{}');
    secret = keys.default ?? Object.values(keys)[0] ?? secret;
  } catch { /* 새 방식의 키가 없는 프로젝트는 예전 키를 쓴다 */ }
  const repo = (env('LIVE_REPO') ?? '').trim();
  const token = (env('LIVE_GITHUB_TOKEN') ?? '').trim();
  const branch = (env('LIVE_BRANCH') ?? '').trim() || 'main';
  const good = url && secret && token && /^[\w-]+\/[\w.-]+$/.test(repo) && !repo.includes('..') && /^[\w./-]+$/.test(branch);
  return good ? { url, secret, repo, token, branch } : null;
}

// 글 하나. 줄바꿈과 눈에 보이지 않는 글자를 걷어 내고 길이를 자른다.
const text = (value, max) => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max) : '');
const count = (value) => (Number.isInteger(value) && value >= 0 && value < 1e9 ? value : 0);
const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '');
const link = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 500 ? url.href : '';
  } catch {
    return '';
  }
};

// 정해 둔 칸만 새로 옮겨 담는다. 모르는 칸은 버려진다. 세 줄이 아니면 쓰지 않는다.
export function cleanResult(value) {
  if (!value || typeof value !== 'object') return null;
  const digest = Array.isArray(value.digest) ? value.digest.map((line) => text(line, 200)).filter(Boolean) : [];
  if (digest.length !== 3 || Number.isNaN(Date.parse(value.at))) return null;
  const list = (items) => (Array.isArray(items) ? items.slice(0, 3) : []);
  const price = (one) => (Number.isFinite(one) && one >= 0 ? one : null);
  return {
    version: 1,
    at: new Date(value.at).toISOString(),
    digest,
    by: value.by === 'ai' ? 'ai' : 'rule',
    counts: { total: count(value.counts?.total), day: count(value.counts?.day), week: count(value.counts?.week) },
    models: list(value.models).map((one) => ({ name: text(one?.name, 120), company: text(one?.company, 60), date: day(one?.date), output: price(one?.output) })).filter((one) => one.name),
    news: list(value.news).map((one) => ({ title: text(one?.title, 200), original: text(one?.original, 300), company: text(one?.company, 60), date: day(one?.date), url: link(one?.url) })).filter((one) => one.title),
    used: { seconds: count(value.used?.seconds), tokens: count(value.used?.tokens) },
  };
}

// ---- GitHub가 서명한 신분증 확인하기

const fromBase64Url = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));
const readPart = (part) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));

export function createKeyring(doFetch, nowMs = Date.now) {
  let keys = [];
  let at = -Infinity;
  // 모르는 번호의 열쇠가 나오면 다시 받되, 엉터리 토큰을 쏟아부어도 1분에 한 번을 넘기지 않는다.
  return async (kid) => {
    const known = () => keys.find((one) => one.kid === kid);
    const age = nowMs() - at;
    if ((known() && age < 3_600_000) || age < 60_000) return known() ?? null;
    const response = await doFetch(`${GITHUB_ISSUER}/.well-known/jwks`, { signal: AbortSignal.timeout(10_000) });
    if (response.ok) {
      keys = (await response.json()).keys ?? [];
      at = nowMs();
    }
    return known() ?? null;
  };
}

// 내 비공개 저장소의 live.yml이 기본 가지에서 돈 것이면 true.
export async function isMyRun(token, { repo, branch, url }, { findKey, nowMs = Date.now }) {
  try {
    const parts = String(token ?? '').split('.');
    if (parts.length !== 3 || token.length > 10_000) return false;
    const header = readPart(parts[0]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;
    const jwk = await findKey(header.kid);
    if (!jwk) return false;
    const method = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, method, false, ['verify']);
    if (!await crypto.subtle.verify(method, key, fromBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) return false;

    const claims = readPart(parts[1]);
    const now = nowMs() / 1000;
    const same = (a, b) => String(a ?? '').toLowerCase() === b.toLowerCase();
    return claims.iss === GITHUB_ISSUER && claims.aud === url && claims.exp > now && (claims.nbf ?? 0) <= now + 60
      && same(claims.repository, repo) && same(claims.workflow_ref, `${repo}/.github/workflows/${WORKFLOW}@refs/heads/${branch}`)
      && claims.event_name === 'workflow_dispatch' && claims.repository_visibility === 'private';
  } catch {
    return false;
  }
}

// ---- Supabase와 GitHub에 말하기

function createBackend({ url, secret, repo, token, branch }, doFetch) {
  // 새 관리자 키(sb_secret_)는 apikey 칸에만 넣는다. 예전 키는 JWT라서 Authorization에도 넣어야 권한이 생긴다.
  const admin = { apikey: secret, 'Content-Type': 'application/json', ...(secret.startsWith('sb_') ? {} : { Authorization: `Bearer ${secret}` }) };
  const call = (address, options = {}) => doFetch(address, { redirect: 'error', signal: AbortSignal.timeout(10_000), ...options });

  return {
    // 토큰의 주인. 토큰 글자를 믿지 않고 Supabase에 물어본다. 로그아웃했거나 지워진 사람은 여기서 걸린다.
    async whoIs(userToken) {
      const response = await call(`${url}/auth/v1/user`, { headers: { apikey: secret, Authorization: `Bearer ${userToken}` } });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new Error(`로그인 확인 ${response.status}`);
      return response.json();
    },
    async reserve(person) {
      const response = await call(`${url}/rest/v1/rpc/live_request`, { method: 'POST', headers: admin, body: JSON.stringify({ p_user: person.id, p_github_id: person.githubId, p_login: person.login }) });
      if (!response.ok) throw new Error(`요청 적기 ${response.status}`);
      return response.json();
    },
    // 상태가 from인 줄만 바꾼다. 같은 요청을 두 번 시작하거나 끝낸 것을 다시 고치지 못한다. 바꿨으면 true.
    async move(id, from, change, { since = null } = {}) {
      const query = new URLSearchParams({ id: `eq.${id}`, status: `eq.${from}`, select: 'id', ...(since ? { created_at: `gte.${since}` } : {}) });
      const response = await call(`${url}/rest/v1/live_requests?${query}`, { method: 'PATCH', headers: { ...admin, Prefer: 'return=representation' }, body: JSON.stringify(change) });
      if (!response.ok) throw new Error(`요청 고치기 ${response.status}`);
      return (await response.json()).length === 1;
    },
    async startRun(id) {
      const response = await call(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
        method: 'POST',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'daily-brief-kr' },
        body: JSON.stringify({ ref: branch, inputs: { id } }),
      });
      if (!response.ok) throw new Error(`GitHub ${response.status}`);
    },
  };
}

// 화면에는 이유의 이름만 보내고, 사람에게 보일 글은 페이지가 정한다.
const DENIED = { wait: 429, person_day: 429, everyone_day: 429, not_allowed: 403 };

// GitHub로 로그인한 사람만. 이름표(user_metadata)는 본인이 고칠 수 있어 쓰지 않고, GitHub가 준 신원(identities)을 쓴다.
export function personOf(user) {
  const identity = (Array.isArray(user?.identities) ? user.identities : []).find((one) => one?.provider === 'github');
  const githubId = String(identity?.identity_data?.provider_id ?? identity?.identity_data?.sub ?? '');
  const login = String(identity?.identity_data?.user_name ?? '');
  return isId(user?.id) && /^\d{1,20}$/.test(githubId) && /^[\w-]{1,100}$/.test(login) ? { id: user.id, githubId, login } : null;
}

async function ask(request, backend, log) {
  const token = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const user = token ? await backend.whoIs(token) : null;
  if (!user) return reply(401, { reason: 'login' });
  const person = personOf(user);
  if (!person) return reply(403, { reason: 'not_allowed' });

  const answer = await backend.reserve(person);
  if (!answer?.ok) {
    const reason = Object.hasOwn(DENIED, answer?.reason ?? '') ? answer.reason : 'server';
    const seconds = reason === 'wait' ? Math.max(1, count(answer.seconds)) : undefined;
    return reply(DENIED[reason] ?? 500, { reason, seconds }, seconds ? { 'Retry-After': String(seconds) } : {});
  }
  if (!isId(answer.id)) throw new Error('요청 번호의 모양이 다름');
  try {
    await backend.startRun(answer.id);
  } catch (error) {
    log(error.message);
    await backend.move(answer.id, 'waiting', { status: 'failed', finished_at: new Date().toISOString() });
    return reply(502, { reason: 'github', seconds: count(answer.seconds) });
  }
  return reply(202, { id: answer.id, seconds: count(answer.seconds) });
}

async function report(request, body, backend, config, tools) {
  if (!await isMyRun(request.headers.get('x-run-token'), config, tools)) return reply(401, { reason: 'run' });
  if (!isId(body.id)) return reply(400, { reason: 'id' });
  const at = new Date(tools.nowMs());
  if (body.action === 'start') {
    const since = new Date(at.getTime() - START_WITHIN_MS).toISOString();
    return await backend.move(body.id, 'waiting', { status: 'working' }, { since }) ? reply(200, { ok: true }) : reply(409, { reason: 'state' });
  }
  const result = cleanResult(body.result);
  const done = await backend.move(body.id, 'working', { status: result ? 'done' : 'failed', result, finished_at: at.toISOString() });
  return done ? reply(200, { ok: true }) : reply(409, { reason: 'state' });
}

// env(이름) → 값, 나머지는 검사에서 바꿔 끼우는 것들이다.
export function createHandler({ env, fetch: doFetch = fetch, nowMs = Date.now, log = console.error }) {
  const tools = { findKey: createKeyring(doFetch, nowMs), nowMs };
  return async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return reply(405, { reason: 'method' }, { Allow: 'POST, OPTIONS' });
    const config = readConfig(env);
    if (!config) return reply(500, { reason: 'setup' });
    let body;
    try {
      if (Number(request.headers.get('content-length')) > MAX_BODY) return reply(413, { reason: 'size' });
      const raw = await request.text();
      if (raw.length > MAX_BODY) return reply(413, { reason: 'size' });
      body = JSON.parse(raw);
    } catch {
      return reply(400, { reason: 'body' });
    }
    const backend = createBackend(config, doFetch);
    try {
      if (body?.action === 'ask') return await ask(request, backend, log);
      if (body?.action === 'start' || body?.action === 'finish') return await report(request, body, backend, config, tools);
      return reply(400, { reason: 'action' });
    } catch (error) {
      // 자세한 이유는 함수의 기록에만 남긴다. 키와 로그인 토큰은 글에 들어가지 않는다.
      log(error.message);
      return reply(500, { reason: 'server' });
    }
  };
}

if (typeof Deno !== 'undefined') Deno.serve(createHandler({ env: (name) => Deno.env.get(name) }));
