import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildSite } from '../../src/site/index.js';
import { headline } from '../../src/site/home.js';
import { deadlineWords, dollars, html, outLink, safeUrl, won } from '../../src/site/layout.js';
import { day, demoResults, noBenefits, profile, readAll, tempDir } from './helpers.js';

const EVIL = '<img src=x onerror=alert(1)></script><script>alert(1)</script>"\'&';
const visible = (text) => text.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('넣은 값은 이스케이프되고, http와 https만 링크가 된다', () => {
  assert.equal(String(html`<p title="${EVIL}">${EVIL}</p>${[html`<b>1</b>`, html`<b>2</b>`]}${null}${false}`).match(/<(?!\/?[pb]\b)/g), null);
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,1', 'file:///C:/a', '//a.kr', 'https://id:pw@a.kr', '', null, 'https://']) assert.equal(safeUrl(bad), '', String(bad));
  assert.equal(safeUrl('https://a.kr/?a=1&b=2'), 'https://a.kr/?a=1&b=2');
  assert.equal(String(outLink('javascript:alert(1)', '글')), '글');
  assert.match(String(outLink('https://a.kr', '글')), /rel="noopener noreferrer"/);
});

test('값과 남은 날의 표기', () => {
  assert.deepEqual([0, 0.2, 0.125, 3, 14.5, null].map(dollars), ['무료', '$0.20', '$0.125', '$3.00', '$14.50', '']);
  assert.deepEqual([won(12.6, 1300), won(0, 1300), won(5, null), won(0.01, 1300)], ['16,400원', '0원', '', '100원']);
  const words = (status, daysLeft) => deadlineWords({ deadline: { status, date: status === 'dated' ? '2026-12-20' : null }, daysLeft }).big;
  assert.deepEqual([words('always', null), words('unknown', null), words('dated', 0), words('dated', 1), words('dated', 3), words('closed', -1)], ['상시', '기한 확인', '오늘', '내일', '3일', '마감']);
});

