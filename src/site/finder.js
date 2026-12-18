// 지원금 찾기 화면과 그 자료 파일.
// 자료에는 누구의 조건도 들어 있지 않다. 주인의 조건(data/me.js)은 내 컴퓨터에서 보는 페이지에만 따로 싣는다.
import { HOME_TRAITS, KIDS, MARRY, PERSON_TRAITS } from '../core/profile.js';
import { html, notice, number, shortDate } from './layout.js';
import { dataScript, dataScriptFromJson } from './html.js';
import { benefitNotice } from './parts.js';

const JOBS = ['구직자·미취업', '근로자·직장인', '대학생·대학원생', '농업인', '어업인'];
const OTHERS = PERSON_TRAITS.map(({ name }) => name).filter((name) => !JOBS.includes(name));
const PLAIN = { '현금(감면)': '감면·할인', 이용권: '바우처', '현금(융자)': '대출', 현물: '물품' };

const checks = (name, values, label = (value) => value) => html`<div class="choices">${values.map((value) => html`<label class="choice"><input type="checkbox" name="${name}" value="${value}">${label(value)}</label>`)}</div>`;
const select = (id, name, label, options) => html`<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${name}">${options.map(([value, text]) => html`<option value="${value}">${text}</option>`)}</select></div>`;

// 조건 파일에서 찾기 화면의 처음 값을 만든다.
export function myConditions(profile, day) {
  if (!profile) return null;
  const { finder = {}, birthYear, birthMonth, gender } = profile;
  const age = birthYear ? day.year - birthYear - (birthMonth && birthMonth > Number(day.month.slice(5)) ? 1 : 0) : null;
  const mine = {
    sido: finder.sido ?? '', sgg: finder.sgg ?? '', age, marry: finder.marry ?? 0, kids: finder.kids ?? 0, gender: gender ?? '',
    size: finder.size ?? null, income: finder.income ?? null, person: finder.person ?? [], home: finder.home ?? [], kinds: [],
  };
  return mine.sido || mine.age !== null || mine.person.length || mine.home.length ? mine : null;
}

// {'data/finder-0.js': 글}. 시·도마다 나눠, 고른 곳의 것만 읽게 한다.
export function finderFiles(finder, mine) {
  if (!finder) return {};
  const files = {};
  const names = {};
  Object.entries(finder.parts).forEach(([part, json], at) => {
    names[part] = `data/finder-${at}.js`;
    files[names[part]] = dataScriptFromJson(`finder:${part}`, json);
  });
  files['data/finder-meta.js'] = dataScript('finderMeta', { ...finder.meta, files: names });
  if (mine) files['data/me.js'] = dataScript('finderMine', mine);
  return files;
}

