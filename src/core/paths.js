// 프로그램이 쓰는 폴더의 자리.
// BRIEF_HOME을 주면 개인 자료(.env, profile.json, data, site-out, outbox)만 그 아래에서 찾는다.
// config와 demo처럼 프로그램에 들어 있는 자료는 늘 ROOT에서 읽는다.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function getPaths(env = process.env) {
  const home = env.BRIEF_HOME?.trim() ? resolve(env.BRIEF_HOME.trim()) : ROOT;
  return {
    home,
    envFile: join(home, '.env'),
    profileFile: join(home, 'profile.json'),
    dataDir: join(home, 'data'),
    outDir: join(home, 'site-out'),
    outboxDir: join(home, 'outbox'),
  };
}

const paths = getPaths();
export const HOME_DIR = paths.home;
export const DATA_DIR = paths.dataDir;
export const OUT_DIR = paths.outDir;
export const OUTBOX_DIR = paths.outboxDir;
export const CONFIG_DIR = join(ROOT, 'config');
