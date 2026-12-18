// 화면을 바꾸고, 바뀐 뒤 초점을 알맞은 곳에 둔다.
import { askFirst, enter, failure, get, h, post, say } from './dom.js';
import { profileView, savedNote } from './profile.js';
import { clearResults, setupView } from './setup.js';
import { startView } from './start.js';
import { todayView } from './today.js';

const VIEWS = {
  '': { title: '시작', draw: startView },
  today: { title: '오늘 결과', draw: todayView },
  profile: { title: '내 조건', draw: profileView },
  setup: { title: '연결 설정', draw: setupView },
};
const host = document.getElementById('view');
let turn = 0;
let shown = null;
// 저장하지 않은 조건. 다른 화면을 보고 와도 적던 것이 남아 있게 화면째 보관한다.
let draft = null;

function readRoute() {
  const [name = '', target = ''] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: Object.hasOwn(VIEWS, name) ? name : '', target: /^[a-z]+$/.test(target) ? target : '' };
}

const lost = (error) => h('div.lead', h('h1', '이 창은 프로그램과 연결되어 있지 않습니다'), h('p', `${error.message} ${error.fix ?? ''}`));

// 초점을 옮기고, 화면 밖에 있으면 보이게 한다.
function focusOn(id, { keep = false } = {}) {
  const element = document.getElementById(id) ?? document.getElementById('main');
  if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
  element.focus({ preventScroll: true });
  if (!keep) element.scrollIntoView({ block: 'start' });
}

// focus: 다시 그린 뒤 초점을 둘 곳의 id. keep: 보던 자리를 그대로 둔다.
async function draw({ focus = '', keep = false } = {}) {
  turn += 1;
  const mine = turn;
  const { name, target } = readRoute();
  const top = scrollY;
  if (name !== shown) clearResults();
  let element;
  try {
    element = name === 'profile' && draft ? draft : await VIEWS[name].draw({
      target, reload: (id, options) => draw({ focus: id, ...options }), setDirty: (dirty) => { draft = dirty ? host.firstElementChild : null; },
    });
    if (focus === 'saved-title') element.querySelector('.notices').append(savedNote((await get('status')).next));
  } catch (error) {
    element = error.status === 401 ? lost(error) : h('div', h('div.lead', h('h1', '화면을 불러오지 못했습니다')), h('div.notices', failure(error)));
  }
  if (mine !== turn) return; // 그사이 다른 화면으로 갔다.
  showDaily();

  host.replaceChildren(element);
  document.title = `${VIEWS[name].title} - 데일리 브리핑`;
  for (const link of document.querySelectorAll('.top nav a')) {
    if (link.getAttribute('href') === `#/${name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const changed = shown !== null && name !== shown;
  shown = name;
  if (keep) scrollTo(0, top);
  if (focus) focusOn(focus, { keep });
  else if (target) focusOn(`setup-${target}-title`);
  else if (changed) {
    scrollTo(0, 0);
    focusOn('main', { keep: true });
  }
}

// 열려 있던 창의 주소 칸에 새 주소를 붙여 넣으면 화면을 새로 읽지 않고 끝부분만 바뀐다.
addEventListener('hashchange', () => enter().then(() => draw(), (error) => host.replaceChildren(lost(error))));
// 본문으로 바로 가기는 주소를 바꾸지 않고 초점만 옮긴다. 주소의 끝부분은 화면을 고르는 데 쓴다.
document.querySelector('.skip').addEventListener('click', (event) => {
  event.preventDefault();
  focusOn('main');
});
addEventListener('beforeunload', (event) => { if (draft) event.preventDefault(); });

// ---- 화면을 끈 뒤에도 매일 돌지 알린다. 예약했는지 모르면 안다고 하지 않는다.

const DAILY = {
  on: '이 컴퓨터에 매일 실행을 예약해 두어, 이 화면을 꺼도 아침마다 만듭니다.',
  off: '이 컴퓨터에는 매일 실행을 예약하지 않았습니다. 이 화면을 끄면 저절로 만들지 않습니다.',
  unknown: '매일 실행을 예약해 두었다면 이 화면을 꺼도 그대로 됩니다.',
};
const daily = document.getElementById('daily');
const showDaily = () => get('schedule').then(({ schedule }) => { daily.textContent = DAILY[schedule] ?? DAILY.unknown; }, () => {});

// ---- 프로그램 끝내기

const quit = document.getElementById('quit');
const asking = h('div');
quit.parentElement.after(asking);
quit.addEventListener('click', () => askFirst({
  host: asking, back: quit, kind: 'primary', yes: '끝내기',
  text: h('p', `프로그램을 끝낼까요? 만드는 중이면 거기서 멈춥니다.${draft ? ' 저장하지 않은 조건은 사라집니다.' : ''} 다시 켜려면 프로그램 폴더의 start 안에 있는 2-setup을 두 번 누릅니다.`),
  async act() {
    await post('quit');
    draft = null;
    document.querySelector('.top nav').replaceChildren();
    document.querySelector('.bottom').hidden = true;
    host.replaceChildren(h('div.lead', h('h1', { id: 'ended', tabindex: '-1' }, '프로그램을 끝냈습니다'), h('p', `이 창은 닫아도 됩니다. ${daily.textContent}`)));
    focusOn('ended');
    say('프로그램을 끝냈습니다.');
  },
}));

try {
  await enter();
  await draw();
} catch (error) {
  host.replaceChildren(lost(error));
}
