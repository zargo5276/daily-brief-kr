import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIssues } from '../../src/core/issues.js';
import { HttpError } from '../../src/core/http.js';
import { allowsRobots, collectBoards, findTarget, readBoardBody, readBoardList, wantsTitle } from '../../src/benefits/boards.js';
import { memory, TODAY } from './helpers.js';

const config = JSON.parse(readFileSync(new URL('../../config/boards.json', import.meta.url), 'utf8'));
const board = { id: 'test', name: '솔내시 고시공고', agency: '가온도 솔내시', region: { sido: '가온도', sigungu: '솔내시' }, url: 'https://city.example/list.do?mid=10' };
const HEAD = '<th>번호</th><th>제목</th><th>담당부서</th><th>게재기간</th><th>등록일</th>';
const page = (rows) => `<html><table><caption>목록</caption><thead><tr>${HEAD}</tr></thead><tbody>${rows.join('')}</tbody></table></html>`;
const row = (anchor, date = '2026-12-16') => `<tr><td>1</td><td class="t">${anchor}</td><td>일자리과</td><td>2026-01-01~2026-01-02</td><td>${date}</td></tr>`;

test('게시판: 제목으로 넣고 뺀다', () => {
  const wants = (title) => wantsTitle(title, config.words);
  for (const title of ['청년 창업자 모집', '2027년 일자리 참여자 모집 공고', '월세 지원사업 신청 안내']) assert.ok(wants(title), title);
  for (const title of ['과태료 공시송달', '통장 모집', '수행기관 모집', '주민자치위원 공개모집', '기간제 채용 합격자 공고', '도로 공사 안내']) assert.ok(!wants(title), title);
});

test('게시판: 칸 이름으로 읽고 "새글"과 특수 글자를 지운다', () => {
  const [post] = readBoardList(page([row('<a href="view.do?mid=10&amp;no=7788&amp;page=1">청년&nbsp;월세 &lt;모집&gt; 새글</a>')]), board);
  assert.deepEqual([post.title, post.date, post.dept, post.key, post.link], ['청년 월세 <모집>', '2026-12-16', '일자리과', '7788', 'https://city.example/view.do?mid=10&no=7788&page=1']);
});

test('게시판: 링크를 거는 네 가지 방법을 안다', () => {
  const link = (anchor, more = {}) => {
    const [post] = readBoardList(page([row(anchor)]), { ...board, ...more });
    return [post.link, post.direct];
  };
  assert.deepEqual(link('<a href="#" data-action="/view.do?no=55123">모집</a>'), ['https://city.example/view.do?no=55123', true]);
  assert.deepEqual(link('<a href="#" onclick="list.view(\'1658\')">모집</a>'), [board.url, false]);
  assert.deepEqual(link('<a href="#" onclick="list.view(\'1658\')">모집</a>', { linkTemplate: '/v/{id}' }), ['https://city.example/v/1658', true]);
  assert.deepEqual(link('<a href="https://elsewhere.example/1">모집</a>'), [board.url, false], '다른 사이트로 보내는 링크는 따라가지 않는다');
});

test('게시판: 글의 열쇠에 날짜나 쪽 번호를 쓰지 않는다', () => {
  const at = (uid) => row(`<a href="v?step=258&uid=${uid}&sDate=1960-01-01&pageNo=1000001">모집</a>`);
  assert.deepEqual(readBoardList(page([at(260162), at(260163)]), board).map(({ key }) => key), ['260162', '260163']);
});

test('게시판: 날짜나 제목이 없는 줄은 건너뛰고, 표가 없으면 빈 목록이다', () => {
  assert.equal(readBoardList(page([row('<a href="v?no=1">모집</a>', ''), row('')]), board).length, 0);
  assert.equal(readBoardList('<ul><li>모집</li></ul>', board).length, 0);
});

