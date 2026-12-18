// 설정 읽기. ENV_SPEC 하나를 설정 읽기, 점검(doctor), 관리 화면, 비밀 값 가리기가 함께 쓴다.
import { parseEnv } from 'node:util';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, getPaths } from './paths.js';
import { readText, writeTextAtomic } from './files.js';
import { checkSupabaseKey, checkSupabaseUrl } from '../live/config.js';

export const CLAUDE_MODELS = ['haiku', 'sonnet', 'opus'];
export const DEFAULT_MODEL = 'opus';
export const DEFAULT_KAKAO_REDIRECT = 'http://localhost:28474/callback';

const matches = (pattern, message) => (value) => (pattern.test(value) ? null : message);
const webUrl = (value) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol) ? null : 'http나 https로 시작하는 주소가 아닙니다.';
  } catch {
    return '주소 모양이 아닙니다. https://부터 통째로 넣어 주세요.';
  }
};

// check는 값이 있을 때만 부르고, 문제가 없으면 null을 돌려준다. 돌려주는 글에 값을 넣지 않는다.
export const ENV_SPEC = Object.freeze([
  {
    key: 'AI', group: 'AI', secret: false, label: 'AI로 판정하고 요약하기',
    howto: 'Claude Code를 설치하고 로그인한 뒤 claude라고 적습니다.',
    url: 'https://code.claude.com/docs/en/setup',
    whenEmpty: 'AI 없이 규칙으로만 고르고, 설명과 요약이 짧아집니다.',
    check: matches(/^(claude|off)$/i, 'claude 또는 off만 쓸 수 있습니다.'),
  },
  {
    key: 'CLAUDE_MODEL', group: 'AI', secret: false, label: 'Claude 모델',
    howto: 'haiku(빠르고 적게 씀), sonnet(중간), opus(가장 꼼꼼함) 가운데 하나를 적습니다.',
    url: 'https://code.claude.com/docs/en/model-config',
    whenEmpty: `${DEFAULT_MODEL}를 씁니다.`,
    check: matches(/^(haiku|sonnet|opus|claude-[a-z0-9.-]+)$/i, 'haiku, sonnet, opus 또는 claude-로 시작하는 모델 이름만 쓸 수 있습니다.'),
  },
  {
    key: 'CLAUDE_PATH', group: 'AI', secret: false, label: 'Claude Code 실행 파일의 자리',
    howto: '설치했는데 찾지 못할 때만 적습니다. Windows는 where claude, 맥과 리눅스는 which claude로 알 수 있습니다.',
    url: 'https://code.claude.com/docs/en/setup',
    whenEmpty: '자동으로 찾습니다.',
    check: (value) => (existsSync(value) ? null : '그 자리에 파일이 없습니다.'),
  },
  {
    key: 'DATA_GO_KR_KEY', group: '자료', secret: true, label: '공공데이터포털 인증키 (보조금24)',
    howto: '가입하고 "대한민국 공공서비스(혜택) 정보"를 활용신청한 뒤, 마이페이지의 일반 인증키(Decoding)를 넣습니다.',
    url: 'https://www.data.go.kr/data/15113968/openapi.do',
    whenEmpty: '정부 지원금을 받지 않습니다. AI 소식은 나옵니다.',
    check: (value) => {
      if (/%[0-9a-f]{2}/i.test(value)) return 'Encoding 키로 보입니다. 같은 화면의 Decoding 키를 넣어 주세요.';
      return /^\S{20,}$/.test(value) ? null : '인증키가 너무 짧거나 빈칸이 섞였습니다.';
    },
  },
  {
    key: 'AA_API_KEY', group: '자료', secret: true, label: 'Artificial Analysis 키 (AI 모델 종합 점수)',
    howto: '가입하고 API 화면에서 무료 키를 만듭니다.',
    url: 'https://artificialanalysis.ai/data-api/docs',
    whenEmpty: '종합 점수 없이 공개 시험 점수(Epoch AI)만 씁니다.',
    check: matches(/^\S{10,}$/, '키가 너무 짧거나 빈칸이 섞였습니다.'),
  },
  {
    key: 'DISCORD_WEBHOOK_URL', group: '알림', secret: true, label: '디스코드 채널 주소(웹후크)',
    howto: '내 서버의 채널 설정 > 연동 > 웹후크에서 새로 만들고 주소를 복사합니다.',
    url: 'https://support.discord.com/hc/ko/articles/228383668',
    whenEmpty: '디스코드로 보내지 않습니다.',
    check: matches(/^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+/i, '디스코드 웹후크 주소의 모양이 아닙니다.'),
  },
  {
    key: 'SLACK_WEBHOOK_URL', group: '알림', secret: true, label: '슬랙 채널 주소(웹후크)',
    howto: '슬랙 앱을 만들고 Incoming Webhooks를 켠 뒤 채널을 골라 주소를 복사합니다.',
    url: 'https://api.slack.com/apps',
    whenEmpty: '슬랙으로 보내지 않습니다.',
    check: matches(/^https:\/\/hooks\.slack(?:-gov)?\.com\/(?:services|workflows|triggers)\/\S+/i, '슬랙 웹후크 주소의 모양이 아닙니다.'),
  },
  {
    key: 'KAKAO_REST_API_KEY', group: '알림', secret: true, label: '카카오 REST API 키',
    howto: '카카오 개발자 사이트에서 앱을 만들고 REST API 키를 복사합니다. 넣은 뒤 node src/cli.js kakao-login으로 한 번 로그인합니다.',
    url: 'https://developers.kakao.com/console/app',
    whenEmpty: '카카오톡으로 보내지 않습니다.',
    check: matches(/^[0-9a-z]{20,}$/i, '카카오 키의 모양이 아닙니다(영문과 숫자로만 된 긴 글자).'),
  },
  {
    key: 'KAKAO_CLIENT_SECRET', group: '알림', secret: true, label: '카카오 클라이언트 시크릿',
    howto: '카카오 앱의 카카오 로그인 설정에서 클라이언트 시크릿이 켜져 있으면 그 값을 넣습니다. 새로 만든 앱은 켜져 있습니다.',
    url: 'https://developers.kakao.com/console/app',
    whenEmpty: '시크릿 없이 로그인합니다. 카카오 앱에서 켜 두었다면 로그인이 거절됩니다.',
    check: matches(/^\S{10,}$/, '값이 너무 짧거나 빈칸이 섞였습니다.'),
  },
  {
    key: 'KAKAO_REDIRECT_URI', group: '알림', secret: false, label: '카카오 로그인 뒤 돌아올 주소',
    howto: '카카오 앱에 등록한 Redirect URI와 한 글자도 다르지 않게 적습니다.',
    url: 'https://developers.kakao.com/console/app',
    whenEmpty: `${DEFAULT_KAKAO_REDIRECT}을 씁니다.`,
    check: webUrl,
  },
  {
    key: 'PUBLISH', group: '페이지', secret: false, label: '공개 페이지 만들기',
    howto: '결과 페이지를 인터넷에 올릴 때만 1을 적습니다. 공개용 페이지에는 내 조건과 판정 이유가 들어가지 않습니다.',
    url: 'https://docs.github.com/ko/pages',
    whenEmpty: '내 컴퓨터에만 페이지를 만듭니다.',
    check: matches(/^[01]$/, '1 또는 0만 쓸 수 있습니다.'),
  },
  {
    key: 'PAGES_BASE_URL', group: '페이지', secret: false, label: '공개 페이지의 주소',
    howto: 'GitHub Pages를 켜면 저장소 설정의 Pages 화면에 나오는 주소를 적습니다.',
    url: 'https://docs.github.com/ko/pages',
    whenEmpty: '알림에 페이지 링크를 붙이지 않습니다.',
    check: webUrl,
  },
  {
    key: 'STATE_KEY', group: 'GitHub', secret: true, label: '보관함 암호',
    howto: 'node src/cli.js cloud-setup이 만들어 적습니다. 지우면 잠가 둔 기록을 다시 풀 수 없습니다.',
    url: '',
    whenEmpty: 'GitHub에서 매일 실행할 때 필요한 보관함을 쓸 수 없습니다. 내 컴퓨터에서만 쓰면 필요 없습니다.',
    check: matches(/^\S{16,}$/, '16자보다 짧거나 빈칸이 섞였습니다.'),
  },
  {
    key: 'SUPABASE_URL', group: '지금 소식 받기', secret: false, label: 'Supabase 프로젝트 주소',
    howto: 'Supabase 프로젝트 화면 위쪽의 Connect에서 복사합니다. 공개되어도 되는 값입니다. 준비하는 차례는 supabase/README.md에 있습니다.',
    url: 'https://supabase.com/dashboard',
    whenEmpty: '공개 페이지에 로그인과 "지금 소식 받기"가 나오지 않습니다.',
    check: checkSupabaseUrl,
  },
  {
    key: 'SUPABASE_PUBLISHABLE_KEY', group: '지금 소식 받기', secret: false, label: 'Supabase 공개 키',
    howto: '같은 화면의 Publishable key입니다. sb_secret_로 시작하는 비밀 키를 넣으면 안 됩니다.',
    url: 'https://supabase.com/dashboard',
    whenEmpty: '공개 페이지에 로그인과 "지금 소식 받기"가 나오지 않습니다.',
    check: checkSupabaseKey,
  },
].map((item) => Object.freeze({ required: false, ...item })));

