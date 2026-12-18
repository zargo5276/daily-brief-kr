// 기록 보관함. GitHub의 실행은 끝나면 파일이 모두 사라지므로, 기록과 조건을 암호로 잠가
// 내 비공개 저장소의 state 가지에 파일 하나로 두고 다음 실행에서 꺼낸다.
//
//   node src/cli.js vault pull      받아서 이 컴퓨터의 기록과 합친다
//   node src/cli.js vault push      잠가서 올린다
//     --mine / --theirs             같은 파일을 양쪽에서 고쳤을 때 이 컴퓨터 것 / GitHub 것을 쓴다
//
// 끝 코드: 0 성공, 1 실패(받지 못함, 양쪽이 다름 등), 2 설정 부족
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { readSettings } from '../src/core/env.js';
import { readText, writeTextAtomic } from '../src/core/files.js';
import { acquireLock } from '../src/core/lock.js';
import { log as defaultLog } from '../src/core/log.js';
import { ROOT, getPaths } from '../src/core/paths.js';
import { safeReason } from '../src/core/redact.js';
import { mergeHistory } from '../src/site/history.js';
import { ToolError, cleanEnv, finish, runCommand } from './lib/common.js';

export const BRANCH = 'state';
const BRANCH_REF = `refs/heads/${BRANCH}`;
const LOCAL_REF = 'refs/brief/state'; // 받은 것을 잠깐 가리키는 이름. 사용자의 가지와 섞이지 않는다.
export const VAULT_FILE = 'brief.vault';
const MAX_FILE = 25 * 1024 * 1024;
const MAX_TOTAL = 200 * 1024 * 1024;

// ---- 잠그고 풀기
// 모양: 표시(8) | 소금(16) | 시작 값(12) | 확인표(16) | 잠근 내용

const MAGIC = Buffer.from('DBKRV01\n');
const HEAD = MAGIC.length + 16 + 12 + 16;
const stretch = (password, salt) => scryptSync(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export function seal(files, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', stretch(password, salt), iv);
  cipher.setAAD(MAGIC);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify({ files }))), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

const RECORD_NAME = /^data\/[a-z0-9][a-z0-9-]{0,60}\.json$/;
const DEVICE_NAME = /^data\/(?:con|prn|aux|nul|com\d|lpt\d)\.json$/; // Windows가 파일로 만들지 못하는 이름
const STAYS_HERE = new Set(['data/vault-base.json', 'data/schedule.json']); // 이 컴퓨터에만 맞는 기록

export function isVaultName(name) {
  return name === 'profile.json' || (RECORD_NAME.test(name) && !DEVICE_NAME.test(name) && !STAYS_HERE.has(name));
}

export function unseal(bytes, password) {
  if (bytes.length <= HEAD || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new ToolError('보관함의 파일 모양이 다릅니다.', '이 프로그램이 만든 보관함이 아니거나 더 새로운 버전이 만든 것입니다. 프로그램을 최신으로 받아 다시 해 주세요.');
  }
  let at = MAGIC.length;
  const take = (size) => bytes.subarray(at, at += size);
  const [salt, iv, tag] = [take(16), take(12), take(16)];
  let packed;
  try {
    const decipher = createDecipheriv('aes-256-gcm', stretch(password, salt), iv, { authTagLength: 16 });
    decipher.setAAD(MAGIC);
    decipher.setAuthTag(tag);
    packed = Buffer.concat([decipher.update(bytes.subarray(at)), decipher.final()]);
  } catch {
    throw new ToolError('보관함을 풀지 못했습니다. 암호(STATE_KEY)가 다르거나 파일이 손상됐습니다.', '보관함을 만든 컴퓨터의 .env에 있는 STATE_KEY와 같은 값인지 확인해 주세요.');
  }

  // 쓰기 전에 전부 확인한다. 하나라도 이상하면 아무것도 쓰지 않는다.
  let files;
  try {
    ({ files } = JSON.parse(gunzipSync(packed, { maxOutputLength: MAX_TOTAL }).toString('utf8')));
    for (const [name, text] of Object.entries(files)) {
      if (typeof text !== 'string') throw new Error('글이 아님');
      if (isVaultName(name)) JSON.parse(text);
    }
  } catch {
    throw new ToolError('보관함의 내용이 깨져 있습니다.', '이 컴퓨터의 기록은 그대로 두었습니다.');
  }
  if (Object.keys(files).some((name) => !isVaultName(name))) {
    throw new ToolError('보관함에 이 프로그램이 모르는 파일이 들어 있어 풀지 않았습니다.', '더 새로운 버전이 만든 것일 수 있습니다. 프로그램을 최신으로 받아 다시 해 주세요.');
  }
  return files;
}