test('자료 글에 든 HTML은 어느 페이지에서도 태그가 되지 않는다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const dirty = (value, key = '') => {
    if (typeof value === 'string') return /^(?:status|verdict|key|kind|level|source|date|releasedAt|asOf|published|foundOn|by|mark|scoreKey|id)$/.test(key) ? value : /^(?:url|link)$/.test(key) ? 'javascript:alert(1)' : EVIL;
    if (Array.isArray(value)) return value.map((one) => dirty(one, key));
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, dirty(one, name)])) : value;
  };
  for (const mode of ['private', 'public']) {
    const outDir = tempDir(t);
    const rows = JSON.parse(finder.parts.전국).map((row) => ({ ...row, n: EVIL, s: EVIL, t: EVIL, c: EVIL, a: EVIL, u: 'javascript:alert(1)' }));
    await buildSite({ day, benefits: dirty(benefits), models: dirty(models), profile, issues: [{ name: EVIL, reason: EVIL, fix: EVIL }], mode, outDir, finder: { ...finder, parts: { ...finder.parts, 전국: JSON.stringify(rows) } } });
    for (const [name, text] of Object.entries(readAll(outDir))) {
      if (name.endsWith('.html')) {
        assert.doesNotMatch(text, /<img|onerror=alert\(1\)>|<script>|href="javascript/i, `${mode} ${name}`);
        assert.match(text, /Content-Security-Policy" content="default-src &#39;none&#39;; script-src &#39;self&#39; file:/);
        assert.doesNotMatch(text, / style=|<style| on[a-z]+="/i, '인라인 모양과 동작은 정책이 막는다');
        for (const [, src] of text.matchAll(/<script src="([^"]+)"/g)) assert.ok(existsSync(join(outDir, name, '..', src)), `${name}: ${src}`);
      }
      if (name.startsWith('data/')) assert.doesNotMatch(text, /</);
    }
  }
});

test('공개 페이지의 파일 어디에도 조건, 판정, 질문, 막힌 이유, 공개할 수 없는 점수가 없다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const reason = '비밀판정이유';
  const local = { ...benefits.items[0], id: 'board:local:1', title: '우리동네비밀지원', agency: '비밀기관', reason, summary: '', target: '', content: '' };
  const aa = { value: 64.321, source: 'aa', publicOk: false };
  const withAa = (model) => model && { ...model, scores: { ...model.scores, index: aa } };
  const secretModels = {
    ...models, newest: withAa(models.newest), newModels: models.newModels.map(withAa), recentModels: models.recentModels.map(withAa), featured: models.featured.map((group) => ({ ...group, models: group.models.map(withAa) })),
    best: { ...models.best, score: aa, scoreKey: 'index', reason: '비밀점수이유' }, value: null,
    scores: { ...models.scores, columns: [{ key: 'index', label: '종합', name: 'Artificial Analysis Intelligence Index', explain: '', source: 'aa', publicOk: false, unit: '점' }, ...models.scores.columns], changes: [{ id: 'a', name: 'a', before: 63.21, after: 64.321, source: 'aa', publicOk: false }] },
    unmatched: [{ name: '비밀미연결' }], attributions: [...models.attributions, { key: 'aa', name: 'Artificial Analysis', text: 'Source: Artificial Analysis', url: 'https://artificialanalysis.ai', publicOk: false }],
  };
  const outDir = tempDir(t);
  const input = {
    day, models: secretModels, profile, finder, issues: [{ name: '사는 곳', reason: '"솔내시"를 찾지 못했습니다. 비밀막힘이유', fix: '비밀고침' }],
    benefits: { ...benefits, items: [local, ...benefits.items.map((item) => ({ ...item, reason, situation: '비밀스러운 일을 겪었다면' }))], excluded: ['situation', 'guess', 'ai', 'rule', 'user'].map((by) => ({ id: by, title: `비밀로뺀것 ${by}`, agency: '비밀기관', link: 'https://secret.example/비밀', tier: 'money', reason, by, situation: '비밀스러운 일을 겪었다면' })), marked: [{ ...local, title: '비밀신청함', mark: { status: 'applied', at: '2026-12-01' } }], questions: [{ key: '소득 구간', text: '비밀질문', options: [], affects: 3 }] },
  };
  // 같은 폴더에 내 것을 먼저 만들었어도 남지 않아야 한다.
  await buildSite({ ...input, mode: 'private', outDir });
  assert.ok(existsSync(join(outDir, 'data', 'me.js')) && existsSync(join(outDir, 'calendar.ics')));
  assert.match(readFileSync(join(outDir, 'benefits.html'), 'utf8'), /비밀스러운 일을 겪었다면/);
  await buildSite({ ...input, mode: 'public', outDir });
  const files = readAll(outDir);
  assert.ok(!files['data/me.js'] && !files['calendar.ics']);
  for (const [name, text] of Object.entries(files)) {
    assert.doesNotMatch(text, /비밀|우리동네|finderMine\]|7654|1987|64\.321|63\.21|51~75%"\}|artificialanalysis|Artificial Analysis/i, name);
    if (name.endsWith('.html')) assert.doesNotMatch(visible(text), /해당 \d+건|조건이 맞는|확인 필요|맞는 조건|확인할 것|이런 일이 있다면|겪었다면|짐작해서|뺀 것|견학과 안내|솔내시/, name);
  }
  // 공개용에는 누구의 조건과도 맞추지 않은 전국 지원금이 실린다.
  assert.match(files['benefits.html'], /맞춰 보지 않은 목록/);
  assert.match(files['benefits.html'], /어르신 기초 생활비/);
});

test('내 페이지에는 판정 이유, 빠진 것과 이유, 질문, 달력이 있다', async (t) => {
  const results = await demoResults(t);
  const outDir = tempDir(t);
  await buildSite({ day, ...results, profile, mode: 'private', outDir });
  const files = readAll(outDir);
  const count = (verdict) => results.benefits.items.filter((item) => item.verdict === verdict).length;
  assert.match(files['benefits.html'], new RegExp(`조건이 맞는 지원금 ${count('match')}건[^]*확인 필요한 지원금 ${count('check')}건[^]*조건이 달라 뺀 것 ${results.benefits.excluded.length}건`));
  assert.match(files['benefits.html'], /id="b-gov24-DEMO0001"/);
  assert.match(files['index.html'], /href="benefits\.html#b-gov24-DEMO0001"/);
  assert.match(files['index.html'], /청년 구직활동 수당/);
  assert.match(files['calendar.ics'], /SUMMARY:\[마감\] 청년 구직활동 수당/);
  assert.match(files['data/me.js'], /"income":7654/);
});

