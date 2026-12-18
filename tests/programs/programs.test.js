import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIssues } from '../../src/core/issues.js';
import { collectPrograms } from '../../src/programs/index.js';
import { KINDS, readRange, textOf } from '../../src/programs/sources.js';
import { memory, profileOf, quiet } from '../benefits/helpers.js';

const TODAY = '2026-12-18';
const JUMP = { id: 'jump', name: '젊프', kind: 'dgjump', regions: ['대구광역시', '경상북도'], url: 'https://jump.example/open_content/youth_recruiting/participation?search_flag=1' };
const CENTER = { id: 'center', name: '구 청년센터', kind: 'youth-center', regions: ['대구광역시'], url: 'https://center.example/program?category1=1&pro_status=ongoing' };
const CAFE = { id: 'cafe', name: '시 청년센터', kind: 'cafe24-gallery', regions: ['경상북도'], url: 'https://city.example/board/gallery/list.html?board_no=8' };

const jumpItem = (seq, title, end) => `<li class="gal_list"><a href="./participation_view?ap_seq=${seq}&pg_param=x"><div class="list_cont"><p class="tit">${title} </p><p class="hash">가온 청년센터 :  ~ ${end}  | <span>마감임박</span> 진행중</p></div></a></li>`;
const jumpPost = (body, end = '2026-12-24') => `<div class="view_cont_info"><dl class="clearfix"><dt>기관명</dt><dd>가온 청년센터</dd></dl><dl class="clearfix"><dt>모집일시</dt><dd>2026-12-01 ~ ${end}</dd></dl><dl class="clearfix"><dt>활동기간</dt><dd>2026-12-27 ~ 2026-12-27</dd></dl><dl class="clearfix"><dt>신청링크</dt><dd class="link"><a href="https://forms.example/a" target="_blank"><span>https://forms.example/a</span></a></dd></dl><dl class="clearfix"><dt>지역</dt><dd>대구전체</dd></dl></div><div class="view_txt"><p>${body}</p><div>더 읽기</div></div><div class="view_hash"></div>`;
const centerList = `<div class="cv_post" tabindex="0"><a href="/program/view/400/?category1=1&category2=5"><p class="progress_status">모집중</p><div class="cv_post_desc"><p class="cv_post_tit">창의공간 운영단 모집</p><p class="cv_post_name">구 청년센터</p><p class="cv_post_date">26-12-03 ~
 26-12-24</p></div></a></div>`;
const centerPost = '<table><tr><th class="cp_table_tit">모집기간</th><td class="cp_table_content">26-12-03 ~ 26-12-24</td></tr><tr><th>운영기간</th><td>27-01-05 ~ 27-12-20</td></tr></table><div class="cp_desc cp_desc_bg"><p>모집대상: 구(집·회사·학교) 청년</p></div>';
const cafeList = `<ul><li class="xans-record-"><div class="description"><p class="subject"> [ 공지 ]  <a href="/article/모집-중-프로그램/8/125/"> 연말 네트워킹 파티 참가자 모집  </a></p><em>작성일 : 2026-11-30</em></div></li><li class="xans-record-"><div class="description"><p class="subject"><a href="/article/모집-중-프로그램/8/20/">오래된 모집</a></p><em>작성일 : 2026-05-01</em></div></li></ul>`;
const cafePost = '<div class="detail "><p>대상: 포항 거주 청년 및 타지역 청년&#8203;</p><p>일시: 12. 4.</p></div><div class="ec-base-button">신고</div>';

test('청년 프로그램: 날짜 범위를 두 자리 연도까지 읽는다', () => {
  assert.deepEqual(readRange('26-12-03 ~ 26-12-24'), { start: '2026-12-03', end: '2026-12-24' });
  assert.deepEqual(readRange(' ~ 2026.12.19 '), { start: '', end: '2026-12-19' });
  assert.deepEqual(readRange('상시'), { start: '', end: '' });
  assert.equal(textOf('<p>가&#8203;나</p><br><script>x</script><p> 다 </p>'), '가나\n다');
});

test('청년 프로그램: 사이트 세 가지의 목록과 글을 읽는다', () => {
  const [jump] = KINDS.dgjump.readList(jumpItem(9331, '북 콘서트', '2026.12.19'), JUMP);
  assert.deepEqual(jump, { key: '9331', title: '북 콘서트', org: '가온 청년센터', link: 'https://jump.example/open_content/youth_recruiting/participation_view?ap_seq=9331', applyEnd: '2026-12-19' });
  const post = KINDS.dgjump.readPost(jumpPost('대상: 누구나'), jump.link);
  assert.deepEqual([post.applyStart, post.applyEnd, post.activity, post.region, post.applyLink, post.body], ['2026-12-01', '2026-12-24', '2026-12-27 ~ 2026-12-27', '대구전체', 'https://forms.example/a', '대상: 누구나\n더 읽기']);

  const [center] = KINDS['youth-center'].readList(centerList, CENTER);
  assert.deepEqual([center.key, center.title, center.org, center.applyEnd, center.link], ['400', '창의공간 운영단 모집', '구 청년센터', '2026-12-24', 'https://center.example/program/view/400/?category1=1&category2=5']);
  assert.equal(KINDS['youth-center'].readPost(centerPost).activity, '2027-01-05 ~ 2027-12-20');

  const cafe = KINDS['cafe24-gallery'].readList(cafeList, CAFE);
  assert.deepEqual(cafe.map(({ key, title, postedAt }) => [key, title, postedAt]), [['8-125', '연말 네트워킹 파티 참가자 모집', '2026-11-30'], ['8-20', '오래된 모집', '2026-05-01']]);
  assert.equal(KINDS['cafe24-gallery'].readPost(cafePost).body, '대상: 포항 거주 청년 및 타지역 청년\n일시: 12. 4.');
});

