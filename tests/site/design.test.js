import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildSite } from '../../src/site/index.js';
import { demoResults, day, profile, readAll, tempDir } from './helpers.js';

async function build(t, mode) {
  const { benefits, models, finder } = await demoResults(t);
  const outDir = tempDir(t);
  await buildSite({ day, models, finder, profile, mode, outDir, benefits });
  return readAll(outDir);
}

test('지원금 화면: 보는 순서 단추, 옆 칸, 접어 둔 뺀 것, 숫자 칸이 있다', async (t) => {
  const page = (await build(t, 'private'))['benefits.html'];
  for (const sort of ['""', '"due"', '"new"']) assert.match(page, new RegExp(`data-sort=${sort}`));
  assert.match(page, /<aside class="side"[^]*마감이 가까운 것[^]*이 화면 읽는 법/);
  assert.match(page, /<details class="out-fold" data-out-fold>[^]*data-group="excluded"/);
  assert.match(page, /<ul class="stats"/);
});

test('조건 꼬리표는 내 컴퓨터의 지원금 화면에만 있고 소득은 싣지 않는다', async (t) => {
  const mine = (await build(t, 'private'))['benefits.html'];
  const tags = mine.split('<ul class="cond-tags"')[1].split('</ul>')[0];
  assert.match(tags, /가온도 솔내시/);
  assert.match(tags, /구직자·미취업/);
  assert.doesNotMatch(tags, /7654|소득/);
  const open = await build(t, 'public');
  for (const [name, text] of Object.entries(open)) if (name.endsWith('.html')) assert.doesNotMatch(text, /class="cond-tags"/, name);
});

test('AI 화면: 카드, 회사마다 가장 새 모델, 회사 색 막대, 접어 둔 전체 표', async (t) => {
  const page = (await build(t, 'private'))['models.html'];
  assert.match(page, /<ul class="model-cards"/);
  assert.match(page, /<li class="model-card night">/);
  assert.match(page, /id="companies"/);
  assert.match(page, /<ul class="bars"><li class="[^"]*co-\w+/);
  assert.match(page, /<details class="table-fold">[^]*<table class="cells">/);
  assert.doesNotMatch(page, /<img/);
});

test('OpenAI는 밝은 바탕에서 검정, 어두운 바탕에서 흰색 점이다', () => {
  const css = readFileSync(new URL('../../src/site/assets/site.css', import.meta.url), 'utf8');
  assert.match(css, /\.co-openai \{ --co: light-dark\(#000000, #FFFFFF\); \}/);
  assert.match(css, /\.night \.co-openai[^{]*\{ --co: #FFFFFF; \}/);
});

test('첫 화면의 분야 단추는 지원금 화면에 분야 단추가 있을 때만 나온다', async (t) => {
  for (const mode of ['private', 'public']) {
    const files = await build(t, mode);
    const home = files['index.html'].includes('class="fields"');
    const page = files['benefits.html'].includes('class="field-buttons"');
    assert.equal(home, page, mode);
  }
});
