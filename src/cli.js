#!/usr/bin/env node
// 명령의 입구. 이름을 보고 맡은 파일을 불러 main(args)를 부르고, 돌려준 값을 끝 코드로 쓴다.
// 오래된 Node.js에서도 안내가 나오도록, 버전을 확인한 뒤에야 나머지를 불러온다.
const MIN_NODE = 22;

const COMMANDS = {
  demo: { file: './demo.js', about: '예시 자료로 결과를 봅니다. 키, 인터넷, AI가 필요 없습니다' },
  run: { file: './run.js', about: '하루 소식을 만들어 보냅니다 (--force, --no-send, --only, --skip-ai)' },
  open: { file: './app/index.js', about: '설정하고 결과를 보는 화면을 엽니다' },
  doctor: { file: './doctor.js', about: '설정을 점검하고 고치는 법을 알려 줍니다 (--online)' },
  watch: { file: './watch.js', about: '창을 켜 두고 아침마다 만듭니다', ownEnv: true },
  model: { file: './model.js', about: 'Claude 모델을 바꿉니다' },
  'kakao-login': { file: '../tools/kakao-login.js', about: '카카오톡에 연결합니다 (--test)' },
  schedule: { file: '../tools/schedule.js', about: '이 컴퓨터에 매일 아침 예약합니다 (on, off, status)' },
  'cloud-setup': { file: '../tools/cloud-setup.js', about: 'GitHub에서 매일 돌게 준비합니다' },
  'live-setup': { file: '../tools/live-setup.js', about: '"지금 소식 받기"의 준비를 안내하고 점검합니다' },
  live: { file: './live/index.js', about: '지금 소식을 만듭니다. GitHub가 부릅니다 (--preview)' },
  programs: { file: './programs/cli.js', about: '청년 프로그램을 읽고 판정해 미리 봅니다 (--no-ai)' },
  vault: { file: '../tools/vault.js', about: '기록을 암호로 잠가 올리고 받습니다 (push, pull)' },
  clean: { file: '../tools/clean.js', about: '이 컴퓨터에서 키와 조건과 기록을 지웁니다' },
  eval: { file: '../eval/index.js', about: '지원금 판정을 시험 문제로 채점합니다' },
};

function showHelp(print) {
  print('사용법: node src/cli.js <명령>\n');
  for (const [name, { about }] of Object.entries(COMMANDS)) print(`  ${name.padEnd(12)} ${about}`);
  print('\n처음이면 demo로 결과를 먼저 보고, doctor로 무엇을 넣으면 무엇이 켜지는지 확인해 주세요.');
}

async function start([name, ...args]) {
  if (Number(process.versions.node.split('.')[0]) < MIN_NODE) {
    console.error(`Node.js ${MIN_NODE} 이상이 필요합니다. 지금은 ${process.versions.node}입니다. https://nodejs.org/ko 에서 LTS를 받아 주세요.`);
    return 2;
  }
  if (!name || ['help', '--help', '-h'].includes(name)) {
    showHelp(console.log);
    return 0;
  }
  if (!Object.hasOwn(COMMANDS, name)) {
    console.error('모르는 명령입니다.\n');
    showHelp(console.error);
    return 2;
  }
  const { file, ownEnv } = COMMANDS[name];
  const { log } = await import('./core/log.js');
  try {
    // watch는 실행할 때마다 .env를 새로 읽는다. 여기서 읽어 두면 그사이 고친 값이 밀린다.
    if (!ownEnv) (await import('./core/env.js')).loadEnv();
    const { main } = await import(file);
    const code = await main(args, { log });
    return Number.isInteger(code) ? code : 0;
  } catch (error) {
    log.error(error?.message || String(error));
    if (error?.fix) log.info(`고치는 법: ${error.fix}`);
    if (process.env.DEBUG) log.info(error?.stack ?? '');
    else log.info('자세한 오류를 보려면 환경 변수 DEBUG=1을 주고 다시 실행해 주세요.');
    return 1;
  }
}

// process.exit로 끊으면 아직 내보내지 못한 글이 잘릴 수 있어 끝 코드만 정한다.
process.exitCode = await start(process.argv.slice(2));
