// "지금 소식 받기"(선택)의 준비를 돕는다.
//
//   node src/cli.js live-setup          내 값으로 채운 주소를 보이고, 어디까지 됐는지 확인한다
//
// 공개 키로 읽기만 한다. Supabase와 GitHub에 무엇을 만들거나 고치지 않고, 비밀 값은 묻지도 다루지도 않는다.
// 차례의 자세한 설명은 supabase/README.md에 있다.
import { parseArgs } from 'node:util';
import { readSettings } from '../src/core/env.js';
import * as coreHttp from '../src/core/http.js';
import { log as defaultLog } from '../src/core/log.js';
import { ROOT } from '../src/core/paths.js';
import { safeReason } from '../src/core/redact.js';
import { readLiveConfig } from '../src/live/config.js';
import { parseGitHubUrl } from './cloud-setup.js';
import { ToolError, finish, runCommand } from './lib/common.js';

// 그 저장소 하나의 Actions만 고를 수 있게 이름, 기한, 권한을 미리 채운 주소. 저장소는 화면에서 직접 고른다.
export const TOKEN_PAGE = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: 'daily-brief-live', description: '지금 소식 받기', expires_in: '90', actions: 'write' })}`;

export function setupValues({ url, pages, repo }) {
  return [
    ['2. 표와 권한 만들기', [['붙여 넣을 파일', 'supabase/setup.sql'], ['붙여 넣는 곳', `https://supabase.com/dashboard/project/${new URL(url).hostname.split('.')[0]}/sql/new`]]],
    ['3. GitHub 로그인', [['OAuth 앱 만드는 곳', 'https://github.com/settings/applications/new'], ['Homepage URL', `${pages}/`], ['Authorization callback URL', `${url}/auth/v1/callback`]]],
    ['4. 로그인한 뒤 돌아올 주소', [['Site URL과 Redirect URLs', `${pages}/`]]],
    ['5. 실행을 시작할 토큰', [['만드는 곳', TOKEN_PAGE], ['Repository access', `Only select repositories > ${repo}`]]],
    ['6. 서버 함수', [['붙여 넣을 파일', 'supabase/functions/live/index.js'], ['함수 이름', 'live'], ['비밀 칸 LIVE_REPO', repo], ['비밀 칸 LIVE_GITHUB_TOKEN', '5에서 만든 토큰']]],
  ];
}

const statusOf = async (work) => {
  try {
    return { status: 200, body: await work() };
  } catch (error) {
    if (!error.status) throw error;
    return { status: error.status, body: error.body };
  }
};

/** 바깥에서 공개 키만으로 볼 수 있는 것을 확인한다. [{ok, text, fix}] */
export async function inspect({ url, key }, http = coreHttp) {
  const options = { headers: { apikey: key }, retries: 0, redirect: 'error' };
  const [login, table, server] = await Promise.all([
    statusOf(() => http.getJson(`${url}/auth/v1/settings`, options)),
    statusOf(() => http.getJson(`${url}/rest/v1/live_requests?select=id&limit=1`, options)),
    statusOf(() => http.postJson(`${url}/functions/v1/live`, { action: 'ask' }, options)), // 로그인 없이 부르므로 아무것도 시작되지 않는다
  ]);
  const good = (text) => ({ ok: true, text });
  const bad = (text, fix) => ({ ok: false, text, fix });
  const found = [];

  if (login.status !== 200) found.push(bad(`로그인 설정을 읽지 못했습니다(${login.status}).`, '주소와 공개 키가 같은 프로젝트의 것인지 확인해 주세요.'));
  else found.push(login.body?.external?.github ? good('GitHub 로그인이 켜져 있습니다.') : bad('GitHub 로그인이 꺼져 있습니다.', '3번을 해 주세요.'));

  if (table.status === 200) found.push(bad('로그인하지 않은 사람이 요청 표를 읽을 수 있습니다.', 'supabase/setup.sql을 SQL Editor에서 다시 실행해 주세요.'));
  else if (table.status === 404) found.push(bad('요청 표가 없습니다.', '2번을 해 주세요.'));
  else if ([401, 403].includes(table.status)) found.push(good('요청 표는 로그인하지 않으면 읽을 수 없습니다.'));
  else found.push(bad(`요청 표를 확인하지 못했습니다(${table.status}).`, '잠시 뒤 다시 해 주세요.'));

  const reason = server.body?.reason;
  if (server.status === 401 && reason === 'login') found.push(good('서버 함수가 로그인하지 않은 요청을 돌려보냅니다.'));
  else if (server.status === 404) found.push(bad('서버 함수 live가 없습니다.', '6번을 해 주세요.'));
  else if (reason === 'setup') found.push(bad('서버 함수에 비밀 값이 없거나 모양이 다릅니다.', '6번의 LIVE_REPO와 LIVE_GITHUB_TOKEN을 확인해 주세요.'));
  else found.push(bad(`서버 함수의 답이 예상과 다릅니다(${server.status}).`, '6번에서 파일을 통째로 붙여 넣었는지, 함수 이름이 live인지 확인해 주세요.'));
  return found;
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  return finish(async () => {
    try {
      parseArgs({ args, options: {} });
    } catch {
      throw new ToolError('옵션 없이 실행합니다: node src/cli.js live-setup', '', 2);
    }
    const settings = readSettings(deps.env ?? process.env);
    const config = readLiveConfig(settings);
    if (!config || !settings.PAGES_BASE_URL || settings.PUBLISH !== '1') {
      throw new ToolError('.env에 PUBLISH=1, PAGES_BASE_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY가 모두 있어야 합니다.', 'supabase/README.md의 "먼저 있어야 하는 것"과 1번을 해 주세요. 무엇이 비었는지는 node src/cli.js doctor가 알려 줍니다.', 2);
    }
    const origin = await (deps.run ?? runCommand)('git', ['remote', 'get-url', 'origin'], { cwd: ROOT });
    const repo = (origin.code === 0 && parseGitHubUrl(origin.stdout)) || '주인/비공개저장소';

    log.info('supabase/README.md의 차례에 넣을 내 값입니다.');
    for (const [title, rows] of setupValues({ url: config.url, pages: settings.PAGES_BASE_URL, repo })) {
      log.info(`\n${title}`);
      for (const [name, value] of rows) log.info(`  ${name}: ${value}`);
    }
    log.info('\n지금까지 된 것');
    let found;
    try {
      found = await inspect(config, deps.http);
    } catch (error) {
      throw new ToolError(`Supabase에 닿지 못했습니다: ${safeReason(error)}`, '주소가 맞는지, 쉬고 있는 프로젝트가 아닌지 대시보드에서 확인해 주세요.');
    }
    for (const { ok, text, fix } of found) {
      if (ok) log.ok(text);
      else log.warn(`${text} ${fix}`);
    }
    if (found.some(({ ok }) => !ok)) return 1;
    log.info('허용한 사람과 GitHub 토큰의 권한은 바깥에서 볼 수 없습니다. 공개 페이지에서 직접 한 번 눌러 확인해 주세요.');
    return 0;
  }, log);
}
