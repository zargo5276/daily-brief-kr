// 지금 소식을 만들고 돌려주는 쪽(GitHub의 실행).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { HttpError } from '../../src/core/http.js';
import { isRequestId, main } from '../../src/live/index.js';
import { LIVE_MODEL, makeLive } from '../../src/live/make.js';
import { ROOT } from '../../src/core/paths.js';
import { cleanResult } from '../../supabase/functions/live/index.js';
import { NOW, OFF, config, fakeClaude, listing } from '../models/helpers.js';
import { ID, SITE } from './helpers.js';

const feed = (...items) => `<rss>${items.map(([title, date, at]) => `<item><title>${title}</title><link>https://acme.com/${at}</link><pubDate>${new Date(date).toUTCString()}</pubDate></item>`).join('')}</rss>`;
const http = (over = {}) => ({
  getJson: async () => ({ data: [
    listing('acme/a-9', 'Acme: A 9', '2030-03-09', { output: 12, index: 71.5 }),
    listing('birch/b-8', 'Birch: B 8', '2030-03-05', { output: 0, input: 0, index: 66.6 }),
    listing('acme/old', 'Acme: Old', '2029-12-01'),
    listing('birch/late', 'Birch: Late', '2030-03-09', { slug: 'birch/late-20291001' }),
  ] }),
  getText: async () => feed(['Introducing model A 9', '2030-03-09', 1], ['Acme opens 3 API offices', '2030-03-08', 2], ['Too old model', '2030-02-01', 3]),
  ...over,
});
const answer = {
  lines: ['주요 회사의 새 모델이 24시간 안에 1개 나왔습니다', '가장 최근 모델은 A 9이고 출력 100만 토큰에 12달러입니다.', 'Acme가 A 9을 소개했습니다.'],
  titles: [{ n: 2, title: 'Acme가 사무소 3곳을 엶' }, { n: 1, title: 'A 9 소개' }],
};

test('AI가 없어도 세 줄을 채우고, 뒤늦게 올라온 옛 모델은 새 모델로 세지 않는다', async () => {
  const made = await makeLive({ claude: OFF, http: http(), config, now: NOW });
  assert.equal(made.by, 'rule');
  assert.deepEqual(made.counts, { total: 4, day: 1, week: 2 });
  assert.deepEqual(made.digest, ['주요 회사의 새 모델이 24시간 안에 1개 나왔습니다.', '가장 최근 모델은 Acme A 9입니다(3월 9일, 100만 토큰 출력 12달러).', 'Acme 소식: Introducing model A 9']);
  assert.deepEqual(made.news.map((one) => one.title), ['Introducing model A 9', 'Acme opens 3 API offices']);
});

test('제목은 번호로 이어 붙이고, AI는 가장 적게 쓰는 모델로 한 번만 부른다', async () => {
  const claude = fakeClaude({ '지금 소식': answer });
  const made = await makeLive({ claude, http: http(), config, now: NOW });
  assert.equal(made.by, 'ai');
  assert.equal(made.digest[0], '주요 회사의 새 모델이 24시간 안에 1개 나왔습니다.');
  assert.deepEqual(made.news.map((one) => [one.original, one.title]), [['Introducing model A 9', 'A 9 소개'], ['Acme opens 3 API offices', 'Acme가 사무소 3곳을 엶']]);
  assert.deepEqual([claude.calls.length, claude.calls[0].model], [1, LIVE_MODEL]);
});

test('세 줄이 아니거나 자료에 없는 숫자를 쓰면 규칙의 글을 쓰고, 번호가 겹친 제목은 버린다', async () => {
  for (const lines of [answer.lines.slice(1), ['주요 회사가 7777개를 냈습니다.', ...answer.lines.slice(1)], ['All in English.', ...answer.lines.slice(1)]]) {
    const made = await makeLive({ claude: fakeClaude({ '지금 소식': { ...answer, lines } }), http: http(), config, now: NOW });
    assert.equal(made.by, 'rule');
    assert.match(made.digest[0], /24시간 안에 1개/);
  }
  const twice = await makeLive({ claude: fakeClaude({ '지금 소식': { ...answer, titles: [{ n: 1, title: '하나' }, { n: 1, title: '둘' }, { n: 2, title: '99곳을 엶' }] } }), http: http(), config, now: NOW });
  assert.deepEqual(twice.news.map((one) => one.title), ['Introducing model A 9', 'Acme opens 3 API offices']);
  const none = await makeLive({ claude: fakeClaude({ '지금 소식': null }), http: http(), config, now: NOW });
  assert.equal(none.by, 'rule');
});

