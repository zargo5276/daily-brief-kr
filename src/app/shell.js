// 관리 화면의 빈 틀과, 서버가 내주는 파일의 목록.
// 틀에는 개인 자료가 하나도 없다. 조건과 결과는 토큰을 가진 창만 따로 받아 간다.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS } from '../site/assets.js';
import { html, page } from '../site/layout.js';

const CLIENT = join(dirname(fileURLToPath(import.meta.url)), 'client');
const CLIENT_FILES = ['boot.js', 'main.js', 'dom.js', 'start.js', 'today.js', 'profile.js', 'setup.js', 'app.css'];
// 결과 페이지와 함께 쓰는 파일. 공유 그림처럼 이 화면에 필요 없는 것은 내주지 않는다.
const SHARED = ['site.css', 'icon.svg', 'theme.js', 'site.js', ...Object.keys(ASSETS).filter((name) => /^fonts\/.+\.woff2$/.test(name))];
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };

export const NAV = [
  { key: 'start', href: '#/', label: '시작' },
  { key: 'today', href: '#/today', label: '오늘 결과' },
  { key: 'profile', href: '#/profile', label: '내 조건' },
  { key: 'setup', href: '#/setup', label: '연결 설정' },
];

export function shell() {
  return page({
    title: '관리 화면', root: '/', home: '#/', nav: NAV, scripts: ['app/boot.js'],
    head: html`<link rel="stylesheet" href="/app/app.css">`,
    policy: { 'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'font-src': "'self'", 'img-src': "'self' data:", 'connect-src': "'self'" },
    body: html`<p class="sr" role="status" aria-live="polite" id="live"></p>
<div id="view"><p class="muted">불러오는 중입니다.</p></div>
<noscript><p>이 화면은 자바스크립트가 켜져 있어야 씁니다.</p></noscript>`,
    footer: html`<p>이 화면은 이 컴퓨터에서만 열립니다. 브라우저 창을 닫아도 프로그램은 켜져 있으니, 다 썼으면 끝내 주세요. <span id="daily">매일 실행을 예약해 두었다면 이 화면을 꺼도 그대로 됩니다.</span></p>
<p class="actions"><button type="button" id="quit">프로그램 끝내기</button> <a href="#/setup/stop">그만 쓰는 방법</a></p>`,
  });
}

export function loadFiles() {
  const files = new Map([['/', { type: 'text/html; charset=utf-8', body: Buffer.from(shell()) }]]);
  for (const name of SHARED) files.set(`/assets/${name}`, { type: ASSETS[name].type, body: readFileSync(ASSETS[name].file) });
  for (const name of CLIENT_FILES) files.set(`/app/${name}`, { type: TYPES[name.split('.').at(-1)], body: readFileSync(join(CLIENT, name)) });
  return files;
}
