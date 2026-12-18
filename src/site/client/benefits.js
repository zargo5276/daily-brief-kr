// 지원금 목록: 이름과 기관으로 찾기, 30일 안에 마감하는 것과 새것만 보기, 분야, 더 보기.
// 목록은 모두 HTML에 들어 있다. 이 스크립트가 없어도 접힌 칸을 펼쳐 전부 읽을 수 있다.
// 주소의 # 뒤에 지원금이 적혀 있으면 접혀 있어도 펼쳐서 그 자리로 간다.
(() => {
  const FIRST = 10;
  const STEP = 30;
  const count = (value) => value.toLocaleString('ko-KR');
  const filters = document.querySelector('[data-filters]');
  const search = document.querySelector('#search');
  const dated = document.querySelector('#dated');
  const fresh = document.querySelector('#new');
  const status = document.querySelector('[data-shown]');
  const fieldButtons = [...(filters?.querySelectorAll('button[data-field]') ?? [])];
  const sortButtons = [...(filters?.querySelectorAll('button[data-sort]') ?? [])];
  const outFold = document.querySelector('[data-out-fold]');
  let field = '';
  let order = '';

  const lists = [...document.querySelectorAll('[data-list]')].map((list) => {
    const more = document.createElement('p');
    more.className = 'more';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '더 보기';
    more.append(button);
    list.after(more);
    const rows = [...list.children];
    return { list, rows, base: rows, more, button, limit: FIRST, fits: rows, group: list.closest('[data-group]').dataset.group };
  });

  // 보는 순서. 추천 순은 처음 그려진 순서(돈이 되는 것부터, 그 안에서 마감 순)다. 마감을 모르는 것은 뒤로 간다.
  const keys = { due: (row) => (row.dataset.days === '' ? Infinity : Number(row.dataset.days)), new: (row) => -(Date.parse(row.dataset.reg) || 0) };
  function arrange() {
    for (const one of lists) {
      if (one.group === 'excluded') continue;
      one.rows = order ? [...one.base].sort((a, b) => keys[order](a) - keys[order](b)) : one.base;
      one.list.append(...one.rows);
    }
  }
  // 묶음(data-part) 안의 목록. 묶음 안에 묶음이 있을 수 있다(겪은 일마다 나눈 것).
  const parts = [...document.querySelectorAll('[data-part]')].map((part) => {
    const details = part.querySelector(':scope > details');
    return { part, details, label: (details?.querySelector('summary') ?? part).querySelector('[data-count]'), lists: lists.filter(({ list }) => part.contains(list)) };
  });
  const folds = parts.filter(({ details }) => details);

  // 찾을 글은 처음 찾을 때 한 번만 모은다.
  const names = new Map();
  const nameOf = (row) => {
    if (!names.has(row)) names.set(row, [...row.querySelectorAll('[data-name]')].map((one) => one.textContent).join(' ').replace(/\s+/g, ' ').toLowerCase());
    return names.get(row);
  };

  function draw(one) {
    const left = one.fits.length - one.limit;
    const shown = new Set(one.fits.slice(0, one.limit));
    for (const row of one.rows) row.hidden = !shown.has(row);
    one.list.dataset.ready = '';
    one.more.hidden = left <= 0;
    if (left > 0) one.button.textContent = `${Math.min(STEP, left)}건 더 보기 (${count(left)}건 남음)`;
  }

  // 찾는 동안에는 찾은 것이 든 칸을 펼치고, 다 지우면 찾기 전처럼 되돌린다.
  let before = null;
  function openFound(filtering) {
    if (filtering && !before) before = new Map([...folds.map(({ details }) => [details, details.open]), ...(outFold ? [[outFold, outFold.open]] : [])]);
    if (filtering) for (const { details, lists: own } of folds) details.open = own[0].group !== 'excluded' ? true : before.get(details);
    else if (before) {
      for (const [details, open] of before) details.open = open;
      before = null;
    }
  }

  function show() {
    const words = (search?.value ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const narrowed = Boolean(field || dated?.checked || fresh?.checked);
    const named = (row) => words.every((word) => nameOf(row).includes(word));
    for (const one of lists) {
      // 뺀 것에는 마감과 분야가 없어 이름으로만 찾는다.
      one.fits = one.group === 'excluded' ? one.rows.filter(named)
        : one.rows.filter((row) => (!field || row.dataset.field === field) && (!dated?.checked || (row.dataset.days !== '' && Number(row.dataset.days) <= 30)) && (!fresh?.checked || row.dataset.new) && named(row));
      one.limit = FIRST;
      draw(one);
    }
    const total = (own) => own.reduce((sum, { fits }) => sum + fits.length, 0);
    for (const { part, label, lists: own } of parts) {
      const found = total(own);
      part.hidden = found === 0;
      if (label) label.textContent = count(found);
    }
    const found = {};
    for (const group of document.querySelectorAll('[data-group]')) {
      const { group: name } = group.dataset;
      found[name] = total(lists.filter((one) => one.group === name));
      const none = group.querySelector('[data-none]');
      if (none) none.hidden = found[name] > 0;
    }
    openFound(words.length > 0 || narrowed);
    // 이름으로 찾은 것이 뺀 것에만 있으면 접어 둔 칸을 연다.
    if (outFold && words.length && found.excluded > 0) outFold.open = true;
    if (!status) return;
    const labels = { match: '조건이 맞는 것', check: '확인 필요', near: '마감이 가까운 것', popular: '많이 찾아본 것', ...(words.length ? { excluded: '뺀 것' } : {}) };
    status.textContent = words.length || narrowed ? `찾은 것: ${Object.entries(labels).filter(([name]) => name in found).map(([name, label]) => `${label} ${count(found[name])}건`).join(', ')}` : '';
  }

  function pickField(name) {
    field = name;
    for (const button of fieldButtons) button.setAttribute('aria-pressed', String(button.dataset.field === name));
  }
  // 글쇠로 누른 사람이 그 줄에서 이어 읽게 한다.
  function moveTo(row, options) {
    row.setAttribute('tabindex', '-1');
    row.focus(options);
  }

  for (const one of lists) {
    draw(one);
    one.button.addEventListener('click', () => {
      const next = one.fits[one.limit];
      one.limit += STEP;
      draw(one);
      if (next) moveTo(next, { preventScroll: true });
    });
  }
  for (const button of fieldButtons) {
    button.addEventListener('click', () => {
      pickField(button.dataset.field);
      show();
    });
  }
  for (const button of sortButtons) {
    button.addEventListener('click', () => {
      order = button.dataset.sort;
      for (const one of sortButtons) one.setAttribute('aria-pressed', String(one === button));
      arrange();
      show();
    });
  }
  const sortBox = filters?.querySelector('[data-sort-buttons]');
  if (sortBox) sortBox.hidden = false;
  // 글자를 칠 때마다 다시 그리지 않고, 잠깐 멈추면 한 번 그린다.
  let timer = 0;
  search?.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(show, 150);
  });
  for (const box of [dated, fresh]) box?.addEventListener('change', show);

  function clear() {
    pickField('');
    if (search) search.value = '';
    for (const box of [dated, fresh]) if (box) box.checked = false;
  }

  function follow() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id === 'fresh' && fresh) {
      clear();
      fresh.checked = true;
      show();
      return;
    }
    // 첫 화면의 숫자 칸과 분야 단추에서 온 것: 마감이 있는 것만, 그 분야만.
    if (id === 'dated' && dated) {
      clear();
      dated.checked = true;
      show();
      filters?.scrollIntoView();
      return;
    }
    if (id.startsWith('field=')) {
      const name = id.slice(6);
      if (!fieldButtons.some((button) => button.dataset.field === name)) return;
      clear();
      pickField(name);
      show();
      filters?.scrollIntoView();
      return;
    }
    const row = id && document.getElementById(id);
    const one = row && lists.find(({ rows }) => rows.includes(row));
    if (!one) return;
    clear();
    show();
    one.limit = Math.max(FIRST, one.rows.indexOf(row) + 1);
    draw(one);
    for (let box = row.parentElement.closest('details'); box; box = box.parentElement.closest('details')) box.open = true;
    const details = row.querySelector('details');
    if (details) details.open = true;
    row.scrollIntoView();
    moveTo(row, { preventScroll: true });
  }
  // 새로 고침한 브라우저가 칸에 남긴 값이 있으면 그대로 거른다.
  if (search?.value || dated?.checked || fresh?.checked) show();
  follow();
  addEventListener('hashchange', follow);
})();
