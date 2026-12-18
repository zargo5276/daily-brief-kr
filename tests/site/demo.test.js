import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, openInBrowser } from '../../src/demo.js';
import { readAll, tempDir } from './helpers.js';

function setup(t) {
  const home = tempDir(t);
  const before = process.env.BRIEF_HOME;
  process.env.BRIEF_HOME = home;
  t.after(() => { if (before === undefined) delete process.env.BRIEF_HOME; else process.env.BRIEF_HOME = before; });
  const lines = [];
  const write = (text) => lines.push(text);
  return { home, lines, log: { info: write, warn: write, error: write } };
}

test('예시 실행은 인터넷 없이 site-out/demo에만 만들고 기록을 남기지 않는다', async (t) => {
  const { home, log, lines } = setup(t);
  t.mock.method(globalThis, 'fetch', () => { throw new Error('인터넷을 쓰면 안 된다'); });
  const opened = [];
  assert.equal(await main(['--no-open'], { log, open: async (url) => opened.push(url) }), 0);
  assert.equal(opened.length, 0);
  assert.deepEqual(readdirSync(home), ['site-out']);
  assert.deepEqual(readdirSync(join(home, 'site-out')), ['demo']);
  const files = readAll(join(home, 'site-out', 'demo'));
  const pages = Object.entries(files).filter(([name]) => name.endsWith('.html'));
  assert.ok(pages.length >= 8);
  for (const [name, text] of pages) assert.match(text, /예시 화면입니다/, name);
  assert.match(lines.join('\n'), /해당 [1-9]\d*건, 확인 필요 [1-9]\d*건/);
  const list = files['benefits.html'].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const words of ['돈이 되는 지원', '생활에 도움이 되는 서비스와 대출', '견학과 안내', '이런 일이 있다면 받을 수 있는 것', '화재를 겪었다면', '짐작해서 뺀 것', 'AI가 맞지 않는다고 본 것', '분명히 다른 것', '받고 싶지 않은 종류로 적어 둔 것']) assert.ok(list.includes(words), words);
  assert.ok(Object.values(files).every((text) => !/\.example/.test(text)), '없는 주소로 이어지는 링크가 없어야 한다');
});

test('열기, 모르는 옵션, 도움말', async (t) => {
  const { log, lines, home } = setup(t);
  const opened = [];
  assert.equal(await main([], { log, open: async (url) => { opened.push(url); return false; } }), 0);
  assert.match(opened[0], /^file:\/\/\/.*site-out\/demo\/index\.html$/);
  assert.match(lines.join('\n'), /브라우저를 열지 못했습니다/);
  assert.equal(await main(['--nope'], { log }), 2);
  assert.equal(await main(['--help'], { log }), 0);
  assert.ok(existsSync(home));
  const fake = (event) => ({ once(name, run) { if (name === event) queueMicrotask(run); }, unref() {} });
  assert.equal(await openInBrowser('file:///a', { platform: 'linux', run: () => fake('error') }), false);
  assert.equal(await openInBrowser('file:///a', { platform: 'win32', run: () => fake('spawn') }), true);
});
