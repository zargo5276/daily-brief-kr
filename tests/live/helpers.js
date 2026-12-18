// 가짜 Supabase와 GitHub. 서버 함수가 실제로 보내는 요청에 답하고, 무엇을 받았는지 적어 둔다.
// 허용과 횟수 확인은 setup.sql의 live_request가 하는 일이라 여기서는 정해 준 답을 돌려준다.
import { createHandler } from '../../supabase/functions/live/index.js';

export const SITE = 'https://abc.supabase.co';
export const REPO = 'owner/brief';
export const ID = '11111111-2222-4333-8444-555555555555';
export const USER = { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', identities: [{ provider: 'github', identity_data: { provider_id: '7', user_name: 'kim' } }], user_metadata: { user_name: 'boss', provider_id: '1' } };
export const TOKEN = 'header.kim.sign';
export const SECRETS = ['sb_secret_hidden', 'github_pat_hidden'];
export const good = { version: 1, at: '2026-12-17T03:00:00.000Z', digest: ['하나입니다.', '둘입니다.', '셋입니다.'], by: 'ai', counts: { total: 600, day: 1, week: 2 }, models: [{ name: 'M', company: 'C', date: '2026-12-16', output: 1 }], news: [{ title: '소식', original: 'News', company: 'C', date: '2026-12-16', url: 'https://example.com/a' }], used: { seconds: 11, tokens: 4000 } };

const base64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const METHOD = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const pairs = await Promise.all([1, 2].map(() => crypto.subtle.generateKey({ ...METHOD, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])));
const jwk = await crypto.subtle.exportKey('jwk', pairs[0].publicKey);

// GitHub가 서명한 신분증. forged면 다른 열쇠로 서명한다.
export async function runToken(claims = {}, { forged = false, header = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${base64({ alg: 'RS256', kid: 'k1', ...header })}.${base64({
    iss: 'https://token.actions.githubusercontent.com', aud: SITE, exp: now + 300, nbf: now - 5, repository: REPO,
    workflow_ref: `${REPO}/.github/workflows/live.yml@refs/heads/main`, event_name: 'workflow_dispatch', repository_visibility: 'private', ...claims,
  })}`;
  const sign = await crypto.subtle.sign(METHOD, pairs[forged ? 1 : 0].privateKey, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(sign).toString('base64url')}`;
}

export function server({ reserve = () => ({ ok: true, id: ID, seconds: 90 }), github = 200, user = USER, env = {}, rows = { [ID]: { status: 'waiting', created_at: new Date().toISOString() } } } = {}) {
  const calls = [];
  const logs = [];
  const values = { SUPABASE_URL: SITE, SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRETS[0] }), LIVE_REPO: REPO, LIVE_GITHUB_TOKEN: SECRETS[1], ...env };
  const fake = async (address, options = {}) => {
    const url = new URL(address);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url: address, path: url.pathname, method: options.method ?? 'GET', headers: options.headers ?? {}, body });
    if (url.pathname.endsWith('/jwks')) return json({ keys: [{ ...jwk, kid: 'k1' }] });
    if (url.pathname === '/auth/v1/user') return options.headers.Authorization === `Bearer ${TOKEN}` ? json(user) : json({}, 401);
    if (url.pathname.endsWith('/rpc/live_request')) return json(reserve(body));
    if (url.pathname === '/rest/v1/live_requests') {
      const row = rows[url.searchParams.get('id').slice(3)];
      const since = url.searchParams.get('created_at')?.slice(4);
      if (!row || `eq.${row.status}` !== url.searchParams.get('status') || (since && row.created_at < since)) return json([]);
      Object.assign(row, body);
      return json([{ id: 'x' }]);
    }
    if (url.host === 'api.github.com') return github === 204 ? new Response(null, { status: 204 }) : json({}, github);
    throw new Error(`모르는 주소 ${address}`);
  };
  const handle = createHandler({ env: (name) => values[name], fetch: fake, log: (line) => logs.push(line) });
  const post = async (body, headers = {}) => {
    const response = await handle(new Request(`${SITE}/functions/v1/live`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers }));
    const text = await response.text();
    return { status: response.status, body: JSON.parse(text), text, headers: response.headers };
  };
  return { handle, post, calls, logs, rows, ask: (token = TOKEN) => post({ action: 'ask' }, token ? { Authorization: `Bearer ${token}` } : {}) };
}
