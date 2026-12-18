// "지금 소식 받기". 로그인하고, 누르면 서버 함수에 부탁하고, 결과가 올 때까지 내 요청 한 줄을 읽는다.
//
// 바깥 스크립트를 싣지 않는다. Supabase에는 필요한 요청 다섯 가지만 직접 보낸다(로그인 시작, 토큰 받기, 로그아웃, 부탁하기, 읽기).
// 로그인은 PKCE라는 방식이다. 시작할 때 만든 임의의 글자를 이 탭에만 두고, 돌아온 코드와 함께 내야 토큰을 받는다.
// 그래서 남이 만든 코드나 토큰이 붙은 주소로 들어와도 그 사람으로 로그인되지 않는다.
// 토큰은 이 탭이 닫히면 지워지는 곳(sessionStorage)에 한 시간짜리 하나만 둔다. 오래 가는 갱신 토큰은 받아도 버린다.
(() => {
  const SLOW_MS = 3 * 60_000;
  const LOST_MS = 12 * 60_000;
  const POLL_MS = 3_000;
  const SHOW_OLD_MS = 24 * 60 * 60_000;

  // ---- 화면과 상관없는 것. 검사가 이것만 따로 부른다.

  // 로그인한 뒤 돌아올 곳은 늘 지금 이 페이지다. 주소의 물음표 뒤에 적힌 것은 쓰지 않는다.
  const backTo = ({ origin, pathname }) => origin + pathname.replace(/index\.html$/, '');

  const loginAddress = (base, back, challenge) => `${base}/auth/v1/authorize?${new URLSearchParams({ provider: 'github', redirect_to: back, code_challenge: challenge, code_challenge_method: 's256' })}`;

  // 돌아온 주소에서 읽을 것. 이유가 적힌 글은 누구나 주소에 지어 넣을 수 있어 화면에 옮기지 않는다.
  function readReturn({ search, hash }) {
    const query = new URLSearchParams(search);
    const after = new URLSearchParams(hash.replace(/^#/, ''));
    const code = query.get('code') ?? '';
    const error = query.has('error') || after.has('error');
    return {
      code: /^[\w-]{8,200}$/.test(code) ? code : '',
      error,
      dirty: error || query.has('code') || after.has('access_token'),
    };
  }

  const safeLink = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  };
  const text = (value) => (typeof value === 'string' ? value : '');

  // 서버 함수가 이미 거른 것을 한 번 더 본다. 모양이 다르면 null.
  function readResult(value) {
    if (value?.version !== 1 || !Array.isArray(value.digest) || value.digest.length !== 3 || !value.digest.every((line) => typeof line === 'string' && line) || Number.isNaN(Date.parse(value.at))) return null;
    const list = (items) => (Array.isArray(items) ? items.slice(0, 3) : []);
    return {
      at: value.at, digest: value.digest, byAi: value.by === 'ai',
      total: Number(value.counts?.total) || 0, day: Number(value.counts?.day) || 0, tokens: Number(value.used?.tokens) || 0,
      models: list(value.models).map((one) => ({ name: text(one?.name), company: text(one?.company), date: text(one?.date), output: typeof one?.output === 'number' ? one.output : null })),
      news: list(value.news).map((one) => ({ title: text(one?.title), original: text(one?.original), company: text(one?.company), date: text(one?.date), url: safeLink(one?.url) })),
    };
  }

  const span = (seconds) => {
    const whole = Math.max(0, Math.ceil(seconds));
    return whole < 60 ? `${whole}초` : `${Math.floor(whole / 60)}분 ${whole % 60}초`;
  };

  // 읽은 줄과 지난 시간으로 지금의 상태를 정한다.
  function stateOf({ status, result }, ageMs) {
    if (status === 'done') return readResult(result) ? 'done' : 'failed';
    if (status === 'failed') return 'failed';
    if (ageMs > LOST_MS) return 'lost';
    return ageMs > SLOW_MS ? 'slow' : status === 'working' ? 'working' : 'waiting';
  }

  const REFUSED = { login: 'expired', wait: 'cooling', person_day: 'person_day', everyone_day: 'everyone_day', not_allowed: 'not_allowed', github: 'setup', setup: 'setup' };
  const refusedAs = (reason) => (Object.hasOwn(REFUSED, reason ?? '') ? REFUSED[reason] : 'failed');

  const LOGIN = { label: 'GitHub로 로그인', action: 'login' };
  const AGAIN = { label: '다시 시도', action: 'ask' };
  const BUSY = { label: '만드는 중', action: null };
  // 상태마다 하는 말과 단추. 무엇이 일어났는지와 무엇을 하면 되는지를 함께 적는다.
  const VIEWS = {
    not_web: () => ({ say: '인터넷에 올린 페이지에서만 쓸 수 있습니다. 파일을 직접 연 화면에서는 로그인할 수 없습니다.' }),
    no_storage: () => ({ say: '이 브라우저가 저장 공간을 막아 로그인할 수 없습니다. 사이트 데이터 저장을 허용한 뒤 새로 고쳐 주세요.' }),
    signed_out: () => ({ say: '이 페이지를 만든 뒤에 나온 소식까지 새로 확인해 세 줄로 알려 드립니다. GitHub 계정과 페이지 주인의 허락이 필요합니다.', note: '로그인하면 GitHub 아이디와 메일 주소가 페이지 주인의 Supabase에 저장됩니다. 저장소를 읽거나 고치는 권한은 받지 않습니다.', button: LOGIN }),
    expired: () => ({ say: '로그인이 끝났습니다. 다시 로그인하면 만들던 소식도 이어서 볼 수 있습니다.', button: LOGIN }),
    not_finished: () => ({ say: '로그인을 마치지 못했습니다. 다시 눌러 주세요.', button: LOGIN }),
    entering: () => ({ say: '로그인을 확인하고 있습니다.', button: { label: '확인하는 중', action: null } }),
    ready: ({ login }) => ({ say: `${login} 계정으로 로그인했습니다. 누르면 모델 목록과 공식 소식을 새로 확인합니다. 몇 분 걸릴 수 있습니다.`, button: { label: '지금 소식 받기', action: 'ask' } }),
    sending: () => ({ say: '요청을 보내고 있습니다.', button: BUSY }),
    waiting: () => ({ say: '요청을 받았습니다. 소식을 만들 컴퓨터를 켜는 중입니다.', button: BUSY, clock: 'past' }),
    working: () => ({ say: '모델 목록과 공식 소식을 모아 정리하는 중입니다.', button: BUSY, clock: 'past' }),
    slow: () => ({ say: '평소보다 오래 걸리고 있습니다. 그대로 두면 이어서 기다립니다. 창을 닫아도 나중에 다시 로그인하면 결과를 볼 수 있습니다.', button: BUSY, clock: 'past' }),
    done: () => ({ say: '새 소식이 왔습니다.', button: { label: '다시 받기', action: 'ask' } }),
    cooling: () => ({ say: '한 번 누른 뒤에는 잠시 쉽니다. 시간이 지나면 단추가 다시 켜집니다.', button: { label: '지금 소식 받기', action: null }, clock: 'left' }),
    person_day: () => ({ say: '하루에 받을 수 있는 횟수를 다 썼습니다. 내일 다시 눌러 주세요.', button: AGAIN }),
    everyone_day: () => ({ say: '오늘은 모든 사람이 함께 쓰는 횟수가 다 찼습니다. 내일 다시 눌러 주세요. 위의 오늘 소식은 그대로 볼 수 있습니다.', button: AGAIN }),
    not_allowed: ({ login }) => ({ say: `${login} 계정은 아직 허락되지 않았습니다. 페이지 주인에게 이 GitHub 아이디를 알려 주고, 허락받은 뒤 다시 확인해 주세요.`, button: { label: '다시 확인', action: 'ask' } }),
    failed: () => ({ say: '이번에는 소식을 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.', button: AGAIN }),
    lost: () => ({ say: '기다려도 결과가 오지 않아 멈췄습니다. 다시 시도해 주세요. 계속되면 페이지 주인에게 알려 주세요.', button: AGAIN }),
    setup: () => ({ say: '만드는 일을 시작하지 못했습니다. 페이지 주인이 설정을 확인해야 합니다. 주인에게 알려 주세요.', button: AGAIN }),
    offline: () => ({ say: '서버에 닿지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.', button: AGAIN }),
  };
  const SIGNED_OUT = new Set(['not_web', 'no_storage', 'signed_out', 'expired', 'not_finished', 'entering']);
  const viewOf = (state, info = {}) => ({ button: null, clock: null, note: '', ...VIEWS[state](info), signedIn: !SIGNED_OUT.has(state) });

  globalThis.BriefLive = { backTo, loginAddress, readReturn, readResult, stateOf, refusedAs, viewOf, span, states: Object.keys(VIEWS) };

  // ---- 화면
  const box = globalThis.document?.querySelector('[data-live]');
  if (!box) return;
  const { url: base, key } = box.dataset;
  const at = (name) => box.querySelector(`[data-at="${name}"]`);
  const STORE = 'brief-live';
  const VERIFIER = 'brief-live-verifier';

  let state = 'signed_out';
  let session = null;
  let action = null;
  let mark = 0; // 지난 시간을 세는 시작, 또는 남은 시간이 끝나는 때
  let timer = 0;
  let round = 0; // 로그아웃하거나 새로 누르면 앞의 기다리기가 멈춘다

  function read(name) {
    try { return sessionStorage.getItem(name); } catch { return null; }
  }
  function write(name, value) {
    try {
      if (value === null) sessionStorage.removeItem(name);
      else sessionStorage.setItem(name, value);
      return true;
    } catch {
      return false;
    }
  }

  const call = (path, { method = 'GET', body, token } = {}) => fetch(base + path, {
    method, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { apikey: key, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

  function node(name, className, words, ...children) {
    const made = document.createElement(name);
    if (className) made.className = className;
    if (words) made.textContent = words;
    made.append(...children.filter(Boolean));
    return made;
  }

  function tick() {
    const { clock } = viewOf(state, { login: session?.login });
    const seconds = clock === 'left' ? (mark - Date.now()) / 1000 : (Date.now() - mark) / 1000;
    if (clock === 'left' && seconds <= 0) {
      show('ready');
      return;
    }
    at('clock').textContent = clock === 'left' ? `${span(seconds)} 뒤에 다시 받을 수 있습니다.` : clock ? `${span(Math.floor(seconds))} 지났습니다.` : '';
  }

  // 낭독기에는 상태가 바뀔 때만 한 번 알린다. 초가 바뀌는 글은 알리지 않는다.
  function show(next, { from, spoken } = {}) {
    const changed = next !== state || spoken;
    state = next;
    if (from !== undefined) mark = from;
    const view = viewOf(state, { login: session?.login });
    box.dataset.state = state;
    at('say').textContent = view.say;
    at('note').textContent = view.note;
    at('note').hidden = !view.note;
    action = view.button?.action ?? null;
    const button = at('go');
    button.hidden = !view.button;
    if (view.button) {
      button.textContent = view.button.label;
      // disabled로 막으면 단추를 누른 사람의 초점이 사라진다.
      button.setAttribute('aria-disabled', String(!action));
    }
    at('out').hidden = !view.signedIn;
    at('clock').hidden = !view.clock;
    clearInterval(timer);
    if (view.clock) {
      timer = setInterval(tick, 1000);
      tick();
    }
    if (changed && box.dataset.started) at('voice').textContent = spoken ?? view.say;
  }

  const shortDate = (date) => {
    const found = /^\d{4}-(\d{2})-(\d{2})$/.exec(date);
    return found ? `${Number(found[1])}월 ${Number(found[2])}일` : '';
  };
  const price = (output) => (output === null ? '' : output === 0 ? '무료' : `출력 $${output}`);
  const line = (...parts) => parts.filter(Boolean).join(', ');

  function showResult(result) {
    const when = new Date(result.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const models = result.models.map((one) => node('li', '', '', node('b', '', one.name), node('span', 'muted', line(one.company, shortDate(one.date), price(one.output)))));
    const news = result.news.map((one) => {
      const title = node(one.url ? 'a' : 'b', '', one.title);
      if (one.url) {
        Object.assign(title, { href: one.url, target: '_blank', rel: 'noopener noreferrer' });
        title.append(node('span', 'sr', ' (새 창)'));
      }
      return node('li', '', '', title, node('span', 'muted', line(one.company, shortDate(one.date), one.original === one.title ? '' : one.original)));
    });
    at('result').replaceChildren(
      node('h4', '', `${when}에 확인한 소식`),
      node('ol', '', '', ...result.digest.map((words) => node('li', '', words))),
      node('p', 'muted', `모델 ${result.total.toLocaleString('ko-KR')}개의 목록을 확인했습니다. 주요 회사의 새 모델은 24시간 안에 ${result.day.toLocaleString('ko-KR')}개입니다. ${result.byAi ? `AI가 정리했습니다(${result.tokens.toLocaleString('ko-KR')}토큰).` : 'AI 없이 규칙으로 정리했습니다.'}`),
      node('details', '', '', node('summary', '', '최근 모델과 소식 보기'), models.length ? node('ul', '', '', ...models) : null, news.length ? node('ul', '', '', ...news) : null),
    );
    at('result').hidden = false;
  }

  // ---- 로그인
  const base64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  async function login() {
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    if (!write(VERIFIER, verifier)) {
      show('no_storage');
      return;
    }
    location.assign(loginAddress(base, backTo(location), challenge));
  }

  function forget(next) {
    round += 1;
    session = null;
    write(STORE, null);
    at('result').hidden = true;
    at('result').replaceChildren();
    show(next);
  }

  async function logout() {
    const token = session?.token;
    forget('signed_out');
    at('go').focus();
    if (token) await call('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {}); // 닿지 못해도 이 탭에서는 이미 지웠다
  }

  async function enter(code, verifier) {
    show('entering');
    try {
      const response = await call('/auth/v1/token?grant_type=pkce', { method: 'POST', body: { auth_code: code, code_verifier: verifier } });
      const answer = response.ok ? await response.json() : null;
      if (typeof answer?.access_token !== 'string') {
        show('not_finished');
        return;
      }
      const name = answer.user?.user_metadata?.user_name;
      session = { token: answer.access_token, until: Date.now() + (Number(answer.expires_in) || 3600) * 1000, login: typeof name === 'string' && name ? name.slice(0, 100) : 'GitHub' };
      write(STORE, JSON.stringify(session));
      await resume();
    } catch {
      show('not_finished');
    }
  }

  // ---- 부탁하고 기다리기
  async function readRow(id) {
    const query = new URLSearchParams({ select: 'id,status,result,created_at', order: 'created_at.desc', limit: '1', ...(id ? { id: `eq.${id}` } : {}) });
    const response = await call(`/rest/v1/live_requests?${query}`, { token: session.token });
    if (response.status === 401) return 'expired';
    if (!response.ok) throw new Error('읽지 못함');
    return (await response.json())[0] ?? null;
  }

  async function follow(id, startedAt) {
    const mine = round += 1;
    while (mine === round) {
      let row;
      try {
        row = await readRow(id);
      } catch { /* 잠깐 끊긴 것일 수 있어 다음 차례에 다시 읽는다 */ }
      if (mine !== round) return;
      if (row === 'expired') {
        forget('expired');
        return;
      }
      const next = stateOf(row ?? { status: state === 'working' ? 'working' : 'waiting' }, Date.now() - startedAt);
      if (next === 'done') {
        const result = readResult(row.result);
        showResult(result);
        show('done', { spoken: `새 소식이 왔습니다. ${result.digest.join(' ')}` });
        return;
      }
      show(next, { from: startedAt });
      if (next === 'failed' || next === 'lost') return;
      await new Promise((done) => { setTimeout(done, POLL_MS); });
    }
  }

  async function ask() {
    if (session.until < Date.now()) {
      forget('expired');
      return;
    }
    show('sending');
    let response;
    let answer;
    try {
      response = await call('/functions/v1/live', { method: 'POST', token: session.token, body: { action: 'ask' } });
      answer = await response.json();
    } catch {
      show(response ? 'failed' : 'offline');
      return;
    }
    if (response.ok && typeof answer?.id === 'string') {
      await follow(answer.id, Date.now());
      return;
    }
    const next = refusedAs(response.status === 401 ? 'login' : answer?.reason);
    if (next === 'expired') forget('expired');
    else show(next, next === 'cooling' ? { from: Date.now() + (Number(answer.seconds) || 60) * 1000 } : {});
  }

  // 다시 열었을 때: 만들던 것이 있으면 이어서 기다리고, 하루 안에 받은 것이 있으면 다시 보인다.
  async function resume() {
    let row = null;
    try {
      row = await readRow();
    } catch { /* 지난 것을 못 읽어도 새로 받을 수는 있다 */ }
    if (row === 'expired') {
      forget('expired');
      return;
    }
    const created = Date.parse(row?.created_at ?? '');
    const age = Math.max(0, Date.now() - created);
    const was = row && age < SHOW_OLD_MS ? stateOf(row, age) : '';
    if (was === 'done') showResult(readResult(row.result));
    show('ready');
    if (['waiting', 'working', 'slow'].includes(was)) await follow(row.id, Date.now() - age);
  }

  // ---- 시작
  at('go').addEventListener('click', () => {
    if (action === 'login') login();
    else if (action === 'ask' && session) ask();
  });
  at('out').addEventListener('click', logout);
  box.hidden = false;

  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) {
    show('not_web');
    return;
  }
  const returned = readReturn(location);
  const verifier = read(VERIFIER);
  write(VERIFIER, null);
  // 코드는 한 번만 쓰고 주소와 방문 기록에 남기지 않는다.
  if (returned.dirty) history.replaceState(null, '', location.pathname);
  try { session = JSON.parse(read(STORE)); } catch { session = null; }
  if (typeof session?.token !== 'string' || !(session.until > Date.now())) session = null;
  box.dataset.started = 'yes';

  // 이 탭에서 시작한 로그인이 아니면(임의의 글자가 없으면) 코드가 있어도 쓰지 않는다.
  if (returned.code && verifier) {
    box.scrollIntoView({ block: 'center' });
    enter(returned.code, verifier);
  } else if (returned.error && verifier) show('not_finished');
  else if (session) resume();
  else show('signed_out');
})();
