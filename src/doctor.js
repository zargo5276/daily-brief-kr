// 설정 점검. 무엇이 켜지고 꺼지는지, 꺼진 것을 켜려면 무엇을 하는지 보여 준다.
// 키의 값은 보여 주지 않고 들어 있는지만 말한다. --online이 아니면 인터넷에 접속하지 않는다.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createClaude, inspectClaude } from './core/claude.js';
import { ENV_SPEC, checkEnv, readSettings } from './core/env.js';
import * as coreHttp from './core/http.js';
import { log as defaultLog } from './core/log.js';
import { getPaths } from './core/paths.js';
import { loadProfile as loadProfileFile } from './core/profile.js';
import { safeReason } from './core/redact.js';
import { openStore as openFileStore } from './core/store.js';
import { daysBetween, now as koreaTime } from './core/time.js';

export const MIN_NODE = 22;

const ok = (text) => ({ level: 'ok', text });
const off = (text, fix = '') => ({ level: 'off', text, fix });
const bad = (text, fix = '') => ({ level: 'bad', text, fix });
const warn = (text, fix = '') => ({ level: 'warn', text, fix });

function checkComputer({ nodeVersion, paths }) {
  const major = Number(nodeVersion.split('.')[0]);
  const rows = [major >= MIN_NODE
    ? ok(`Node.js ${nodeVersion}`)
    : bad(`Node.js ${nodeVersion}은 오래됐습니다. ${MIN_NODE} 이상이 필요합니다.`, 'https://nodejs.org/ko 에서 LTS를 받아 설치해 주세요.')];
  const probe = join(paths.dataDir, `.write-test-${process.pid}`);
  try {
    mkdirSync(paths.dataDir, { recursive: true });
    writeFileSync(probe, '');
    rmSync(probe);
    rows.push(ok('기록 폴더에 쓸 수 있습니다.'));
  } catch (error) {
    rows.push(bad(`기록 폴더에 쓸 수 없습니다(${error.code}).`, '프로그램 폴더를 문서나 바탕화면처럼 내가 쓸 수 있는 곳으로 옮겨 주세요.'));
  }
  rows.push(existsSync(paths.envFile) ? ok('.env 파일이 있습니다.') : off('.env 파일이 없습니다. 키 없이 되는 기능만 켜집니다.', '.env.example을 복사해 이름을 .env로 바꾸고 필요한 값을 넣어 주세요.'));
  return rows;
}

async function checkAi({ settings, now, inspect }) {
  if (settings.AI !== 'claude') return [off('AI를 쓰지 않습니다. 규칙으로만 고르고 요약이 짧아집니다.', 'Claude Code를 설치하고 로그인한 뒤 .env에 AI=claude를 적으면 켜집니다.')];
  const claude = await inspect({ settings });
  if (!claude.installed) return [bad(claude.reason, claude.fix)];
  const rows = [ok(`Claude Code ${claude.version ?? '(버전 모름)'}, 모델 ${settings.CLAUDE_MODEL}`)];
  if (claude.loggedIn === false) rows.push(bad(claude.reason, claude.fix));
  else if (claude.loggedIn === null) rows.push(warn('로그인했는지 확인하지 못했습니다.', '터미널에서 claude를 켜서 로그인되어 있는지 봐 주세요.'));
  else {
    const expires = Date.parse(claude.expiresAt ?? '');
    const day = Number.isNaN(expires) ? null : koreaTime(expires).date;
    const left = day ? daysBetween(now.date, day) : null;
    rows.push(left !== null && left <= 7 ? warn(`Claude 로그인이 ${day}쯤 끝납니다.`, '터미널에서 claude를 켜고 /login을 입력하면 늘어납니다.') : ok(`Claude에 로그인되어 있습니다.${day ? ` (${day}쯤까지)` : ''}`));
  }
  return rows;
}

// 다른 값을 넣은 뒤에야 쓸모가 생기는 설정. 비어 있다고 하나하나 설명하면 정작 볼 것이 묻힌다.
const NEEDS = { KAKAO_CLIENT_SECRET: 'KAKAO_REST_API_KEY', PAGES_BASE_URL: 'PUBLISH', KAKAO_REDIRECT_URI: null, PUBLISH: null, STATE_KEY: null, SUPABASE_URL: null, SUPABASE_PUBLISHABLE_KEY: null };

