// GitHub에서 매일 돌게 준비한다. 컴퓨터를 꺼 두어도 소식이 온다.
//
//   node src/cli.js cloud-setup                 처음부터 끝까지 (여러 번 해도 된다)
//   node src/cli.js cloud-setup --dry-run       무엇을 할지만 보인다
//   node src/cli.js cloud-setup --claude-token  Claude 토큰만 새로 넣는다
//
// 저장소가 비공개일 때만 한다. 공개 저장소에서는 실행 기록으로 나이, 지역 같은 조건이 드러날 수 있다.
// 값은 명령 인자나 화면에 적지 않고 표준 입력으로 GitHub 도구(gh)에 넘긴다.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { findClaude } from '../src/core/claude.js';
import { checkEnv, readSettings, writeEnvValue } from '../src/core/env.js';
import { log as defaultLog } from '../src/core/log.js';
import { ROOT, getPaths } from '../src/core/paths.js';
import { loadProfile as loadProfileFile } from '../src/core/profile.js';
import { addSecret, safeReason } from '../src/core/redact.js';
import { openStore as openFileStore } from '../src/core/store.js';
import { addDays, now as koreaTime } from '../src/core/time.js';
import { ToolError, askInTerminal, finish, isYes, runCommand } from './lib/common.js';
import { main as vault } from './vault.js';

export const SECRETS = ['DATA_GO_KR_KEY', 'AA_API_KEY', 'DISCORD_WEBHOOK_URL', 'SLACK_WEBHOOK_URL', 'KAKAO_REST_API_KEY', 'KAKAO_CLIENT_SECRET', 'STATE_KEY'];
export const VARIABLES = ['AI', 'CLAUDE_MODEL', 'PUBLISH', 'PAGES_BASE_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'];
export const CLAUDE_SECRET = 'CLAUDE_CODE_OAUTH_TOKEN';
const DEFAULT_NAME = 'my-daily-brief';
const TOKEN_COMMAND = 'node src/cli.js cloud-setup --claude-token';

// https://github.com/주인/이름(.git), git@github.com:주인/이름.git, ssh://git@github.com/주인/이름
export function parseGitHubUrl(url) {
  const match = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@(?:ssh\.)?github\.com(?::\d+)?\/)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url ?? '').trim());
  return match ? `${match[1]}/${match[2]}` : null;
}

// 창의 너비에 맞춰 줄이 나뉜 채 복사되므로 빈칸과 줄바꿈을 걷어 낸다.
export function readClaudeToken(text) {
  const clean = String(text ?? '').replace(/\s+/g, '');
  return /^sk-ant-oat[\w-]{40,}$/.test(clean) ? clean : null;
}

// ---- 도구와 저장소

async function checkTools({ run, ask, log, dryRun }) {
  for (const [name, label, url] of [['git', 'git이', 'https://git-scm.com/downloads'], ['gh', 'GitHub 도구(gh)가', 'https://cli.github.com']]) {
    if ((await run(name, ['--version'])).code !== 0) throw new ToolError(`${label} 설치되어 있지 않습니다.`, `${url} 에서 받아 설치하고, 이 창을 닫았다가 다시 실행해 주세요.`, 2);
  }
  if ((await run('gh', ['auth', 'status', '--hostname', 'github.com'])).code === 0) return;
  // workflow 권한이 없으면 예약 실행 파일이 든 코드를 올릴 수 없다.
  const login = ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--scopes', 'workflow'];
  const help = `터미널에서 gh ${login.join(' ')} 를 실행해 로그인한 뒤 다시 해 주세요. 계정이 없으면 https://github.com/signup 에서 무료로 만듭니다.`;
  if (dryRun || !isYes(await ask('GitHub에 로그인되어 있지 않습니다. 브라우저로 로그인할까요? (y/n): '))) throw new ToolError('GitHub에 로그인되어 있지 않습니다.', help, 2);
  log.info('화면에 나오는 여덟 글자 코드를 브라우저에 넣어 주세요.');
  if ((await run('gh', login, { inherit: true })).code !== 0) throw new ToolError('GitHub에 로그인하지 못했습니다.', help);
  await run('gh', ['auth', 'setup-git', '--hostname', 'github.com']);
}