test('상태마다 다른 말을 하고 다음에 할 일을 적는다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const build = async (more) => {
    const outDir = tempDir(t);
    await buildSite({ day, benefits, models, finder, profile, mode: 'private', outDir, ...more });
    const files = readAll(outDir);
    return { home: visible(files['index.html']), list: visible(files['benefits.html']), models: visible(files['models.html']), finder: visible(files['finder.html']) };
  };
  const cause = [{ name: '정부 지원금 자료(보조금24)', reason: '점검 중입니다.', fix: '잠시 뒤 다시 실행해 주세요.' }];

  const noKey = await build({ benefits: noBenefits('no-key'), finder: null });
  for (const text of [noKey.home, noKey.list, noKey.finder]) assert.match(text, /꺼져 있습니다.*인증키.*node src\/cli\.js open/);
  assert.match((await build({ benefits: noBenefits('no-profile') })).list, /조건이 없어 지원금을 찾지 않았습니다/);

  const stale = await build({ benefits: { ...noBenefits('failed'), previous: { asOf: '2026-12-15', items: [...benefits.items, { ...benefits.items[0], id: 'old', title: '어제 끝난 것', deadline: { status: 'dated', date: '2026-12-16', text: '' } }] } }, issues: cause });
  for (const text of [stale.home, stale.list]) assert.match(text, /12월 15일 목록을 보여 줍니다.*점검 중입니다/);
  assert.match(stale.list, /청년 구직활동 수당/);
  assert.doesNotMatch(stale.list, /어제 끝난 것/);

  const failed = await build({ benefits: noBenefits('failed'), issues: cause });
  assert.match(failed.list, /맞는 지원금이 없다는 뜻이 아닙니다/);
  const empty = await build({ benefits: { ...benefits, items: [] } });
  assert.match(empty.list, /조건에 맞는 지원금이 없습니다.*자료는 정상으로 받았습니다/);

  const noAi = await build({ models: { ...models, upcoming: { status: 'off', asOf: null, items: [] } } });
  assert.match(noAi.home, /AI 없이 만든 결과입니다/);
  assert.match((await build({ issues: [{ name: 'AI', reason: '사용 한도에 닿았습니다.', fix: '내일 다시 시도합니다.' }] })).list, /AI를 쓰지 못해.*사용 한도에 닿았습니다\..*내일 다시/);
  assert.match((await build({ benefits: { ...benefits, items: benefits.items.map((item) => (item.verdict === 'check' ? { ...item, pending: true } : item)) } })).list, /\d+건은 아직 판정을 기다리고 있습니다/);
  const guessed = await build({ benefits: { ...benefits, excluded: [{ id: 'g1', title: '공방 지원', agency: '수원시', by: 'guess', reason: '대상이 직장인', pending: true }] } });
  assert.match(guessed.list, /1건은 아직 판정을 기다리고 있습니다.*짐작으로 뺀 것이라/);
  assert.match(guessed.list, /공방 지원[\s\S]{0,120}판정 대기/);
  assert.match((await build({ models: { ...models, status: 'stale', asOf: '2026-12-14' } })).models, /12월 14일 목록을 보여 줍니다/);

  const broken = await build({ models: { status: 'failed', news: [], digest: [], nextState: null }, benefits: noBenefits('failed'), issues: cause });
  assert.match(broken.models, /AI 모델 목록을 받지 못했습니다/);
  for (const text of [noKey, failed, empty, noAi, broken].flatMap(Object.values)) assert.doesNotMatch(text, /undefined|NaN|\[object|예시 화면/);
});

