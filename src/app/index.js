// 관리 화면을 켠다: node src/cli.js open [--no-open] [--port 번호]
// 창을 닫아도 프로그램은 남아 있으므로, 화면의 "프로그램 끝내기"나 터미널의 Ctrl+C로 끝낸다.
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { log as defaultLog } from '../core/log.js';
import { createApi } from './api.js';
import { getPaths } from '../core/paths.js';
import { askRunning, createAppServer } from './server.js';
import { loadFiles } from './shell.js';

// 주소와 파일을 글자 그대로 넘긴다. 셸을 거치지 않으므로 글자가 명령으로 읽히지 않는다.
function open(target, { file = false } = {}) {
  const [command, args] = process.platform === 'win32' ? (file ? ['explorer.exe', [target]] : ['rundll32', ['url.dll,FileProtocolHandler', target]])
    : process.platform === 'darwin' ? ['open', [target]] : ['xdg-open', [target]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // 열지 못해도 주소가 터미널에 적혀 있다.
  child.unref();
}

export async function startApp({ log = defaultLog, port, deps = {} } = {}) {
  let finish;
  const ended = new Promise((resolve) => { finish = resolve; });
  const { routes, jobs } = createApi({ deps: { openFile: (file) => open(file, { file: true }), ...deps }, onQuit: () => finish('화면에서 끝냈습니다.') });
  const server = createAppServer({
    routes, files: loadFiles(), home: getPaths().home,
    onWindow: (address) => {
      log.info('프로그램을 한 번 더 켜서, 이미 켜져 있는 이 화면을 새 창으로 열었습니다.');
      (deps.openWindow ?? open)(address);
    },
    onEnter: (next) => log.info(`화면이 연결됐습니다. 다른 창에서 열 때는 이 주소를 쓰세요: ${next}`),
  });
  await server.start(port);
  return { ...server, jobs, ended, finish };
}

export async function main(args = [], { log = defaultLog, askOther, ...options } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: { 'no-open': { type: 'boolean', default: false }, port: { type: 'string' } } }));
    if (values.port !== undefined && !(/^\d{4,5}$/.test(values.port) && Number(values.port) <= 65535)) throw new Error('port');
  } catch {
    log.error('모르는 옵션입니다. 사용법: node src/cli.js open [--no-open] [--port 28480]');
    return 2;
  }

  // 번호를 정했거나 창을 열지 않겠다고 했으면 따로 켠다.
  if (!values['no-open'] && !values.port && await (askOther ?? askRunning)({ home: getPaths().home })) {
    log.ok('관리 화면이 이미 켜져 있어, 그 화면을 브라우저에 새로 열었습니다. 이 창은 닫아도 됩니다.');
    return 0;
  }

  const app = await startApp({ log, port: values.port ? Number(values.port) : undefined, ...options });
  const stop = () => app.finish('');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  log.info('관리 화면을 켰습니다. 이 컴퓨터에서만 열립니다.');
  log.info(`브라우저가 열리지 않으면 이 주소를 복사해 열어 주세요(한 번만 쓸 수 있습니다): ${app.entryUrl()}`);
  log.info('브라우저 창을 닫아도 프로그램은 계속 켜져 있습니다. 끝내려면 화면 아래의 "프로그램 끝내기"를 누르거나 여기에서 Ctrl+C를 누르세요.');
  if (!values['no-open']) open(app.entryUrl());

  const reason = await app.ended;
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  await app.stop();
  log.info(`${reason ? `${reason} ` : ''}관리 화면을 껐습니다.`);
  // 만들던 일이 남아 있으면 저절로 끝나지 않는다. 쓰다 만 파일은 남지 않으므로 바로 끝낸다.
  if (app.jobs.isRunning()) {
    log.info('만들던 것은 멈췄습니다. 다음에 다시 만들면 처음부터 합니다.');
    setTimeout(() => process.exit(0), 200).unref();
  }
  return 0;
}