async function inspectRepo({ run, repoDir }) {
  const top = await run('git', ['rev-parse', '--show-prefix'], { cwd: repoDir });
  if (top.code !== 0 || top.stdout.trim()) return { state: 'no-git' };
  const origin = await run('git', ['remote', 'get-url', 'origin'], { cwd: repoDir });
  if (origin.code !== 0) return { state: 'no-origin' };
  const name = parseGitHubUrl(origin.stdout);
  if (!name) return { state: 'other-host' };
  const view = await run('gh', ['repo', 'view', name, '--json', 'nameWithOwner,visibility,viewerPermission']);
  if (view.code !== 0) throw new ToolError(`저장소 ${name}의 상태를 확인하지 못했습니다: ${safeReason(view.stderr)}`, '인터넷 연결을 확인하고, gh auth status로 그 저장소를 볼 수 있는 계정인지 봐 주세요. 아무것도 보내지 않았습니다.');
  const info = JSON.parse(view.stdout);
  if (info.visibility !== 'PRIVATE') return { state: 'open', name: info.nameWithOwner, visibility: info.visibility };
  if (!['ADMIN', 'MAINTAIN', 'WRITE'].includes(info.viewerPermission)) throw new ToolError(`저장소 ${info.nameWithOwner}에 쓸 권한이 없습니다.`, '내 계정의 저장소를 쓰거나, gh auth switch로 계정을 바꿔 주세요.', 2);
  return { state: 'ready', name: info.nameWithOwner };
}

const WHY = {
  'no-git': '이 폴더가 아직 git 저장소가 아닙니다.',
  'no-origin': '올릴 저장소(origin)가 정해져 있지 않습니다.',
  'other-host': 'origin이 GitHub 주소가 아닙니다.',
};

function explainRepo({ state, name, visibility }) {
  if (state !== 'open') return WHY[state];
  const kind = visibility === 'INTERNAL' ? '회사 안에 공개된' : '누구나 볼 수 있는 공개';
  return `${name}은 ${kind} 저장소입니다. 실행 기록으로 나이, 지역 같은 조건이 드러날 수 있어 아무것도 보내지 않았습니다.`;
}