test('게시판 본문: 메뉴, 첨부, 이전 글을 걷어 내고 내용만 남긴다', () => {
  const boxed = '<nav>교육 모집 신청</nav><h3>청년 모집</h3><div class="view_cont">1. 대상 : 청년<br>2. 접 수 기 간 : 12 월 20 일<br><div>안쪽 상자</div>끝</div><dl class="view_file">공고문.hwpx</dl>';
  assert.equal(readBoardBody(boxed, '청년 모집'), '1. 대상 : 청년\n2. 접수기간 : 12월 20일\n안쪽 상자\n끝');
  const loose = '<div>홈</div><h3>청년 월세 모집</h3><p>신청대상: 만 19~34세 청년</p><p>이전글</p><p>다른 글 제목</p>';
  assert.equal(readBoardBody(loose, '청년 월세 모집'), '신청대상: 만 19~34세 청년');
  assert.equal(readBoardBody('<h3>첨부만 있는 글</h3><p>공고문.hwpx</p><p>이전글</p>', '첨부만 있는 글'), '');
});

test('게시판 본문: 대상 줄을 찾고, 없으면 앞부분을 쓴다', () => {
  assert.equal(findTarget('1. 사업개요: 어쩌고\n2. 신청자격 : 솔내시에 사는 만 19~39세 청년\n3. 지원내용: 10만 원'), '솔내시에 사는 만 19~39세 청년');
  assert.equal(findTarget('가'.repeat(500)).length, 350);
});

test('robots.txt: 막은 주소와 허락한 주소를 가린다', () => {
  const robots = 'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /upload/\nDisallow: /view\nAllow: /view/open\nDisallow: /*.pdf$';
  const allows = (path) => allowsRobots(robots, `https://city.example${path}`);
  assert.deepEqual([allows('/list.do?mid=1'), allows('/upload/a'), allows('/view?no=1'), allows('/view/open/1'), allows('/a.pdf')], [true, false, false, true, false]);
});

const index = { byName: new Map([['가온도 솔내시', { name: '가온도 솔내시', code: '11', level: 'sigungu', sido: '가온도', sigungu: '솔내시' }]]) };
const home = { codes: new Set(['11']) };
const BODY = '<div class="view_cont">신청대상: 만 19~34세 청년<br>접수기간: 2026. 12. 14. ~ 2026. 12. 28.<br>지원내용: 매달 10만 원을 여섯 달 동안</div>';

// robots가 null이면 파일이 없는 곳이다.
function fakeSite({ list, body = BODY, robots = '' }) {
  const opened = [];
  return {
    opened,
    async getText(url) {
      opened.push(url);
      if (url.endsWith('/robots.txt')) {
        if (robots === null) throw new HttpError('없음', { status: 404 });
        return robots;
      }
      const value = url === board.url ? list : body;
      if (value instanceof Error) throw value;
      return value;
    },
  };
}
async function collect(site, { store = memory(), today = TODAY } = {}) {
  const issues = createIssues();
  const items = await collectBoards({ config: { boards: [board], words: config.words }, home, index, issues, today, store, http: site, sleep: async () => {} });
  return { items, issues: issues.list, store };
}

test('게시판: 내 지역의 글을 지원금 모양으로 만들고 본 글은 다시 열지 않는다', async () => {
  const site = fakeSite({ robots: null, list: page([row('<a href="v?no=90">청년 모집(고정)</a>', '2026-01-01'), row('<a href="v?no=101">청년 월세 모집</a>'), row('<a href="v?no=102">과태료 공시송달</a>')]) });
  const { items, issues, store } = await collect(site);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].id, items[0].source, items[0].deadline.date, items[0].scope.code], ['board:test:101', 'board', '2026-12-28', '11']);
  assert.match(items[0].target, /19~34세/);
  assert.deepEqual(issues, []);
  const before = site.opened.length;
  await collect(site, { store });
  assert.equal(site.opened.length - before, 1, '목록만 다시 받는다');
});

