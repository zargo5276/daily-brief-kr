// Claude 모델 바꾸기. .env의 CLAUDE_MODEL 한 줄만 고친다.
import { createInterface } from 'node:readline/promises';
import { CLAUDE_MODELS, readSettings, writeEnvValue } from './core/env.js';
import { log as defaultLog } from './core/log.js';
import { getPaths } from './core/paths.js';

const ABOUT = {
  haiku: '가장 빠르고 사용량이 적습니다. 애매한 지원금을 놓치거나 잘못 고를 때가 있습니다.',
  sonnet: '속도와 꼼꼼함의 중간입니다.',
  opus: '가장 꼼꼼합니다. 사용량이 가장 많습니다. 정하지 않으면 이것을 씁니다.',
};

// 번호나 이름을 모델 이름으로. 그냥 Enter는 null(그대로 둠), 모르는 값은 undefined.
export function pickModel(answer) {
  const text = String(answer ?? '').trim().toLowerCase();
  if (!text) return null;
  return CLAUDE_MODELS[Number(text) - 1] ?? CLAUDE_MODELS.find((name) => name === text);
}

async function askInTerminal(question) {
  if (!process.stdin.isTTY) return '';
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await reader.question(question);
  } finally {
    reader.close();
  }
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const ask = deps.ask ?? askInTerminal;
  const file = deps.file ?? getPaths().envFile;
  const settings = deps.settings ?? readSettings();
  const current = settings.CLAUDE_MODEL;

  let answer = args[0];
  if (answer === undefined) {
    log.info(`지금 모델: ${current}`);
    CLAUDE_MODELS.forEach((name, index) => log.info(`  ${index + 1}. ${name.padEnd(6)} ${ABOUT[name]}`));
    answer = await ask('번호나 이름을 적고 Enter를 누르세요. 그냥 Enter를 누르면 그대로 둡니다: ');
  }
  const picked = pickModel(answer);
  if (picked === undefined) {
    log.error(`모르는 모델입니다. ${CLAUDE_MODELS.join(', ')} 또는 1~${CLAUDE_MODELS.length}로 골라 주세요.`);
    return 2;
  }
  if (picked === null || picked === current) {
    log.info(`그대로 ${current}를 씁니다.`);
    return 0;
  }
  writeEnvValue('CLAUDE_MODEL', picked, file);
  log.ok(`이제 ${picked}를 씁니다.`);
  log.info('다음 실행에서 지원금을 새 모델로 다시 판정할 수 있어, 그날은 몇 분 더 걸리고 사용량이 더 듭니다.');
  if (settings.AI !== 'claude') log.info('지금은 AI가 꺼져 있습니다. .env의 AI를 claude로 바꾸면 켜집니다.');
  return 0;
}
