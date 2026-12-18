// 오늘 결과 화면: 만들기, 질문, 지원금 목록, 신청함과 숨긴 것, 빠진 것과 이유, 보낼 글 미리 보기.
import { button, get, h, notice, outLink, post, say, section } from './dom.js';

// 실제 자료는 해당 수십 건, 확인 필요 수백 건, 뺀 것 천 건에 가깝다. 처음에는 조금만 보이고 나머지는 접어 둔다.
const FIRST = 10;
const STEP = 30;

// 신청함을 누르면 화면을 다시 그린다. 찾던 글과 펼쳐 둔 것이 그대로 남게 여기에 적어 둔다. 새로 만들면 비운다.
const kept = { at: null, word: '', dated: false, open: new Set(), shown: new Map() };
const filtering = () => Boolean(kept.word) || kept.dated;
const count = (value) => value.toLocaleString('ko-KR');

// ---- 만들기

const STAGE_WORDS = { doing: '하는 중', done: '마침', failed: '받지 못함', skipped: '건너뜀' };

function progress(job) {
  const last = (start) => job.lines.findLast((line) => line.startsWith(start));
  const ended = job.ok
    ? notice({ title: '다 만들었습니다', text: '메신저로는 보내지 않았습니다.' })
    : notice({ tone: 'bad', title: '끝까지 만들지 못했습니다', text: last('[오류] ')?.slice(5), next: last('고치는 법:') ?? '아래 자세한 기록을 봐 주세요.' });
  return [
    job.running ? h('p', h('strong', `만드는 중입니다. ${job.seconds}초 지났습니다. `), '처음에는 몇 분 걸릴 수 있습니다. 다른 화면을 봐도 계속 만듭니다.') : ended,
    job.running && h('ul.stages', job.stages.length ? job.stages.map(({ label, state, detail }) => h('li', h('span.tag', { 'data-state': state }, STAGE_WORDS[state]), ` ${label}`, detail && h('span.hint', detail))) : h('li', '준비하는 중')),
    h('details', h('summary', '자세한 기록'), h('ol.log', job.lines.map((line) => h('li', line)))),
  ].filter(Boolean);
}

// 누르기 전에 얼마나 걸리고 무엇을 쓰는지 알린다.
const aiNote = ({ on, first }) => on && (first
  ? notice({ title: 'AI가 처음 판정할 때는 5분 넘게 걸릴 수 있습니다', text: 'Claude를 15번 안팎 부르고, 그만큼 구독의 사용량을 씁니다. 다음부터는 새로 올라온 공고만 물어 훨씬 짧습니다.', next: '중간에 멈춰도 그때까지 받은 답은 남습니다. 이번에는 쓰지 않으려면 "만드는 방법 바꾸기"에서 끌 수 있습니다.' })
  : h('p.hint', 'AI에게는 새로 올라온 공고만 묻습니다. 조건이나 모델을 바꿨으면 처음부터 다시 물어 5분 넘게 걸릴 수 있습니다.'));

function maker({ reload, made, ai }) {
  const out = h('div');
  const area = h('div.make-progress');
  const fresh = h('input', { type: 'checkbox' });
  const skipAi = h('input', { type: 'checkbox' });
  const note = h('div.ai-note', aiNote(ai));
  let told = '';

  async function watch({ onlyRunning = false } = {}) {
    const { job } = await get('make');
    if (!job || !area.isConnected || (onlyRunning && !job.running)) return;
    const open = area.querySelector('details')?.open ?? false;
    const inside = area.contains(document.activeElement);
    area.replaceChildren(...progress(job));
    area.querySelector('details').open = open;
    if (inside) area.querySelector('summary').focus({ preventScroll: true });
    start.hidden = job.running;
    note.hidden = job.running;
    // 하는 일이 바뀔 때만 읽어 준다. 숫자가 바뀔 때마다 읽으면 시끄럽다.
    const doing = job.stages.filter(({ state, detail }) => state === 'doing' && detail).map(({ detail }) => detail.replace(/:.*/, '')).join(', ');
    if (job.running && doing !== told) say(doing);
    told = doing;
    if (job.running) {
      setTimeout(() => watch().catch(() => {}), 1000);
      return;
    }
    say(job.ok ? '다 만들었습니다.' : '끝까지 만들지 못했습니다.');
    if (job.ok) await reload('made-title');
    else start.focus();
  }

  const start = button(made ? '다시 만들기' : '지금 만들기', {
    kind: 'primary', busy: '시작하는 중', out,
    async act() {
      await post('make', { fresh: fresh.checked, skipAi: skipAi.checked });
      say('만들기 시작했습니다.');
      await watch();
    },
  });
  // 만드는 중에 다른 화면을 보고 왔으면 이어서 보여 준다.
  setTimeout(() => watch({ onlyRunning: true }).catch(() => {}));

  return h('div.maker', note,
    h('div.make-row', start, h('p.hint', '자료를 모아 결과만 만듭니다. 메신저로는 아무것도 보내지 않습니다.')), out, area,
    h('details', h('summary', '만드는 방법 바꾸기'),
      h('div.choices', h('label.choice', fresh, '자료를 처음부터 새로 받기'), h('label.choice', skipAi, '이번에는 AI를 쓰지 않기')),
      h('p.hint', '세 시간 안에 받은 자료가 있으면 그것을 다시 씁니다. 처음부터 새로 받아도 AI의 지난 답은 다시 씁니다.')));
}

