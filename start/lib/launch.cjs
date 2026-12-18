// 두 번 눌러 쓰는 파일들이 부르는 곳. 무엇을 하는지 알리고, 명령을 실행하고, 다음에 할 일을 알린다.
//   node start/lib/launch.cjs <이름> [명령에 덧붙일 옵션]
//
// 오래된 Node.js에서도 "버전이 낮다"는 안내가 나와야 하므로 옛 문법으로만 쓴다.
'use strict';

var path = require('path');
var fs = require('fs');
var childProcess = require('child_process');

var MIN_NODE = 22;
var ROOT = path.resolve(__dirname, '..', '..');

// title: 창 제목, intro: 먼저 알릴 것, args: src/cli.js에 줄 명령, next: 잘 끝났을 때 알릴 것
var JOBS = {
  demo: {
    title: '예시 결과 보기', args: ['demo'],
    intro: ['지어낸 자료로 결과 페이지를 만들어 브라우저로 엽니다.', '키, 인터넷, AI가 필요 없고 아무 데도 보내지 않습니다.'],
    next: '마음에 들면 2-setup을 열어 키와 조건을 넣어 주세요.',
  },
  setup: {
    title: '설정하기 (이 창을 닫으면 설정 화면도 멈춥니다)', args: ['open'],
    intro: ['설정 화면을 브라우저로 엽니다. 키와 조건을 넣고 결과를 볼 수 있습니다.', '이 컴퓨터에서만 열리는 화면입니다. 다 쓰면 이 창을 닫아 주세요.'],
    next: '설정을 마쳤으면 3-run-now로 한 번 만들어 보세요.',
  },
  'run-now': {
    title: '지금 만들기', args: ['run', '--no-send'], choose: true, result: true,
    intro: ['오늘의 소식을 지금 만듭니다. 처음에는 몇 분 걸릴 수 있습니다.'],
    next: '매일 아침 저절로 받으려면 4-auto-on을 열어 주세요.',
  },
  'auto-on': {
    title: '매일 실행 켜기', args: ['schedule', 'on'],
    intro: ['이 컴퓨터에 매일 실행을 예약합니다. 아침 7시가 지나면 하루에 한 번 소식을 만들어 보냅니다.'],
    next: '끄려면 5-auto-off를 열면 됩니다.',
  },
  'auto-off': {
    title: '매일 실행 끄기', args: ['schedule', 'off'],
    intro: ['이 컴퓨터의 예약을 지웁니다. 키, 조건, 기록은 그대로 둡니다.'],
  },
  check: {
    title: '설정 점검', args: ['doctor', '--online'],
    intro: ['무엇이 켜져 있고 꺼져 있는지, 자료에 접속되는지 확인합니다. 알림은 보내지 않습니다.'],
  },
  'keep-open': {
    title: '아침마다 만들기 (이 창을 닫으면 멈춥니다)', args: ['watch'],
    intro: ['예약을 쓸 수 없는 컴퓨터를 위한 방법입니다. 이 창을 켜 두면 아침마다 소식을 만듭니다.'],
  },
  'kakao-login': {
    title: '카카오톡 연결', args: ['kakao-login'],
    intro: ['브라우저로 카카오 로그인을 엽니다. .env에 카카오 키를 먼저 넣어 두어야 합니다.'],
  },
  'change-model': {
    title: 'Claude 모델 바꾸기', args: ['model'],
    intro: ['지원금을 판정하고 소식을 요약할 Claude 모델을 고릅니다.'],
  },
  'cloud-setup': {
    title: 'GitHub에서 매일 돌게 준비하기', args: ['cloud-setup'],
    intro: ['컴퓨터를 꺼 두어도 소식이 오게 합니다. GitHub 계정이 필요하고, 값을 보내기 전에 무엇을 넣을지 보여 주고 묻습니다.'],
  },
  'claude-token': {
    title: 'GitHub의 Claude 토큰 새로 넣기 (1년마다)', args: ['cloud-setup', '--claude-token'],
    intro: ['GitHub에서 매일 돌릴 때 쓰는 Claude 토큰을 새로 만들어 넣습니다. 1년이 지나 끊겼거나 끊기기 전에 씁니다.'],
  },
  clean: {
    title: '이 컴퓨터에서 내 자료 지우기', args: ['clean'],
    intro: ['키, 조건, 기록, 만든 페이지를 지웁니다. 지울 것을 먼저 보여 주고 묻습니다.'],
  },
};