function checkKeys({ env }) {
  const problems = new Map(checkEnv(env).map((item) => [item.key, item]));
  const has = (key) => Boolean(String(env[key] ?? '').trim());
  const shown = ENV_SPEC.filter(({ key, group }) => group !== 'AI' && (has(key) || !(key in NEEDS) || has(NEEDS[key])));
  const rows = shown.map((item) => {
    const value = has(item.key);
    const name = `${item.label} (${item.key})`;
    if (problems.has(item.key)) return bad(`${name}: ${problems.get(item.key).message}`, item.howto);
    if (value) return ok(`${name}: 들어 있음`);
    return off(`${name}: 비어 있음. ${item.whenEmpty}`, item.url ? `${item.howto} ${item.url}` : item.howto);
  });
  const hidden = Object.keys(NEEDS).filter((key) => !shown.some((item) => item.key === key));
  if (hidden.length) rows.push(off(`비워 두어도 되는 것: ${hidden.join(', ')}. 쓰임은 .env.example에 적혀 있습니다.`));
  return rows;
}

function checkProfile({ loaded, settings, env }) {
  const needed = settings.DATA_GO_KR_KEY ? bad : off;
  if (loaded.missing) return [needed('조건 파일(profile.json)이 없습니다. 지원금을 찾지 않습니다.', 'profile.example.json을 복사해 이름을 profile.json으로 바꾸고 값을 고쳐 주세요.')];
  if (loaded.broken) return [bad(loaded.errors[0].message, '견본(profile.example.json)과 견주어 그 줄을 고쳐 주세요.')];
  if (loaded.sample) return [needed('조건 파일이 견본 그대로입니다. 지원금을 찾지 않습니다.', 'profile.json의 값을 내 것으로 고쳐 주세요.')];
  // 어느 값이 틀렸는지 적은 글에는 조건이 섞인다. 남이 볼 수 있는 GitHub 기록에는 건수만 남긴다.
  if (env.GITHUB_ACTIONS) {
    const count = loaded.errors.length + loaded.warnings.length;
    return [count ? warn(`조건 파일에 고칠 곳이 ${count}곳 있습니다.`, '내 컴퓨터에서 doctor를 실행하면 자세히 볼 수 있습니다.') : ok('조건 파일을 읽었습니다.')];
  }
  return [
    ok('조건 파일을 읽었습니다.'),
    ...loaded.errors.map(({ message }) => bad(message, 'profile.json에서 그 항목을 고쳐 주세요. 지금은 비운 것으로 봅니다.')),
    ...loaded.warnings.map(({ message }) => warn(message)),
  ];
}

function checkFeatures({ settings, loaded, openStore }) {
  const on = (condition, name, fix) => (condition ? ok(name) : off(name, fix));
  const kakaoReady = Boolean(settings.KAKAO_REST_API_KEY) && Boolean(openStore('kakao-token', {}).get().refreshToken);
  const channels = [settings.DISCORD_WEBHOOK_URL && '디스코드', settings.SLACK_WEBHOOK_URL && '슬랙', kakaoReady && '카카오톡'].filter(Boolean);
  const rows = [
    ok('AI 모델 소식'),
    on(settings.DATA_GO_KR_KEY && loaded.ready, '내 조건에 맞는 지원금', settings.DATA_GO_KR_KEY ? '조건 파일을 채우면 켜집니다.' : 'DATA_GO_KR_KEY를 넣으면 켜집니다.'),
    on(settings.AI === 'claude', 'AI 판정과 요약', 'AI=claude를 적으면 켜집니다.'),
    channels.length ? ok(`알림 보내기: ${channels.join(', ')}`) : off('알림 보내기. 지금은 outbox 폴더에 글로 남깁니다.', '디스코드, 슬랙, 카카오톡 가운데 하나를 넣으면 켜집니다.'),
  ];
  if (settings.KAKAO_REST_API_KEY && !kakaoReady) rows.push(warn('카카오 키는 있지만 아직 로그인하지 않았습니다.', 'node src/cli.js kakao-login을 실행해 주세요.'));
  rows.push(on(settings.PUBLISH === '1', '공개 페이지 만들기', 'PUBLISH=1을 적으면 켜집니다.'));
  return rows;
}