// ---- 질문

function questionBox({ key, text, options, input, example, affects }, { reload }) {
  const out = h('div');
  const send = async (value) => {
    await post('answers/add', { key, value });
    say('답을 조건에 더했습니다.');
    await reload('questions-title', { keep: true });
  };
  const choices = () => h('div.choices', { role: 'group', 'aria-label': text }, options.map((option) => button(option, { kind: option === '답하지 않음' ? 'plain' : '', out, act: () => send(option) })));
  const typing = () => {
    const field = h('input.narrow', { type: 'text', inputmode: input === 'year' ? 'numeric' : null, autocomplete: 'off', 'aria-label': text });
    const submit = button('답하기', { out, act: () => send(field.value) });
    return h('form.choices', { onsubmit: (event) => { event.preventDefault(); submit.click(); } }, field, submit, button('답하지 않음', { kind: 'plain', out, act: () => send('답하지 않음') }), h('span.hint', `예: ${example}`));
  };
  return h('li', h('p.ask-text', text), affects > 0 && h('p.hint', `답하면 지원금 ${affects}건의 판정이 달라질 수 있습니다.`), input === 'choice' ? choices() : typing(), out);
}

const questionSection = ({ questions }, context) => questions.length > 0 && section({
  id: 'questions', title: questions.length === 1 ? '한 가지만 답하면 더 정확해집니다' : '두 가지만 답하면 더 정확해집니다',
  note: '하루에 두 개까지만 묻습니다. 답은 내 조건에 더해지고, 다시 만들면 판정에 쓰입니다.',
}, h('ul.plain-list.questions', questions.map((question) => questionBox(question, context))));

// ---- 지원금 목록

// 길면 나눠 보인다. key가 있으면 더 펼친 만큼을 적어 두었다가 다시 그릴 때 그대로 펼친다.
function longList(items, render, { key = '', list = h('ul.rows') } = {}) {
  let shown = 0;
  const more = h('button', { type: 'button', onclick: () => add(STEP).focus() });
  function add(size) {
    const next = items.slice(shown, shown + size).map(render);
    list.append(...next);
    shown += next.length;
    if (key && !filtering()) kept.shown.set(key, shown);
    const left = items.length - shown;
    more.hidden = left <= 0;
    more.textContent = `${Math.min(STEP, left)}건 더 보기 (${count(left)}건 남음)`;
    next[0]?.setAttribute('tabindex', '-1');
    return next[0];
  }
  add(Math.max(FIRST, (!filtering() && kept.shown.get(key)) || 0));
  return h('div', list, h('p.more', more));
}

// 접는 칸. 안의 것은 펼칠 때 만든다. 찾는 중에 저절로 펼친 것은 적어 두지 않는다.
function fold(key, label, build, { open = false } = {}) {
  const holder = h('div.fold-body');
  const fill = () => { if (!holder.childElementCount) holder.append(...[build()].flat().filter(Boolean)); };
  const details = h('details.fold', {
    open: open || kept.open.has(key),
    ontoggle() {
      if (details.open) fill();
      if (filtering()) return;
      if (details.open) kept.open.add(key);
      else kept.open.delete(key);
    },
  }, h('summary', label), holder);
  if (details.open) fill();
  return details;
}

const rowId = (id) => `row-${id.replace(/[^\w-]/g, '-')}`;