function say(text) {
  process.stdout.write(text + '\n');
}

function run(args) {
  var result = childProcess.spawnSync(process.execPath, [path.join(ROOT, 'src', 'cli.js')].concat(args), { cwd: ROOT, stdio: 'inherit' });
  return typeof result.status === 'number' ? result.status : 1;
}

function openInBrowser(file) {
  var command = { win32: ['rundll32', ['url.dll,FileProtocolHandler', file]], darwin: ['open', [file]] }[process.platform] || ['xdg-open', [file]];
  var child = childProcess.spawn(command[0], command[1], { stdio: 'ignore', detached: true });
  child.on('error', function () {}); // 열지 못해도 페이지의 자리는 화면에 나와 있다.
  child.unref();
}

function finish(job, code) {
  say('');
  if (code !== 0) {
    say('끝내지 못했습니다 (끝 코드 ' + code + '). 위에 적힌 이유와 고치는 법을 봐 주세요.');
    if (job !== JOBS.check) say('설정을 점검하려면 start/more 폴더의 check를 열어 주세요.');
  } else if (job.next) say('끝났습니다. ' + job.next);
  else say('끝났습니다.');
  process.exitCode = code;
}

function start(job, extra) {
  var code = run(job.args.concat(extra));
  var page = path.join(process.env.BRIEF_HOME || ROOT, 'site-out', 'private', 'index.html');
  if (code === 0 && job.result && process.stdin.isTTY && fs.existsSync(page)) openInBrowser(page);
  finish(job, code);
}

function main(name, extra) {
  var job = Object.prototype.hasOwnProperty.call(JOBS, name) ? JOBS[name] : null;
  if (!job) {
    say('모르는 이름입니다. 쓸 수 있는 이름: ' + Object.keys(JOBS).join(', '));
    process.exitCode = 2;
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < MIN_NODE) {
    say('Node.js가 오래됐습니다. 지금은 ' + process.versions.node + '이고, ' + MIN_NODE + ' 이상이 필요합니다.');
    say('https://nodejs.org/ko/download 에서 LTS를 받아 설치한 뒤 이 파일을 다시 열어 주세요.');
    process.exitCode = 2;
    return;
  }
  process.title = 'daily-brief-kr - ' + job.title;
  say('[' + job.title + ']');
  job.intro.forEach(say);
  say('');

  if (!job.choose || extra.length || !process.stdin.isTTY) {
    start(job, extra);
    return;
  }
  say('  1. 만들어서 보기만 하기');
  say('  2. 만들어서 알림까지 보내기 (오늘 이미 보냈으면 보내지 않음)');
  say('  3. 오늘 이미 보냈어도 다시 만들어 보내기');
  var reader = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  reader.question('번호를 적고 Enter를 누르세요. 그냥 Enter를 누르면 1번입니다: ', function (answer) {
    reader.close();
    // 2는 오늘 이미 보냈으면 프로그램이 알아서 쉰다. 같은 글이 두 번 가는 것은 3을 고른 때뿐이다.
    if (answer.trim() === '2') job.args = ['run'];
    if (answer.trim() === '3') job.args = ['run', '--force'];
    say('');
    start(job, extra);
  });
}

if (require.main === module) main(process.argv[2], process.argv.slice(3));
module.exports = { JOBS: JOBS };