function fakeHttp(pages) {
  const asked = [];
  return {
    asked,
    async getText(url) {
      asked.push(url);
      if (url.endsWith('/robots.txt')) return pages.robots?.[new URL(url).host] ?? '';
      const page = pages[url];
      if (page === undefined) return '';
      if (page instanceof Error) throw page;
      return page;
    },
  };
}

function fakeClaude(verdicts) {
  const calls = [];
  return {
    enabled: true, calls, usage: { calls: 0 },
    async ask({ prompt }) {
      calls.push(prompt);
      const posts = JSON.parse(prompt.slice(prompt.indexOf('[')));
      return { items: posts.map((post) => ({ n: post.n, ...(verdicts[post.제목] ?? { verdict: 'check', reason: '모름', deadline: '', target: '', summary: '' }) })) };
    },
  };
}

const PROFILE = profileOf({ birthYear: 2001, finder: { sido: '경상북도', sgg: '포항시' } });
const JUMP_PAGE2 = 'https://jump.example/open_content/youth_recruiting/participation?search_flag=1&page=2';
const sites = () => ({
  [JUMP.url]: jumpItem(1, '북 콘서트', '2026.12.19') + jumpItem(2, '지난 행사', '2026.12.10'),
  [JUMP_PAGE2]: jumpItem(1, '북 콘서트', '2026.12.19'),
  'https://jump.example/open_content/youth_recruiting/participation_view?ap_seq=1': jumpPost('포항시민 누구나'),
  'https://jump.example/open_content/youth_recruiting/participation_view?ap_seq=2': jumpPost('지난 행사', '2026-12-10'),
  [CAFE.url]: cafeList,
  'https://city.example/article/%EB%AA%A8%EC%A7%91-%EC%A4%91-%ED%94%84%EB%A1%9C%EA%B7%B8%EB%9E%A8/8/125/': cafePost,
  'https://city.example/article/%EB%AA%A8%EC%A7%91-%EC%A4%91-%ED%94%84%EB%A1%9C%EA%B7%B8%EB%9E%A8/8/20/': cafePost,
  [CENTER.url]: centerList,
});

test('청년 프로그램: 사는 시·도의 사이트만 읽고, AI 판정을 붙이고, 마감이 지난 글은 뺀다', async () => {
  const http = fakeHttp(sites());
  const claude = fakeClaude({
    '북 콘서트': { verdict: 'match', reason: '포항시민 누구나', deadline: '', target: '포항시민', summary: '책과 음악 공연' },
    '연말 네트워킹 파티 참가자 모집': { verdict: 'match', reason: '타지역 청년 가능', deadline: '2026-12-03', target: '포항 거주 청년', summary: '네트워킹 파티' },
    '오래된 모집': { verdict: 'check', reason: '대상 없음', deadline: '', target: '', summary: '' },
  });
  const store = memory({ judged: {} });
  const result = await collectPrograms({ config: { sources: [CAFE, JUMP, CENTER] }, profile: PROFILE, http, claude, store, today: TODAY, issues: createIssues(), sleep: async () => {}, log: quiet });

  assert.deepEqual(result.sources.map(({ id, count }) => [id, count]), [['cafe', 2], ['jump', 2]], '대구광역시만 받는 사이트는 읽지 않는다');
  assert.ok(!http.asked.some((url) => url.startsWith('https://center.example')));
  assert.equal(claude.calls.length, 1, '열 건 안쪽은 한 번에 묻는다');
  assert.match(claude.calls[0], /사는 곳: 경상북도 포항시/);
  const book = result.items.find((item) => item.title === '북 콘서트');
  assert.deepEqual([book.verdict, book.deadline, book.summary, book.by], ['match', '2026-12-24', '책과 음악 공연', 'ai'], '마감일은 사이트의 모집기간 칸을 먼저 쓴다');
  assert.ok(!result.items.some((item) => item.title === '연말 네트워킹 파티 참가자 모집'), 'AI가 찾은 마감일이 지났으면 뺀다');
  assert.ok(!result.items.some((item) => item.title === '오래된 모집'), '마감을 모르고 오래된 글은 뺀다');
  assert.equal(result.closed, 3);

  // 다음 날: 바뀐 글이 없으면 본문을 다시 열지 않고 AI에게도 묻지 않는다.
  const again = fakeHttp(sites());
  const second = fakeClaude({});
  const next = await collectPrograms({ config: { sources: [CAFE, JUMP] }, profile: PROFILE, http: again, claude: second, store, today: TODAY, issues: createIssues(), sleep: async () => {}, log: quiet });
  assert.equal(second.calls.length, 0);
  assert.ok(!again.asked.some((url) => url.includes('participation_view')));
  assert.equal(next.items.find((item) => item.title === '북 콘서트').verdict, 'match');
});

