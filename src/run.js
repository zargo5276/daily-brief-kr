// 하루 실행의 흐름: 때를 확인하고, 모으고, 페이지를 만들고, 알리고, 보낸 뒤에 기록한다.
//
// 예약, 켜 둔 창, GitHub가 모두 이것을 부른다. 언제 실행할지와 이미 보냈는지는 여기서만 판단하므로
// 부르는 쪽은 하루에 몇 번을 불러도 된다.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createClaude } from './core/claude.js';
import { checkEnv, readSettings } from './core/env.js';
import { createIssues } from './core/issues.js';
import { acquireLock } from './core/lock.js';
import { log as defaultLog } from './core/log.js';
import { getPaths } from './core/paths.js';
import { loadProfile as loadProfileFile } from './core/profile.js';
import { safeReason } from './core/redact.js';
import { openStore as openFileStore, takeStoreWarnings } from './core/store.js';
import { now as koreaTime } from './core/time.js';
import { readLiveConfig } from './live/config.js';
import { emptyHistory, historyName } from './site/history.js';

export const START_HOUR = 7;
export const EXIT = Object.freeze({ ok: 0, failed: 1, setup: 2 });
const CHANNELS = ['discord', 'kakao'];

export const RUN_HELP = [
  '사용법: node src/cli.js run [옵션]',
  '  (없음)                      아침 7시가 지났고 오늘 안 보냈으면 만들고 보냅니다',
  '  --force                     시각과 보낸 기록을 무시하고 다시 만들어 보냅니다',
  '  --no-send                   만들기만 하고, 보낼 글은 화면에 보여 줍니다',
  '  --only discord|kakao        한 채널로만 보냅니다',
  '  --skip-ai                   이번에는 AI를 쓰지 않습니다',
].join('\n');

