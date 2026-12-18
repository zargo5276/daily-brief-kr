// 준비 도구들이 함께 쓰는 것: 고치는 법이 든 오류, 바깥 명령 부르기, 터미널에서 묻기.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { ENV_SPEC } from '../../src/core/env.js';
import { safeReason } from '../../src/core/redact.js';

// 끝 코드: 1 실패, 2 설정 부족
export class ToolError extends Error {
  constructor(message, fix = '', code = 1) {
    super(message);
    this.fix = fix;
    this.code = code;
  }
}

export async function finish(work, log) {
  try {
    return (await work()) ?? 0;
  } catch (error) {
    log.error(error instanceof ToolError ? error.message : safeReason(error));
    if (error.fix) log.info(error.fix);
    if (process.env.DEBUG) log.info(error.stack ?? '');
    return error.code === 2 ? 2 : 1;
  }
}

// Windows의 명령은 오류 글을 그 나라의 글자 방식으로 낸다. UTF-8로 읽히지 않으면 한국어 Windows의 방식으로 읽는다.
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}

// 바깥 명령에는 이 프로그램의 키를 넘기지 않는다. 필요한 값은 하나씩 표준 입력으로 준다.
export function cleanEnv(env = process.env) {
  const copy = { ...env };
  for (const { key, secret } of ENV_SPEC) if (secret) delete copy[key];
  return copy;
}

// 셸을 거치지 않고 부른다. input은 표준 입력으로만 가고, 오류 글에는 명령 인자를 적지 않는다.
// inherit이면 사용자가 그 명령과 직접 주고받는다(로그인 화면 등).
export function runCommand(file, args = [], { input = '', inherit = false, cwd, env = cleanEnv(), timeoutMs = 120_000 } = {}) {
  return new Promise((resolve) => {
    const out = [];
    const err = [];
    const result = { code: null, bytes: Buffer.alloc(0), stdout: '', stderr: '', notFound: false, timedOut: false };
    let done = false;
    const child = spawn(file, args, { cwd, env, windowsHide: !inherit, stdio: inherit ? 'inherit' : ['pipe', 'pipe', 'pipe'] });
    const timer = inherit ? null : setTimeout(() => {
      result.timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    const end = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      result.code = code;
      result.bytes = Buffer.concat(out);
      result.stdout = decode(result.bytes);
      result.stderr = decode(Buffer.concat(err));
      if (result.timedOut) result.stderr += `\n${Math.round(timeoutMs / 1000)}초 안에 끝나지 않아 멈췄습니다.`;
      resolve(result);
    };
    child.on('error', (error) => {
      result.notFound = error.code === 'ENOENT';
      err.push(Buffer.from(error.message));
      end(null);
    });
    child.on('close', end);
    if (inherit) return;
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.stdin.on('error', () => {}); // 먼저 끝난 명령에 쓰면 생기는 오류. 이유는 끝 코드로 안다.
    child.stdin.end(input);
  });
}

// 물어볼 사람이 없으면(예약, GitHub, 파이프) null을 돌려준다.
export async function askInTerminal(question) {
  if (!process.stdin.isTTY) return null;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise((resolve) => reader.once('close', () => resolve(null))); // Ctrl+C
  try {
    return (await Promise.race([reader.question(question), closed]))?.trim() ?? null;
  } catch {
    return null;
  } finally {
    reader.close();
  }
}

export const isYes = (answer) => /^(?:y|yes|예|네)$/i.test(answer ?? '');