// ---- 이 컴퓨터의 기록

const pathOf = (paths, name) => (name === 'profile.json' ? paths.profileFile : join(paths.dataDir, name.slice('data/'.length)));
const hashOf = (text) => createHash('sha256').update(text).digest('hex');
const hashesOf = (files) => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hashOf(text)]));

function readLocal(paths, log) {
  const names = existsSync(paths.dataDir) ? readdirSync(paths.dataDir).map((name) => `data/${name}`) : [];
  const files = {};
  for (const name of ['profile.json', ...names.sort()].filter(isVaultName)) {
    const file = pathOf(paths, name);
    if (!existsSync(file)) continue;
    if (statSync(file).size > MAX_FILE) {
      log.warn(`${name}이 너무 커서 보관하지 않습니다.`);
      continue;
    }
    const text = readText(file);
    try {
      JSON.parse(text);
      files[name] = text;
    } catch {
      // 조건 파일은 사람이 고치다 틀릴 수 있다. 빼고 올리면 GitHub에서 조건이 사라지므로 멈춘다.
      if (name === 'profile.json') throw new ToolError('조건 파일(profile.json)의 쉼표나 따옴표가 잘못되어 있습니다.', 'node src/cli.js doctor로 어디인지 확인하고 고친 뒤 다시 해 주세요.');
      log.warn(`${name}의 내용이 깨져 있어 보관하지 않습니다.`);
    }
  }
  return files;
}

// 마지막으로 주고받은 때의 지문. 그 뒤에 어느 쪽이 바뀌었는지 가린다.
const baseFile = (paths) => join(paths.dataDir, 'vault-base.json');
function readBase(paths) {
  try {
    const base = JSON.parse(readText(baseFile(paths)));
    return typeof base.commit === 'string' && base.files ? base : null;
  } catch {
    return null;
  }
}
const writeBase = (paths, commit, files) => writeTextAtomic(baseFile(paths), `${JSON.stringify({ commit, files: hashesOf(files) }, null, 2)}\n`);

// 사람이 고쳤거나, 잃으면 같은 소식이 다시 가는 파일. 그 밖의 것은 다시 만들 수 있어 양쪽이 다르면 GitHub 것을 쓴다.
const PRECIOUS = new Map([
  ['profile.json', '내 조건'], ['data/marks.json', '신청함·숨김 표시'], ['data/notify.json', '보낸 기록'], ['data/kakao-token.json', '카카오톡 연결'],
]);

// 보관함의 파일마다 받을지 그대로 둘지 정한다. 한쪽만 바뀌었으면 바뀐 쪽을 쓴다.
export function planMerge({ local, remote, base, prefer = null }) {
  const take = [];
  const conflicts = [];
  for (const name of Object.keys(remote)) {
    const theirs = hashOf(remote[name]);
    const mine = local[name] === undefined ? null : hashOf(local[name]);
    const before = base?.files[name] ?? null;
    if (mine === null) take.push(name);
    else if (mine === theirs || theirs === before) continue;
    else if (mine === before || prefer === 'theirs') take.push(name);
    else if (prefer === 'mine') continue;
    else if (PRECIOUS.has(name)) conflicts.push(name);
    else take.push(name);
  }
  return { take, conflicts };
}