test('첫 화면의 제목은 가장 급한 것을 말한다', () => {
  const view = (more, models = {}) => ({ benefits: { kind: 'mine', status: 'ok', near: [], nearCheck: [], fresh: [], items: [], ...more }, models: { newModels: [], digest: ['가'], ...models } });
  const due = (daysLeft) => ({ daysLeft });
  assert.equal(headline(view({ near: [due(0)] })), '오늘 마감하는 지원금이 1건 있습니다');
  assert.equal(headline(view({ near: [due(1), due(3), due(9)] })), '3일 안에 마감하는 지원금이 2건 있습니다');
  assert.equal(headline(view({ near: [due(9)], nearCheck: [due(2)] })), '3일 안에 확인해 볼 지원금이 1건 있습니다');
  assert.equal(headline(view({ near: [due(9)], fresh: [1, 2] })), '급한 마감은 없고, 새 지원금이 2건 올라왔습니다');
  assert.equal(headline(view({ status: 'no-key' }, { newModels: [1] })), '새 AI 모델 1개가 나왔습니다');
  assert.equal(headline(view({})), '오늘 서둘러 할 일은 없습니다');
});

test('공유 미리 보기는 https 주소가 있는 공개 페이지에만 들어간다', async (t) => {
  const results = await demoResults(t);
  for (const [mode, baseUrl, wanted] of [['public', 'https://a.github.io/b/', true], ['public', 'http://a.kr', false], ['public', '', false], ['private', 'https://a.github.io/b', false]]) {
    const outDir = tempDir(t);
    await buildSite({ day, ...results, profile, mode, outDir, baseUrl });
    const text = readFileSync(join(outDir, 'index.html'), 'utf8');
    assert.equal(text.includes('og:image" content="https://a.github.io/b/assets/share.png'), wanted);
  }
});

// ---- 색

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