export function loadEnv(root) {
  const file = root ? join(root, '.env') : getPaths().envFile;
  if (!existsSync(file)) return;
  const values = parseEnv(readText(file));
  for (const [key, value] of Object.entries(values)) {
    if (process.env[key] === undefined) process.env[key] = value.trim();
  }
}

export function readSettings(env = process.env) {
  const settings = {};
  for (const { key } of ENV_SPEC) settings[key] = String(env[key] ?? '').trim();
  settings.AI = settings.AI.toLowerCase();
  const model = ENV_SPEC.find((item) => item.key === 'CLAUDE_MODEL');
  settings.CLAUDE_MODEL = settings.CLAUDE_MODEL && !model.check(settings.CLAUDE_MODEL)
    ? settings.CLAUDE_MODEL.toLowerCase()
    : DEFAULT_MODEL;
  settings.KAKAO_REDIRECT_URI ||= DEFAULT_KAKAO_REDIRECT;
  settings.PAGES_BASE_URL = settings.PAGES_BASE_URL.replace(/\/+$/, '');
  return Object.freeze(settings);
}

// 값이 있는데 모양이 틀린 것만 모은다.
export function checkEnv(env = process.env) {
  const problems = [];
  for (const { key, label, howto, url, check } of ENV_SPEC) {
    const value = String(env[key] ?? '').trim();
    const message = value && check ? check(value) : null;
    if (message) problems.push({ key, label, message, howto, url });
  }
  return problems;
}

