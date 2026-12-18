import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyRecords, planNotifications, programRecords } from '../../src/notify/plan.js';
import { composePrograms } from '../../src/notify/messages.js';
import { renderDiscord } from '../../src/notify/discord.js';
import { kakaoTexts } from '../../src/notify/kakao.js';
import { benefitsOf, day, modelsOf } from './helpers.js';

const today = '2026-12-17';
const program = (id, verdict, deadline = '2026-12-24', more = {}) => ({
  id, verdict, deadline, title: `프로그램 ${id}`, org: '가온 청년센터', link: `https://center.example/${id}`, summary: '책과 음악 공연', target: '청년 누구나', reason: '누구나 대상', ...more,
});
const data = (items, elsewhere = []) => ({ status: 'ok', sources: [], items, closed: 0, elsewhere });
const ELSEWHERE = [{ name: '젊프(대구청년커뮤니티포털)', url: 'https://www.dgjump.com/open_content/youth_recruiting/participation?search_flag=1' }];
const plan = (programs, state) => planNotifications({ benefits: benefitsOf([]), models: modelsOf(today), programs, state, marks: {}, now: day(today) });
const ids = (group) => (group ? [...group.match, ...group.check].map((item) => item.id) : []);

test('청년 프로그램: 처음에는 모집 중인 것 전부, 다음부터는 새로 올라온 것만', () => {
  const items = [program('a', 'match', '2026-12-30'), program('b', 'check', '2026-12-20'), program('c', 'no')];
  const first = plan(data(items), { monthly: '2026-12', lastDaily: '2026-12-16' });
  assert.equal(first.programs.mode, 'list');
  assert.equal(first.programs.first, true);
  assert.deepEqual(ids(first.programs), ['a', 'b'], '안 맞음은 알리지 않는다');

  const state = applyRecords(first.kept, programRecords(first.programs), today);
  assert.deepEqual(Object.keys(state.programs.seen), ['a', 'b']);
  assert.equal(state.programs.monthly, '2026-12');

  const next = plan(data([...items, program('d', 'match')]), state);
  assert.equal(next.programs.mode, 'new');
  assert.deepEqual(ids(next.programs), ['d']);
  assert.equal(plan(data(items), state).programs, null, '새것이 없으면 보내지 않는다');
});

test('청년 프로그램: 달이 바뀌면 아직 모집 중인 것을 다시 모아 보낸다', () => {
  const state = { monthly: '2026-12', lastDaily: '2026-12-31', programs: { monthly: '2026-12', seen: { a: '2026-12-10' } } };
  const january = planNotifications({ benefits: benefitsOf([]), models: modelsOf('2027-01-01'), programs: data([program('a', 'match', '2027-01-10')]), state, marks: {}, now: day('2027-01-01') });
  assert.equal(january.programs.mode, 'list');
  assert.equal(january.programs.first, false);
  assert.deepEqual(ids(january.programs), ['a']);
});

test('청년 프로그램: 보낼 것이 없는 달은 보낸 것으로 치고, 받지 못한 날은 기록을 건드리지 않는다', () => {
  const empty = plan(data([program('c', 'no')]), {});
  assert.equal(empty.programs, null);
  assert.equal(empty.kept.programs.monthly, '2026-12');
  const failed = plan({ status: 'failed', items: [] }, { programs: { monthly: '2026-11', seen: { a: '2026-11-01' } } });
  assert.equal(failed.programs, null);
  assert.deepEqual(failed.kept.programs, { monthly: '2026-11', seen: { a: '2026-11-01' } });
});

test('청년 프로그램: 카카오톡은 한 통, 디스코드는 자세히, 읽지 못한 사이트는 주소를 함께', () => {
  const planned = plan(data([program('a', 'match', '2026-12-19'), program('b', 'check', '')], ELSEWHERE), { monthly: '2026-12' });
  const message = composePrograms(planned.programs, { link: { url: 'https://discord.com/app', label: '디스코드 열기', button: '디스코드 열기' } });

  const [kakao] = kakaoTexts(message);
  assert.equal(kakaoTexts(message).length, 1);
  assert.match(kakao, /^12월 17일 지금 모집 중인 청년 프로그램\n\n조건 맞음 1건, 확인 필요 1건\n- 프로그램 a \(D-2\)\n- 프로그램 b/);
  assert.match(kakao, /- 젊프도 확인해 보세요$/);
  assert.ok(kakao.length <= 200);

  const [page] = renderDiscord(message);
  const text = JSON.stringify(page.body);
  assert.match(text, /조건 맞음 1건/);
  assert.match(text, /확인 필요: 누구나 대상/);
  // 링크 안의 밑줄은 %5F로 바뀐다(webUrl). 주소로서는 같은 글자다.
  assert.match(text, /이곳의 정보도 확인해 보세요: \[젊프\(대구청년커뮤니티포털\)\]\(https:\/\/www\.dgjump\.com\/open%5Fcontent\/youth%5Frecruiting\/participation\?search%5Fflag=1\)/, "링크가 글자로 깨지지 않는다");
});
