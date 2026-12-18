// 청년 프로그램을 읽고 판정해 미리 보기 글을 만든다. 알림은 보내지 않는다.
//   node src/cli.js programs           읽고 AI로 판정한다. 판정은 기록에 남아 다음에 다시 묻지 않는다
//   node src/cli.js programs --no-ai   사이트를 읽기만 한다(어느 사이트가 열리는지 볼 때)
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createClaude } from '../core/claude.js';
import { readSettings } from '../core/env.js';
import { writeTextAtomic } from '../core/files.js';
import * as http from '../core/http.js';
import { createIssues } from '../core/issues.js';
import { log as defaultLog } from '../core/log.js';
import { CONFIG_DIR, getPaths } from '../core/paths.js';
import { loadProfile } from '../core/profile.js';
import { openStore } from '../core/store.js';
import { now as koreaTime } from '../core/time.js';
import { collectPrograms } from './index.js';

const STATUS = { ok: '읽음', empty: '글 없음', blocked: '막힘(웹 방화벽)', robots: 'robots.txt가 막음', failed: '실패' };
const HEAD = { match: '맞음', check: '확인 필요', no: '안 맞음' };

const line = (item) => {
  const when = item.deadline ? `마감 ${item.deadline}` : '마감일 모름';
  const parts = [`- **${item.title}**`, `  - ${item.org || item.source} · ${when}${item.activity ? ` · 활동 ${item.activity}` : ''}`];
  if (item.summary) parts.push(`  - 무엇: ${item.summary}`);
  if (item.target) parts.push(`  - 대상: ${item.target}`);
  parts.push(`  - 판정 이유: ${item.reason || '없음'}${item.by === 'ai' ? '' : ' (AI 아님)'}`);
  parts.push(`  - ${item.link}`);
  return parts.join('\n');
};

export function renderPreview({ result, day, issues, useAi }) {
  const out = [`# 청년 프로그램 미리 보기 (${day.label})`, '', useAi ? 'Claude가 내 조건으로 가른 결과입니다. 알림은 보내지 않았습니다.' : 'AI 없이 사이트를 읽기만 한 결과입니다.', '', '## 읽은 사이트', ''];
  for (const source of result.sources) out.push(`- ${source.name}: ${STATUS[source.status] ?? source.status}, 모집 글 ${source.count}건`);
  for (const site of result.elsewhere ?? []) out.push(`- ${site.name}: 이 서버에서는 열리지 않아 건너뜀 (${site.url})`);
  out.push(`- 마감이 지났거나 오래돼 뺀 글: ${result.closed}건`);
  for (const verdict of ['match', 'check', 'no']) {
    const list = result.items.filter((item) => item.verdict === verdict).sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    out.push('', `## ${HEAD[verdict]} ${list.length}건`, '');
    if (verdict === 'no') list.forEach((item) => out.push(`- ${item.title} (${item.org || item.source}) — ${item.reason}`));
    else list.forEach((item) => out.push(line(item), ''));
  }
  if (issues.length) {
    out.push('', '## 막힌 것', '');
    issues.forEach((issue) => out.push(`- ${issue.name}: ${issue.reason} ${issue.fix ?? ''}`));
  }
  return `${out.join('\n')}\n`;
}

export async function main(args = [], deps = {}) {
  const log = deps.log ?? defaultLog;
  const { values } = parseArgs({ args, options: { 'no-ai': { type: 'boolean', default: false } } });
  const useAi = !values['no-ai'];
  const settings = deps.settings ?? readSettings();
  const loaded = loadProfile();
  if (!loaded.ready) {
    log.error('조건 파일(profile.json)이 없거나 견본 그대로입니다. 사는 곳을 알아야 읽을 사이트를 고를 수 있습니다.');
    return 2;
  }
  const config = JSON.parse(readFileSync(join(CONFIG_DIR, 'programs.json'), 'utf8'));
  const day = koreaTime();
  const issues = createIssues({ onAdd: (issue) => log.warn(`${issue.name}: ${issue.reason}`) });
  const claude = createClaude({ settings });
  if (useAi && !claude.enabled) log.warn('.env의 AI가 claude가 아니라 판정하지 않고 읽기만 합니다.');

  const result = await collectPrograms({ config, profile: loaded.profile, http, claude, store: useAi ? openStore('programs', { judged: {} }) : null, today: day.date, issues, useAi, abroad: process.env.GITHUB_ACTIONS === 'true', log });
  for (const source of result.sources) log.info(`${source.name}: ${STATUS[source.status] ?? source.status}, 모집 글 ${source.count}건`);
  const counts = Object.fromEntries(['match', 'check', 'no'].map((verdict) => [verdict, result.items.filter((item) => item.verdict === verdict).length]));
  log.info(`맞음 ${counts.match}건, 확인 필요 ${counts.check}건, 안 맞음 ${counts.no}건, 마감 지남 ${result.closed}건. Claude ${claude.usage?.calls ?? 0}번`);

  const dir = getPaths().outDir;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'programs-preview.md');
  writeTextAtomic(file, renderPreview({ result, day, issues: issues.list, useAi }));
  log.info(`미리 보기: ${file}`);
  return result.sources.some((source) => source.status === 'ok') ? 0 : 1;
}
