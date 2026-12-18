// 화면이 쓰는 파일의 목록. 결과 페이지는 복사하고, 관리 화면의 서버는 이 목록에 있는 것만 내준다.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const from = (...parts) => join(HERE, ...parts);

// 주소의 이름(assets/ 뒤) → {file, type}
export const ASSETS = Object.freeze({
  'site.css': { file: from('assets', 'site.css'), type: 'text/css; charset=utf-8' },
  'icon.svg': { file: from('assets', 'icon.svg'), type: 'image/svg+xml' },
  'theme.js': { file: from('client', 'theme.js'), type: 'text/javascript; charset=utf-8' },
  'site.js': { file: from('client', 'site.js'), type: 'text/javascript; charset=utf-8' },
  'benefits.js': { file: from('client', 'benefits.js'), type: 'text/javascript; charset=utf-8' },
  'models.js': { file: from('client', 'models.js'), type: 'text/javascript; charset=utf-8' },
  'finder-rules.js': { file: from('client', 'finder-rules.js'), type: 'text/javascript; charset=utf-8' },
  'finder.js': { file: from('client', 'finder.js'), type: 'text/javascript; charset=utf-8' },
  'live.css': { file: from('assets', 'live.css'), type: 'text/css; charset=utf-8' },
  'live.js': { file: from('client', 'live.js'), type: 'text/javascript; charset=utf-8' },
  'share.png': { file: from('assets', 'share.png'), type: 'image/png' },
  'fonts/Pretendard-Regular.woff2': { file: from('assets', 'fonts', 'Pretendard-Regular.woff2'), type: 'font/woff2' },
  'fonts/Pretendard-SemiBold.woff2': { file: from('assets', 'fonts', 'Pretendard-SemiBold.woff2'), type: 'font/woff2' },
  'fonts/Pretendard-Bold.woff2': { file: from('assets', 'fonts', 'Pretendard-Bold.woff2'), type: 'font/woff2' },
  'ICONS-LICENSE.txt': { file: from('assets', 'ICONS-LICENSE.txt'), type: 'text/plain; charset=utf-8' },
  'fonts/OFL-Pretendard.txt': { file: from('assets', 'fonts', 'OFL-Pretendard.txt'), type: 'text/plain; charset=utf-8' },
});

// "지금 소식 받기"를 켠 공개 페이지에만 싣는 파일
const LIVE_ONLY = new Set(['live.css', 'live.js']);

// 글꼴은 커서, 크기가 같으면 다시 복사하지 않는다.
export function copyAssets(outDir, { live = false } = {}) {
  return Object.keys(ASSETS).filter((name) => live || !LIVE_ONLY.has(name)).map((name) => {
    const target = join(outDir, 'assets', ...name.split('/'));
    const { file } = ASSETS[name];
    if (!name.startsWith('fonts/') || !existsSync(target) || statSync(target).size !== statSync(file).size) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file, target);
    }
    return `assets/${name}`;
  });
}
