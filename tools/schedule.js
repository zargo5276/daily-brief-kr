// 이 컴퓨터에 매일 실행을 예약한다. Windows는 작업 스케줄러, 맥은 launchd, 리눅스는 cron을 쓴다.
//
//   node src/cli.js schedule on [--dry-run]    예약한다 (--dry-run이면 무엇을 등록할지만 보인다)
//   node src/cli.js schedule off [--dry-run]   예약을 지운다
//   node src/cli.js schedule status            예약했는지와 마지막 실행을 본다
//   node src/cli.js schedule run               예약이 부르는 명령. 결과를 data/schedule.log에 남긴다
//
// 예약은 한 시간마다 부른다. 아침 7시가 지났는지, 오늘 이미 보냈는지는 하루 실행이 스스로 판단하므로 소식은 하루에 한 번만 간다.
// 아침에 컴퓨터가 꺼져 있었거나 인터넷이 끊겼어도 다음 시간에 이어서 한다.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { writeTextAtomic } from '../src/core/files.js';
import { log as defaultLog } from '../src/core/log.js';
import { ROOT, getPaths } from '../src/core/paths.js';
import { safeReason } from '../src/core/redact.js';
import { openStore } from '../src/core/store.js';
import { now as koreaTime } from '../src/core/time.js';
import { ToolError, cleanEnv, finish, runCommand } from './lib/common.js';

export const TASK_NAME = 'daily-brief-kr';
const LABEL = 'io.github.daily-brief-kr';
const CRON_MARK = `# ${TASK_NAME}`;
const MINUTE = 5; // 정각에는 다른 예약과 겹치기 쉽다.
const RUN_LIMIT_MS = 40 * 60_000;
const LOG_LIMIT = 300_000;

const xml = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
// 등록된 XML에서 글만 줄로 나눠 꺼낸다.
const textOf = (content) => content.replace(/<[^>]*>/g, '\n').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

// nvm이나 Homebrew의 실제 자리에는 버전이 들어 있어, Node를 올리면 사라진다. PATH에 같은 것을 가리키는 자리가 있으면 그것을 쓴다.
export function steadyNode({ execPath = process.execPath, env = process.env, platform = process.platform } = {}) {
  if (platform === 'win32') return execPath;
  for (const folder of (env.PATH ?? '').split(delimiter).filter((item) => item.startsWith('/'))) {
    const file = join(folder, 'node');
    try {
      if (realpathSync(file) === realpathSync(execPath)) return file;
    } catch {
      // 그 자리에는 없다.
    }
  }
  return execPath;
}

// ---- 무엇을 등록하나 (글만 만든다)