// 자료마다 한 번씩 접속한다. 알림은 보내지 않는다.
async function checkOnline({ settings, http, claude }) {
  const once = { retries: 0, timeoutMs: 20_000 };
  const jobs = [
    ['AI 모델 목록(OpenRouter)', async () => {
      const body = await http.getJson('https://openrouter.ai/api/v1/models', once);
      if (!Array.isArray(body?.data)) throw new Error('받은 자료의 모양이 다릅니다.');
      return `모델 ${body.data.length}개`;
    }],
    ['AI 점수(Epoch AI)', async () => {
      await http.getText('https://epoch.ai/data/eci_scores.csv', once);
      return '받을 수 있습니다';
    }],
  ];
  if (settings.DATA_GO_KR_KEY) jobs.push(['정부 지원금(보조금24)', async () => {
    const body = await http.getJson('https://api.odcloud.kr/api/gov24/v3/serviceList?page=1&perPage=1', { ...once, headers: { Authorization: `Infuser ${settings.DATA_GO_KR_KEY}` } });
    if (!Array.isArray(body?.data)) throw new Error(body?.msg ?? '받은 자료의 모양이 다릅니다.');
    return `${Number(body.totalCount).toLocaleString('ko-KR')}건`;
  }, '키를 막 받았다면 쓸 수 있게 되기까지 시간이 걸릴 수 있습니다. 활용신청이 승인됐는지, Decoding 키를 넣었는지 확인해 주세요.']);
  if (settings.AA_API_KEY) jobs.push(['AI 종합 점수(Artificial Analysis)', async () => {
    await http.getJson('https://artificialanalysis.ai/api/v2/language/models/free?page=1', { ...once, headers: { 'x-api-key': settings.AA_API_KEY } });
    return '키가 맞습니다';
  }, 'AA_API_KEY가 맞는지 확인해 주세요. 하루 100번까지만 받을 수 있어, 넘었다면 내일 풀립니다.']);
  if (settings.DISCORD_WEBHOOK_URL) jobs.push(['디스코드 채널', async () => {
    await http.getJson(settings.DISCORD_WEBHOOK_URL, once); // 읽기만 하면 글이 가지 않는다.
    return '주소가 살아 있습니다';
  }, '채널 설정 > 연동에서 웹후크가 지워지지 않았는지 보고, 새로 만들어 넣어 주세요.']);
  if (claude.enabled) jobs.push(['Claude 답', async () => {
    const answer = await claude.ask({ prompt: '"정상"이라고만 답해 줘.', model: 'haiku', label: '점검', timeoutMs: 60_000 });
    if (answer === null) throw Object.assign(new Error(claude.blocked?.reason ?? claude.failures.at(-1)?.reason), { fix: claude.blocked?.fix });
    return '답이 왔습니다 (haiku로 한 번 물음)';
  }, '잠시 뒤 다시 해 보고, 계속되면 터미널에서 claude를 켜서 확인해 주세요.']);

  const rows = await Promise.all(jobs.map(async ([name, job, fix = '인터넷 연결을 확인하고 잠시 뒤 다시 해 주세요.']) => {
    try {
      return ok(`${name}: ${await job()}`);
    } catch (error) {
      return bad(`${name}: ${safeReason(error)}`, error.fix || fix);
    }
  }));
  if (settings.SLACK_WEBHOOK_URL) rows.push(off('슬랙 채널: 글을 보내지 않고는 확인할 방법이 없어 건너뜁니다.'));
  return rows;
}

const MARKS = { ok: '[켜짐]', off: '[꺼짐]', warn: '[주의]', bad: '[고침 필요]' };

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const env = deps.env ?? process.env;
  let online;
  try {
    ({ online } = parseArgs({ args, options: { online: { type: 'boolean', default: false } } }).values);
  } catch {
    log.error('모르는 옵션입니다. 사용법: node src/cli.js doctor [--online]');
    return 2;
  }
  const settings = deps.settings ?? readSettings(env);
  const openStore = deps.openStore ?? openFileStore;
  const loaded = (deps.loadProfile ?? loadProfileFile)();
  const now = deps.now ?? koreaTime();
  const context = { settings, env, loaded, now, openStore, paths: getPaths(env), nodeVersion: deps.nodeVersion ?? process.versions.node, inspect: deps.inspect ?? inspectClaude };

  const sections = [
    ['이 컴퓨터', checkComputer(context)],
    ['AI', await checkAi(context)],
    ['설정 값 (.env)', checkKeys(context)],
    ['내 조건 (profile.json)', checkProfile(context)],
    ['지금 되는 것', checkFeatures(context)],
  ];
  const before = sections.flatMap(([, rows]) => rows).filter(({ level }) => level === 'bad').length;
  let failed = 0;
  if (online) {
    const rows = await checkOnline({ settings, http: deps.http ?? coreHttp, claude: deps.claude ?? createClaude({ settings }) });
    failed = rows.filter(({ level }) => level === 'bad').length;
    sections.push(['접속해 보기', rows]);
  }

  for (const [title, rows] of sections) {
    log.info('');
    log.info(`■ ${title}`);
    for (const { level, text, fix } of rows) {
      log.info(`  ${level === 'ok' && title !== '지금 되는 것' ? '[정상]' : MARKS[level]} ${text}`);
      if (fix && level !== 'ok') log.info(`         ${level === 'off' ? '켜는 법' : '고치는 법'}: ${fix}`);
    }
  }
  log.info('');
  if (before + failed) log.warn(`고칠 곳이 ${before + failed}곳 있습니다. 위의 [고침 필요]를 봐 주세요.`);
  else log.ok(`고칠 곳이 없습니다. 꺼진 기능은 필요할 때 켜면 됩니다.${online ? '' : ' 실제로 접속해 보려면 --online을 붙여 주세요.'}`);
  return before ? 2 : failed ? 1 : 0;
}