test('청년 프로그램: 웹 방화벽에 막히면 막힘으로 적고, robots.txt가 막은 사이트는 읽지 않는다', async () => {
  const pages = { [JUMP.url]: '<html>The request / response that are contrary to the Web firewall security policies have been blocked.</html>', robots: { 'city.example': 'User-agent: *\nDisallow: /board/' } };
  const issues = createIssues();
  const result = await collectPrograms({ config: { sources: [JUMP, CAFE] }, profile: PROFILE, http: fakeHttp(pages), claude: fakeClaude({}), store: null, today: TODAY, issues, sleep: async () => {}, log: quiet });
  assert.deepEqual(result.sources.map(({ status }) => status), ['blocked', 'robots']);
  assert.equal(issues.list.length, 1, '방화벽은 고칠 것이 없어 알리지 않는다');
});

test('청년 프로그램: AI가 없으면 확인 필요로 두고 기록하지 않는다', async () => {
  const result = await collectPrograms({ config: { sources: [JUMP] }, profile: PROFILE, http: fakeHttp(sites()), claude: { enabled: false }, store: null, today: TODAY, issues: createIssues(), useAi: false, sleep: async () => {}, log: quiet });
  assert.deepEqual(result.items.map(({ title, verdict, by }) => [title, verdict, by]), [['북 콘서트', 'check', 'rule']]);
});

test('청년 프로그램: 설정의 사이트마다 읽는 법이 있다', () => {
  const config = JSON.parse(readFileSync(new URL('../../config/programs.json', import.meta.url), 'utf8'));
  for (const source of config.sources) {
    assert.ok(KINDS[source.kind], source.id);
    assert.ok(URL.canParse(source.url), source.id);
  }
});

test('청년 프로그램: 공지 목록과 접수기간이 적힌 갤러리 공지를 읽는다', () => {
  const notice = '<li class="notice-item"><a href="/board/notice/view?code=ub_abc-1" class="notice-link"><div class="notice-info"><span class="notice-title">[홍보] 독서개팅에 신청하세요!</span></div><span class="notice-date">2026.12.06</span></a></li>';
  assert.deepEqual(KINDS['notice-list'].readList(notice, { url: 'https://play.example/page/board/notice', name: '놀이터' }),
    [{ key: 'ub_abc-1', title: '[홍보] 독서개팅에 신청하세요!', org: '놀이터', link: 'https://play.example/board/notice/view?code=ub_abc-1', postedAt: '2026-12-06' }]);
  assert.equal(KINDS['notice-list'].readPost('<div class="noti-cont"><p>대상: 누구나</p></div><div class="button">목록</div>').body, '대상: 누구나');

  const gallery = '<li class="gallerylist01"><div class="cont1"><a href="notice.asp?num=2833&pmode=VIEW"><p class="tit1"><span>[공지]</span><br /><strong>재무토크콘서트 참여자 모..</strong></p><span class="txt1">접수기간 : 2026.11.09~2026.11.20<br />진행기간 : 2026.11.21(토)~2026.11.21(토)</span></a></div></li>';
  const [item] = KINDS['gallery-notice'].readList(gallery, { url: 'https://center.example/board/notice.asp', name: '시 청년센터' });
  assert.deepEqual([item.key, item.applyStart, item.applyEnd, item.activity], ['2833', '2026-11-09', '2026-11-20', '2026-11-21 ~ 2026-11-21']);
  const post = KINDS['gallery-notice'].readPost('<div class="vtit t1"><b>[공지]</b> 재무토크콘서트 참여자 모집</div><div class="vinfo t1"><em>등록일자</em><span>2026.11.09</span></div><div class="wrapcont"><!-- 접수기간 --><p>대구 거주 청년</p></div>');
  assert.deepEqual([post.title, post.postedAt, post.body], ['재무토크콘서트 참여자 모집', '2026-11-09', '대구 거주 청년']);
});

test('청년 프로그램: 해외 서버에서는 localOnly 사이트를 읽지 않고 주소만 돌려준다', async () => {
  const http = fakeHttp(sites());
  const result = await collectPrograms({ config: { sources: [{ ...JUMP, localOnly: true }, CAFE] }, profile: PROFILE, http, claude: { enabled: false }, store: null, today: TODAY, issues: createIssues(), useAi: false, abroad: true, sleep: async () => {}, log: quiet });
  assert.ok(!http.asked.some((url) => url.startsWith('https://jump.example')));
  assert.deepEqual(result.elsewhere, [{ name: '젊프', url: JUMP.url }]);
  assert.deepEqual(result.sources.map(({ id }) => id), ['cafe']);
});