export function windowsTask({ root, node, user, systemRoot = 'C:\\Windows', date }) {
  // 시작 시각에 +09:00을 적어, 컴퓨터의 시간대가 달라도 한국 시각 7시 5분에 시작한다.
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>AI 소식과 지원금을 매일 아침 알려 줍니다. 끄려면 프로그램 폴더의 start 안에 있는 5-auto-off를 실행합니다.</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <Repetition>
        <Interval>PT1H</Interval>
        <Duration>PT16H</Duration>
      </Repetition>
      <StartBoundary>${date}T07:0${MINUTE}:00+09:00</StartBoundary>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT45M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(`${systemRoot}\\System32\\wscript.exe`)}</Command>
      <Arguments>${xml(`//B //Nologo //E:JScript "${root}\\tools\\lib\\run-hidden.jscript" "${node}"`)}</Arguments>
      <WorkingDirectory>${xml(root)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

export function launchdPlist({ root, node }) {
  const items = [node, `${root}/src/cli.js`, 'schedule', 'run'].map((text) => `    <string>${xml(text)}</string>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${items.join('\n')}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(root)}</string>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Minute</key>
    <integer>${MINUTE}</integer>
  </dict>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`;
}

// cron은 %를 줄바꿈으로 읽으므로 앞에 \를 붙인다.
export function cronLine({ root, node }) {
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`.replaceAll('%', '\\%');
  return `${MINUTE} * * * * ${quote(node)} ${quote(`${root}/src/cli.js`)} schedule run >/dev/null 2>&1 ${CRON_MARK}`;
}

const isOurs = (line) => line.trimEnd().endsWith(CRON_MARK);
// 이 프로그램의 줄만 바꾼다. 다른 예약은 그대로 둔다.
export function editCrontab(before, line) {
  const kept = before.replace(/\n+$/, '').split('\n').filter((item) => !isOurs(item));
  if (line) kept.push(line);
  const text = kept.join('\n').replace(/^\n+/, '');
  return text.trim() ? `${text}\n` : '';
}

// ---- 등록하고, 지우고, 살펴보기

function must(result, message, fix) {
  if (result.code !== 0) throw new ToolError(`${message}: ${safeReason(result.stderr.trim() || result.stdout.trim() || `끝 코드 ${result.code}`)}`, fix);
}

function windows({ run, root, node, env, date }) {
  const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
  const tool = `${systemRoot}\\System32\\schtasks.exe`;
  const { username } = userInfo();
  const content = windowsTask({ root, node, user: env.USERDOMAIN ? `${env.USERDOMAIN}\\${username}` : username, systemRoot, date });
  return {
    place: 'Windows 작업 스케줄러', content,
    commands: { on: `schtasks /Create /TN ${TASK_NAME} /XML (아래 내용을 담은 파일) /F`, off: `schtasks /Delete /TN ${TASK_NAME} /F` },
    async find() {
      const result = await run(tool, ['/Query', '/TN', TASK_NAME, '/XML']);
      return { on: result.code === 0, text: textOf(result.stdout) };
    },
    async on() {
      const dir = mkdtempSync(join(tmpdir(), 'daily-brief-'));
      try {
        const file = join(dir, 'task.xml');
        writeFileSync(file, `\ufeff${content}`, 'utf16le');
        must(await run(tool, ['/Create', '/TN', TASK_NAME, '/XML', file, '/F']), '예약하지 못했습니다',
          '회사나 학교 컴퓨터라 막혀 있을 수 있습니다. 그럴 때는 start/more 폴더의 keep-open으로 창을 켜 두고 쓸 수 있습니다.');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async off() {
      must(await run(tool, ['/Delete', '/TN', TASK_NAME, '/F']), '예약을 지우지 못했습니다', `작업 스케줄러를 열어 ${TASK_NAME}를 직접 지워 주세요.`);
    },
  };
}

function mac({ run, root, node, home, uid }) {
  const file = join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
  const content = launchdPlist({ root, node });
  const domain = `gui/${uid}`;
  const guarded = ['Desktop', 'Documents', 'Downloads'].some((name) => root.startsWith(`${home}/${name}/`));
  return {
    place: `맥의 launchd, ${file}`, content,
    commands: { on: `launchctl bootstrap ${domain} ${file}`, off: `launchctl bootout ${domain}/${LABEL}` },
    note: guarded ? '맥은 예약된 프로그램이 바탕화면, 문서, 다운로드 폴더를 읽지 못하게 막을 수 있습니다. 실행되지 않으면 이 폴더를 홈 폴더 바로 아래로 옮기고 다시 켜 주세요.' : '',
    async find() {
      const loaded = (await run('launchctl', ['print', `${domain}/${LABEL}`])).code === 0;
      return { on: loaded || existsSync(file), text: existsSync(file) ? textOf(readFileSync(file, 'utf8')) : '' };
    },
    async on() {
      writeTextAtomic(file, content);
      await run('launchctl', ['bootout', `${domain}/${LABEL}`]); // 전에 켠 것이 있으면 내린다. 없으면 실패해도 된다.
      must(await run('launchctl', ['bootstrap', domain, file]), '예약하지 못했습니다', '로그아웃했다가 다시 로그인한 뒤 status로 확인해 주세요.');
    },
    async off() {
      await run('launchctl', ['bootout', `${domain}/${LABEL}`]);
      rmSync(file, { force: true });
    },
  };
}

function linux({ run, root, node }) {
  const env = { ...cleanEnv(), LC_ALL: 'C' };
  // 읽지 못한 것을 "비어 있음"으로 보면 다른 예약을 모두 지우게 된다.
  const read = async () => {
    const result = await run('crontab', ['-l'], { env });
    if (result.notFound) throw new ToolError('cron이 설치되어 있지 않습니다.', 'sudo apt install cron 처럼 배포판의 방법으로 설치하거나, node src/cli.js watch 로 창을 켜 두고 써 주세요.', 2);
    if (result.code !== 0 && !/no crontab/i.test(result.stderr)) must(result, '지금 예약 목록을 읽지 못했습니다', '다른 예약을 지우지 않으려고 멈췄습니다. crontab -l 이 되는지 확인해 주세요.');
    return result.code === 0 ? result.stdout : '';
  };
  const write = async (text) => must(await (text ? run('crontab', ['-'], { env, input: text }) : run('crontab', ['-r'], { env })), '예약 목록을 고치지 못했습니다', 'crontab을 쓸 수 있는 계정인지 확인해 주세요.');
  const line = cronLine({ root, node });
  return {
    place: '리눅스 cron', content: line, commands: { on: 'crontab -', off: 'crontab -' },
    note: 'cron 서비스가 켜져 있어야 합니다.',
    async find() {
      const found = (await read()).split('\n').find(isOurs) ?? '';
      return { on: Boolean(found), text: found.replaceAll('\\%', '%').replaceAll("'\\''", "\0").replaceAll("'", '\n').replaceAll('\0', "'") };
    },
    on: async () => write(editCrontab(await read(), line)),
    off: async () => write(editCrontab(await read(), null)),
  };
}

function createScheduler(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const make = { win32: windows, darwin: mac }[platform] ?? linux;
  return make({
    run: deps.run ?? runCommand, root: deps.root ?? ROOT, node: deps.node ?? steadyNode(), env: deps.env ?? process.env,
    home: deps.homeDir ?? homedir(), uid: process.getuid?.() ?? 501, date: (deps.now ?? koreaTime()).date,
  });
}

// 등록된 것이 이 폴더의 것인지.
const pointsTo = (text, root) => text.split('\n').some((line) => line.trim() === root || line.trim() === `${root}/src/cli.js`);

// 공용 컴퓨터 정리(clean)가 함께 쓴다.
export async function scheduleState(deps = {}) {
  const scheduler = createScheduler(deps);
  const { on, text } = await scheduler.find();
  return { on, here: on && pointsTo(text, deps.root ?? ROOT), remove: () => scheduler.off(), place: scheduler.place };
}

// ---- 예약이 부르는 실행

async function runOnce({ run = runCommand, env, log }) {
  const { dataDir } = getPaths(env);
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'schedule.log');
  const started = koreaTime(Date.now());
  // 예약된 실행은 PATH가 짧다. npm으로 설치한 claude는 node 옆에 있는 일이 많다.
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  const childEnv = { ...env, [pathKey]: [env[pathKey], dirname(process.execPath)].filter(Boolean).join(delimiter) };
  const result = await run(process.execPath, [join(ROOT, 'src', 'cli.js'), 'run'], { cwd: ROOT, env: childEnv, timeoutMs: RUN_LIMIT_MS });
  const code = result.code ?? 1;
  const text = [result.stdout, result.stderr].map((part) => part.trim()).filter(Boolean).join('\n');
  // "이미 보냈습니다" 같은 한 줄짜리 답은 시간마다 쌓이므로 마지막 실행에만 적는다.
  if (code !== 0 || text.includes('\n')) {
    if (existsSync(file) && statSync(file).size > LOG_LIMIT) writeTextAtomic(file, readFileSync(file, 'utf8').slice(-LOG_LIMIT / 3));
    const time = [started.hour, started.minute].map((part) => String(part).padStart(2, '0')).join(':');
    appendFileSync(file, `\n===== ${started.date} ${time} (끝 코드 ${code})\n${text}\n`, { mode: 0o600 });
  }
  openStore('schedule', {}, { dir: dataDir }).set({ at: started.iso, code, message: text.split('\n')[0].slice(0, 200) });
  if (text) log.info(text);
  return code;
}

function showLast({ env, log }) {
  const { dataDir } = getPaths(env);
  const last = openStore('schedule', {}, { dir: dataDir }).get();
  if (!last.at) {
    log.info('예약으로 실행한 기록은 아직 없습니다.');
    return;
  }
  const at = koreaTime(last.at);
  log.info(`마지막 실행: ${at.label} ${at.hour}시 ${at.minute}분, ${last.code === 0 ? '정상' : `실패(끝 코드 ${last.code})`}. ${last.message}`);
  if (last.code !== 0) log.info(`자세한 기록: ${join(dataDir, 'schedule.log')}`);
}

const USAGE = '사용법: node src/cli.js schedule on | off | status (--dry-run)';

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const env = deps.env ?? process.env;
  return finish(async () => {
    let parsed;
    try {
      parsed = parseArgs({ args, allowPositionals: true, options: { 'dry-run': { type: 'boolean', default: false } } });
    } catch {
      throw new ToolError('모르는 옵션입니다.', USAGE, 2);
    }
    const { values: { 'dry-run': dryRun }, positionals: [command = 'status', ...rest] } = parsed;
    if (!['on', 'off', 'status', 'run'].includes(command) || rest.length) throw new ToolError('무엇을 할지 알 수 없습니다.', USAGE, 2);
    if (command === 'run') return runOnce({ run: deps.run, env, log });

    const scheduler = createScheduler(deps);
    if (dryRun && command !== 'status') {
      log.info(`${command === 'on' ? '아래 내용을 등록합니다' : '등록한 것을 지웁니다'}(${scheduler.place}). 지금은 보여 주기만 하고 아무것도 바꾸지 않습니다.`);
      log.info(`명령: ${scheduler.commands[command]}`);
      if (command === 'on') log.info(`\n${scheduler.content}`);
      return 0;
    }

    const { on, text } = await scheduler.find();
    const here = on && pointsTo(text, deps.root ?? ROOT);
    if (command === 'on') {
      if (on && !here) log.warn('다른 폴더의 것이 예약되어 있어 이 폴더의 것으로 바꿉니다.');
      await scheduler.on();
      log.ok(`예약했습니다. 아침 7시가 지나면 하루에 한 번 소식을 만들어 보냅니다. (${scheduler.place})`);
      log.info('그때 컴퓨터가 꺼져 있었으면 켜고 로그인한 뒤 한 시간 안에 만듭니다. 잠든 컴퓨터를 깨우지는 않습니다.');
      log.info('이 폴더를 옮기거나 이름을 바꾸면 다시 켜 주세요. 끄기: node src/cli.js schedule off');
      if (env.BRIEF_HOME) log.warn('BRIEF_HOME은 예약에 들어가지 않습니다. 예약된 실행은 프로그램 폴더의 .env와 조건을 씁니다.');
      if (scheduler.note) log.info(scheduler.note);
    } else if (command === 'off') {
      if (on) {
        await scheduler.off();
        log.ok('예약을 지웠습니다. 이제 저절로 실행되지 않습니다.');
      } else log.info('예약되어 있지 않습니다.');
    } else {
      if (!on) log.info('예약되어 있지 않습니다. 켜기: node src/cli.js schedule on');
      else if (here) log.ok(`예약되어 있습니다. (${scheduler.place})`);
      else log.warn('예약되어 있지만 다른 폴더를 가리킵니다. 폴더를 옮겼다면 node src/cli.js schedule on 을 다시 실행해 주세요.');
      showLast({ env, log });
    }
    return 0;
  }, log);
}
