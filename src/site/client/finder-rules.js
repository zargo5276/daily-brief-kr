// 지원금 찾기의 규칙: 넣은 조건에 맞는 지원금만 남기고 순서를 정한다. 화면을 만지지 않는다.
//
// file:로 연 페이지에서는 모듈(import)을 쓸 수 없어, 전역 이름 하나(BriefFinder)에 담아 내놓는다.
// 자료 한 줄의 모양은 src/benefits/finder.js에 있다.
(() => {
  const NATION = '전국';
  const JOBS = ['구직자·미취업', '근로자·직장인', '대학생·대학원생', '농업인', '어업인'];
  const emptyConditions = () => ({ sido: '', sgg: '', age: null, marry: 0, kids: 0, kidAges: [], gender: '', size: null, income: null, person: [], home: [], kinds: [] });

  const numberOrNull = (value, low, high) => {
    const number = value === '' || value === null || value === undefined ? NaN : Number(value);
    return Number.isFinite(number) && number >= low && number <= high ? number : null;
  };
  // "2, 6"처럼 적은 자녀의 나이. 나이가 아닌 것은 버린다.
  const agesOf = (value) => [...new Set((Array.isArray(value) ? value : String(value ?? '').split(/[^0-9]+/)).filter((one) => one !== '' && one !== null).map(Number))].filter((age) => Number.isInteger(age) && age >= 0 && age <= 24).slice(0, 10);
  const names = (list, known) => (Array.isArray(list) ? list.filter((name) => known.includes(name)) : []);

  // 저장해 둔 조건을 읽는다. 자료가 바뀌어 없어진 이름은 버린다.
  function readConditions(input, meta) {
    const from = { ...emptyConditions(), ...(input && typeof input === 'object' ? input : {}) };
    const sido = Object.hasOwn(meta.regions, from.sido) ? from.sido : '';
    return {
      sido, sgg: sido && meta.regions[sido].includes(from.sgg) ? from.sgg : '',
      age: numberOrNull(from.age, 0, 120), marry: [1, 2].includes(Number(from.marry)) ? Number(from.marry) : 0, kids: [1, 2].includes(Number(from.kids)) ? Number(from.kids) : 0,
      kidAges: Number(from.kids) === 2 ? agesOf(from.kidAges) : [],
      gender: ['남성', '여성'].includes(from.gender) ? from.gender : '', size: numberOrNull(from.size, 1, 20), income: numberOrNull(from.income, 0, 100000),
      person: names(from.person, meta.person), home: names(from.home, meta.home), kinds: names(from.kinds, meta.kinds),
    };
  }

  // 가구 소득이 기준 중위소득의 몇 %이고 어느 구간인지. 가구원 수와 소득이 모두 있어야 한다.
  function incomeOf({ size, income }, meta) {
    if (!size || income === null || income === undefined) return null;
    const years = Object.keys(meta.medianIncome).filter((key) => /^\d{4}$/.test(key)).sort();
    const thisYear = String(meta.asOf).slice(0, 4);
    const year = years.includes(thisYear) ? thisYear : years.at(-1);
    if (!year) return null;
    const row = meta.medianIncome[year];
    const median = size <= row.length ? row[size - 1] : row.at(-1) + (row.at(-1) - row.at(-2)) * (size - row.length);
    const percent = Math.round((income * 10000 * 100) / median);
    const band = [50, 75, 100, 200].findIndex((top) => percent <= top);
    return { percent, year: Number(year), old: year !== thisYear, band: band === -1 ? 4 : band };
  }

  const bitsOf = (list, all) => all.reduce((sum, name, at) => sum + (list.includes(name) ? 2 ** at : 0), 0);
  const namesOf = (bits, all) => all.filter((name, at) => Math.floor(bits / 2 ** at) % 2 === 1);
  // 자리가 32개를 넘어도 맞도록 비트 연산 대신 이름으로 견준다.
  const shared = (bits, mine, all) => namesOf(bits, all).filter((name) => mine.includes(name));

  // 혼인과 자녀는 조건표에 없어 이름의 낱말로 거른다.
  const COUPLE = /신혼|예비\s*부부|결혼|혼인/;
  const CHILD = /출산|임신|임산|산모|산후|신생아|영유아|영아|유아|아동|육아|보육|양육|어린이|자녀|난임/;
  const ELDER = /노인|어르신|경로|고령/;

  function wrongByTitle(row, me) {
    if (me.marry === 1 && COUPLE.test(row.n)) return true;
    if (me.marry === 2 && /미혼(?![모부])/.test(row.n)) return true;
    if (me.kids === 1 && (me.age === null || me.age >= 19) && CHILD.test(row.n)) return true;
    return me.age !== null && me.age < 60 && !row.r && ELDER.test(row.n);
  }

  // 조회수는 가운데 값이 1천 남짓이고 큰 제도는 수십만이다. 두 배가 될 때마다 같은 만큼 올려, 누구나 아는 제도가 작은 사업 수십 개에 묻히지 않게 한다.
  const popular = (views) => Math.min(32, Math.max(0, Math.log2((views || 1) / 1250) * 4));

  const ageText = ([low, high]) => (high === null ? `만 ${low}세 이상` : low === 0 ? `만 ${high}세 이하` : `만 ${low}~${high}세`);

  /**
   * 지원금 하나가 조건에 맞는지 본다.
   * 맞지 않으면 {out: 이유}. 이유는 region, age, gender, income, trait, kind, title 가운데 하나다.
   * 맞으면 {group: 'me'|'local'|'all', score, chips}.
   */
  function judge(row, me, meta, income = incomeOf(me, meta)) {
    if (me.sgg && row.g && row.g !== me.sgg) return { out: 'region' };
    // 아이에게 주는 지원은 아이의 나이로 본다. 자녀의 나이를 적지 않았으면 어느 아이의 것이든 남긴다.
    let forChild = false;
    if (row.r && me.age !== null) {
      const [low, high] = row.r;
      const fits = me.age >= low && (high === null || me.age <= high);
      forChild = !fits && me.kids === 2 && high !== null && high <= 24 && (!me.kidAges?.length || me.kidAges.some((age) => age >= low && age <= high));
      if (!fits && !forChild) return { out: 'age' };
    }
    if (me.gender && row.x !== 3 && row.x !== (me.gender === '남성' ? 1 : 2)) return { out: 'gender' };
    if (income && row.m && Math.floor(row.m / 2 ** income.band) % 2 === 0) return { out: 'income' };
    if (me.kinds.length && !row.k.some((at) => me.kinds.includes(meta.kinds[at]))) return { out: 'kind' };
    if (wrongByTitle(row, me)) return { out: 'title' };
    const home = me.size === 1 && !me.home.includes('1인 가구') ? [...me.home, '1인 가구'] : me.home;
    const person = row.p ? shared(row.p, me.person, meta.person) : [];
    const house = row.h ? shared(row.h, home, meta.home) : [];
    if ((row.p && !person.length) || (row.h && !house.length)) return { out: 'trait' };

    // "65세 이상"도 나이를 콕 집은 것이다. 끝이 없다고 누구나로 보면 기초연금이 뒤로 밀린다.
    const narrow = Boolean(row.r) && me.age !== null && ((row.r[1] ?? 100) - row.r[0] <= 30 || row.r[0] >= 60);
    const childFits = forChild && me.kidAges?.length > 0;
    const local = row.g ? 14 : row.part !== NATION ? 9 : 0;
    const chips = [...person, ...house];
    if (row.r && me.age !== null) chips.push(forChild ? `자녀 나이 ${ageText(row.r)}` : ageText(row.r));
    if (income && row.m) {
      const top = [4, 3, 2, 1, 0].find((at) => Math.floor(row.m / 2 ** at) % 2 === 1);
      chips.push(top === 4 ? '소득 기준 맞음' : `중위소득 ${[50, 75, 100, 200][top]}% 이하`);
    }
    return {
      group: person.length || house.length || narrow ? 'me' : local ? 'local' : 'all',
      score: (person.length ? 30 : 0) + (house.length ? 30 : 0) + (narrow ? 15 : 0) + (childFits ? 20 : 0) - (row.z ? 15 : 0) + local + (income && row.m ? 8 : 0) + popular(row.v),
      chips: chips.slice(0, 4),
    };
  }

  // 다른 것은 맞는데 "무주택"을 고르지 않아 빠졌는지 본다.
  const needsOnlyHouse = (row, me, meta) => !me.home.includes('무주택') && shared(row.h, ['무주택'], meta.home).length > 0 && !(judge(row, { ...me, home: [...me.home, '무주택'] }, meta).out);

  function whyOut(out, row, meta) {
    const traits = [...(row.p ? namesOf(row.p, meta.person) : []), ...(row.h ? namesOf(row.h, meta.home) : [])];
    if (out === 'trait') return `${traits.slice(0, 4).join(', ')}${traits.length > 4 ? ' 등' : ''}에 해당해야 합니다`;
    if (out === 'age') return `${ageText(row.r)}가 대상입니다`;
    return { gender: '성별이 정해져 있습니다', income: '소득 기준이 다릅니다', kind: '고른 지원 종류가 아닙니다', title: '혼인, 자녀, 나이 조건이 달라 보입니다' }[out] ?? '조건이 다릅니다';
  }

  // rows를 조건으로 거르고 묶음으로 나눈다. field와 words는 조건이 아니라 결과를 좁히는 것이다.
  function find(rows, me, meta, { field = '', words = '', order = 'fit' } = {}) {
    const income = incomeOf(me, meta);
    const search = words.toLowerCase().split(/\s+/).filter(Boolean);
    const fields = new Map();
    const groups = { me: [], local: [], all: [] };
    let needTrait = 0;
    let needHouse = 0;
    const missed = [];
    let total = 0;
    for (const row of rows) {
      const fit = judge(row, me, meta, income);
      if (fit.out) {
        if (fit.out === 'trait') {
          needTrait += 1;
          if (needsOnlyHouse(row, me, meta)) needHouse += 1;
        }
        // 이름으로 찾는 것이 조건 때문에 빠졌으면, 없다고 하지 않고 왜 빠졌는지 알린다.
        if (search.length && fit.out !== 'region' && search.every((word) => `${row.n} ${row.a}`.toLowerCase().includes(word))) missed.push({ row, why: whyOut(fit.out, row, meta) });
        continue;
      }
      const text = `${row.n} ${row.s} ${row.a} ${row.t}`.toLowerCase();
      if (!search.every((word) => text.includes(word))) continue;
      const name = meta.fields[row.f] || '그 밖';
      fields.set(name, (fields.get(name) ?? 0) + 1);
      if (field && name !== field) continue;
      total += 1;
      groups[fit.group].push({ row, ...fit });
    }
    const sort = order === 'views' ? (a, b) => b.row.v - a.row.v : (a, b) => b.score - a.score || b.row.v - a.row.v;
    for (const list of Object.values(groups)) list.sort(sort);
    missed.sort((a, b) => b.row.v - a.row.v);
    return { groups, total, needTrait, needHouse, missed, fields: [...fields].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')) };
  }

  const PLAIN_KINDS = { '현금(감면)': '감면·할인', 이용권: '바우처', '현금(융자)': '대출', 현물: '물품' };
  const plainKind = (kind) => PLAIN_KINDS[kind.replace(/\s/g, '')] ?? kind;

  function linkOf(row) {
    if (/^\d+$/.test(row.u)) return `https://plus.gov.kr/portal/benefitV2/benefitTotalSrvcList/benefitSrvcDtl?${new URLSearchParams({ svcSeq: row.u, bnefType: 'all', svcId: row.i })}`;
    return /^https?:\/\//.test(row.u) ? row.u : 'https://plus.gov.kr/';
  }

  globalThis.BriefFinder = { NATION, JOBS, emptyConditions, readConditions, incomeOf, judge, find, linkOf, plainKind, bitsOf };
})();