export function finderPage(view, { finder, mine }) {
  const lead = html`<h1>조건을 넣는 대로 맞는 지원금이 나옵니다</h1>`;
  if (!finder) {
    const blocked = benefitNotice(view);
    return {
      title: '지원금 찾기',
      description: '내 조건에 맞는 정부 지원금 찾기',
      body: html`<div class="lead"><h1>지금은 지원금 찾기를 쓸 수 없습니다</h1></div><div class="notices">${blocked ?? notice({ tone: 'warn', title: '찾아볼 자료가 아직 없습니다', text: '정부 자료를 한 번 받으면 이 화면이 켜집니다.', next: '하루 실행을 한 번 해 주세요.', command: 'node src/cli.js run --no-send' })}</div>`,
    };
  }
  const { meta } = finder;
  const sidos = Object.keys(meta.regions).map((name) => [name, name]);
  return {
    title: '지원금 찾기',
    description: '내 조건에 맞는 정부 지원금 찾기',
    body: html`<div class="lead">${lead}
<p>${shortDate(meta.asOf)}에 받은 ${number(meta.total)}건에서 찾습니다. 넣은 조건은 이 브라우저에만 저장되고 어디로도 보내지 않습니다.</p></div>
<noscript><div class="notices">${notice({ tone: 'warn', title: '이 화면은 자바스크립트를 켜야 쓸 수 있습니다', text: '조건을 서버로 보내지 않고 브라우저가 직접 찾기 때문입니다.' })}</div></noscript>
<div class="finder" data-finder="${view.demo ? 'demo' : view.mode}" hidden>
<form aria-label="찾을 조건" autocomplete="off">
${mine && html`<p class="small" data-at="source" hidden>조건 파일에 적은 값으로 채웠습니다. 여기서 바꿔도 조건 파일은 그대로입니다.</p>`}
<div class="pair">${select('f-sido', 'sido', '사는 시·도', [['', '고르기'], ...sidos])}${select('f-sgg', 'sgg', '시·군·구', [['', '시·도를 먼저 고르세요']])}</div>
<div class="field"><label for="f-age">만 나이</label><input id="f-age" name="age" type="number" min="0" max="120" inputmode="numeric" aria-describedby="f-age-bad"><p class="bad" id="f-age-bad" role="alert" data-at="age-bad" hidden>태어난 해가 아니라 만 나이를 넣어 주세요. 예: 71</p></div>
<div class="pair">${select('f-marry', 'marry', '혼인', [[MARRY.any, '상관없음'], [MARRY.single, '미혼'], [MARRY.married, '기혼']])}${select('f-kids', 'kids', '자녀', [[KIDS.any, '상관없음'], [KIDS.none, '없음'], [KIDS.yes, '있음, 임신 중']])}</div>
<div class="field" data-at="kid-ages" hidden><label for="f-kidages">자녀의 만 나이</label><input id="f-kidages" name="kidAges" type="text" inputmode="text" aria-describedby="f-kidages-hint"><p class="hint" id="f-kidages-hint">여럿이면 쉼표로 나눕니다. 예: 2, 6. 첫돌 전이나 임신 중이면 0</p></div>
<fieldset><legend>하는 일</legend>${checks('person', JOBS)}</fieldset>
<fieldset><legend>사는 집</legend>${checks('home', ['무주택'], () => '세 들어 살거나 집이 없음')}</fieldset>
<details><summary>소득, 가구 상황, 지원 종류 더 넣기</summary><div class="more-fields">
<div class="pair">${select('f-size', 'size', '가구원 수', [['', '모름'], ...[1, 2, 3, 4, 5, 6, 7].map((size) => [size, `${size}명`])])}<div class="field"><label for="f-income">가구 월 소득(만 원)</label><input id="f-income" name="income" type="number" min="0" max="100000" inputmode="numeric" aria-describedby="f-income-hint"></div></div>
<p class="hint" id="f-income-hint" data-at="income"></p>
${select('f-gender', 'gender', '성별', [['', '상관없음'], ['여성', '여성'], ['남성', '남성']])}
<fieldset><legend>가구 상황</legend>${checks('home', HOME_TRAITS.map(({ name }) => name).filter((name) => name !== '무주택'))}</fieldset>
<fieldset><legend>그 밖의 특성</legend>${checks('person', OTHERS)}</fieldset>
<fieldset><legend>지원 종류</legend>${checks('kinds', meta.kinds, (kind) => PLAIN[kind.replace(/\s/g, '')] ?? kind)}</fieldset>
</div></details>
<div class="form-end"><a class="button to-results" href="#results">결과 보기</a>${mine && html`<button type="button" data-at="mine">조건 파일의 값으로</button>`}<button type="button" class="plain" data-at="clear">모두 지우기</button></div>
</form>
<div class="results" id="results">
<h2 class="found" role="status" data-at="count">자료를 읽는 중입니다</h2>
<p class="notice" data-at="ask" hidden></p>
<div data-at="failed" hidden><p>자료 파일을 읽지 못했습니다. 페이지가 든 폴더를 통째로 옮겼는지, data 폴더가 함께 있는지 확인해 주세요.</p><p class="more"><button type="button" data-at="retry">다시 읽기</button></p></div>
<div class="filters" data-at="tools"><div class="choices" role="group" aria-label="분야" data-at="fields"></div>
<div class="line"><div class="field"><label for="f-search">결과에서 찾기</label><input id="f-search" type="search" placeholder="이름, 기관, 내용" data-at="search"></div>
<div class="field"><label for="f-order">보는 순서</label><select id="f-order" data-at="order"><option value="fit">조건에 잘 맞는 것 먼저</option><option value="views">많이 본 것 먼저</option></select></div></div></div>
<p data-at="none" hidden>나이나 소득을 지우거나, 지원 종류와 분야를 풀어 보세요. 시·군·구를 "시·도 전체"로 바꾸면 더 넓게 찾습니다.</p>
<div data-at="missed" hidden></div>
<div data-at="groups"></div>
<p class="muted" data-at="trait" hidden></p>
<p class="muted small">기관이 넣은 조건표로 거른 것이라 실제 자격과 다를 수 있습니다. 혼인과 자녀는 이름에 든 낱말로 거르고, 재산과 거주 기간은 거르지 못합니다. 신청하기 전에 원문을 확인해 주세요.</p>
</div></div>`,
    scripts: ['data/finder-meta.js', ...(mine ? ['data/me.js'] : []), 'assets/finder-rules.js', 'assets/finder.js'],
  };
}
