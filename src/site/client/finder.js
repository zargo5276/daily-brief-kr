// 지원금 찾기 화면. 고른 조건으로 그 자리에서 거르고, 조건은 이 브라우저에만 저장한다.
// 어디로도 보내지 않는다. 내려받는 것은 고른 시·도의 자료 파일뿐이고, 그마저 같은 폴더에 있다.
(() => {
  const { NATION, emptyConditions, readConditions, incomeOf, find, linkOf, plainKind } = globalThis.BriefFinder;
  const data = globalThis.BRIEF_DATA ?? {};
  const box = document.querySelector('[data-finder]');
  const meta = data.finderMeta;
  if (!box || !meta) return;

  const STEP = 5;
  const MORE = 20;
  const KEY = `brief-finder-${box.dataset.finder}`;
  const form = box.querySelector('form');
  const at = (name) => box.querySelector(`[data-at="${name}"]`);
  const el = form.elements;
  const mine = data.finderMine ? readConditions(data.finderMine, meta) : null;
  const view = { field: '', words: '', order: 'fit', limits: {} };
  const loads = new Map();

  function node(name, options = {}, ...children) {
    const { className, text, ...rest } = options;
    const made = document.createElement(name);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    for (const [key, value] of Object.entries(rest)) made.setAttribute(key, value);
    made.append(...children.filter(Boolean));
    return made;
  }

  // ---- 저장
  function load() {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved) return { me: readConditions(JSON.parse(saved), meta), from: 'saved' };
    } catch { /* 깨졌거나 저장소를 막아 둔 브라우저면 처음부터 */ }
    return mine ? { me: mine, from: 'mine' } : { me: emptyConditions(), from: 'empty' };
  }
  function save(me) {
    try { localStorage.setItem(KEY, JSON.stringify(me)); } catch { /* 저장하지 못해도 이 화면에서는 쓴다 */ }
  }

  // ---- 입력칸
  function fillDistricts(sido, chosen = '') {
    const list = meta.regions[sido] ?? [];
    el.sgg.replaceChildren(new Option(sido ? '시·도 전체' : '시·도를 먼저 고르세요', ''), ...list.map((name) => new Option(name, name)));
    el.sgg.value = list.includes(chosen) ? chosen : '';
    el.sgg.disabled = list.length === 0;
  }
  function put(me) {
    el.sido.value = me.sido;
    fillDistricts(me.sido, me.sgg);
    for (const name of ['age', 'size', 'income']) el[name].value = me[name] ?? '';
    el.kidAges.value = me.kidAges.join(', ');
    for (const name of ['marry', 'kids', 'gender']) el[name].value = String(me[name]);
    for (const input of form.querySelectorAll('input[type="checkbox"]')) input.checked = me[input.name].includes(input.value);
    const more = form.querySelector('details');
    const jobs = globalThis.BriefFinder.JOBS;
    more.open = Boolean(me.size || me.income !== null || me.gender || me.home.some((name) => name !== '무주택') || me.kinds.length || me.person.some((name) => !jobs.includes(name)));
  }
  const checked = (name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
  const take = () => readConditions({
    sido: el.sido.value, sgg: el.sgg.value, age: el.age.value, marry: el.marry.value, kids: el.kids.value, kidAges: el.kidAges.value, gender: el.gender.value,
    size: el.size.value, income: el.income.value, person: checked('person'), home: checked('home'), kinds: checked('kinds'),
  }, meta);

  // ---- 자료 받기. file:에서는 fetch를 쓸 수 없어 스크립트로 싣는다.
  function need(part) {
    if (!meta.files[part]) return Promise.resolve([]);
    if (!loads.has(part)) {
      loads.set(part, new Promise((done, fail) => {
        const script = node('script', { src: meta.files[part] });
        script.addEventListener('load', () => done((data[`finder:${part}`] ?? []).map((row) => ({ ...row, part }))));
        script.addEventListener('error', () => { loads.delete(part); script.remove(); fail(new Error(part)); });
        document.head.append(script);
      }));
    }
    return loads.get(part);
  }

  // ---- 결과
  const GROUPS = {
    me: ['나를 콕 집은 지원', '내 특성이나 나이를 조건으로 정한 지원금입니다.'],
    local: ['사는 지역의 지원', '그 지역에 살면 신청할 수 있는 지원금입니다.'],
    all: ['그 밖의 전국 지원', '나이나 특성을 좁게 정하지 않은 전국 지원금입니다.'],
  };

  function rowOf({ row, chips }) {
    const kinds = [...new Set(row.k.map((one) => plainKind(meta.kinds[one])))].slice(0, 3).join(', ');
    const link = node('a', { className: 'button go', href: linkOf(row), target: '_blank', rel: 'noopener noreferrer', text: '정부24에서 보기' });
    link.append(node('span', { className: 'sr', text: ` ${row.n} (새 창)` }));
    const place = row.g ?? row.part;
    return node('li', { className: 'row' },
      node('div', { className: 'due calm' }, node('b', { text: place })),
      node('div', {},
        node('h3', { text: row.n }),
        node('p', { className: 'meta' }, node('span', { text: row.a }), node('span', { text: meta.fields[row.f] || '그 밖' }), kinds && node('span', { text: kinds })),
        row.s && node('p', { className: 'sum', text: row.s }),
        chips.length > 0 && node('p', { className: 'why ok' }, node('b', { text: '맞은 조건 ' }), chips.join(', ')),
        row.z && node('p', { className: 'why' }, node('b', { text: '지난 기한 ' }), `적힌 신청 기간이 지났습니다(${row.d}). 해마다 다시 받는 지원금일 수 있습니다.`),
        node('details', {}, node('summary', { text: '대상과 내용 펼치기' }), node('dl', {}, ...[['대상', row.t], ['내용', row.c], ['신청 기한', row.d]].filter(([, text]) => text).map(([name, text]) => node('div', {}, node('dt', { text: name }), node('dd', { text }))))),
      ),
      link,
    );
  }

  function groupOf(key, list) {
    const [title, about] = GROUPS[key];
    const limit = view.limits[key] ?? STEP;
    const rows = node('ul', { className: 'rows', 'aria-label': title }, ...list.slice(0, limit).map(rowOf));
    const buttons = node('p', { className: 'more' });
    const left = list.length - limit;
    const change = (next, focusAt) => {
      view.limits[key] = next;
      render();
      const made = document.querySelector(`[data-group="${key}"]`);
      const target = focusAt === null ? made : made?.querySelectorAll('.row')[focusAt];
      target?.setAttribute('tabindex', '-1');
      target?.focus({ preventScroll: focusAt !== null });
    };
    if (left > 0) {
      const more = node('button', { type: 'button', text: `${Math.min(MORE, left)}건 더 보기 (남은 것 ${left.toLocaleString('ko-KR')}건)` });
      more.addEventListener('click', () => change(limit + MORE, limit));
      buttons.append(more);
    }
    if (limit > STEP) {
      const fold = node('button', { type: 'button', text: '접기' });
      fold.addEventListener('click', () => change(STEP, null));
      buttons.append(fold);
    }
    return node('section', { className: 'group', 'data-group': key }, node('h2', { text: `${title} ${list.length.toLocaleString('ko-KR')}건` }), node('p', { className: 'block-note', text: about }), rows, buttons.childElementCount > 0 && buttons);
  }

  function fieldButtons(fields, total) {
    const all = fields.reduce((sum, [, count]) => sum + count, 0);
    if (view.field && !fields.some(([name]) => name === view.field)) fields = [...fields, [view.field, 0]];
    at('fields').replaceChildren(...[['', all], ...fields].map(([name, count]) => {
      const button = node('button', { type: 'button', 'aria-pressed': String(view.field === name), 'data-field': name }, name || '전체', ' ', node('span', { className: 'count', text: count.toLocaleString('ko-KR') }));
      return button;
    }));
    at('tools').hidden = all === 0 && !view.words && !view.field && total === 0;
  }

  // 이름으로 찾은 것이 조건 때문에 빠졌을 때
  function showMissed(missed) {
    at('missed').hidden = missed.length === 0;
    at('missed').replaceChildren(...(missed.length ? [
      node('h2', { text: `조건이 달라 빠진 것 ${missed.length.toLocaleString('ko-KR')}건` }),
      node('ul', { className: 'plain-list' }, ...missed.slice(0, 5).map(({ row, why }) => node('li', {}, node('a', { href: linkOf(row), target: '_blank', rel: 'noopener noreferrer', text: row.n }), node('p', { className: 'reason', text: `${why}.` })))),
      missed.length > 5 && node('p', { className: 'muted', text: `나머지 ${missed.length - 5}건은 찾는 말을 더 자세히 적으면 보입니다.` }),
    ].filter(Boolean) : []));
  }

  function hints(me) {
    at('kid-ages').hidden = me.kids !== 2;
    const badAge = el.age.value !== '' ? me.age === null : el.age.validity.badInput;
    at('age-bad').hidden = !badAge;
    el.age.setAttribute('aria-invalid', String(badAge));
    const income = incomeOf(me, meta);
    at('income').textContent = income ? `기준 중위소득의 ${income.percent}%입니다(${income.year}년 표${income.old ? ', 올해 표가 아직 없음' : ''}).` : me.income !== null || me.size ? '가구원 수와 소득을 모두 넣어야 소득 조건을 맞춰 봅니다.' : '';
    const asks = [!me.sido && '사는 시·도를 고르면 지역 지원금이 함께 나옵니다.', me.age === null && '나이를 넣으면 나이가 맞지 않는 것을 뺍니다.'].filter(Boolean);
    at('ask').textContent = asks.join(' ');
    at('ask').hidden = asks.length === 0;
  }

  let current = emptyConditions();
  let rows = [];
  function render() {
    const { groups, total, fields, needTrait, needHouse, missed } = find(rows, current, meta, view);
    at('count').textContent = total ? `${total.toLocaleString('ko-KR')}건을 찾았습니다` : '맞는 지원금이 없습니다';
    at('none').hidden = total > 0 || missed.length > 0;
    showMissed(missed);
    fieldButtons(fields, total);
    at('groups').replaceChildren(...Object.entries(groups).filter(([, list]) => list.length).map(([key, list]) => groupOf(key, list)));
    const house = needHouse ? `집이 없는 사람만 받는 ${needHouse.toLocaleString('ko-KR')}건도 빠져 있습니다. 세 들어 살면 "사는 집"을 골라 주세요. ` : '';
    at('trait').textContent = needTrait ? house + `장애인, 농업인, 한부모처럼 정해진 특성이 있어야 하는 ${needTrait.toLocaleString('ko-KR')}건은 뺐습니다. 해당하는 특성을 고르면 나타납니다.` : '';
    at('trait').hidden = !needTrait;
  }

  let turn = 0;
  async function update() {
    const me = take();
    current = me;
    hints(me);
    turn += 1;
    const mineTurn = turn;
    const wait = setTimeout(() => { at('count').textContent = '자료를 읽는 중입니다'; }, 250);
    try {
      const parts = await Promise.all([need(NATION), me.sido && need(me.sido)].filter(Boolean));
      if (mineTurn !== turn) return;
      rows = parts.flat();
      at('failed').hidden = true;
      render();
    } catch {
      if (mineTurn !== turn) return;
      at('count').textContent = '자료를 읽지 못했습니다';
      at('failed').hidden = false;
    } finally {
      clearTimeout(wait);
    }
  }

  function changed() {
    view.limits = {};
    save(take());
    if (at('source')) at('source').hidden = true;
    update();
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', (event) => {
    if (event.target === el.sido) fillDistricts(el.sido.value);
    changed();
  });
  at('clear').addEventListener('click', () => {
    put(emptyConditions());
    at('search').value = '';
    at('order').value = 'fit';
    Object.assign(view, { field: '', words: '', order: 'fit' });
    changed();
    document.getElementById('f-sido').focus();
  });
  at('mine')?.addEventListener('click', () => {
    put(mine);
    changed();
  });
  at('retry').addEventListener('click', update);
  at('fields').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    view.field = button.dataset.field;
    view.limits = {};
    render();
    [...at('fields').children].find((one) => one.dataset.field === view.field)?.focus();
  });
  at('search').addEventListener('input', () => {
    view.words = at('search').value;
    view.limits = {};
    render();
  });
  at('order').addEventListener('change', () => {
    view.order = at('order').value;
    render();
  });

  // 뒤로 가기로 돌아오면 브라우저가 칸의 글만 되살린다. 화면의 상태를 거기에 맞춘다.
  function followInputs() {
    view.words = at('search').value;
    view.order = at('order').value || 'fit';
  }
  window.addEventListener('pageshow', () => { followInputs(); render(); });

  const start = load();
  put(start.me);
  if (at('source')) at('source').hidden = start.from !== 'mine';
  box.hidden = false;
  followInputs();
  update();
})();