// ---- git

// GitHub에서 실행할 때의 토큰은 명령 인자가 아니라 환경 변수로 git에 넘긴다. 인자는 다른 프로그램이 볼 수 있다.
export function gitEnv(env = process.env) {
  const copy = cleanEnv(env);
  const token = env.VAULT_TOKEN?.trim();
  delete copy.VAULT_TOKEN;
  if (!process.stdin.isTTY) copy.GIT_TERMINAL_PROMPT = '0';
  if (token) {
    const count = Number(copy.GIT_CONFIG_COUNT) || 0;
    copy.GIT_CONFIG_COUNT = String(count + 1);
    copy[`GIT_CONFIG_KEY_${count}`] = 'http.https://github.com/.extraheader';
    copy[`GIT_CONFIG_VALUE_${count}`] = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  }
  return copy;
}

export function createRemote({ repoDir = ROOT, env = process.env, run = runCommand } = {}) {
  // 커밋에 이 컴퓨터 사용자의 이름과 메일이 들어가지 않게 한다.
  const name = 'daily-brief-kr';
  const email = `${name}@users.noreply.github.com`;
  const childEnv = { ...gitEnv(env), LC_ALL: 'C', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  const git = (args, options = {}) => run('git', args, { cwd: repoDir, env: childEnv, ...options });
  const must = async (args, options, message, fix) => {
    const result = await git(args, options);
    if (result.code !== 0) throw new ToolError(`${message}: ${safeReason(result.stderr || `git이 ${result.code} 코드로 끝났습니다.`, env)}`, fix);
    return result;
  };

  return {
    async check() {
      if ((await git(['--version'])).notFound) throw new ToolError('git이 설치되어 있지 않습니다.', 'https://git-scm.com/downloads 에서 받아 설치한 뒤 다시 해 주세요.', 2);
      const setup = '먼저 node src/cli.js cloud-setup으로 내 비공개 저장소를 준비해 주세요.';
      // 다른 저장소 안에 풀어 놓은 폴더라면 그 저장소에 올리게 된다.
      const top = await git(['rev-parse', '--show-prefix']);
      if (top.code !== 0 || top.stdout.trim()) throw new ToolError('이 폴더가 git 저장소가 아닙니다.', setup, 2);
      if ((await git(['remote', 'get-url', 'origin'])).code !== 0) throw new ToolError('올릴 저장소(origin)가 정해져 있지 않습니다.', setup, 2);
    },

    // 보관함이 없으면 null. 물어보지 못한 것은 "없음"이 아니라 실패다. 둘을 헷갈리면 빈 기록으로 지난 기록을 덮는다.
    async head() {
      const { stdout } = await must(['ls-remote', 'origin', BRANCH_REF], {}, '보관함이 있는지 확인하지 못했습니다',
        '인터넷 연결과 GitHub 로그인을 확인하고 다시 해 주세요. 기록은 바꾸지 않았습니다.');
      const line = stdout.split('\n').find((item) => item.trimEnd().endsWith(`\t${BRANCH_REF}`));
      return line ? line.split('\t')[0] : null;
    },

    async fetch() {
      const fix = '잠시 뒤 다시 해 주세요. 기록은 바꾸지 않았습니다.';
      await must(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', `+${BRANCH_REF}:${LOCAL_REF}`], {}, '보관함을 받지 못했습니다', fix);
      const commit = (await must(['rev-parse', '--verify', `${LOCAL_REF}^{commit}`], {}, '받은 보관함을 읽지 못했습니다', fix)).stdout.trim();
      const { bytes } = await must(['cat-file', 'blob', `${commit}:${VAULT_FILE}`], {}, `${BRANCH} 가지에 보관함 파일이 없습니다`,
        `${BRANCH} 가지를 다른 일에 쓰고 있다면 그 가지의 이름을 바꿔 주세요.`);
      return { commit, bytes };
    },

    // 지난 이력 없이 커밋 하나로 바꾼다. 가지가 expected와 다르면 git이 거절하므로, 확인하고 올리는 사이에 바뀐 것도 덮지 않는다.
    // 그사이 바뀌었으면 null을 돌려준다.
    async replace(bytes, expected = null) {
      const fail = '보관함을 만들지 못했습니다';
      const blob = (await must(['hash-object', '-w', '--stdin'], { input: bytes }, fail)).stdout.trim();
      const tree = (await must(['mktree'], { input: `100644 blob ${blob}\t${VAULT_FILE}\n` }, fail)).stdout.trim();
      const commit = (await must(['commit-tree', tree, '-m', 'state'], {}, fail)).stdout.trim();
      const pushed = await git(['push', '--quiet', '--no-verify', `--force-with-lease=${BRANCH_REF}:${expected ?? ''}`, 'origin', `${commit}:${BRANCH_REF}`]);
      const now = pushed.code === 0 ? commit : await this.head();
      if (now === commit) {
        await git(['update-ref', LOCAL_REF, commit]);
        return commit;
      }
      if (now !== expected) return null;
      throw new ToolError(`보관함을 올리지 못했습니다: ${safeReason(pushed.stderr, env)}`, '내 저장소에 쓸 수 있는 계정으로 GitHub에 로그인되어 있는지 확인해 주세요.');
    },
  };
}

// ---- 실행 기록에서 가리기

const REGION = /^(\S{2,})(?:통합특별시|특별자치시|특별자치도|특별시|광역시|[시군구도])$/;

// 조건 파일과 토큰의 값을 GitHub가 실행 기록에서 ***로 바꾸게 하는 줄.
export function maskLines(files) {
  const words = new Set();
  const collect = (value) => {
    if (typeof value === 'number' && value >= 100) words.add(String(value));
    else if (typeof value === 'string') {
      for (const word of value.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line.length >= 2)) {
        words.add(word);
        const short = REGION.exec(word)?.[1]; // 조건에 청주시라고 적었어도 기록에는 "청주"로 나올 수 있다.
        if (short) words.add(short);
      }
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) if (!key.startsWith('_')) collect(item);
    }
  };
  for (const name of ['profile.json', 'data/kakao-token.json']) if (files[name]) collect(JSON.parse(files[name]));
  return [...words].map((word) => `::add-mask::${word.replaceAll('%', '%25')}`);
}

