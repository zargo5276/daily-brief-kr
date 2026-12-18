// 비밀 값 가리기. 화면, 기록, 오류 글은 모두 이것을 지난 뒤에 나간다.
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ENV_SPEC } from './env.js';
import { ROOT } from './paths.js';

const MASK = '[가림]';
const SPEC_SECRETS = new Set(ENV_SPEC.filter((item) => item.secret).map((item) => item.key));
const SPEC_OPEN = new Set(ENV_SPEC.filter((item) => !item.secret).map((item) => item.key));
// 이 프로그램의 설정이 아니어도 이름이 비밀 값을 뜻하면 가린다(ANTHROPIC_API_KEY, GITHUB_TOKEN 등).
const SECRET_NAME = /(?:^|_)(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PAT|WEBHOOK)(?:_|$)/i;
const MIN_LENGTH = 8;
const extra = new Set();

const SECRET_SHAPES = [
  [/(https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks)\/[^\s"'<>)]+/gi, `$1/${MASK}`],
  [/(https:\/\/hooks\.slack(?:-gov)?\.com)\/[^\s"'<>)]+/gi, `$1/${MASK}`],
  [/\bsk-ant-[\w-]+/g, MASK],
  [/\b(?:gh[pousr]_|github_pat_|sb_secret_|xox[abeoprs]-)[\w-]+/g, MASK],
  [/\b(Bearer|Infuser|KakaoAK)\s+[^\s"',}]+/gi, `$1 ${MASK}`],
  [/([?&](?:[\w.-]*(?:key|secret|token|password|signature)|code|sig|auth)=)[^&\s"'<>]+/gi, `$1${MASK}`],
  [/(["']?(?:access_token|refresh_token|id_token|client_secret)["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, `$1${MASK}`],
];

// 실행하면서 새로 얻은 비밀 값(카카오 토큰 등)을 가릴 목록에 더한다.
export function addSecret(value) {
  if (typeof value === 'string' && value.trim().length >= MIN_LENGTH) extra.add(value.trim());
}

function variants(value) {
  const list = new Set([value, encodeURIComponent(value), encodeURI(value), JSON.stringify(value).slice(1, -1)]);
  list.add(new URLSearchParams({ v: value }).toString().slice(2));
  try {
    list.add(decodeURIComponent(value));
  } catch {
    // 주소용으로 바꾼 값이 아니면 그대로 둔다.
  }
  return list;
}

function secretValues(env) {
  const found = new Set();
  for (const [key, raw] of Object.entries(env)) {
    const isSecret = SPEC_SECRETS.has(key) || (!SPEC_OPEN.has(key) && SECRET_NAME.test(key));
    const value = isSecret ? String(raw ?? '').trim() : '';
    if (value.length >= MIN_LENGTH) found.add(value);
  }
  for (const value of extra) found.add(value);
  const all = new Set();
  for (const value of found) for (const item of variants(value)) all.add(item);
  // 짧은 값을 먼저 지우면 그것을 품은 긴 값의 나머지가 남는다.
  return [...all].sort((a, b) => b.length - a.length);
}

export function redact(text, env = process.env) {
  let out = String(text ?? '');
  for (const secret of secretValues(env)) out = out.replaceAll(secret, MASK);
  for (const [shape, replacement] of SECRET_SHAPES) out = out.replace(shape, replacement);
  return out;
}

// 오류 글에 든 주소는 물음표 뒤를 모두 버린다. 이름을 모르는 곳에 키가 붙어 있을 수 있다.
export function stripQueries(text) {
  return String(text ?? '').replace(/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, '$1');
}

// 오류 글의 파일 자리에는 컴퓨터 사용자의 이름이 들어 있다. 프로그램 폴더 안의 자리만 남긴다.
function shortenPaths(text) {
  let out = text;
  for (const [folder, name] of [[ROOT, '.'], [homedir(), '~']]) {
    if (folder.length < 4) continue;
    for (const form of [pathToFileURL(folder).href, folder, folder.replaceAll('\\', '/')]) out = out.replaceAll(form, name);
  }
  return out;
}

export function safeReason(value, env = process.env) {
  const text = value instanceof Error ? value.message || value.name : value;
  const clean = shortenPaths(redact(stripQueries(text), env)).replace(/\s+/g, ' ').trim();
  return clean.length > 300 ? `${clean.slice(0, 299)}…` : clean || '이유를 알 수 없음';
}