function markButtons(item, { reload }) {
  const out = h('div');
  const mark = (label, status, kind, words) => button(label, {
    kind, out, 'aria-label': `${item.title}: ${label}`,
    async act(element) {
      // 줄이 사라진 뒤 초점을 다음 줄에 둔다. 여러 건을 잇달아 정리할 수 있다.
      const row = element.closest('li');
      const next = (row.nextElementSibling ?? row.previousElementSibling)?.id ?? `${item.verdict}-title`;
      await post('marks', { id: item.id, status });
      say(`${item.title}: ${words}`);
      await reload(next, { keep: true });
    },
  });
  return [h('p.actions', mark('신청했어요', 'applied', '', '신청한 것으로 옮겼습니다. 알림에서도 뺍니다.'), mark('숨기기', 'hidden', 'plain', '숨겼습니다. 알림에서도 뺍니다.')), out];
}

function whyLine({ verdict, reason }) {
  // 규칙이 적은 이유에는 "맞는 조건:"이 이미 붙어 있을 수 있다. 한 번만 보인다.
  const plain = String(reason ?? '').replace(/(^|\/ )(?:맞는 조건|확인할 것):\s*/g, '$1').trim();
  return plain && h(`p.why${verdict === 'match' ? '.ok' : ''}`, h('b', verdict === 'match' ? '맞는 조건' : '확인할 것'), ` ${plain}`);
}

const benefitRow = (context) => (item) => h('li.row', { id: rowId(item.id), tabindex: '-1' },
  h(`div.due${item.due.urgent ? '.urgent' : /\d|오늘|내일/.test(item.due.big) ? '' : '.calm'}`, h('b', item.due.big), h('span', item.due.small)),
  h('div', h('h3', item.title), item.pending && [' ', waitTag()], h('p.meta', [item.agency, item.place !== item.agency && item.place, item.kinds.join(', ')].filter(Boolean).map((text) => h('span', text))), whyLine(item), markButtons(item, context)),
  h('div', item.link && outLink(item.link, '원문 보기', '.button.go')));

const offNote = (title, text, href, label) => h('div.notices', notice({ title, text, children: h('p.actions', h('a.button', { href }, label)) }));

const TIER_WORDS = { money: '돈이 되는 지원', support: '생활에 도움이 되는 서비스와 대출', info: '견학과 안내' };

// 돈이 되는 지원을 먼저 펼쳐 보이고 나머지는 접어 둔다. 돈이 되는 것이 없으면 그다음 것을 펼친다.
function tierBlocks(verdict, items, context) {
  const groups = Object.entries(TIER_WORDS).map(([tier, name]) => ({ key: `${verdict}-${tier}`, name, items: items.filter((item) => item.tier === tier) })).filter((group) => group.items.length);
  return groups.map(({ key, name, items: own }, i) => {
    const label = `${name} ${count(own.length)}건`;
    const rows = () => longList(own, benefitRow(context), { key });
    return i === 0 ? h('div.tier', h('h3.tier-title', label), rows()) : fold(key, label, rows, { open: filtering() });
  });
}

const OUT_GROUPS = [
  { by: 'situation', name: '이런 일이 있다면 받을 수 있는 것', note: '겪은 일이 있어야 받는 지원입니다. 해당하는 일이 있으면 펼쳐 보세요.' },
  { by: 'guess', name: '프로그램이 짐작해서 뺀 것', note: '글에 나온 낱말로 짐작한 것이니 한번 훑어보세요.' },
  { by: 'ai', name: 'AI가 맞지 않는다고 본 것' },
  { by: 'rule', name: '나이, 지역, 신청 기간처럼 분명히 다른 것' },
  { by: 'user', name: '받고 싶지 않은 종류로 적어 둔 것' },
];
const TIER_ORDER = Object.keys(TIER_WORDS);
const byTier = (a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier);

const waitTag = () => h('span.tag', 'AI 판정 대기');
const outRow = ({ title, agency, reason, link, pending }) => h('li', h('div', link ? outLink(link, title) : title, agency && h('span.hint', ` ${agency}`), pending && [' ', waitTag()]), reason && h('p.reason', reason));
const outList = (items, key) => longList([...items].sort(byTier), outRow, { key, list: h('ul.plain-list') });

function situations(items) {
  const groups = Map.groupBy(items, ({ situation }) => situation ?? '그 밖의 일이 있다면');
  return [...groups].sort((a, b) => b[1].length - a[1].length).map(([name, own]) => fold(`out-${name}`, `${name} ${count(own.length)}건`, () => outList(own, `out-${name}`)));
}