function quote(value) {
  if (/^[^\s#"'`]+$/.test(value) || value === '') return value;
  const mark = ["'", '"', '`'].find((item) => !value.includes(item));
  if (!mark) throw new Error('세 가지 따옴표가 모두 든 값은 .env에 적을 수 없습니다.');
  return `${mark}${value}${mark}`;
}

// .env의 한 줄만 바꾼다. 다른 줄과 줄바꿈 방식은 그대로 둔다.
// 파일이 없으면 설명이 든 견본에서 시작한다.
export function writeEnvValue(key, value, file = getPaths().envFile) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error('설정 이름은 영문 대문자, 숫자, 밑줄만 쓸 수 있습니다.');
  const clean = String(value ?? '').trim();
  if (/[\r\n]/.test(clean)) throw new Error('값에 줄바꿈이 들어 있습니다. 한 줄로 넣어 주세요.');
  const sample = join(ROOT, '.env.example');
  const before = existsSync(file) ? readText(file) : existsSync(sample) ? readText(sample) : '';
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const line = `${key}=${quote(clean)}`;
  const pattern = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=.*$`, 'gm');
  let found = false;
  const replaced = before.replace(pattern, (old) => {
    found = true;
    return old.endsWith('\r') ? `${line}\r` : line;
  });
  const gap = !before || before.endsWith('\n') ? '' : eol;
  writeTextAtomic(file, found ? replaced : `${before}${gap}${line}${eol}`);
}