// 이 폴더의 코드를 새 비공개 저장소에 올린다. 사용자가 만들자고 답한 뒤에만 부른다.
async function createRepo({ run, ask, log, repoDir }, found) {
  const name = (await ask(`새 비공개 저장소의 이름 (그냥 Enter를 누르면 ${DEFAULT_NAME}): `)) || DEFAULT_NAME;
  if (!/^[\w.-]{1,100}$/.test(name)) throw new ToolError('저장소 이름에는 영문, 숫자, -, _, .만 쓸 수 있습니다.', '다시 실행해 주세요.', 2);
  const git = async (args, failure) => {
    const result = await run('git', args, { cwd: repoDir });
    if (result.code !== 0) throw new ToolError(`${failure}: ${safeReason(result.stderr)}`, '고친 뒤 다시 실행하면 이어서 합니다.');
    return result.stdout;
  };
  if (found.state === 'no-git') await git(['init', '--quiet', '-b', 'main'], 'git 저장소로 만들지 못했습니다');
  if ((await run('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: repoDir })).code !== 0) {
    await git(['add', '--all'], '파일을 담지 못했습니다');
    await git(['-c', 'user.name=daily-brief-kr', '-c', 'user.email=daily-brief-kr@users.noreply.github.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'daily-brief-kr'], '첫 커밋을 만들지 못했습니다');
  }
  const leaked = (await git(['ls-files', '--', '.env', 'profile.json', 'data', 'outbox', 'site-out'], '파일 목록을 읽지 못했습니다')).trim();
  if (leaked) throw new ToolError(`비밀 값이나 개인 조건이 든 파일이 커밋에 들어 있어 멈췄습니다: ${leaked.split('\n').slice(0, 3).join(', ')}`, 'git rm --cached 파일이름 으로 빼고 커밋한 뒤 다시 실행해 주세요.');
  if (['open', 'other-host'].includes(found.state)) await git(['remote', 'rename', 'origin', 'upstream'], '내려받은 곳의 이름을 바꾸지 못했습니다');
  const made = await run('gh', ['repo', 'create', name, '--private', '--source', repoDir, '--remote', 'origin', '--push'], { cwd: repoDir, timeoutMs: 300_000 });
  if (made.code !== 0) throw new ToolError(`저장소를 만들거나 올리지 못했습니다: ${safeReason(made.stderr)}`, '같은 이름의 저장소가 이미 있으면 다른 이름으로 다시 해 주세요. workflow 권한이 없다고 나오면 gh auth refresh -s workflow 를 먼저 실행해 주세요.');
  log.ok('비공개 저장소를 만들고 코드를 올렸습니다.');
}

async function prepareRepo(context) {
  const { ask, log, dryRun } = context;
  let found = await inspectRepo(context);
  if (found.state !== 'ready') {
    log.warn(explainRepo(found));
    const manual = `직접 만들려면: ${found.state === 'open' ? 'git remote rename origin upstream 을 한 뒤 ' : ''}gh repo create ${DEFAULT_NAME} --private --source . --remote origin --push`;
    if (dryRun || !isYes(await ask('이 폴더의 코드로 내 계정에 비공개 저장소를 새로 만들까요? (y/n): '))) throw new ToolError('GitHub에서 돌리려면 내 비공개 저장소가 필요합니다.', manual, 2);
    await createRepo(context, found);
    found = await inspectRepo(context);
    if (found.state !== 'ready') throw new ToolError(explainRepo(found), '저장소의 Settings에서 비공개(Private)인지 확인해 주세요.');
  }
  return found.name;
}

// ---- 값 넣기

async function listNames(run, kind, repo) {
  const result = await run('gh', [kind, 'list', '--repo', repo, '--json', 'name']);
  if (result.code !== 0) throw new ToolError(`저장소에 무엇이 들어 있는지 확인하지 못했습니다: ${safeReason(result.stderr)}`, '잠시 뒤 다시 해 주세요.');
  return new Set(JSON.parse(result.stdout || '[]').map(({ name }) => name));
}

async function store(run, kind, name, value, repo) {
  const result = await run('gh', [kind, 'set', name, '--repo', repo], { input: value });
  if (result.code !== 0) throw new ToolError(`${name}을 넣지 못했습니다: ${safeReason(result.stderr)}`, '다시 실행하면 처음부터 다시 넣습니다. 두 번 넣어도 괜찮습니다.');
}

function ensureChannel({ env, openStore }) {
  const has = (key) => Boolean(env[key]?.trim());
  const kakao = has('KAKAO_REST_API_KEY') && openStore('kakao-token', null).get()?.refreshToken;
  if (has('DISCORD_WEBHOOK_URL') || has('SLACK_WEBHOOK_URL') || kakao) return;
  throw new ToolError('알림을 받을 곳이 없습니다. GitHub에서 만든 글은 실행이 끝나면 사라집니다.', '.env에 디스코드, 슬랙, 카카오톡 가운데 하나를 넣은 뒤 다시 해 주세요. 카카오톡은 kakao-login까지 마쳐야 합니다.', 2);
}

function ensureStateKey({ env, log, dryRun, writeEnv }, repo, secretsThere) {
  if (env.STATE_KEY?.trim()) return;
  if (secretsThere.has('STATE_KEY')) {
    throw new ToolError('이 저장소에는 이미 다른 컴퓨터에서 만든 보관함 암호가 있습니다.',
      `그 컴퓨터의 .env에 있는 STATE_KEY를 이 컴퓨터의 .env에 옮겨 적어 주세요. 잃어버렸다면 git push origin --delete state 와 gh secret delete STATE_KEY --repo ${repo} 로 비운 뒤 다시 해 주세요. 지난 기록은 사라집니다.`, 2);
  }
  if (dryRun) {
    log.info('보관함 암호(STATE_KEY)를 새로 만들어 .env에 적고 저장소에도 넣습니다.');
    return;
  }
  const key = randomBytes(32).toString('base64url');
  addSecret(key);
  writeEnv('STATE_KEY', key);
  env.STATE_KEY = key;
  log.ok('보관함 암호를 만들어 .env의 STATE_KEY에 적었습니다. 잃어버리면 GitHub에 둔 기록을 풀 수 없으니 비밀번호 관리 프로그램에도 적어 두세요.');
}

async function sendValues({ env, run, ask, log, dryRun, yes }, repo, secretsThere) {
  const bad = new Map(checkEnv(env).map(({ key, message }) => [key, message]));
  const variablesThere = await listNames(run, 'variable', repo);
  const jobs = [];
  log.info(`${repo}에 넣을 값 (값은 화면에 적지 않습니다)`);
  for (const [kind, keys, there] of [['secret', SECRETS, secretsThere], ['variable', VARIABLES, variablesThere]]) {
    for (const key of keys) {
      const value = String(env[key] ?? '').trim();
      if (bad.has(key)) log.warn(`  ${key}: 모양이 이상해 넣지 않습니다. ${bad.get(key)}`);
      else if (value) {
        jobs.push([kind, key, value]);
        log.info(`  ${key}: ${there.has(key) ? '새 값으로 바꿈' : '넣음'}`);
      } else if (there.has(key)) log.info(`  ${key}: .env에는 비어 있지만 GitHub에는 남아 있습니다. 끄려면 gh ${kind} delete ${key} --repo ${repo}`);
    }
  }
  if (dryRun) return;
  if (!yes && !isYes(await ask(`위의 값 ${jobs.length}개를 넣을까요? (y/n): `))) throw new ToolError('넣지 않고 그만두었습니다.', '준비되면 다시 실행해 주세요.');
  for (const [kind, key, value] of jobs) await store(run, kind, key, value, repo);
  log.ok(`값 ${jobs.length}개를 넣었습니다.`);
}

// ---- Claude 토큰

const powershell = (command) => ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]];
const CLIPBOARD = {
  win32: { read: powershell('Get-Clipboard -Raw'), clear: powershell('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear()') },
  darwin: { read: ['pbpaste', []], clear: ['pbcopy', []] },
};

async function setClaudeToken({ run, ask, log, settings, platform, now, find }, repo) {
  const claude = find({ claudePath: settings.CLAUDE_PATH });
  if (!claude) throw new ToolError('Claude Code를 찾지 못했습니다.', 'https://code.claude.com/docs/en/setup 안내대로 설치하고 로그인한 뒤 다시 해 주세요. AI 없이 쓰려면 .env의 AI를 비우면 됩니다.', 2);
  log.info('Claude 토큰을 만듭니다. Claude 구독이 있어야 합니다. 브라우저가 열리면 허용을 눌러 주세요.');
  log.info('끝나면 sk-ant-oat로 시작하는 긴 글자가 이 창에 나옵니다. 비밀번호와 같으니 남에게 보이지 마세요.');
  if ((await run(claude.file, [...claude.args, 'setup-token'], { inherit: true })).code !== 0) throw new ToolError('Claude 토큰을 만들지 못했습니다.', `${TOKEN_COMMAND} 을 다시 실행해 주세요.`);

  const clipboard = CLIPBOARD[platform];
  if (clipboard) {
    let token = null;
    for (let tries = 0; tries < 5 && !token; tries += 1) {
      if ((await ask('토큰을 처음부터 끝까지 마우스로 끌어 복사한 뒤 Enter를 누르세요: ')) === null) break;
      const copied = (await run(...clipboard.read)).stdout;
      token = readClaudeToken(copied);
      if (!token) log.warn(`복사한 글이 토큰의 모양이 아닙니다(${copied.trim().length}자). sk-ant-oat부터 끝까지 다시 복사해 주세요.`);
    }
    if (!token) throw new ToolError('Claude 토큰을 받지 못했습니다.', `${TOKEN_COMMAND} 을 다시 실행해 주세요.`);
    addSecret(token);
    await store(run, 'secret', CLAUDE_SECRET, token, repo);
    const cleared = (await run(...clipboard.clear)).code === 0;
    log.info(cleared ? '클립보드를 비웠습니다. Windows의 클립보드 기록(Win+V)을 켜 두었다면 거기서도 지워 주세요.' : '클립보드를 비우지 못했습니다. 다른 글을 한 번 복사해 토큰을 밀어내 주세요.');
  } else {
    log.info('이제 그 토큰을 붙여 넣고 Enter를 눌러 주세요. 붙여 넣은 글자는 화면에 보이지 않습니다.');
    if ((await run('gh', ['secret', 'set', CLAUDE_SECRET, '--repo', repo], { inherit: true })).code !== 0) throw new ToolError('Claude 토큰을 넣지 못했습니다.', `${TOKEN_COMMAND} 을 다시 실행해 주세요.`);
  }
  log.ok(`Claude 토큰을 넣었습니다. 1년 동안 쓸 수 있습니다. ${addDays(now.date, 365)} 전에 ${TOKEN_COMMAND} 으로 새로 넣어 주세요.`);
}

// ---- 전체

async function sendRecords({ env, log, dryRun, repoDir, loadProfile, vault: pushVault }) {
  const { dataDir, profileFile } = getPaths(env);
  const profile = loadProfile(profileFile);
  if (!profile.ready) log.warn('조건 파일(profile.json)이 없거나 견본 그대로라, 지원금 없이 AI 소식만 옵니다. 조건을 넣은 뒤 node src/cli.js vault push 를 실행하면 지원금도 옵니다.');
  if (dryRun) {
    log.info('data 폴더의 기록과 profile.json을 암호로 잠가 state 가지에 올립니다.');
    return;
  }
  if (profile.missing && !existsSync(join(dataDir, 'notify.json')) && !existsSync(join(dataDir, 'kakao-token.json'))) {
    log.info('아직 올릴 기록이 없어 건너뜁니다.');
    return;
  }
  const code = await pushVault(['push'], { log, env, repoDir });
  if (code !== 0) throw new ToolError('기록을 올리지 못했습니다.', '위의 안내대로 고친 뒤 node src/cli.js vault push 를 실행해 주세요. 나머지 준비는 끝났습니다.', code);
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  return finish(async () => {
    let options;
    try {
      options = parseArgs({ args, options: { 'dry-run': { type: 'boolean', default: false }, yes: { type: 'boolean', default: false }, 'claude-token': { type: 'boolean', default: false } } }).values;
    } catch {
      throw new ToolError('모르는 옵션입니다.', '사용법: node src/cli.js cloud-setup [--dry-run] [--yes] [--claude-token]', 2);
    }
    const env = deps.env ?? process.env;
    const context = {
      env, log, settings: readSettings(env), dryRun: options['dry-run'], yes: options.yes,
      run: deps.run ?? runCommand, ask: deps.ask ?? askInTerminal, repoDir: deps.repoDir ?? ROOT, platform: deps.platform ?? process.platform,
      find: deps.findClaude ?? findClaude, now: deps.now ?? koreaTime(), openStore: deps.openStore ?? openFileStore,
      loadProfile: deps.loadProfile ?? loadProfileFile, vault: deps.vault ?? vault,
      writeEnv: deps.writeEnv ?? ((key, value) => writeEnvValue(key, value, getPaths(env).envFile)),
    };
    const { dryRun, settings, run } = context;
    if (dryRun) log.info('무엇을 할지만 보입니다. 아무것도 만들거나 보내지 않습니다.');

    log.info('[1/4] 도구와 저장소를 확인합니다.');
    await checkTools(context);
    const repo = await prepareRepo(context);
    log.ok(`${repo}은 비공개 저장소입니다.`);
    if (options['claude-token']) {
      if (dryRun) log.info('claude setup-token으로 1년짜리 토큰을 만들어 비밀 칸에 넣습니다.');
      else await setClaudeToken(context, repo);
      return 0;
    }

    log.info('[2/4] 키를 저장소의 비밀 칸(Secrets)에 넣습니다.');
    ensureChannel(context);
    const secretsThere = await listNames(run, 'secret', repo);
    ensureStateKey(context, repo, secretsThere);
    await sendValues(context, repo, secretsThere);

    log.info('[3/4] AI를 준비합니다.');
    if (settings.AI !== 'claude') log.info('AI가 꺼져 있어 건너뜁니다.');
    else if (secretsThere.has(CLAUDE_SECRET)) log.info(`Claude 토큰이 이미 들어 있습니다. 새로 넣으려면 ${TOKEN_COMMAND}`);
    else if (dryRun) log.info('claude setup-token으로 1년짜리 토큰을 만들어 비밀 칸에 넣습니다.');
    else await setClaudeToken(context, repo);

    log.info('[4/4] 기록과 조건을 잠가 올립니다.');
    await sendRecords(context);
    if (dryRun) return 0;

    log.info('');
    log.ok('준비가 끝났습니다. 매일 아침 8시 23분쯤 시작해 9시 전에 보냅니다. GitHub가 바쁘면 늦어질 수 있습니다.');
    log.info(`지금 시험하기(보내지 않음): gh workflow run daily.yml --repo ${repo} -f mode=test`);
    log.info(`실행 기록 보기: https://github.com/${repo}/actions`);
    log.info('조건을 고친 뒤에는 node src/cli.js vault push 로 올려 주세요.');
    log.info('이 컴퓨터에도 매일 실행을 예약해 두었다면 node src/cli.js schedule off 로 꺼 주세요. 둘 다 켜 두면 소식이 두 번 옵니다.');
    return 0;
  }, log);
}