function outBlocks(items, { ai }) {
  return OUT_GROUPS.map((group) => ({ ...group, items: items.filter(({ by }) => by === group.by) })).filter((group) => group.items.length).map(({ by, name, note, items: own }) => fold(`out-${by}`, `${name} ${count(own.length)}건`, () => [
    note && h('p.muted', note, by === 'guess' && !ai.on && ' AI를 켜면 Claude가 이것을 다시 읽어 봅니다.'),
    by === 'situation' ? h('div.inner', situations(own)) : outList(own, `out-${by}`),
  ]));
}

function outNote({ excluded, counts }) {
  const uncounted = [[counts?.otherRegion, '다른 지역의 것'], [counts?.notForPeople, '개인이 아니라 기업이나 단체가 받는 것']].filter(([number]) => number > 0).map(([number, name]) => `${name} ${count(number)}건`);
  return [excluded.length > 0 && '왜 뺐는지로 나눴습니다. 잘못 뺀 것이 있으면 내 조건을 고치고 다시 만들어 주세요. ', uncounted.length > 0 && `정부 자료 ${count(counts.total)}건 가운데 ${uncounted.join(', ')}은 여기에 적지 않았습니다.`];
}

// 해당, 확인 필요, 뺀 것을 한 번에 찾는다. 찾는 동안에는 이 안만 다시 그려 입력칸의 초점이 남는다.
function benefitLists(today, context) {
  const { match, check, excluded } = today;
  const areas = { match: h('div'), check: h('div'), out: h('div') };
  const found = h('p.muted', { role: 'status' });

  function draw() {
    const words = kept.word.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = ({ title, agency }) => words.every((word) => `${title} ${agency}`.toLowerCase().includes(word));
    const pick = (items) => items.filter((item) => hit(item) && (!kept.dated || item.dated));
    const [yes, maybe, out] = [pick(match), pick(check), excluded.filter(hit)];
    const none = () => h('p.muted', '여기에는 없습니다.');
    areas.match.replaceChildren(...(yes.length ? tierBlocks('match', yes, context) : match.length ? [none()] : []));
    areas.check.replaceChildren(...(maybe.length ? tierBlocks('check', maybe, context) : [none()]));
    areas.out.replaceChildren(...(out.length ? outBlocks(out, today) : excluded.length ? [none()] : []));
    found.textContent = filtering() ? `찾은 것: 조건이 맞는 것 ${count(yes.length)}건, 확인 필요 ${count(maybe.length)}건${words.length ? `, 뺀 것 ${count(out.length)}건` : ''}` : '';
  }

  // 글자를 칠 때마다 그리지 않고, 잠깐 멈추면 한 번 그린다.
  let timer = 0;
  const search = h('input', {
    type: 'search', id: 'find', autocomplete: 'off', value: kept.word,
    oninput() {
      clearTimeout(timer);
      timer = setTimeout(() => { kept.word = search.value.trim(); draw(); }, 150);
    },
  });
  const dated = h('input', { type: 'checkbox', checked: kept.dated, onchange: () => { kept.dated = dated.checked; draw(); } });
  draw();

  return [
    match.length + check.length + excluded.length > FIRST && h('div.filters.block', { role: 'search', 'aria-label': '지원금 찾기' },
      h('div.line', h('div.field', h('label', { for: 'find' }, '이름이나 기관으로 찾기'), search), h('label.choice', dated, '마감이 있는 것만 보기')), found),
    section({
      id: 'match', title: match.length ? `조건이 맞는 지원금 ${count(match.length)}건` : '조건이 모두 맞는 지원금은 아직 없습니다',
      note: match.length ? '적어 준 조건으로 보면 받을 수 있습니다. 신청하기 전에 원문을 꼭 확인해 주세요.' : '"확인 필요"에 받을 수 있는 것이 있을 수 있습니다.',
    }, areas.match),
    check.length > 0 && section({ id: 'check', title: `확인 필요한 지원금 ${count(check.length)}건`, note: '적지 않은 조건이 있어 정하지 못한 것입니다. "확인할 것"만 원문에서 보면 됩니다.' }, areas.check),
    markedSection(today, context),
    section({ id: 'excluded', title: excluded.length ? `조건이 달라 뺀 것 ${count(excluded.length)}건` : '조건이 달라 뺀 것은 없습니다', note: outNote(today) }, areas.out),
  ];
}

