// 화면이 부르는 일의 목록. 주소 하나가 일 하나를 맡는다. 읽기는 GET, 바꾸기는 모두 POST다.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { inspectClaude } from '../core/claude.js';
import { readSettings } from '../core/env.js';
import * as coreHttp from '../core/http.js';
import { getPaths } from '../core/paths.js';
import { loadProfile } from '../core/profile.js';
import { now as koreaTime } from '../core/time.js';
import { openStore } from '../core/store.js';
import { run as dailyRun } from '../run.js';
import { withParticle } from '../site/layout.js';
import { CHECKABLE, checkKey } from './checks.js';
import { createJobs } from './jobs.js';
import { createKeys } from './keys.js';
import { readForm, saveForm } from './profile-form.js';
import { AppError } from './server.js';
import { aiPlan, changeApp, channelsOf, readApp, readStatus } from './status.js';
import { forgetCheck, readVerdict, recordCheck, recordRun } from './verdicts.js';
import { forScreen } from './words.js';
import { answerQuestion, isUnfinished, readLatest, readToday, removeAnswer, setMark } from './today.js';

// 결과가 달라지는 설정. 이것을 바꾸면 다시 만들라고 알린다.
const CHANGES_RESULT = new Set(['DATA_GO_KR_KEY', 'AA_API_KEY', 'AI', 'CLAUDE_MODEL']);
const SKIPPABLE = ['profile', 'benefits', 'channels', 'ai', 'schedule'];
const TEST_GAP_MS = 10_000;
// 시험 메시지로 실제로 나가는 글. 보내기 전에 화면에 그대로 보여 준다(src/notify의 sendTest가 보내는 글과 같다).
export const TEST_TEXT = '연결을 확인하는 글입니다. 이 글이 보이면 매일 소식을 받을 수 있습니다.';

// AI에게 묻는 일을 지켜보며 지금 무엇을 하는지 알린다. 묻는 쪽은 "지원금 판정 3/7"처럼 이름을 붙여 부르고, 여럿을 한꺼번에 부른다.
const AI_WORK = { 훑기: 'AI가 짐작으로 뺀 것을 훑는 중', 판정: 'AI가 하나씩 판정하는 중' };
export function watchAi(claude, tell) {
  if (!claude?.enabled) return claude;
  const counts = {};
  const ask = async (options) => {
    const [, kind, total] = /^지원금 (훑기|판정) \d+\/(\d+)$/.exec(options.label ?? '') ?? [];
    if (!kind) {
      tell(`AI에게 묻는 중: ${options.label ?? '질문'}`);
      return claude.ask(options);
    }
    const count = (counts[kind] ??= { done: 0, missed: 0 });
    const show = () => tell(`${AI_WORK[kind]}: ${total}번 가운데 ${count.done}번 마침${count.missed ? `, ${count.missed}번은 답을 받지 못함` : ''}`);
    show();
    const answer = await claude.ask(options);
    count.done += 1;
    if (!answer) count.missed += 1;
    show();
    return answer;
  };
  return Object.create(claude, { ask: { value: ask } });
}

const SCHEDULE_FRESH_MS = 5_000;
// 보기만 하고 아무것도 등록하지 않는다. 자료를 다른 자리(BRIEF_HOME)에 두었으면 예약이 쓰는 자료와 달라 알 수 없다고 한다.
async function readSchedule() {
  if (process.env.BRIEF_HOME) return 'unknown';
  const { scheduleState } = await import('../../tools/schedule.js');
  const late = new Promise((resolve) => { setTimeout(resolve, 4_000, null).unref(); });
  const state = await Promise.race([scheduleState(), late]);
  return !state ? 'unknown' : state.on && state.here ? 'on' : 'off';
}

