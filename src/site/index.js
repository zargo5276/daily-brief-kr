// 결과 페이지를 폴더 하나에 만든다. 서버 없이 index.html을 두 번 눌러 열 수 있다.
//
//   private  주인이 자기 컴퓨터에서 본다. 조건과 판정 이유가 들어 있다
//   public   누구나 봐도 되는 것만 든다. 무엇을 빼는지는 view.js와 finder.js에 있다
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildCalendar } from '../benefits/calendar.js';
import { loadFinder } from '../benefits/finder.js';
import { writeTextAtomic } from '../core/files.js';
import { safeReason } from '../core/redact.js';
import { copyAssets } from './assets.js';
import { benefitsPage } from './benefits.js';
import { dayPage, daysPage } from './days.js';
import { finderFiles, finderPage, myConditions } from './finder.js';
import { readHistory, saveHistory, withToday } from './history.js';
import { homePage } from './home.js';
import { html, safeUrl } from './html.js';
import { page } from './layout.js';
import { modelsPage } from './models.js';
import { demoStrip, pageFooter } from './parts.js';
import { readDay, snapshot } from './view.js';

const CALENDAR = 'calendar.ics';

// 메신저에 주소를 붙였을 때 나오는 미리 보기. 그림은 https 주소로만 불러올 수 있다.
function shareTags(baseUrl, path, { title, description }) {
  const base = safeUrl(baseUrl).replace(/\/+$/, '');
  if (!base.startsWith('https:')) return null;
  return html`<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="${base}/${path}"><meta property="og:image" content="${base}/assets/share.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">`;
}

// 지난번에 쓰고 이번에는 쓰지 않은 파일을 치운다. private였던 폴더를 public으로 다시 만들어도 조건이 남지 않는다.
function clearOld(outDir, written) {
  for (const folder of ['data', 'days', 'assets']) {
    const dir = join(outDir, folder);
    if (!existsSync(dir)) continue;
    for (const one of readdirSync(dir, { withFileTypes: true })) if (one.isFile() && !written.has(`${folder}/${one.name}`)) rmSync(join(dir, one.name));
  }
  if (!written.has(CALENDAR)) rmSync(join(outDir, CALENDAR), { force: true });
}

/**
 * day       now()가 돌려주는 값
 * benefits  collectBenefits의 결과(받지 못한 날에는 previous가 붙는다)
 * models    collectModels의 결과
 * profile   조건. private에서 지원금 찾기의 처음 값으로만 쓴다
 * issues    막힌 곳 [{name, reason, fix}]
 * mode      'private' | 'public'
 * finder    지원금 찾기 자료. 안 주면 마지막으로 저장한 것을 쓴다
 * baseUrl   공개 주소. https면 공유 미리 보기를 넣는다
 * history   지난 날짜의 기록(openStore가 돌려주는 모양). 안 주면 오늘 것만 보이고 아무 데도 적지 않는다
 * live      "지금 소식 받기"의 {url, key}. 공개 페이지에서만 쓴다. 안 주면 그 기능의 글, 코드, 주소가 하나도 들어가지 않는다
 */
export async function buildSite({ day, benefits, models, profile = null, issues = [], mode = 'private', outDir, finder = loadFinder(), baseUrl = '', history = null, live = null }) {
  if (mode !== 'private' && mode !== 'public') throw new Error('mode는 private이나 public이어야 합니다.');
  const view = readDay({ day, benefits, models, finder, mode, issues: issues.map(({ name, reason, fix }) => ({ name: safeReason(name), reason: safeReason(reason), fix: fix ? safeReason(fix) : '' })) });
  const mine = mode === 'private' && benefits?.status !== 'no-profile' ? myConditions(profile, day) : null;
  const files = finderFiles(finder, mine);

  const calendar = view.benefits.kind === 'mine' ? buildCalendar(view.benefits.match, { now: day }) : null;
  if (calendar) files[CALENDAR] = calendar;

  const days = withToday(readHistory(history, { mode, demo: view.demo }), snapshot(view));
  const ask = mode === 'public' && !view.demo ? live : null;

  const footer = pageFooter(view);
  const write = (path, current, { title, description, body, scripts, styles, policy }, root = '') => {
    files[path] = page({
      title: view.demo ? `${title}(예시)` : title, description, current, body, scripts, styles, policy, root, footer,
      strip: view.demo ? demoStrip : null, head: mode === 'public' ? shareTags(baseUrl, path, { title, description }) : html`<meta name="robots" content="noindex">`,
    });
  };
  write('index.html', 'home', homePage(view, { live: ask }));
  write('benefits.html', 'benefits', benefitsPage(view, { calendar: calendar && CALENDAR, mine }));
  write('models.html', 'models', modelsPage(view));
  write('finder.html', 'finder', finderPage(view, { finder, mine }));
  write('days.html', 'days', daysPage(days));
  days.forEach((one, at) => write(`days/${one.date}.html`, 'days', dayPage(one, { older: days[at + 1], newer: days[at - 1] }), '../'));

  const assets = copyAssets(outDir, { live: Boolean(ask) });
  for (const [path, text] of Object.entries(files)) writeTextAtomic(join(outDir, ...path.split('/')), text);
  clearOld(outDir, new Set([...Object.keys(files), ...assets]));
  saveHistory(history, days);
  return { files: [...Object.keys(files), ...assets] };
}