// 정부 자료를 받지 못한 진짜 이유. 키가 틀린 것은 기다려도 풀리지 않으므로 키를 넣는 곳으로 보낸다.
function troubleNote({ trouble, previous }) {
  const { kind, text, fix, detail } = trouble ?? { text: '', fix: '조금 뒤 다시 만들어 주세요.' };
  return h('div.notices', notice({
    tone: 'bad', title: kind === 'key' ? '키가 통하지 않아 정부 자료를 받지 못했습니다' : '이번에는 정부 자료를 받지 못했습니다', text, next: fix,
    children: [detail && h('p.hint', `받은 답: ${detail}`), kind === 'key' && h('p.actions', h('a.button.primary', { href: '#/setup/benefits' }, '키 다시 넣기')),
      h('p.hint', `맞는 지원금이 없다는 뜻이 아닙니다.${previous ? ` 아래는 ${previous.asOf}에 받은 목록입니다.` : ''}`)].filter(Boolean),
  }));
}

function benefitSections(today, context) {
  if (today.status === 'no-key') return offNote('지원금은 아직 꺼져 있습니다', '정부 자료를 받는 키를 넣으면 켜집니다.', '#/setup/benefits', '키 넣으러 가기');
  if (today.status === 'no-profile') return offNote('내 조건이 없어 지원금을 찾지 않았습니다', '나이와 사는 곳을 적으면 찾습니다.', '#/profile', '내 조건 적기');
  if (today.status === 'ok') return benefitLists(today, context);
  const old = today.previous;
  return [
    troubleNote(today),
    old && [['match', '조건이 맞는 지원금'], ['check', '확인 필요한 지원금']].map(([verdict, name]) => [verdict, name, old.items.filter((item) => item.verdict === verdict)]).filter(([, , items]) => items.length)
      .map(([verdict, name, items]) => section({ id: verdict, title: `${old.asOf}에 받은, ${name} ${count(items.length)}건` }, tierBlocks(verdict, items, context))),
    markedSection(today, context),
  ];
}

// 기다리는 것이 어느 목록에 있는지. 두 목록 모두 줄마다 "AI 판정 대기"가 붙어 있다.
function whereWaiting({ count: all, out }) {
  const where = [all - out > 0 && `${count(all - out)}건은 "확인 필요"에`, out > 0 && `${count(out)}건은 프로그램이 짐작으로 "뺀 것"에`].filter(Boolean);
  return where.length ? `${where.join(', ')} "AI 판정 대기"로 표시해 두었습니다.` : '';
}

// AI가 다 보지 못하고 멈췄을 때. 몇 건이 왜 남았는지와 이어서 하는 법을 알린다.
const unfinishedNote = ({ unfinished }) => unfinished && notice({
  tone: 'warn', title: unfinished.count ? `AI가 아직 판정하지 못한 지원금이 ${count(unfinished.count)}건 있습니다` : 'AI가 아직 다 판정하지 못했습니다',
  text: unfinished.reason || `AI의 답을 다 받기 전에 멈췄습니다. ${whereWaiting(unfinished)}`,
  next: `${unfinished.fix} "다시 만들기"를 누르면 받은 답은 그대로 두고 남은 것만 이어서 묻습니다.`.trim(),
});

function markedSection({ marked }, { reload }) {
  if (!marked.length) return null;
  const row = (item) => {
    const out = h('div');
    return h('li', h('div', h('span.tag', item.status === 'applied' ? '신청함' : '숨김'), ' ', item.link ? outLink(item.link, item.title) : item.title, item.due && h('span.hint', ` ${[item.due.big, item.due.small].filter(Boolean).join(', ')}`)),
      button('되돌리기', {
        kind: 'plain', out, 'aria-label': `${item.title}: 되돌리기`,
        async act() {
          await post('marks', { id: item.id, status: 'none' });
          say(`${item.title}: 목록으로 되돌렸습니다.`);
          await reload('marked-title', { keep: true });
        },
      }), out);
  };
  return section({ id: 'marked', title: `신청했거나 숨긴 것 ${marked.length}건`, note: '목록과 알림에서 뺀 것입니다. 되돌리면 다시 나옵니다.' }, longList(marked, row, { key: 'marked', list: h('ul.plain-list.marked') }));
}

// ---- 소식, 페이지, 보낼 글