// deps는 검사에서 인터넷, AI, 보내기, 창 열기를 가짜로 바꾸는 자리다.
export function createApi({ deps = {}, onQuit = () => {} } = {}) {
  const http = deps.http ?? coreHttp;
  const inspect = deps.inspect ?? inspectClaude;
  const run = deps.run ?? dailyRun;
  const loadNotify = deps.loadNotify ?? (() => import('../notify/index.js'));
  const kakaoLogin = deps.kakaoLogin ?? (async (options) => (await import('../../tools/kakao-login.js')).main([], options));
  const openFile = deps.openFile ?? (() => {});

  const keys = createKeys();
  const jobs = createJobs();
  const lastTest = new Map();
  const pageFile = join(getPaths().outDir, 'private', 'index.html');
  const settingsNow = () => {
    keys.sync();
    return readSettings();
  };
  // 매일 실행을 예약했는지. 화면을 옮길 때마다 묻지 않도록 잠깐 기억한다.
  const askSchedule = deps.schedule ?? readSchedule;
  let schedule = { at: -Infinity, answer: null };
  const scheduled = () => {
    if (Date.now() - schedule.at > SCHEDULE_FRESH_MS) schedule = { at: Date.now(), answer: Promise.resolve().then(askSchedule).catch(() => 'unknown') };
    return schedule.answer;
  };
  const touched = () => changeApp({ changedAt: Date.now() });

  async function make({ fresh, skipAi }) {
    // 세 시간 안에 만든 것은 그대로 다시 쓰므로, AI가 판정하다 만 것이 있으면 새로 만들게 해야 이어서 묻는다.
    const args = ['--no-send', ...(fresh || isUnfinished(readLatest()) ? ['--force'] : []), ...(skipAi ? ['--skip-ai'] : [])];
    const used = settingsNow();
    jobs.start('make', async ({ log, stage }) => {
      const staged = (label, name, load, first = '') => async (options) => stage(label, async (tell) => {
        tell(first);
        return (deps.modules?.[name] ?? (await load())[name])({ ...options, ...(options.claude ? { claude: watchAi(options.claude, tell) } : {}), log });
      }, (value) => ({ failed: 'failed', 'no-key': 'skipped', 'no-profile': 'skipped' })[value?.status] ?? 'done');
      const before = readLatest().at;
      const code = await run(args, {
        log,
        modules: {
          collectBenefits: staged('지원금 찾기', 'collectBenefits', () => import('../benefits/index.js'), '정부 자료를 받아 조건과 맞춰 보는 중'),
          collectModels: staged('AI 소식 모으기', 'collectModels', () => import('../models/index.js'), '회사 소식과 모델 목록을 받는 중'),
          buildSite: staged('결과 페이지 만들기', 'buildSite', () => import('../site/index.js')),
          // 보낼 글은 따로 보여 주므로 기록에는 싣지 않는다.
          loadNotify: async () => ({ ...(await loadNotify()), previewNotifications: () => [] }),
        },
      });
      const latest = readLatest();
      if (latest.at && latest.at !== before) recordRun({ settings: used, latest, usedAi: !skipAi });
      return code;
    });
  }

  async function preview() {
    const latest = readLatest();
    if (!latest.date) return { channels: [] };
    const notify = await loadNotify();
    const now = koreaTime();
    const channels = notify.previewNotifications({
      settings: settingsNow(), benefits: latest.benefits, models: latest.models, marks: openStore('marks', {}).get(), claude: null, notes: [], now,
    });
    return { channels: channels.map(({ label, parts }) => ({ label, parts: parts.map(({ text }) => text) })) };
  }

  async function sendTest({ channel }) {
    const settings = settingsNow();
    const target = channelsOf(settings).find((item) => item.channel === channel);
    if (!target) throw new AppError('모르는 메신저입니다.');
    if (!target.ready) throw new AppError(`${withParticle(target.label, '을/를')} 아직 연결하지 않았습니다.`);
    // 두 번 눌러 같은 글이 두 통 가는 것을 막는다.
    if (Date.now() - (lastTest.get(channel) ?? -Infinity) < TEST_GAP_MS) throw new AppError('방금 보냈습니다. 10초 뒤에 다시 누를 수 있습니다.', { status: 429 });
    lastTest.set(channel, Date.now());
    const result = await (await loadNotify()).sendTest({ settings, channel, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
    // 주소를 바꾸라는 답이면 그 주소가 통하지 않는 것이다.
    const key = { discord: 'DISCORD_WEBHOOK_URL', slack: 'SLACK_WEBHOOK_URL' }[channel];
    const fix = forScreen(result.fix);
    const change = !result.ok && Boolean(key) && String(result.fix).includes(key);
    if (change) recordCheck(key, settings[key], { result: 'rejected', text: result.reason, fix });
    else if (result.ok && key) recordCheck(key, settings[key], { result: 'ok' });
    return result.ok ? { ok: true, text: `보냈습니다. ${withParticle(target.label, '을/를')} 열어 확인해 주세요.` } : { ok: false, text: result.reason, fix, change };
  }

  const routes = new Map(Object.entries({
    'GET /api/status': async () => {
      const schedule = await scheduled();
      return readStatus({ settings: settingsNow(), loaded: loadProfile(), latest: readLatest(), app: readApp(), schedule });
    },
    'GET /api/schedule': async () => ({ schedule: await scheduled() }),
    'GET /api/setup': async () => {
      const schedule = await scheduled();
      const settings = settingsNow();
      const latest = readLatest();
      return { schedule, groups: keys.describe((key) => readVerdict(key, settings, latest)).map((group) => ({ ...group, keys: group.keys.map((item) => ({ ...item, canCheck: CHECKABLE.includes(item.key) })) })), channels: channelsOf(settings), testText: TEST_TEXT };
    },
    'POST /api/keys/save': ({ key, value }) => {
      keys.set(key, value);
      forgetCheck(key);
      if (CHANGES_RESULT.has(key)) touched();
    },
    'POST /api/keys/remove': ({ key }) => {
      keys.clear(key);
      forgetCheck(key);
      if (CHANGES_RESULT.has(key)) touched();
    },
    'POST /api/keys/check': ({ key }) => checkKey(key, { settings: settingsNow(), http, inspect }),
    'POST /api/kakao/login': () => {
      const settings = settingsNow();
      if (!settings.KAKAO_REST_API_KEY) throw new AppError('먼저 카카오 REST API 키를 넣어 주세요.');
      jobs.start('kakao', ({ log }) => kakaoLogin({ log, settings }));
    },
    'GET /api/kakao/login': () => {
      const job = jobs.read('kakao');
      return { job: job && { ...job, lines: job.lines.map(forScreen) } };
    },
    'GET /api/profile': () => readForm(),
    'POST /api/profile': (body) => saveForm(body),
    'POST /api/answers/add': (body) => {
      answerQuestion(body, { now: koreaTime() });
      touched();
    },
    'POST /api/answers/remove': (body) => {
      removeAnswer(body);
      touched();
    },
    'GET /api/today': () => ({ ...readToday({ now: koreaTime(), settings: settingsNow() }), ai: aiPlan(settingsNow()), hasPage: existsSync(pageFile) }),
    'POST /api/marks': (body) => setMark(body, { now: koreaTime() }),
    'POST /api/make': ({ fresh, skipAi }) => make({ fresh: fresh === true, skipAi: skipAi === true }),
    'GET /api/make': () => ({ job: jobs.read('make') }),
    'GET /api/preview': () => preview(),
    'POST /api/test': (body) => sendTest(body),
    'POST /api/page/open': () => {
      if (!existsSync(pageFile)) throw new AppError('아직 만든 페이지가 없습니다.', { fix: '먼저 "지금 만들기"를 눌러 주세요.' });
      openFile(pageFile);
    },
    'POST /api/skip': ({ id, undo }) => {
      if (!SKIPPABLE.includes(id)) throw new AppError('건너뛸 수 없는 일입니다.');
      const { [id]: gone, ...rest } = readApp().skipped;
      changeApp({ skipped: undo === true ? rest : { ...rest, [id]: true } });
    },
    'POST /api/quit': () => {
      setTimeout(onQuit, 150); // 답이 먼저 나가게 한다.
      return { making: jobs.isRunning('make') };
    },
  }));
  return { routes, jobs };
}