// ---- 명령

// 지난 날짜의 기록은 양쪽에서 따로 쌓였어도 날짜로 합칠 수 있다. 같은 날은 GitHub 것을 쓴다.
const DAYS_NAME = /^data\/days-(?:private|public)\.json$/;
const mergeDays = (theirs, mine) => `${JSON.stringify(mergeHistory(JSON.parse(theirs), JSON.parse(mine)), null, 2)}\n`;

async function receive({ remote, paths, password, prefer, log }) {
  const { commit, bytes } = await remote.fetch();
  const theirs = unseal(bytes, password);
  const local = readLocal(paths, log);
  const { take, conflicts } = planMerge({ local, remote: theirs, base: readBase(paths), prefer });
  if (conflicts.length) {
    throw new ToolError(`이 컴퓨터와 GitHub에서 같은 것을 서로 다르게 고쳤습니다: ${conflicts.map((name) => `${PRECIOUS.get(name)}(${name})`).join(', ')}`,
      '아무것도 바꾸지 않았습니다. 이 컴퓨터의 것을 쓰려면 --mine, GitHub의 것을 쓰려면 --theirs를 붙여 다시 해 주세요.');
  }
  for (const name of take) {
    const both = DAYS_NAME.test(name) && local[name] !== undefined && prefer !== 'theirs';
    writeTextAtomic(pathOf(paths, name), both ? mergeDays(theirs[name], local[name]) : theirs[name]);
  }
  writeBase(paths, commit, theirs);
  return { theirs, taken: take.length };
}

