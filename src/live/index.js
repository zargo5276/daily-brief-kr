// GitHub의 실행(live.yml)이 부르는 명령. 요청 번호를 확인하고, 맡겠다고 알리고, 소식을 만들어 서버 함수에 돌려준다.
//
//   LIVE_ID                 요청 번호. 환경 변수로만 받고 명령 글에 넣지 않는다
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY
//   ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN   GitHub가 넣어 준다(permissions: id-token)
//
// --preview를 붙이면 아무 데도 보내지 않고 만든 것만 화면에 보인다. 키와 GitHub가 필요 없다.
import { parseArgs } from 'node:util';
import { createClaude } from '../core/claude.js';
import { readSettings } from '../core/env.js';
import * as coreHttp from '../core/http.js';
import { log as defaultLog } from '../core/log.js';
import { addSecret, safeReason } from '../core/redact.js';
import { readLiveConfig } from './config.js';
import { makeLive } from './make.js';

// 데이터베이스가 만드는 번호(UUID)의 모양과 한 글자라도 다르면 쓰지 않는다.
export const isRequestId = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value ?? '');

// 이 실행이 누구의 것인지 GitHub가 서명해 주는 신분증. 받는 곳(audience)을 내 Supabase로 적어 다른 데서는 쓸 수 없다.
async function runToken({ env, http, audience }) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: address, ACTIONS_ID_TOKEN_REQUEST_TOKEN: pass } = env;
  if (!address || !pass) throw new Error('GitHub의 신분증을 받을 수 없습니다. live.yml의 permissions에 id-token: write가 있는지 확인해 주세요.');
  const url = new URL(address);
  url.searchParams.set('audience', audience);
  const { value } = await http.getJson(url.href, { headers: { Authorization: `Bearer ${pass}` } });
  if (typeof value !== 'string' || !value) throw new Error('GitHub가 신분증을 주지 않았습니다.');
  addSecret(value);
  return value;
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const env = deps.env ?? process.env;
  const http = deps.http ?? coreHttp;
  const make = deps.make ?? makeLive;
  let preview;
  try {
    ({ preview } = parseArgs({ args, options: { preview: { type: 'boolean', default: false } } }).values);
  } catch {
    log.error('모르는 옵션입니다. 사용법: node src/cli.js live --preview');
    return 2;
  }
  const settings = readSettings(env);
  const claude = deps.claude ?? createClaude({ settings });
  if (preview) {
    log.info(JSON.stringify(await make({ claude, http }), null, 2));
    for (const { reason } of claude.failures ?? []) log.warn(`AI의 답을 쓰지 못했습니다: ${reason}`);
    return 0;
  }

  const config = readLiveConfig(settings);
  const id = env.LIVE_ID?.trim();
  if (!config || !isRequestId(id)) {
    log.error(config ? '요청 번호의 모양이 다릅니다. 이 명령은 공개 페이지의 "지금 소식 받기"가 GitHub에서 부릅니다.' : 'SUPABASE_URL이나 SUPABASE_PUBLISHABLE_KEY가 없거나 모양이 다릅니다.');
    log.info('무엇이 만들어지는지만 보려면 node src/cli.js live --preview를 실행해 주세요.');
    return 2;
  }

  // 신분증은 몇 분 만에 끝나므로 보낼 때마다 새로 받는다.
  const tell = async (body) => http.postJson(`${config.url}/functions/v1/live`, { id, ...body }, {
    redirect: 'error', // 신분증이 다른 주소로 따라가지 않게 한다
    headers: { apikey: config.key, 'X-Run-Token': await runToken({ env, http, audience: config.url }) },
  });
  try {
    await tell({ action: 'start' });
  } catch (error) {
    if (error.status === 409) {
      log.info('이미 처리했거나 너무 오래된 요청이라 쉽니다.');
      return 0;
    }
    log.error(`요청을 맡지 못했습니다: ${safeReason(error, env)}`);
    return 1;
  }

  let result = null;
  try {
    result = await make({ claude, http });
    if (claude.blocked || claude.failures?.length) log.warn(`AI를 쓰지 못한 부분이 있습니다: ${safeReason(claude.blocked?.reason ?? claude.failures[0].reason, env)}`);
  } catch (error) {
    log.error(`소식을 만들지 못했습니다: ${safeReason(error, env)}`);
  }
  // 만들지 못했어도 알린다. 그래야 화면이 기다리기를 멈춘다. 자세한 이유는 여기의 기록에만 남는다.
  try {
    await tell({ action: 'finish', result });
  } catch (error) {
    log.error(`결과를 돌려주지 못했습니다: ${safeReason(error, env)}`);
    return 1;
  }
  if (result) log.ok(`소식을 돌려주었습니다. ${result.by === 'ai' ? 'AI가 정리함' : '규칙으로 만듦'}, ${result.used.seconds}초.`);
  return result ? 0 : 1;
}
