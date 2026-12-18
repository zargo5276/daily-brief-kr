// 내 조건 화면. 칸의 목록은 서버가 준다(src/core/profile.js의 PROFILE_FIELDS).
import { askFirst, button, get, h, notice, post, say, section } from './dom.js';

const idOf = (path) => `f-${path.replace('.', '-')}`;
const splitWords = (text) => text.split(/[,，\n]/).map((word) => word.trim()).filter(Boolean);
const NUMBERS = new Set(['year', 'month', 'size', 'income']);
// "320만 원", "1,200", "1998년"처럼 적어도 숫자만 읽는다.
const bareNumber = (text) => text.replace(/[,\s]|년|월|명|만|원/g, '');

// ---- 칸의 종류마다 하나. {element, first(초점을 둘 곳), read(저장할 값), group}

function boxes(field) {
  const list = field.options.map((option) => h('input', { type: 'checkbox', value: option.value, checked: field.value.includes(option.value) }));
  // 비워 둔 것은 모름이고, 이것을 고르면 모두 아니라는 뜻이다. 둘을 함께 고를 수는 없다.
  const none = h('input', { type: 'checkbox', checked: field.none, onchange: () => { if (none.checked) for (const box of list) box.checked = false; } });
  for (const box of list) box.addEventListener('change', () => { if (box.checked) none.checked = false; });
  return {
    group: true, first: list[0], read: () => list.filter((box) => box.checked).map((box) => box.value), isNone: () => none.checked,
    element: h('div.choices', field.options.map((option, i) => h('label.choice', list[i], option.label)), h('label.choice', none, '해당하는 것이 없음')),
  };
}

function radios(field) {
  const list = field.options.map((option) => h('input', { type: 'radio', name: field.path, value: String(option.value), checked: String(option.value) === String(field.value ?? '') }));
  return {
    group: true, first: list[0], read: () => list.find((radio) => radio.checked)?.value ?? '',
    element: h('div.choices', field.options.map((option, i) => h('label.choice', list[i], option.label))),
  };
}

function picker(field, common) {
  const select = h('select', common, h('option', { value: '' }, '고르지 않음'), field.options.map((option) => h('option', { value: option.value }, option.label)));
  select.value = field.value ?? '';
  return { element: select, first: select, read: () => select.value };
}

// 시·군·구. 고른 시·도의 이름만 보여 주고, 목록에 없으면 직접 적게 한다.
const TYPE_IT = '직접 적기';
function district(field, common) {
  const select = h('select', common);
  const input = h('input', { type: 'text', autocomplete: 'off', 'aria-label': `${field.label} 직접 적기`, placeholder: '이름을 그대로 적습니다' });
  const read = () => (select.value === TYPE_IT ? input.value.trim() : select.value);
  const show = () => { input.hidden = select.value !== TYPE_IT; };
  function fill(sido, value) {
    const names = field.districts[sido] ?? [];
    const first = !sido ? '시·도를 먼저 골라 주세요' : names.length ? '고르지 않음' : '시·군·구가 없는 곳입니다';
    select.replaceChildren(h('option', { value: '' }, first), ...names.map((name) => h('option', { value: name }, name)), ...(sido || value ? [h('option', { value: TYPE_IT }, '목록에 없음 (직접 적기)')] : []));
    const typing = value && !names.includes(value);
    select.value = typing ? TYPE_IT : value;
    if (typing) input.value = value;
    show();
  }
  select.addEventListener('change', () => {
    show();
    if (!input.hidden) input.focus();
  });
  return {
    first: select, read, element: h('div.words', select, input),
    // 시·도를 바꾸면 전에 고른 시·군·구는 비운다. 직접 적은 이름은 남긴다.
    follow(sido) {
      fill(sido.value, field.value ?? '');
      sido.addEventListener('change', () => fill(sido.value, select.value === TYPE_IT ? input.value.trim() : (field.districts[sido.value] ?? []).includes(select.value) ? select.value : ''));
    },
  };
}