test('만든 결과에 Artificial Analysis 점수가 없고, 서버 함수의 거르기를 그대로 지난다', async () => {
  const claude = fakeClaude({ '지금 소식': answer });
  const made = await makeLive({ claude, http: http(), config, now: NOW });
  assert.doesNotMatch(JSON.stringify(made) + claude.calls[0].prompt, /71\.5|66\.6|index|score/i);
  assert.deepEqual(cleanResult(made), { ...made, at: new Date(made.at).toISOString() });
});

test('이 기능의 코드는 조건과 지원금을 불러오지 않고, 실행 파일도 그 값을 받지 않는다', () => {
  for (const name of readdirSync(new URL('../../src/live/', import.meta.url))) assert.doesNotMatch(readFileSync(new URL(`../../src/live/${name}`, import.meta.url), 'utf8'), /from '[^']*(?:benefits|profile|notify)/);
  const flow = readFileSync(`${ROOT}/.github/workflows/live.yml`, 'utf8');
  assert.doesNotMatch(flow, /STATE_KEY|DATA_GO_KR|AA_API_KEY|WEBHOOK|KAKAO|contents: write|schedule:|pull_request/);
  assert.match(flow, /LIVE_ID: \$\{\{ inputs\.id \}\}/);
  assert.equal(flow.match(/inputs\./g).length, 1, '번호는 환경 변수로만 넘긴다');
  const steps = flow.slice(flow.indexOf('    steps:')).split(/\n {6}- /).slice(1);
  assert.match(steps[0], /비공개 저장소인지 확인/);
  for (const step of steps.slice(1)) assert.match(step, /if: steps\.guard\.outputs\.ok == 'true'/);
});

// ---- 명령

function setup({ env = {}, fail = {}, make = async () => ({ by: 'rule', used: { seconds: 1 } }) } = {}) {
  const sent = [];
  const lines = [];
  const put = (line) => lines.push(line);
  const deps = {
    log: { info: put, ok: put, warn: put, error: put }, claude: OFF, make,
    env: { LIVE_ID: ID, SUPABASE_URL: SITE, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_0123456789', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.example/x?v=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-pass-1234', ...env },
    http: {
      getJson: async (url, options) => { sent.push({ url, options }); return { value: 'signed.run.token' }; },
      postJson: async (url, body, options) => {
        sent.push({ url, body, options });
        if (fail[body.action]) throw new HttpError('거절', { status: fail[body.action] });
      },
    },
  };
  return { go: () => main([], deps), sent, text: () => lines.join('\n') };
}

test('맡겠다고 알린 뒤에 만들고, 신분증은 내 Supabase 앞으로만 받는다', async () => {
  const one = setup();
  assert.equal(await one.go(), 0);
  assert.deepEqual(one.sent.filter((item) => item.body).map((item) => [item.url, item.body.action, item.body.id]), [[`${SITE}/functions/v1/live`, 'start', ID], [`${SITE}/functions/v1/live`, 'finish', ID]]);
  assert.equal(new URL(one.sent[0].url).searchParams.get('audience'), SITE);
  assert.equal(one.sent[1].options.redirect, 'error');
  assert.doesNotMatch(one.text(), /signed\.run|request-pass/);
});

test('요청 번호에 명령이 들어 있으면 아무 데도 보내지 않는다', async () => {
  for (const id of ['', '$(curl evil)', `${ID} && id`, `${ID}\nX=1`, '../../x', `${ID}A`]) {
    assert.equal(isRequestId(id), false, id);
    const one = setup({ env: { LIVE_ID: id } });
    assert.equal(await one.go(), 2);
    assert.equal(one.sent.length, 0);
    if (id) assert.ok(!one.text().includes(id));
  }
  assert.equal(await setup({ env: { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_0123456789' } }).go(), 2);
});

test('맡지 못하면 만들지 않고, 만들지 못하면 실패를 알린다', async () => {
  let made = 0;
  const make = async () => { made += 1; throw new Error('목록이 비었음'); };
  assert.equal(await setup({ make, fail: { start: 409 } }).go(), 0);
  assert.equal(await setup({ make, fail: { start: 401 } }).go(), 1);
  assert.equal(made, 0);
  const broken = setup({ make });
  assert.equal(await broken.go(), 1);
  assert.deepEqual(broken.sent.at(-1).body, { id: ID, action: 'finish', result: null });
});
