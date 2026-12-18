// 화면 조각을 만드는 도구와 서버에 묻는 길.
// 글은 모두 글자로만 넣는다. 지원금 이름에 HTML이 섞여 있어도 글자로 보인다.

const isProps = (value) => value !== null && typeof value === 'object' && !(value instanceof Node) && !Array.isArray(value);
// 속성이 아니라 값으로 넣어야 하는 것.
const DIRECT = new Set(['value', 'checked', 'hidden', 'open']);

// h('button.primary', { onclick }, '저장'). 속성은 없어도 된다. 값이 false나 null인 속성과 조각은 빠진다.
export function h(name, ...rest) {
  const props = isProps(rest[0]) ? rest.shift() : {};
  const [tag, ...classes] = name.split('.');
  const element = document.createElement(tag);
  if (classes.length) element.className = classes.join(' ');
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === 'function') element.addEventListener(key.slice(2), value);
    else if (DIRECT.has(key)) element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...rest.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== ''));
  return element;
}

// ---- 서버에 묻기

const TOKEN = 'brief-app-token';
let token = '';
try {
  token = sessionStorage.getItem(TOKEN) ?? '';
} catch { /* 저장소를 막아 둔 브라우저에서는 새로 고치면 다시 연결해야 한다 */ }

export class ApiError extends Error {
  constructor(message, { status = 0, fix = '', fields = [], ask = null } = {}) {
    super(message);
    Object.assign(this, { status, fix, fields, ask });
  }
}

async function call(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method, cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { 'X-Brief-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('프로그램이 꺼져 있습니다.', { fix: '프로그램 폴더의 start 안에 있는 2-setup을 두 번 눌러 다시 켜 주세요.' });
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(answer.error ?? '답을 받지 못했습니다.', { status: response.status, fix: answer.fix, fields: answer.fields, ask: answer.ask });
  return answer;
}
export const get = (path) => call('GET', path);
export const post = (path, body = {}) => call('POST', path, body);

// 주소 끝의 번호를 토큰으로 바꾼다. 토큰은 이 창에만 두고, 번호는 주소와 방문 기록에서 지운다.
export async function enter() {
  const code = /^#([\w-]{20,})$/.exec(location.hash)?.[1];
  if (!code) return;
  history.replaceState(null, '', '/#/');
  ({ token } = await post('enter', { code }));
  try {
    sessionStorage.setItem(TOKEN, token);
  } catch { /* 위와 같다 */ }
}

// ---- 함께 쓰는 조각

// 화면을 읽어 주는 프로그램에 바뀐 것을 알린다. 같은 글을 두 번 알려도 읽히게 한 번 비운다.
export function say(text) {
  const live = document.getElementById('live');
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 60);
}

export const command = (text) => h('code', text);

export const notice = ({ tone = 'info', title, text, next, children }) => h(`div.notice.${tone}`, title && h('p.notice-title', title), text && h('p', text), next && h('p.next', next), children);

export const failure = (error) => notice({ tone: 'bad', title: error.message, next: error.fix });

export const outLink = (href, label, className = '') => h(`a.out${className}`, { href, target: '_blank', rel: 'noopener noreferrer' }, label, h('span.sr', ' (새 창)'));

export function section({ id, title, note, action }, ...body) {
  return h('section.block', { id, 'aria-labelledby': `${id}-title` },
    h('div.block-head', h('h2', { id: `${id}-title`, tabindex: '-1' }, title), action),
    note && h('p.block-note', note), ...body);
}

// 누르는 동안 다시 누르지 못하게 하고, 실패하면 단추 옆의 자리(out)에 이유를 보인다.
export function button(label, { kind = '', busy = '잠시만요', out, act, ...props }) {
  const element = h(`button${kind && `.${kind}`}`, {
    type: 'button', ...props,
    async onclick() {
      if (element.getAttribute('aria-disabled') === 'true') return;
      // disabled로 바꾸면 초점이 사라져 글쇠로 쓰는 사람이 자리를 잃는다.
      element.setAttribute('aria-disabled', 'true');
      element.textContent = busy;
      out?.replaceChildren();
      try {
        await act(element);
      } catch (error) {
        out?.replaceChildren(failure(error));
        say(`${error.message} ${error.fix ?? ''}`);
      } finally {
        element.removeAttribute('aria-disabled');
        element.textContent = label;
      }
    },
  }, label);
  return element;
}

// 되돌리기 어려운 일은 그 자리에서 한 번 더 묻는다. 묻는 글로 초점을 옮긴다.
export function askFirst({ host, text, yes, no = '그만두기', kind = 'danger', act, back }) {
  const close = () => {
    host.replaceChildren();
    back?.focus();
  };
  const out = h('div');
  const box = h('div.ask', { role: 'group', tabindex: '-1' }, text, h('div.choices', button(yes, { kind, out, act: () => act(close) }), h('button', { type: 'button', onclick: close }, no)), out);
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  host.replaceChildren(box);
  box.focus();
}