test('글자와 바탕의 명암비가 두 화면 모두 4.5:1을 넘는다', () => {
  const css = readFileSync(new URL('../../src/site/assets/site.css', import.meta.url), 'utf8');
  const colors = Object.fromEntries([...css.matchAll(/--([\w-]+): (?:light-dark\((#\w{6}), (#\w{6})\)|(#\w{6}));/g)].map(([, name, light, dark, both]) => [name, [light ?? both, dark ?? both]]));
  const pairs = [
    ...['ink', 'muted', 'link', 'ok', 'check', 'bad'].flatMap((text) => ['bg', 'layer'].map((back) => [text, back, 4.5])),
    ['link', 'link-soft', 4.5], ['ink', 'link-soft', 4.5], ['muted', 'link-soft', 4.5], ['ok', 'ok-soft', 4.5], ['check', 'check-soft', 4.5], ['bad', 'bad-soft', 4.5], ['ink', 'check-soft', 4.5], ['ink', 'bad-soft', 4.5],
    ['on-night', 'night', 4.5], ['on-night-soft', 'night', 4.5], ['on-night-link', 'night', 4.5], ['bg', 'link', 4.5], ['edge', 'bg', 3], ['edge', 'layer', 3],
  ];
  for (const [text, back, least] of pairs) {
    for (const mode of [0, 1]) {
      const value = contrast(colors[text][mode], colors[back][mode]);
      assert.ok(value >= least, `${text}/${back} ${mode ? '어두움' : '밝음'} ${value.toFixed(2)}`);
    }
  }
});

test('확인이 필요한 것이 더 급하면 첫 화면이 그렇게 말한다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const [match, check] = ['match', 'check'].map((verdict) => benefits.items.find((item) => item.verdict === verdict));
  const on = (item, date) => ({ ...item, daysLeft: null, deadline: { status: 'dated', date, text: '' } });
  for (const [matchDate, checkDate, wanted] of [['2026-12-31', '2026-12-18', true], ['2026-12-18', '2026-12-20', false]]) {
    const outDir = tempDir(t);
    await buildSite({ day, models, finder, profile, mode: 'private', outDir, benefits: { ...benefits, items: [on(match, matchDate), on(check, checkDate)] } });
    assert.equal(readFileSync(join(outDir, 'index.html'), 'utf8').includes('더 급하지만 조건을 확인해야'), wanted);
  }
});

test('견학 같은 것은 더 쓸모 있는 것이 있으면 첫 화면을 차지하지 않고, 등급이 없어도 목록에 남는다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const match = benefits.items.find((item) => item.verdict === 'match');
  const item = (title, date, tier) => ({ ...match, id: title, title, tier, deadline: { status: 'dated', date, text: '' } });
  const build = async (items) => {
    const outDir = tempDir(t);
    const left = (title, by, reason) => ({ id: title, title, agency: '기관', link: '', reason, by });
    await buildSite({ day, models, finder, profile, mode: 'private', outDir, benefits: { ...benefits, items, excluded: [left('가', 'rule', '나이'), left('나', 'rule', '나이'), left('다', 'guess', '농업인 대상')] } });
    return readAll(outDir);
  };
  const both = await build([item('선수촌 견학', '2026-12-18', 'info'), item('월세 지원', '2026-12-27', 'money')]);
  assert.match(both['index.html'], /<h3>월세 지원<\/h3>/);
  assert.match(both['benefits.html'], /선수촌 견학/);
  assert.match((await build([item('선수촌 견학', '2026-12-18', 'info')]))['index.html'], /<h3>선수촌 견학<\/h3>/);
  const old = (await build([item('전에 받은 것', '2026-12-18', undefined)]))['benefits.html'];
  assert.match(old, /<h3 class="tier-title">생활에 도움이 되는 서비스와 대출[^]*전에 받은 것/);
});

test('돈이 되는 지원을 펼쳐 두고 나머지는 접으며, 뺀 것은 다시 볼 만한 까닭부터 나눈다', async (t) => {
  const { benefits, models, finder } = await demoResults(t);
  const build = async (more) => {
    const outDir = tempDir(t);
    await buildSite({ day, models, finder, profile, mode: 'private', outDir, benefits: { ...benefits, ...more } });
    return readFileSync(join(outDir, 'benefits.html'), 'utf8');
  };
  const part = (text, id) => text.slice(text.indexOf(`<section class="block ${id}" id="${id}"`)).split('</section>')[0];
  const base = benefits.items.find((item) => item.verdict === 'match');
  const items = ['info', 'support', 'money'].flatMap((tier) => [1, 2].map((at) => ({ ...base, id: `${tier}${at}`, title: `${tier} 지원 ${at}`, tier })));
  const match = part(await build({ items }), 'match');
  const words = visible(match);
  assert.match(words, /돈이 되는 지원 2 ?건.*money 지원 1.*생활에 도움이 되는 서비스와 대출 2 ?건.*support 지원 1.*견학과 안내 2 ?건.*info 지원 2/);
  assert.ok(match.indexOf('money 지원 2') < match.indexOf('class="fold"'), '첫 묶음은 접지 않는다');
  assert.equal(match.match(/class="fold"/g).length, 2);
  assert.ok(!/hidden/.test(match.replace(/<p class="muted" data-none[^>]*>/g, '')), '스크립트가 없어도 모든 줄에 닿는다');
  const only = part(await build({ items: items.filter(({ tier }) => tier === 'info') }), 'match');
  assert.ok(!only.includes('class="fold"') && only.includes('info 지원 1'), '돈이 되는 것이 없으면 그다음 것을 펼친다');

  const out = (by, title, situation) => ({ id: title, title, agency: '기관', link: 'https://a.kr', tier: 'money', reason: `${title}의 이유`, by, ...(situation ? { situation } : {}) });
  const page = await build({ excluded: [out('user', '대출'), out('rule', '나이'), out('ai', '재판정'), out('guess', '낱말'), out('situation', '불', '화재를 겪었다면'), out('situation', '물', '재난 피해를 입었다면'), out('situation', '물2', '재난 피해를 입었다면'), out('새로운까닭', '모름')] });
  const excluded = visible(page.slice(page.indexOf('id="excluded"')).split('</section>')[0]);
  assert.match(excluded, /뺀 것 8건.*이런 일이 있다면 받을 수 있는 것 3 ?건.*재난 피해를 입었다면 2 ?건.*물의 이유.*화재를 겪었다면 1 ?건.*불의 이유.*짐작해서 뺀 것 1 ?건.*낱말의 이유.*AI가 맞지 않는다고 본 것 1 ?건.*분명히 다른 것 2 ?건.*나이의 이유.*모름의 이유.*받고 싶지 않은 종류로 적어 둔 것 1 ?건.*대출의 이유/);
});
