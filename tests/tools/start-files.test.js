// 두 번 눌러 쓰는 파일과 GitHub 실행 파일이 약속을 지키는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT } from '../../src/core/paths.js';
import { SECRETS, VARIABLES } from '../../tools/cloud-setup.js';
import { tempDir } from '../core/helpers.js';

const START = join(ROOT, 'start');
const { JOBS } = createRequire(import.meta.url)('../../start/lib/launch.cjs');
const filesIn = (end) => [START, join(START, 'more')].flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith(end)).map((name) => join(dir, name)));
const jobOf = (file) => basename(file).replace(/\.\w+$/, '').replace(/^\d-/, '');

test('Windows용과 맥·리눅스용이 짝이 맞고, 모든 일에 파일이 있다', () => {
  const names = filesIn('.bat').map(jobOf).sort();
  assert.deepEqual(names, filesIn('.command').map(jobOf).sort());
  assert.deepEqual(names, Object.keys(JOBS).sort());
  const cli = readFileSync(join(ROOT, 'src', 'cli.js'), 'utf8');
  for (const { args: [command] } of Object.values(JOBS)) assert.match(cli, new RegExp(`^  '?${command}'?: \\{ file`, 'm'), command);
});

test('.bat은 영어만 쓰고 줄 끝이 CRLF, 셸 파일은 LF이다', () => {
  for (const file of [...filesIn('.bat'), join(START, 'lib', 'run.bat')]) {
    const text = readFileSync(file, 'latin1');
    assert.match(text, /^[\x09\x0a\x0d\x20-\x7e]*$/, file);
    assert.doesNotMatch(text, /(?<!\r)\n/, file);
    if (!file.endsWith('run.bat')) assert.ok(text.includes(`run.bat" ${jobOf(file)} %*`), file);
  }
  for (const file of [...filesIn('.command'), join(START, 'lib', 'run.sh')]) {
    const text = readFileSync(file, 'utf8');
    assert.ok(text.startsWith('#!/bin/sh\n') && !text.includes('\r'), file);
    if (!file.endsWith('run.sh')) assert.ok(text.includes(`run.sh" ${jobOf(file)} "$@"`), file);
  }
});

// src/cli.js를 받은 인자를 되돌려 주는 것으로 바꾼 사본에서 실제로 실행한다.
// Node 22의 cpSync는 Windows에서 한글과 &가 든 경로로 복사하다 멈추거나 잘못 복사한다. 파일을 하나씩 복사한다.
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyTree(join(from, entry.name), join(to, entry.name));
    else copyFileSync(join(from, entry.name), join(to, entry.name));
  }
}

function copyStart(t) {
  const root = join(tempDir(t), '내 폴더 (1) & 시험');
  copyTree(START, join(root, 'start'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(join(root, 'src', 'cli.js'), "console.log('받은 명령: ' + process.argv.slice(2).join(' ')); process.exitCode = process.argv[2] === 'doctor' ? 2 : 0;");
  return root;
}

const runFile = (root, name, args = [], env = process.env) => {
  const windows = process.platform === 'win32';
  const file = join(root, 'start', ...name.split('/')) + (windows ? '.bat' : '.command');
  return windows
    ? spawnSync(process.env.ComSpec, ['/d', '/s', '/c', `""${file}" ${args.join(' ')}"`], { encoding: 'utf8', input: '', env, windowsVerbatimArguments: true })
    : spawnSync('sh', [file, ...args], { encoding: 'utf8', input: '', env });
};

test('빈칸, 한글, &가 든 폴더에서도 실행되고 끝 코드를 돌려준다', (t) => {
  const root = copyStart(t);
  const demo = runFile(root, '1-demo', ['--no-open']);
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /\[예시 결과 보기\][\s\S]*받은 명령: demo --no-open[\s\S]*끝났습니다\. 마음에 들면 2-setup/);
  const check = runFile(root, 'more/check');
  assert.equal(check.status, 2);
  assert.match(check.stdout, /받은 명령: doctor --online[\s\S]*끝 코드 2/);
  assert.match(runFile(root, '3-run-now').stdout, /받은 명령: run --no-send/);
});

test('Node.js가 없으면 받는 곳을 알리고 2로 끝난다', { skip: process.platform !== 'win32' }, (t) => {
  const root = copyStart(t);
  const env = { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATH: join(process.env.SystemRoot, 'System32'), ProgramFiles: root, BRIEF_NO_OPEN: '1' };
  const result = runFile(root, '1-demo', [], env);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /Node\.js 22 이상이 필요한데[\s\S]*https:\/\/nodejs\.org\/ko\/download/);
});

// ---- GitHub 실행 파일

const workflow = (name) => readFileSync(join(ROOT, '.github', 'workflows', name), 'utf8');

test('바깥 action은 모두 커밋 해시로 고정한다', () => {
  for (const name of readdirSync(join(ROOT, '.github', 'workflows'))) {
    for (const [, target] of workflow(name).matchAll(/uses: (\S+)/g)) assert.match(target, /^\.\/|@[0-9a-f]{40}$/, `${name}: ${target}`);
    assert.doesNotMatch(workflow(name), /run:[^\n]*\$\{\{/, `${name}: 값을 명령 글에 바로 넣지 않는다`);
  }
});

test('매일 실행은 비공개를 확인한 뒤에만 나아가고, 옮긴 값을 모두 받는다', () => {
  const daily = workflow('daily.yml');
  for (const key of SECRETS) assert.ok(daily.includes(`${key}: \${{ secrets.${key} }}`), key);
  for (const key of VARIABLES) assert.ok(daily.includes(`${key}: \${{ vars.${key} }}`), key);
  const steps = daily.slice(daily.indexOf('    steps:'), daily.indexOf('\n  pages:')).split(/\n {6}- /).slice(1);
  assert.match(steps[0], /^name: 비공개 저장소인지 확인/);
  for (const step of steps.slice(1)) assert.match(step, /^ {8}if: .*steps\.(?:guard|pull|run|public-page)\./m, step.split('\n')[0]);
  assert.match(daily, /path: site-out\/public\n/);
  assert.doesNotMatch(daily, /upload-artifact@/);
  for (const [, cron] of daily.matchAll(/cron: '(\d+) /g)) assert.notEqual(Number(cron), 0);
});