async function pull(context) {
  const { remote, log, env, print } = context;
  if (!(await remote.head())) {
    log.info('아직 보관함이 없습니다. 처음 실행하는 것으로 봅니다.');
    return;
  }
  const { theirs, taken } = await receive(context);
  if (env.GITHUB_ACTIONS) for (const line of maskLines(theirs)) print(line);
  log.ok(`보관함을 풀었습니다. 파일 ${Object.keys(theirs).length}개 가운데 ${taken}개를 새로 받았습니다.`);
}

async function push(context) {
  const { remote, paths, password, log } = context;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const head = await remote.head();
    // 받은 뒤로 GitHub 쪽이 바뀌었으면 먼저 받아 합친다. 합칠 수 없으면 여기서 멈춘다.
    if (head && readBase(paths)?.commit !== head) {
      const { taken } = await receive(context);
      if (taken) log.info(`GitHub에서 바뀐 파일 ${taken}개를 먼저 받아 합쳤습니다.`);
    }
    const base = head ? readBase(paths) : null;
    const files = readLocal(paths, log);
    const names = Object.keys(files);
    if (!names.length) throw new ToolError('올릴 기록과 조건이 없습니다.', '조건 파일을 만들거나 한 번 실행한 뒤 다시 해 주세요.', 2);
    const hashes = hashesOf(files);
    const before = Object.keys(base?.files ?? {});
    const gone = before.filter((name) => !(name in hashes));
    if (base && !gone.length && names.length === before.length && names.every((name) => hashes[name] === base.files[name])) {
      log.ok('바뀐 것이 없어 올리지 않았습니다.');
      return;
    }
    if (gone.length) log.warn(`이 컴퓨터에서 지운 파일은 보관함에서도 빠집니다: ${gone.join(', ')}`);
    const commit = await remote.replace(seal(files, password), base?.commit ?? null);
    if (commit) {
      writeBase(paths, commit, files);
      log.ok(`파일 ${names.length}개를 잠가 ${BRANCH} 가지에 올렸습니다.`);
      return;
    }
  }
  throw new ToolError('올리는 동안 GitHub의 기록이 계속 바뀌어 멈췄습니다.', '잠시 뒤 다시 해 주세요. GitHub의 기록은 덮지 않았습니다.');
}

const USAGE = '사용법: node src/cli.js vault push 또는 vault pull (--mine, --theirs)';

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const env = deps.env ?? process.env;
  return finish(async () => {
    let parsed;
    try {
      parsed = parseArgs({ args, allowPositionals: true, options: { mine: { type: 'boolean' }, theirs: { type: 'boolean' } } });
    } catch {
      throw new ToolError('모르는 옵션입니다.', USAGE, 2);
    }
    const { values: { mine, theirs }, positionals: [command, ...rest] } = parsed;
    const work = { push, pull }[command];
    if (!work || rest.length || (mine && theirs)) throw new ToolError('무엇을 할지 알 수 없습니다.', USAGE, 2);

    const password = readSettings(env).STATE_KEY;
    if (password.length < 16) throw new ToolError(password ? 'STATE_KEY가 너무 짧습니다. 16자 이상이어야 합니다.' : '보관함 암호(STATE_KEY)가 비어 있습니다.', 'node src/cli.js cloud-setup을 실행하면 만들어 .env에 적습니다.', 2);
    const paths = getPaths(env);
    const remote = deps.remote ?? createRemote({ repoDir: deps.repoDir, env });
    await remote.check();

    const unlock = acquireLock(join(paths.dataDir, 'run.lock'));
    if (!unlock) throw new ToolError('지금 소식을 만드는 중이라 기록을 옮길 수 없습니다.', '끝난 뒤 다시 해 주세요.');
    try {
      await work({ remote, paths, password, prefer: mine ? 'mine' : theirs ? 'theirs' : null, log, env, print: deps.print ?? ((line) => process.stdout.write(`${line}\n`)) });
    } finally {
      unlock();
    }
  }, log);
}