function words(field, common) {
  const input = h('input', { ...common, type: 'text', autocomplete: 'off', value: field.value.join(', ') });
  const examples = (field.examples ?? []).map((word) => h('button', {
    type: 'button',
    onclick() {
      const now = splitWords(input.value);
      input.value = (now.includes(word) ? now.filter((item) => item !== word) : [...now, word]).join(', ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  }, word));
  const mark = () => examples.forEach((toggle) => toggle.setAttribute('aria-pressed', String(splitWords(input.value).includes(toggle.textContent))));
  input.addEventListener('input', mark);
  mark();
  return {
    first: input, read: () => splitWords(input.value),
    element: h('div.words', input, examples.length > 0 && h('div.choices', { role: 'group', 'aria-label': `${field.label}에 넣을 낱말의 예` }, examples)),
  };
}

function typed(field, common) {
  const number = NUMBERS.has(field.type);
  const input = field.long ? h('textarea', { ...common, rows: '3', value: field.value ?? '' })
    : h(`input${number ? '.narrow' : ''}`, { ...common, type: 'text', autocomplete: 'off', value: field.value ?? '', inputmode: number ? 'numeric' : null });
  return { element: input, first: input, read: () => (number ? bareNumber(input.value) : input.value.trim()) };
}

function control(field, common) {
  if (field.type === 'traits') return boxes(field);
  if (field.districts) return district(field, common);
  if (field.options) return field.options.length <= 4 ? radios(field) : picker(field, common);
  return field.type === 'list' ? words(field, common) : typed(field, common);
}

function fieldBox(field) {
  const id = idOf(field.path);
  const described = { 'aria-describedby': `${id}-hint ${id}-error` };
  const made = control(field, { id, name: field.path, ...described });
  const error = h('p.error', { id: `${id}-error`, hidden: true });
  const hint = h('p.hint', { id: `${id}-hint` }, [field.help, field.whenEmpty && `비우면 ${field.whenEmpty}`].filter(Boolean).join(' '));
  return {
    path: field.path, label: field.label, read: made.read, isNone: made.isNone ?? (() => false), first: made.first, follow: made.follow,
    focus: () => made.first.focus({ preventScroll: true }),
    // 아래에 붙어 있는 저장 막대에 가리지 않게, 칸과 그 오류를 막대의 바로 위로 옮긴다. 막대에 글이 들어간 뒤에 잰다.
    reveal: () => requestAnimationFrame(() => {
      const floor = document.querySelector('.save-bar').getBoundingClientRect().top - 24;
      const ceiling = document.querySelector('.top').getBoundingClientRect().bottom + 24;
      const top = made.first.getBoundingClientRect().top;
      scrollBy(0, Math.min(error.getBoundingClientRect().bottom - floor, top - ceiling));
    }),
    element: made.group ? h('fieldset.field', described, h('legend', field.label), hint, made.element, error) : h('div.field', h('label', { for: id }, field.label), hint, made.element, error),
    setError(message) {
      error.hidden = !message;
      error.textContent = message ?? '';
      if (message) made.first.setAttribute('aria-invalid', 'true');
      else made.first.removeAttribute('aria-invalid');
    },
  };
}

// ---- 화면

const incomeWhy = () => h('dl.about',
  h('div', h('dt', '왜 묻나요'), h('dd', '"기준 중위소득 100% 이하"처럼 소득으로 대상을 정한 지원금이 많습니다. 기준 중위소득은 나라가 해마다 정하는 값으로, 모든 가구를 소득 순서로 세웠을 때 한가운데쯤의 소득입니다.')),
  h('div', h('dt', '어디에 쓰나요'), h('dd', '이 컴퓨터에서 우리 집 소득이 그 기준의 몇 %인지 계산할 때만 씁니다.')),
  h('div', h('dt', '어디로 가지 않나요'), h('dd', '금액은 AI, 메신저, 공개 페이지, 다른 사이트 어디로도 보내지 않습니다. AI에 묻는 글과 판정 이유에는 "75% 초과 100% 이하" 같은 구간만 나올 수 있습니다.')));

const LEADS = {
  sample: { title: '지금은 견본이 들어 있습니다', text: '견본의 값은 지어낸 사람의 것이라 칸을 비워 두었습니다. 내 것으로 적고 저장해 주세요.' },
  broken: { tone: 'warn', title: '조건 파일을 읽지 못했습니다', text: '여기에서 새로 적어 저장하면 다시 쓸 수 있습니다. 읽지 못한 파일은 지우지 않고 이름을 바꿔 남겨 둡니다.' },
};

function answersSection(answers, reload) {
  const row = ({ key, value }) => {
    const out = h('div');
    return h('li', h('span', h('strong', key), ` ${value}`), button('지우기', {
      kind: 'plain', 'aria-label': `${key} 답 지우기`, out,
      async act() {
        await post('answers/remove', { key });
        say('지웠습니다.');
        await reload('answers-title');
      },
    }), out);
  };
  return section({ id: 'answers', title: '질문에 답한 것', note: '오늘 결과에서 묻는 질문에 답하면 여기에 더해집니다. 지우면 모르는 것으로 돌아가고, 나중에 다시 묻습니다.' }, h('ul.plain-list.answers', answers.map(row)));
}

export async function profileView({ setDirty, reload }) {
  const form = await get('profile');
  const fields = [];
  const nation = h('input', { type: 'checkbox', checked: form.nation });
  const nationBox = () => h('fieldset.field', h('legend', '전국 지원금'), h('p.hint', '중앙 부처가 온 나라를 대상으로 하는 지원금입니다. 끄면 지역 지원금만 봅니다.'), h('div.choices', h('label.choice', nation, '전국 지원금도 보기')));

  const groups = form.groups.map((group) => section({ id: `profile-${group.id}`, title: group.title },
    group.id === 'income' && incomeWhy(),
    h('div.fields', group.fields.map((field) => {
      const box = fieldBox(field);
      fields.push(box);
      return field.path === 'regions' ? [nationBox(), box.element] : box.element;
    }))));

  const at = (path) => fields.find((box) => box.path === path);
  at('finder.sgg').follow(at('finder.sido').first);

  const out = h('div.save-result');
  // agreed: 물어보고 나서 그래도 저장하겠다고 한 것. 하나씩 더해 가며 다시 보낸다.
  async function save(agreed = {}) {
    document.getElementById('saved-title')?.closest('.notice').remove(); // 앞에 저장한 것의 알림이 이번 것처럼 보이지 않게 한다.
    for (const box of fields) box.setError(null);
    try {
      await post('profile', {
        version: form.version, ...agreed, nation: nation.checked, none: fields.filter((box) => box.isNone()).map((box) => box.path), values: Object.fromEntries(fields.map((box) => [box.path, box.read()])),
      });
    } catch (error) {
      const wrong = new Map((error.fields ?? []).map(({ path, message }) => [path, message]));
      for (const box of fields) box.setError(wrong.get(box.path));
      const bad = fields.filter((box) => wrong.has(box.path));
      if (error.ask?.kind === 'changed') askChanged(error, agreed);
      else if (error.ask?.kind === 'doubt') askDoubt(error, agreed, bad);
      else {
        bad[0]?.focus();
        bad[0]?.reveal();
        if (bad.length) error.fix = `고칠 칸: ${bad.map(({ label }) => label).join(', ')}`;
        throw error;
      }
      return;
    }
    setDirty(false);
    say('저장했습니다.');
    await reload('saved-title');
  }
  function askDoubt(error, agreed, bad) {
    askFirst({
      host: out, back: bad[0]?.first, kind: '', yes: '그래도 저장', no: '고치기', act: () => save({ ...agreed, sure: true }),
      text: [h('p.notice-title', error.message), h('ul', error.fields.map(({ message }) => h('li', message)))],
    });
    bad[0]?.reveal();
  }
  function askChanged(error, agreed) {
    const { changes } = error.ask;
    askFirst({
      host: out, back: submit, kind: '', yes: '지금 적은 것으로 저장', no: '닫기', act: () => save({ ...agreed, overwrite: true }),
      text: [h('p.notice-title', error.message), h('p', changes.length ? '다른 창에서 저장했거나 파일을 고친 것입니다. 아직 저장하지 않았습니다. 다른 곳은 이렇습니다.' : '바뀐 내용은 지금 적은 것과 같습니다.'),
        changes.length > 0 && h('ul', changes.map(({ label, saved, mine }) => h('li', h('strong', label), ` 저장된 것: ${saved} / 지금 적은 것: ${mine}`))),
        h('p.actions', h('button', { type: 'button', onclick: () => { setDirty(false); say('저장된 조건을 불러왔습니다.'); reload('profile-title'); } }, '저장된 것 불러오기'), h('span.hint', '지금 이 화면에 적은 것은 사라집니다.'))].filter(Boolean),
    });
  }
  const submit = button('저장하기', { kind: 'primary', busy: '저장하는 중', out, act: () => save() });
  // 값을 고치면 앞에서 물은 것은 맞지 않으므로 치운다.
  const edited = () => {
    setDirty(true);
    out.replaceChildren();
  };

  return h('div',
    h('div.lead', h('h1', { id: 'profile-title', tabindex: '-1' }, '나이와 사는 곳만 적어도 맞는 지원금을 가릴 수 있습니다'),
      h('p', '모르는 것은 비워도 됩니다. 비운 조건이 필요한 지원금은 빼지 않고 "확인 필요"로 보여 줍니다. 여기 적은 것은 이 컴퓨터의 profile.json 파일에 저장되고, 이름과 연락처는 묻지 않습니다.')),
    h('div.notices', LEADS[form.state] && notice(LEADS[form.state]),
      form.traitsUnknown && notice({ tone: 'warn', title: '개인 특성과 가구 특성이 비어 있습니다', text: '장애인, 농업인, 다자녀처럼 특별한 조건이 있는지 몰라, 그런 지원금이 "확인 필요"에 많이 남습니다.', next: '아래 "가족과 하는 일"에서 해당하는 것을 고르거나 "해당하는 것이 없음"을 골라 주세요.' }),
      form.state === 'ready' && form.problems.length > 0 && notice({ tone: 'warn', title: '살펴볼 곳이 있습니다', children: h('ul', form.problems.map((text) => h('li', text))) })),
    h('form', { novalidate: true, oninput: edited, onchange: edited, onsubmit: (event) => { event.preventDefault(); submit.click(); } },
      groups, h('div.save-bar', out, submit, h('p.hint', '저장한 뒤 "오늘 결과"에서 다시 만들면 바뀐 조건으로 찾습니다.'))),
    form.answers.length > 0 && answersSection(form.answers, reload));
}

// 저장한 뒤에는 다음에 할 일을 맨 위에 보인다.
export function savedNote(next) {
  const link = next && next.id !== 'profile' ? h('a.button', { href: `#/${next.view}` }, next.button) : h('a.button', { href: '#/today' }, '오늘 결과 보기');
  return h('div.notice.info', h('p.notice-title', { id: 'saved-title', tabindex: '-1' }, '내 조건을 저장했습니다'), next && h('p', `다음에 할 일: ${next.title}`), h('p.actions', link));
}