export function parseRunArgs(args = []) {
  const { values } = parseArgs({
    args,
    options: {
      force: { type: 'boolean', default: false }, 'no-send': { type: 'boolean', default: false },
      'skip-ai': { type: 'boolean', default: false }, only: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.only !== undefined && !CHANNELS.includes(values.only)) throw new Error(`--only에는 ${CHANNELS.join(', ')} 가운데 하나를 적어 주세요.`);
  return { force: values.force, noSend: values['no-send'], skipAi: values['skip-ai'], only: values.only, help: values.help };
}

// 지금 만들어 보낼 때인지. 자료를 받기 전에 파일만 보고 정한다.
export function checkDue({ now, settings, only, openStore = openFileStore, channelsDue }) {
  if (now.hour < START_HOUR) return { due: false, reason: 'early', message: `아직 아침 ${START_HOUR}시 전이라 기다립니다. 지금 만들려면 --force를 붙여 주세요.` };
  const waiting = channelsDue({ settings, now, openStore }).filter((name) => !only || name === only);
  if (waiting.length) return { due: true, channels: waiting };
  if (only || openStore('notify', {}).get().lastSent === now.date) {
    return { due: false, reason: 'done', message: '오늘 소식은 이미 보냈습니다. 다시 만들어 보내려면 --force를 붙여 주세요.' };
  }
  return { due: false, reason: 'gave-up', message: '오늘은 여러 번 보내지 못해 멈췄습니다. node src/cli.js doctor로 연결을 점검하고 --force로 다시 실행해 주세요.' };
}

// 나머지 모듈은 쓸 때 불러온다. 하나가 망가져도 그 부분만 막히고, 검사에서는 가짜로 바꿔 끼운다.
const defaultModules = {
  collectBenefits: async (options) => (await import('./benefits/index.js')).collectBenefits(options),
  collectModels: async (options) => (await import('./models/index.js')).collectModels(options),
  collectPrograms: async (options) => (await import('./programs/index.js')).collectProgramsDaily(options),
  saveModelsState: async (state) => (await import('./models/index.js')).saveModelsState(state),
  buildSite: async (options) => (await import('./site/index.js')).buildSite(options),
  loadNotify: () => import('./notify/index.js'),
};

const noBenefits = (status) => ({ status, items: [], excluded: [], questions: [], asOf: null });
const noPrograms = (status) => ({ status, sources: [], items: [], closed: 0, elsewhere: [] });

// 청년 프로그램은 사는 곳을 알아야 읽을 사이트를 고를 수 있다. 설정에 내 시·도의 사이트가 없으면 아무것도 읽지 않는다.
function gatherPrograms({ loaded, claude, issues, now, openStore, modules, log }) {
  if (!loaded.ready) return noPrograms('no-profile');
  return issues.run('청년 프로그램', () => modules.collectPrograms({ profile: loaded.profile, claude, issues, now, openStore, log }), noPrograms('failed'), {
    fix: '내일 다시 읽습니다.',
  });
}
const PROFILE_FIX = 'profile.example.json을 복사해 이름을 profile.json으로 바꾸고 값을 내 것으로 고쳐 주세요. node src/cli.js open으로 여는 화면에서도 넣을 수 있습니다.';

async function gatherBenefits({ loaded, settings, claude, issues, now, modules, log }) {
  // 조건을 모르면 남의 조건으로 맞춘 결과가 된다. 키가 없는 사람에게는 조건 이야기를 꺼내지 않는다.
  if (settings.DATA_GO_KR_KEY && !loaded.ready) {
    const reason = loaded.missing ? '조건 파일(profile.json)이 없어 지원금을 찾지 않았습니다.'
      : loaded.sample ? '조건 파일이 견본 그대로라 지원금을 찾지 않았습니다.'
        : '조건 파일을 읽지 못해 지원금을 찾지 않았습니다.';
    issues.add({ name: '내 조건', reason, fix: loaded.broken ? loaded.errors[0]?.message ?? PROFILE_FIX : PROFILE_FIX });
    return noBenefits('no-profile');
  }
  return issues.run('지원금', () => modules.collectBenefits({ settings, profile: loaded.profile, claude, issues, now, log }), noBenefits('failed'), {
    fix: '잠시 뒤 다시 실행해 주세요. 계속되면 node src/cli.js doctor --online으로 접속을 확인해 주세요.',
  });
}

// 무엇이 바뀌면 오늘 모은 것을 다시 쓸 수 없는지. 값 대신 지문만 남긴다.
function fingerprintOf(loaded, settings, skipAi) {
  const keys = [settings.AI, settings.CLAUDE_MODEL, skipAi, Boolean(settings.DATA_GO_KR_KEY), Boolean(settings.AA_API_KEY)];
  return createHash('sha256').update(JSON.stringify([loaded.profile, loaded.ready, keys])).digest('hex');
}

// 보내지 못해 다시 실행할 때 자료와 AI 답을 처음부터 다시 받지 않는다. 새벽에 만들어 본 것을 아침 소식으로 쓰지는 않는다.
// AI가 판정하지 못한 것이 남았으면 다시 쓰지 않는다. 받은 답은 저장되어 있어 남은 것만 이어서 묻는다.
const REUSE_MS = 3 * 60 * 60_000;
function reusable(latest, { now, mark }) {
  const age = Date.parse(now.iso) - Date.parse(latest?.at ?? '');
  return latest?.date === now.date && age >= 0 && age <= REUSE_MS && latest.mark === mark && latest.models?.status === 'ok' && ['ok', 'no-key'].includes(latest.benefits?.status)
    && ![...(latest.benefits.items ?? []), ...(latest.benefits.excluded ?? [])].some((item) => item.pending);
}

async function gather(context) {
  const { claude, issues, now, loaded, settings, skipAi, force, openStore, modules, log } = context;
  const store = openStore('latest', {});
  const latest = store.get();
  const mark = fingerprintOf(loaded, settings, skipAi);
  if (!force && reusable(latest, { now, mark })) {
    log.info('오늘 이미 모은 자료가 있어 그대로 씁니다.');
    for (const issue of latest.issues ?? []) issues.add(issue);
    return { benefits: latest.benefits, models: latest.models, programs: latest.programs ?? noPrograms('off') };
  }

  const [benefits, models, programs] = await Promise.all([
    gatherBenefits(context),
    issues.run('AI 소식', () => modules.collectModels({ settings, claude, issues, now }), { status: 'failed', news: [], digest: [], nextState: null }, {
      fix: '인터넷 연결을 확인하고 잠시 뒤 다시 실행해 주세요.',
    }),
    gatherPrograms(context),
  ]);

  // 받지 못한 날에는 마지막으로 받은 목록을 날짜와 함께 보여 줄 수 있게 넘긴다. 알림에는 쓰지 않는다.
  const good = openStore('benefits-last', {});
  if (benefits.status === 'ok') good.set({ asOf: benefits.asOf ?? now.date, items: benefits.items });
  else if (benefits.status === 'failed' && good.get().items) benefits.previous ??= good.get();

  reportClaude({ claude, issues });
  for (const warning of takeStoreWarnings()) issues.add(warning);
  store.set({ date: now.date, at: now.iso, label: now.label, mark, benefits, models, programs, issues: issues.list });
  return { benefits, models, programs };
}

function reportClaude({ claude, issues }) {
  if (claude.blocked) {
    issues.add({ name: 'AI', ...claude.blocked });
    return;
  }
  const { failures = [] } = claude;
  if (failures.length) {
    const reasons = [...new Set(failures.map(({ label, reason }) => `${label}: ${reason}`))];
    issues.add({ name: 'AI 답', reason: `${failures.length}번 답을 얻지 못했습니다. ${reasons.slice(0, 2).join(' / ')}`, fix: '그 부분은 규칙으로 만들었습니다. 다음 실행에서 다시 묻습니다.' });
  }
}

async function buildPages({ benefits, models, issues, settings, loaded, now, modules, outDir, openStore }) {
  const build = (mode, label) => issues.run(label, async () => {
    const dir = join(outDir, mode);
    const open = mode === 'public' ? { baseUrl: settings.PAGES_BASE_URL, live: readLiveConfig(settings) } : {};
    await modules.buildSite({ day: now, benefits, models, profile: loaded.profile, issues: issues.list, mode, outDir: dir, history: openStore(historyName(mode), emptyHistory()), ...open });
    return dir;
  }, null, { fix: '알림은 그대로 보냅니다. node src/cli.js doctor로 점검해 주세요.' });
  const mine = await build('private', '결과 페이지');
  // 공개용은 따로 만든다. 내 조건이 든 페이지를 고쳐 쓰다 빠뜨리는 일이 없게 한다.
  const shared = settings.PUBLISH === '1' ? await build('public', '공개 페이지') : null;
  return { mine, shared };
}

// GitHub의 실행 기록은 남이 볼 수 있으므로 건수만 적는다.
function summarize({ benefits, models, programs, claude, pages, log }) {
  const count = (verdict) => benefits.items.filter((item) => item.verdict === verdict).length;
  const pending = [...benefits.items, ...(benefits.excluded ?? [])].filter((item) => item.pending).length;
  const benefitLine = {
    ok: `해당 ${count('match')}건, 확인 필요 ${count('check')}건, 뺀 것 ${benefits.excluded?.length ?? 0}건${pending ? `, 판정 대기 ${pending}건` : ''}`,
    'no-key': '꺼져 있음 (.env에 DATA_GO_KR_KEY를 넣으면 켜집니다)',
    'no-profile': '조건 파일이 없어 쉬었음',
    failed: '받지 못함',
  }[benefits.status] ?? benefits.status;
  log.info(`지원금: ${benefitLine}`);
  if (programs?.status === 'ok' || programs?.status === 'failed') {
    const count = (verdict) => programs.items.filter((item) => item.verdict === verdict).length;
    const skipped = programs.elsewhere?.length ? `, 이 서버에서 열리지 않아 건너뛴 사이트 ${programs.elsewhere.length}곳` : '';
    log.info(`청년 프로그램: ${programs.status === 'ok' ? `맞음 ${count('match')}건, 확인 필요 ${count('check')}건, 사이트 ${programs.sources.filter((one) => one.status === 'ok').length}곳 읽음${skipped}` : '받지 못함'}`);
  }
  log.info(`AI 소식: ${models.status === 'failed' ? '모델 목록을 받지 못함, ' : ''}새 모델 ${models.newModels?.length ?? 0}개, 소식 ${models.news?.length ?? 0}건`);
  if (claude.usage?.calls) log.info(`AI 사용: 질문 ${claude.usage.calls}번, 입력 ${claude.usage.input.toLocaleString('ko-KR')}토큰, 출력 ${claude.usage.output.toLocaleString('ko-KR')}토큰`);
  if (pages.mine) log.info(`페이지: ${join(pages.mine, 'index.html')}`);
  if (pages.shared) log.info(`공개용 페이지: ${join(pages.shared, 'index.html')}`);
}

function notesFrom(issues) {
  // AI가 막힌 것은 알림 쪽에서 따로 적는다.
  const list = issues.list.filter(({ name }) => name !== 'AI');
  if (!list.length) return [];
  const lines = list.slice(0, 4).map(({ name, reason, fix }) => `${name}: ${reason}${fix ? ` ${fix}` : ''}`);
  const more = list.length > 4 ? ` 그 밖에 ${list.length - 4}곳이 더 있습니다.` : '';
  // 출처 하나가 막힌 것은 자세히 보는 채널(디스코드)에만 적는다. 카카오톡은 짧게 둔다.
  return [{ text: `막힌 곳 ${list.length}곳. ${lines.join(' / ')}${more}`, short: `막힌 곳 ${list.length}곳: ${list.slice(0, 3).map(({ name }) => name).join(', ')}`, quiet: true }];
}

function showPreview(previews, { log, env }) {
  for (const { label, parts } of previews) {
    log.info('');
    log.info(`[${label}] ${parts.length}통을 보낼 차례입니다.${parts.length ? '' : ' (오늘은 이미 보냈거나 보낼 것이 없습니다)'}`);
    if (env.GITHUB_ACTIONS) continue; // 지원금 이름에서 조건이 드러난다.
    for (const { text, length } of parts) log.info(`--- ${length}자\n${text}`);
  }
}

const STATUS_WORDS = {
  sent: '보냄', saved: '파일로 남김', unsure: '도착을 확인하지 못함', failed: '실패', blocked: '쉬는 중', already: '오늘 이미 보냄', off: '꺼져 있음', busy: '다른 실행이 보내는 중',
};

async function send(context, { benefits, models, programs }) {
  const { settings, only, force, now, claude, issues, notify, openStore, modules, log } = context;
  const answer = await notify.sendNotifications({
    settings, benefits, models, programs, marks: openStore('marks', {}).get(), claude, notes: notesFrom(issues), only, force, now, openStore,
  });
  for (const { label, status, sent, reason, fix } of answer.results) {
    const line = `알림 ${label}: ${STATUS_WORDS[status] ?? status}${sent > 1 ? ` (${sent}통)` : ''}${reason ? ` - ${reason}` : ''}`;
    if (['failed', 'blocked', 'unsure'].includes(status)) log.warn(`${line} ${fix ?? ''}`.trim());
    else log.info(line);
  }
  if (answer.outboxFile) log.info(`보낼 채널이 없어 글을 파일로 남겼습니다: ${answer.outboxFile}`);
  // 새 모델과 가격의 기준은 보낸 뒤에만 옮긴다. 먼저 옮기면 보내지 못한 날의 소식이 사라진다.
  if (answer.delivered && models.nextState) {
    await issues.run('AI 소식 기록', () => modules.saveModelsState(models.nextState), null, { fix: '다음 소식에서 같은 모델을 한 번 더 알릴 수 있습니다.' });
  }
  if (answer.delivered || answer.results.every(({ status }) => status === 'busy')) return EXIT.ok;
  return answer.results.every(({ status }) => status === 'off') ? EXIT.setup : EXIT.failed;
}

function reportIssues(issues, log) {
  if (!issues.list.length) return;
  log.info('');
  log.warn(`막힌 곳 ${issues.list.length}곳 (나머지는 정상으로 만들었습니다)`);
  for (const { name, reason, fix } of issues.list) log.info(`  ${name}: ${reason}${fix ? `\n    고치는 법: ${fix}` : ''}`);
}

// 끝 코드를 돌려준다. deps는 검사에서 바꿔 끼우는 것들이다.
export async function run(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const env = deps.env ?? process.env;
  let options;
  try {
    options = parseRunArgs(args);
  } catch (error) {
    log.error(/--only/.test(error.message) ? error.message : '모르는 옵션입니다.');
    log.info(RUN_HELP);
    return EXIT.setup;
  }
  if (options.help) {
    log.info(RUN_HELP);
    return EXIT.ok;
  }

  const modules = { ...defaultModules, ...deps.modules };
  const openStore = deps.openStore ?? openFileStore;
  const { dataDir, outDir } = getPaths(env);
  let notify;
  let settings;
  let now;
  let unlock;
  try {
    settings = deps.settings ?? readSettings(env);
    now = deps.now ?? koreaTime();
    notify = await modules.loadNotify();

    // 보내지 않는 실행은 만들어 보는 것이라 시각과 기록을 따지지 않는다.
    if (!options.force && !options.noSend) {
      const { due, message } = checkDue({ now, settings, only: options.only, openStore, channelsDue: notify.channelsDue });
      if (!due) {
        log.info(message);
        return EXIT.ok;
      }
    }
    unlock = acquireLock(join(dataDir, 'run.lock'));
    if (!unlock) {
      log.info('다른 실행이 이미 돌고 있어 이번에는 쉽니다.');
      return EXIT.ok;
    }

    for (const { key, message } of checkEnv(env)) log.warn(`${key}: ${message}`);
    const issues = createIssues();
    const loaded = (deps.loadProfile ?? loadProfileFile)();
    const wrong = loaded.errors.length + loaded.warnings.length;
    if (wrong && !loaded.broken) issues.add({ name: '내 조건', reason: `조건 파일에 고칠 곳이 ${wrong}곳 있습니다. 그 항목은 빼고 판정했습니다.`, fix: 'node src/cli.js doctor에서 어느 항목인지 볼 수 있습니다.' });

    const claude = deps.claude ?? createClaude({ settings: options.skipAi ? { ...settings, AI: '' } : settings });
    const context = { ...options, settings, now, issues, loaded, claude, notify, openStore, modules, outDir, log };
    log.info(`${now.label} 소식을 만듭니다. AI는 ${claude.enabled ? `${settings.CLAUDE_MODEL}를 씁니다` : '쓰지 않습니다'}.`);

    const { benefits, models, programs } = await gather(context);
    // 하나도 받지 못한 날에 빈 소식을 보내면 오늘 보낸 것으로 적혀, 인터넷이 돌아와도 다시 보내지 않는다.
    if (models.status === 'failed' && !models.news?.length && benefits.status !== 'ok') {
      throw new Error(`자료를 하나도 받지 못했습니다. ${issues.list[0] ? `${issues.list[0].name}: ${issues.list[0].reason}` : ''}`);
    }
    const pages = await buildPages({ ...context, benefits, models });
    summarize({ benefits, models, programs, claude, pages, log });

    let code = EXIT.ok;
    if (options.noSend) {
      showPreview(notify.previewNotifications({
        settings, benefits, models, programs, marks: openStore('marks', {}).get(), claude, notes: notesFrom(issues), only: options.only, force: options.force, now, openStore,
      }), { log, env });
    } else code = await send(context, { benefits, models, programs });
    reportIssues(issues, log);
    return code;
  } catch (error) {
    log.error(`소식을 만들다 멈췄습니다: ${safeReason(error, env)}`);
    if (error?.fix) log.info(`고치는 법: ${safeReason(error.fix, env)}`);
    if (env.DEBUG) log.info(error?.stack ?? '');
    if (!options.noSend && notify && settings && now) {
      try {
        await notify.notifyFailure({ settings, error, now, openStore });
      } catch (second) {
        log.warn(`멈췄다는 알림도 보내지 못했습니다: ${safeReason(second, env)}`);
      }
    }
    return EXIT.failed;
  } finally {
    unlock?.();
  }
}

export const main = (args, options) => run(args, options);
