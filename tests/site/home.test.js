import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ICON_NAMES } from '../../src/site/icons.js';
import { buildSite } from '../../src/site/index.js';
import { demoResults, day, profile, readAll, tempDir } from './helpers.js';

async function pages(t, more = {}) {
  const { benefits, models, finder } = await demoResults(t);
  const outDir = tempDir(t);
  await buildSite({ day, models, finder, profile, mode: 'private', outDir, benefits: { ...benefits, ...more } });
  return readAll(outDir);
}

test('첫 화면의 숫자 칸과 분야 단추는 지원금 화면의 그 목록으로 간다', async (t) => {
  const files = await pages(t);
  const home = files['index.html'];
  for (const href of ['benefits.html#match', 'benefits.html#check', 'benefits.html#fresh', 'benefits.html#dated']) assert.ok(home.includes(`href="${href}"`), href);
  // 분야 단추의 이름은 지원금 화면에 같은 이름의 거르는 단추가 있어야 한다.
  const fields = [...home.matchAll(/href="benefits\.html#field=([^"]+)"/g)].map(([, name]) => decodeURIComponent(name));
  assert.ok(fields.length >= 2);
  for (const name of fields) assert.ok(files['benefits.html'].includes(`data-field="${name}" aria-pressed="false"`), name);
  // 지원금 화면에는 그 목록의 자리가 있다.
  for (const id of ['match', 'check']) assert.match(files['benefits.html'], new RegExp(`id="${id}"`));
  assert.match(files['benefits.html'], /id="dated"/);
});

test('판정을 분명하게 할 물음은 첫 화면이 아니라 지원금 화면 아래에 있다', async (t) => {
  const files = await pages(t, { questions: [{ text: '집이 있나요?', affects: 3 }] });
  assert.doesNotMatch(files['index.html'], /집이 있나요/);
  assert.match(files['benefits.html'], /id="ask"[^]*집이 있나요/);
});

test('지난 날짜는 메뉴가 아니라 꼬리의 링크로 간다', async (t) => {
  const files = await pages(t);
  const nav = files['index.html'].split('<nav aria-label="주 메뉴">')[1].split('</nav>')[0];
  assert.doesNotMatch(nav, /days\.html/);
  assert.match(files['index.html'].split('<footer')[1], /href="days\.html"/);
  assert.match(files['days/2026-12-17.html'].split('<footer')[1], /href="\.\.\/days\.html"/);
});

test('화면이 부르는 아이콘은 모두 아이콘 파일에 있고, 회사는 로고 그림 없이 색 점과 이름으로 적는다', async (t) => {
  const dir = new URL('../../src/site/', import.meta.url);
  const used = readdirSync(dir).filter((name) => name.endsWith('.js')).flatMap((name) => [...readFileSync(new URL(name, dir), 'utf8').matchAll(/icon\('([\w-]+)'/g)].map(([, one]) => one));
  assert.ok(used.length > 5);
  for (const name of used) assert.ok(ICON_NAMES.includes(name), name);
  const home = (await pages(t))['index.html'];
  assert.match(home, /<span class="co co-haneul" aria-hidden="true"><\/span>Narae 4 Grand/);
  assert.doesNotMatch(home, /<img/);
});