// AI가 쓴 요약이 아니면 회사가 올린 제목을 그대로 보이므로 영어가 많다.
const newsSection = ({ digest, digestBy, ai }) => h('section.night.news-lines', { 'aria-labelledby': 'news-title' }, h('h2', { id: 'news-title' }, 'AI 소식 세 줄'),
  digest.length ? h('ol', digest.map((line) => h('li', line))) : h('p', '이번에는 AI 소식을 받지 못했습니다.'),
  digest.length > 0 && digestBy !== 'ai' && h('p.muted', ai.on ? '이번에는 AI의 요약을 받지 못해 원래 제목을 그대로 보여 줍니다. 해외 회사의 소식은 제목이 영어입니다.' : ['AI를 켜지 않아 원래 제목을 그대로 보여 줍니다. 해외 회사의 소식은 제목이 영어입니다. ', h('a', { href: '#/setup/ai' }, 'AI를 켜면 한국어 세 줄로 요약합니다')]));

function pageSection({ hasPage }) {
  if (!hasPage) return null;
  const out = h('div');
  return section({ id: 'page', title: '모델의 가격과 점수는 결과 페이지에 있습니다' },
    h('div', button('결과 페이지 열기', {
      out, busy: '여는 중',
      async act() {
        await post('page/open');
        say('브라우저에 결과 페이지를 열었습니다.');
      },
    }), out));
}

function previewSection() {
  const holder = h('div');
  const details = h('details', {
    async ontoggle() {
      if (!details.open || holder.childElementCount) return;
      holder.replaceChildren(h('p.muted', '글을 만드는 중입니다.'));
      try {
        const { channels } = await get('preview');
        holder.replaceChildren(...channels.flatMap(({ label, parts }) => [
          h('h3', `${label}: ${parts.length ? `${parts.length}통` : '오늘은 이미 보냈거나 보낼 것이 없습니다'}`),
          ...parts.map((text) => h('pre.message', { tabindex: '0', role: 'region', 'aria-label': `${label}에 보낼 글` }, text)),
        ]));
      } catch (error) {
        holder.replaceChildren(notice({ tone: 'bad', title: error.message, next: error.fix }));
      }
    },
  }, h('summary', '보낼 글 미리 보기'), holder);
  return section({ id: 'preview', title: '아침에는 이런 글이 갑니다', note: '지금 보낸다면 나갈 글입니다. 보기만 하고 보내지 않습니다.' }, details);
}

function issueSection({ status, issues }) {
  // 조건이 없는 것과 AI 판정이 남은 것은 위에서 이미 말했다.
  const rest = issues.filter(({ name }) => !(status === 'no-profile' && name === '내 조건') && name !== '지원금 AI 판정');
  return rest.length > 0 && section({ id: 'issues', title: `막힌 곳이 ${rest.length}곳 있습니다`, note: '나머지는 정상으로 만들었습니다.' },
    h('ul.plain-list', rest.map(({ name, reason, fix }) => h('li', h('strong', name), h('p', reason), fix && h('p.hint', `고치는 법: ${fix}`)))));
}

function headline({ made, status, match, check }) {
  if (!made) return '아직 만든 결과가 없습니다';
  if (status !== 'ok') return 'AI 소식을 모았습니다';
  if (match.length) return `받을 수 있는 지원금 ${match.length}건을 찾았습니다`;
  return check.length ? `확인해 볼 지원금 ${check.length}건을 찾았습니다` : '지금 조건에 맞는 지원금은 없습니다';
}

function whenMade({ made, isToday, label, at }) {
  if (!made) return '아래 단추를 누르면 AI 소식과 지원금을 모읍니다. 키가 없어도 AI 소식은 나옵니다.';
  const clock = new Date(at).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });
  return `${isToday ? '오늘' : label} ${clock}에 만든 결과입니다.${isToday ? '' : ' 오늘 것은 아직 만들지 않았습니다.'}`;
}

export async function todayView({ reload }) {
  const today = await get('today');
  const context = { reload };
  if (kept.at !== today.at) {
    Object.assign(kept, { at: today.at, word: '', dated: false });
    kept.open.clear();
    kept.shown.clear();
  }
  return h('div',
    h('div.lead', h('h1', { id: 'made-title', tabindex: '-1' }, headline(today)), h('p', whenMade(today))),
    (today.outdated || today.unfinished) && h('div.notices', today.outdated && notice({ tone: 'warn', title: '이 결과를 만든 뒤에 조건이나 설정을 바꿨습니다', text: '다시 만들면 바뀐 것으로 찾습니다.' }), unfinishedNote(today)),
    maker({ reload, made: today.made, ai: today.ai }),
    today.made && [
      questionSection(today, context), benefitSections(today, context),
      newsSection(today), pageSection(today), previewSection(), issueSection(today),
    ]);
}