test('게시판: 내 지역이 아니면 접속하지 않는다', async () => {
  const site = fakeSite({ list: '' });
  const items = await collectBoards({ config: { boards: [board], words: config.words }, home: { codes: new Set(['99']) }, index, issues: createIssues(), today: TODAY, store: memory(), http: site });
  assert.deepEqual([items, site.opened], [[], []]);
});

test('게시판: 막힌 곳, 모양이 바뀐 곳, 본문을 못 읽은 글을 알린다', async () => {
  const good = page([row('<a href="v?no=101">청년 월세 모집</a>')]);
  assert.match((await collect(fakeSite({ list: good, robots: 'User-agent: *\nDisallow: /list' }))).issues[0].reason, /robots/);
  assert.match((await collect(fakeSite({ list: '<p>점검 중</p>' }))).issues[0].reason, /하나도 읽지 못했습니다/);
  const { items, issues, store } = await collect(fakeSite({ list: good, body: new HttpError('막힘', { status: 500 }) }));
  assert.equal(items.length, 1);
  assert.match(issues[0].reason, /1건의 본문/);
  assert.equal(store.value.test.posts['101'].done, false, '다음에 다시 연다');
});

test('게시판: 마감일을 못 찾은 글은 30일, 기록은 60일 뒤에 사라진다', async () => {
  const { store } = await collect(fakeSite({ list: page([row('<a href="v?no=101">청년 모집</a>')]), body: '<div class="view_cont">자세한 내용은 담당 부서로 물어봐 주세요. 많은 관심을 바랍니다.</div>' }));
  const later = fakeSite({ list: page([row('<a href="v?no=500">공사 안내</a>', '2027-01-20')]) });
  const month = await collect(later, { store, today: { ...TODAY, date: '2027-01-20' } });
  assert.equal(month.items.length, 0);
  assert.ok(store.value.test.posts['101']);
  await collect(later, { store, today: { ...TODAY, date: '2027-02-20' } });
  assert.ok(!store.value.test.posts['101']);
});

test('게시판: 기관 웹 방화벽의 차단 쪽은 알아보고 게시판 탓으로 알리지 않는다', async () => {
  const { isFirewallPage } = await import('../../src/benefits/boards.js');
  assert.equal(isFirewallPage('<html><body>The request / response that are contrary to the Web firewall security policies have been blocked.</body></html>'), true);
  assert.equal(isFirewallPage('<html><body><table><tr><td>청년 월세 모집</td></tr></table></body></html>'), false);
});

test('게시판: pageUrl이 있으면 14일 안의 글이 이어지는 동안 다음 쪽을 본다', async () => {
  const paged = { ...board, pageUrl: 'https://city.example/list.do?mid=10&page={page}' };
  const pages = {
    [board.url]: page([row('<a href="v?no=201">청년 월세 모집</a>', '2026-12-16')]),
    'https://city.example/list.do?mid=10&page=2': page([row('<a href="v?no=202">청년 구직 모집</a>', '2026-12-10')]),
    'https://city.example/list.do?mid=10&page=3': page([row('<a href="v?no=203">청년 창업 모집</a>', '2026-11-01')]),
  };
  const opened = [];
  const site = { async getText(url) { opened.push(url); if (url.endsWith('/robots.txt')) throw new HttpError('없음', { status: 404 }); return pages[url] ?? '<html><body>청년 모집 본문입니다. 대상은 19~34세, 신청은 12월 28일까지입니다.</body></html>'; } };
  await collectBoards({ config: { boards: [paged], words: config.words }, home, index, issues: createIssues(), today: TODAY, store: memory(), http: site, sleep: async () => {} });
  assert.ok(opened.includes('https://city.example/list.do?mid=10&page=2') && opened.includes('https://city.example/list.do?mid=10&page=3'));
  assert.ok(!opened.includes('https://city.example/list.do?mid=10&page=4'), '쪽 끝 글이 14일보다 오래되면 멈춘다');
});
