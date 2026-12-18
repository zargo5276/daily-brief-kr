// 화면에서 .env의 값을 넣고 지운다. 비밀 값은 받기만 하고 다시 내주지 않는다.
import { existsSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { parseEnv } from 'node:util';
import { DEFAULT_KAKAO_REDIRECT, ENV_SPEC, writeEnvValue } from '../core/env.js';
import { readText } from '../core/files.js';
import { getPaths } from '../core/paths.js';
import { addSecret } from '../core/redact.js';
import { EDITABLE_KEYS, KEY_GROUPS, KEY_GUIDE } from './guide.js';
import { AppError } from './server.js';

const SPEC = new Map(ENV_SPEC.map((item) => [item.key, item]));
const MAX_LENGTH = 2000;

// 메신저나 문서에서 복사하면 보이지 않는 글자, 따옴표, "이름=" 앞부분이 함께 따라온다.
function tidy(key, raw) {
  let value = raw.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').trim();
  if (value.toUpperCase().startsWith(`${key}=`)) value = value.slice(key.length + 1).trim();
  const quoted = /^(["'`])([\s\S]*)\1$/.exec(value);
  return quoted ? quoted[2].trim() : value;
}

// 이 값은 그대로 실행되므로, 이 컴퓨터에 있는 claude라는 이름의 파일만 받는다.
// \\로 시작하는 자리는 다른 컴퓨터를 가리킨다. 있는지 보기만 해도 그쪽에 로그인 정보가 갈 수 있어 먼저 막는다.
function checkProgram(value) {
  if (/^[\\/]{2}/.test(value) || !isAbsolute(value)) return '이 컴퓨터에 있는 파일의 자리를 처음부터 끝까지 적어 주세요. 예: C:\\Users\\이름\\.local\\bin\\claude.exe';
  if (!/^(?:claude(?:\.\w+)?|cli\.js)$/i.test(basename(value.replaceAll('\\', '/')))) return 'claude라는 이름의 파일만 쓸 수 있습니다.';
  return null;
}

export function createKeys() {
  const { env } = process;
  const file = getPaths().envFile;
  const read = () => (existsSync(file) ? parseEnv(readText(file)) : {});
  const text = (value) => String(value ?? '').trim();

  // 컴퓨터의 환경 변수에 있는 값은 .env보다 앞선다. 여기서 .env를 고쳐도 바뀌지 않으므로 그렇다고 알린다.
  const atStart = read();
  const outside = new Set([...SPEC.keys()].filter((key) => text(env[key]) && text(env[key]) !== text(atStart[key])));

  // 화면을 켜 둔 채 .env를 손으로 고쳤을 수 있어 볼 때마다 다시 읽는다.
  function sync() {
    const now = read();
    for (const { key, secret } of ENV_SPEC) {
      if (outside.has(key)) continue;
      const value = text(now[key]);
      if (secret) addSecret(value);
      if (value) env[key] = value;
      else delete env[key];
    }
  }

  // verdictOf(key)는 그 값이 마지막으로 통했는지를 준다.
  function describe(verdictOf = () => null) {
    const redirect = text(env.KAKAO_REDIRECT_URI) || DEFAULT_KAKAO_REDIRECT;
    return KEY_GROUPS.map(({ keys, ...group }) => ({
      ...group,
      keys: keys.map((key) => {
        const { secret, label, url, whenEmpty, howto, check } = SPEC.get(key);
        const guide = KEY_GUIDE[key] ?? {};
        const raw = text(env[key]);
        const problem = raw && check ? check(raw) : null;
        // 고르는 설정에서 off와 0은 비운 것과 같다.
        const value = !guide.choices ? raw : /^(?:off|0)$/i.test(raw) ? '' : raw.toLowerCase() || guide.fallback || '';
        // 파일에 직접 적은 모델 이름처럼 목록에 없는 값도 지금 고른 것으로 보여야 한다. 안 보이면 저장할 때 지워진다.
        const choices = guide.choices && !guide.choices.some((choice) => choice.value === value) ? [...guide.choices, { value, label: `지금 값: ${value}` }] : guide.choices;
        const verdict = value ? verdictOf(key) : null;
        return {
          key, secret, label, url, whenEmpty, howto, ...guide, ...(choices ? { choices } : {}),
          steps: (guide.steps ?? []).map((step) => step.replace('{redirect}', redirect)),
          state: !value ? 'empty' : problem ? 'bad' : verdict?.result === 'rejected' ? 'rejected' : 'set',
          refused: verdict?.result === 'rejected' ? { text: verdict.text, fix: verdict.fix } : null,
          problem, outside: outside.has(key),
          ...(secret ? {} : { value }),
        };
      }),
    }));
  }

  function specOf(key) {
    if (typeof key !== 'string' || !EDITABLE_KEYS.has(key)) throw new AppError('여기에서 바꿀 수 없는 설정입니다.');
    if (outside.has(key)) throw new AppError('이 값은 컴퓨터의 환경 변수에 들어 있어 여기에서 바꿀 수 없습니다.', { fix: '환경 변수에서 지우고 프로그램을 다시 켜면 여기에서 넣을 수 있습니다.' });
    return SPEC.get(key);
  }

  return {
    sync,
    describe,
    set(key, raw) {
      const { check, secret } = specOf(key);
      if (typeof raw !== 'string' || raw.length > MAX_LENGTH) throw new AppError('값이 너무 깁니다. 필요한 부분만 복사했는지 봐 주세요.');
      const value = tidy(key, raw);
      if (!value) throw new AppError('칸이 비어 있습니다. 값을 붙여 넣어 주세요.', { fix: '지우고 싶으면 "지우기"를 눌러 주세요.' });
      // 틀린 값을 넣었을 때 오류 글에 그 값이 섞여도 가려지게 먼저 올려 둔다.
      if (secret) addSecret(value);
      if (/[\r\n\0]/.test(value)) throw new AppError('여러 줄이 들어 있습니다. 한 줄만 복사해 주세요.');
      const problem = (key === 'CLAUDE_PATH' ? checkProgram(value) : null) ?? check?.(value);
      if (problem) throw new AppError(problem);
      try {
        writeEnvValue(key, value, file);
      } catch (error) {
        if (error.code) throw Object.assign(new Error(`.env 파일에 적지 못했습니다(${error.code}).`), { fix: '그 파일을 열어 둔 프로그램을 닫고 다시 해 주세요.' });
        throw new AppError(error.message);
      }
      env[key] = value;
    },
    clear(key) {
      specOf(key);
      if (existsSync(file)) writeEnvValue(key, '', file);
      delete env[key];
    },
  };
}
