// 연결 설정 화면: 키를 하나씩 넣고, 통하는지 확인하고, 지운다.
import { askFirst, button, command, get, h, notice, outLink, post, say, section } from './dom.js';

const STATES = { set: ['들어 있음', 'match'], bad: ['고침 필요', 'bad'], rejected: ['확인 실패', 'bad'], empty: ['비어 있음', ''] };
const stateTag = ({ state, outside, choices }) => {
  const [text, kind] = choices && !['bad', 'rejected'].includes(state) ? (state === 'set' ? ['켜짐', 'match'] : ['꺼짐', '']) : STATES[state];
  return h(`span.tag${kind && `.${kind}`}`, outside && state === 'set' ? `${text}(환경 변수)` : text);
};

// 저장하거나 확인한 뒤의 결과. 화면을 다시 그려도 그 칸 아래에 남긴다.
const results = new Map();
export const clearResults = () => results.clear();
const resultBox = ({ key, state }) => {
  const result = results.get(key);
  // 거절된 값은 칸의 맨 위에서 이미 말한다.
  return h('div.result', { id: `result-${key}` }, result && !(state === 'rejected' && !result.ok) && notice({
    tone: result.ok ? 'info' : result.result === 'unknown' ? 'warn' : 'bad', title: result.text, text: result.detail && `${result.result === 'unknown' ? '이유' : '받은 답'}: ${result.detail}`, next: result.fix,
    children: result.next && h('p', `다음에 할 일: ${result.next.title} `, h('a', { href: `#/${result.next.view}` }, result.next.button)),
  }));
};
const remember = (key, text) => {
  results.set(key, { ok: true, text });
  say(text);
};

async function check(key) {
  const result = await post('keys/check', { key });
  results.set(key, result);
  say(`${result.text} ${result.fix ?? ''}`);
}

async function afterSave(item, reload) {
  remember(item.key, '저장했습니다.');
  // 저장은 이미 끝났다. 확인하다 실패해도 저장이 안 된 것처럼 보이지 않게 한다.
  if (item.canCheck) await check(item.key).catch((error) => results.set(item.key, { ok: false, text: `저장은 했지만 확인하지 못했습니다. ${error.message}`, fix: error.fix }));
  const result = results.get(item.key);
  if (result.ok) result.next = (await get('status')).next;
  await reload(`state-${item.key}`);
}

async function remove(item, reload, words) {
  await post('keys/remove', { key: item.key });
  remember(item.key, words);
  await reload(`state-${item.key}`);
}

function choiceForm(item, { reload }) {
  const out = h('div');
  const radios = item.choices.map(({ value }) => h('input', { type: 'radio', name: `key-${item.key}`, value, checked: value === item.value }));
  return h('div.key-form',
    h('fieldset', h('legend.sr', item.short), h('div.choices', item.choices.map(({ label }, i) => h('label.choice', radios[i], label)))),
    h('p.actions', button('저장하기', {
      out, busy: '저장하는 중', 'aria-label': `${item.short} 저장하기`,
      async act() {
        const value = radios.find((radio) => radio.checked)?.value ?? '';
        if (!value) return remove(item, reload, '저장했습니다.');
        await post('keys/save', { key: item.key, value });
        return afterSave(item, reload);
      },
    }), item.canCheck && item.value && button('설치와 로그인 확인', {
      out, busy: '확인하는 중',
      async act() {
        await check(item.key);
        await reload(`state-${item.key}`);
      },
    })), out);
}

// 값을 넣는 칸. 비밀 값은 적는 동안에도 점으로 보인다.
function valueForm(item, { reload, onCancel, main = false }) {
  const id = `key-${item.key}`;
  const out = h('div');
  const input = h(`input${item.secret ? '.secret' : ''}`, {
    id, type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': `${id}-hint`, value: item.secret ? '' : item.value,
  });
  const save = button(item.canCheck ? '저장하고 연결 확인' : '저장하기', {
    kind: main ? 'primary' : '', busy: item.canCheck ? '확인하는 중' : '저장하는 중', out,
    async act() {
      try {
        await post('keys/save', { key: item.key, value: input.value });
      } catch (error) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        throw error;
      }
      input.value = '';
      await afterSave(item, reload);
    },
  });
  return h('form.key-form', { novalidate: true, onsubmit: (event) => { event.preventDefault(); save.click(); } },
    h('div.field', h('label', { for: id }, item.label), input,
      h('p.hint', { id: `${id}-hint` }, [item.sample && `모양: ${item.sample}. `, item.secret && '붙여 넣은 글자는 점으로 보이고, 저장한 뒤에는 다시 보여 주지 않습니다. ', `비우면: ${item.whenEmpty}`])),
    h('p.actions', save, onCancel && h('button.plain', { type: 'button', onclick: onCancel }, '그만두기')), out);
}

const guide = (item) => item.steps.length > 0 && h('div.guide',
  h('ol.steps', item.steps.map((step) => h('li', step))), item.url && h('p', outLink(item.url, item.site ?? '받는 곳 열기', '.button')), item.note && h('p.hint', item.note));

function filledBody(item, { reload, body }) {
  const out = h('div');
  const asking = h('div');
  const change = h('button', {
    type: 'button', 'aria-label': `${item.short} 다른 값 넣기`,
    onclick() {
      body.replaceChildren(...[guide(item), valueForm(item, { reload, main: true, onCancel: () => reload(`state-${item.key}`) })].filter(Boolean));
      body.querySelector('input').focus();
    },
  }, '다른 값 넣기');
  if (item.state === 'rejected') change.classList.add('primary');
  const erase = h('button.danger', {
    type: 'button', 'aria-label': `${item.short} 지우기`,
    onclick: () => askFirst({
      host: asking, back: erase, yes: '지우기', text: h('p', `${item.short}의 값을 지울까요? ${item.secret ? '다시 쓰려면 받은 곳에서 또 복사해야 합니다. ' : ''}지우면: ${item.whenEmpty}`),
      act: () => remove(item, reload, '지웠습니다.'),
    }),
  }, '지우기');
  const verify = item.canCheck && button('연결 확인', {
    out, busy: '확인하는 중', 'aria-label': `${item.short} 연결 확인`,
    async act() {
      await check(item.key);
      await reload(`state-${item.key}`);
    },
  });
  const detail = results.get(item.key)?.detail;
  return [item.problem && notice({ tone: 'bad', title: item.problem, next: item.howto }), item.refused && notice({ tone: 'bad', title: item.refused.text, text: detail && `받은 답: ${detail}`, next: item.refused.fix }), !item.secret && h('p', '지금 값: ', command(item.value)), h('p.actions', item.state === 'rejected' ? [change, verify] : [verify, change], erase), out, asking];
}

// plain이면 제목을 눈에는 보이지 않게 둔다. 바로 위의 접는 칸이 같은 이름을 이미 말한다.
function keyBlock(item, { reload, main, plain = false }) {
  const body = h('div.key-body');
  let parts;
  if (item.outside) parts = [h('p.muted', '컴퓨터의 환경 변수에 들어 있는 값을 쓰고 있어 여기에서는 바꿀 수 없습니다.')];
  else if (item.choices) parts = [item.state === 'empty' && guide(item), item.refused && notice({ tone: 'bad', title: item.refused.text, next: item.refused.fix }), choiceForm(item, { reload })];
  else if (item.state === 'empty') parts = [guide(item), valueForm(item, { reload, main })];
  else parts = filledBody(item, { reload, body });
  body.append(...parts.filter(Boolean));
  return h('div.key', h(`div.key-head${plain ? '.sr' : ''}`, { id: `state-${item.key}`, tabindex: '-1' }, h('h3', item.short), ['bad', 'rejected'].includes(item.state) || !item.fallback ? stateTag(item) : null), body, resultBox(item));
}

// 시험 메시지. 무엇이 어디로 가는지 먼저 보여 주고, 그 단추를 눌러야만 보낸다.
function testSender({ channel, label }, { text, key, reload }) {
  const host = h('div');
  const result = h('div');
  const start = h('button', {
    type: 'button', 'aria-label': `${label} 시험 메시지 보내기`,
    onclick() {
      result.replaceChildren();
      askFirst({
        host, back: start, yes: '이 글 한 통 보내기', kind: 'primary',
        text: [h('p', `연결해 둔 ${label}에 아래 글 한 통이 실제로 갑니다.`), h('blockquote', text)],
        async act(close) {
          const answer = await post('test', { channel });
          close();
          if (answer.change) {
            // 주소가 통하지 않는 것이므로, 그 칸에 이유와 "다른 값 넣기"를 보인다.
            results.set(key, answer);
            say(`${answer.text} ${answer.fix}`);
            await reload(`state-${key}`);
            return;
          }
          result.replaceChildren(notice({ tone: answer.ok ? 'info' : 'bad', title: answer.text, next: answer.fix }));
          say(`${answer.text} ${answer.fix ?? ''}`);
        },
      });
    },
  }, '시험 메시지 보내기');
  return h('div.tester', h('p.actions', start, h('span.hint', '누르면 보낼 글을 먼저 보여 줍니다.')), host, result);
}

function kakaoLogin({ ready, reload }) {
  const out = h('div');
  const area = h('div');
  const lines = (job) => h('ul.log', job.lines.map((line) => h('li', line)));
  async function watch() {
    const { job } = await get('kakao/login');
    if (!job || !area.isConnected) return;
    if (job.running) {
      area.replaceChildren(notice({ title: '새로 열린 카카오 화면에서 "동의하고 계속하기"를 눌러 주세요', text: '5분 동안 기다립니다.' }), lines(job));
      setTimeout(() => watch().catch(() => {}), 1500);
    } else if (job.ok) {
      remember('KAKAO_REST_API_KEY', '카카오톡을 연결했습니다.');
      await reload('state-KAKAO_REST_API_KEY');
    } else {
      area.replaceChildren(notice({ tone: 'bad', title: '카카오톡을 연결하지 못했습니다', children: lines(job) }));
      say('카카오톡을 연결하지 못했습니다.');
    }
  }
  // 로그인을 기다리는 동안 다른 화면을 보고 왔으면 이어서 보여 준다.
  setTimeout(async () => {
    const { job } = await get('kakao/login').catch(() => ({}));
    if (job?.running) await watch().catch(() => {});
  });
  return h('div.tester', h('p', ready ? '카카오에 로그인되어 있습니다.' : '키를 넣었습니다. 한 번 로그인해야 보낼 수 있습니다.'),
    h('p.actions', button(ready ? '카카오 다시 로그인' : '카카오 로그인', {
      kind: ready ? '' : 'primary', out, busy: '여는 중',
      async act() {
        await post('kakao/login');
        await watch();
      },
    })), area, out);
}

function channelRow({ label, items, channel, open, testText, reload }) {
  return h('details.channel', { open: open || items.some(({ key, state }) => results.has(key) || ['bad', 'rejected'].includes(state)) },
    h('summary', h('span.name', label), channel.set && !channel.ready ? h('span.tag.check', '로그인 필요') : stateTag(items[0])),
    h('div.channel-body', items.map((item) => keyBlock(item, { reload, plain: items.length === 1 })),
      channel.channel === 'kakao' && channel.set && kakaoLogin({ ready: channel.ready, reload }),
      channel.ready && testSender(channel, { text: testText, key: items[0].key, reload })));
}

const DAILY = {
  on: ['지금: 예약됨', 'match'],
  off: ['지금: 예약하지 않음', ''],
};
// 두 번 누르는 파일을 먼저 보이고, 터미널에 익숙한 사람의 명령은 접어 둔다.
const FILES = [
  ['4-auto-on', '이 컴퓨터에 매일 실행을 예약합니다.', 'node src/cli.js schedule on'],
  ['5-auto-off', '예약을 지웁니다. 키와 조건은 그대로 둡니다.', 'node src/cli.js schedule off'],
];
const table = (className, head, rows) => h(`table.${className}`, h('thead', h('tr', head.map((text) => h('th', { scope: 'col' }, text)))), h('tbody', rows.map((cells) => h('tr', cells.map((cell) => h('td', cell))))));

const dailySection = (schedule) => section({
  id: 'setup-daily', title: '매일 아침 저절로 돌게 하기', action: DAILY[schedule] && h(`span.tag${DAILY[schedule][1] && `.${DAILY[schedule][1]}`}`, DAILY[schedule][0]),
  note: '프로그램 폴더의 start 안에 있는 파일을 두 번 누릅니다. 예약하면 아침 7시가 지난 뒤 하루에 한 번 만들어 보냅니다. 컴퓨터가 꺼져 있었으면 켠 뒤에 보냅니다.',
}, table('commands', ['두 번 누를 파일', '하는 일'], FILES.map(([file, text]) => [h('strong', file), text])),
h('details.extra', h('summary', '터미널에서 하려면'), h('p.muted', '터미널은 글자로 명령을 적는 창입니다. 프로그램 폴더에서 엽니다.'),
  table('commands', ['명령', '하는 일'], [...FILES.map(([, text, line]) => [command(line), text]), [command('node src/cli.js schedule status'), '예약되어 있는지 봅니다.']])));

const stopSection = () => section({
  id: 'setup-stop', title: '그만 쓰기', note: '프로그램 폴더 안의 파일을 아래 차례로 두 번 누릅니다. 잠시만 멈추려면 첫 번째만 하면 됩니다.',
}, h('ol.steps.stop',
  h('li', h('strong', '매일 받기 끄기: '), 'start 폴더의 5-auto-off를 엽니다. 키, 조건, 기록은 남아 있어 4-auto-on으로 다시 켤 수 있습니다.'),
  h('li', h('strong', '키와 조건 지우기: '), 'start 폴더 안의 more 폴더에서 clean을 엽니다. 키, 조건, 기록, 만든 페이지를 지웁니다. 무엇을 지울지 먼저 보여 주고 묻습니다. 지운 것은 되돌릴 수 없습니다.'),
  h('li', h('strong', '프로그램 지우기: '), '이 화면을 끝낸 뒤 프로그램 폴더를 통째로 휴지통에 넣습니다. Node.js는 따로 설치한 것이라 남습니다. 다른 곳에 쓰지 않으면 컴퓨터의 프로그램 목록에서 지워도 됩니다.')),
h('p.hint', '받은 키와 메신저 주소는 만든 곳(공공데이터포털, 디스코드 등)에 남아 있습니다. 필요 없으면 그 사이트에서 지워 주세요. GitHub에서 매일 돌게 했다면 GitHub의 저장소에서도 꺼야 합니다.'));

export async function setupView({ target, reload }) {
  const { groups, channels, testText, schedule } = await get('setup');
  const group = Object.fromEntries(groups.map((one) => [one.id, one]));
  const item = (key) => groups.flatMap(({ keys }) => keys).find((one) => one.key === key);
  const channel = (name) => channels.find((one) => one.channel === name);
  // 눈에 띄는 단추는 한 화면에 하나만 둔다. 가장 먼저 넣을 키에 준다.
  const block = (key) => keyBlock(item(key), { reload, main: key === 'DATA_GO_KR_KEY' });
  const useAi = Boolean(item('AI').value);
  const programPath = item('CLAUDE_PATH');

  const rows = [
    { label: '디스코드', channel: channel('discord'), items: [item('DISCORD_WEBHOOK_URL')] },
    { label: '슬랙', channel: channel('slack'), items: [item('SLACK_WEBHOOK_URL')] },
    { label: '카카오톡', channel: channel('kakao'), items: [item('KAKAO_REST_API_KEY'), item('KAKAO_CLIENT_SECRET')] },
  ];
  const noneYet = channels.every(({ set }) => !set);

  return h('div',
    h('div.lead', h('h1', '키를 하나 넣을 때마다 기능이 하나 켜집니다'),
      h('p', '모두 선택입니다. 넣은 값은 이 컴퓨터의 .env 파일에 저장되고, 비밀 값은 저장한 뒤 화면에 다시 나오지 않습니다.')),
    section({ id: 'setup-benefits', title: group.benefits.title, note: group.benefits.about }, block('DATA_GO_KR_KEY')),
    section({ id: 'setup-ai', title: group.ai.title, note: group.ai.about }, block('AI'), useAi && block('CLAUDE_MODEL'),
      useAi && h('details.extra', { open: programPath.state !== 'empty' || results.has('CLAUDE_PATH') }, h('summary', '설치했는데 찾지 못한다고 나올 때'), h('p.muted', programPath.howto), block('CLAUDE_PATH'))),
    section({ id: 'setup-channels', title: group.channels.title, note: group.channels.about },
      h('div.channels', rows.map((row, i) => channelRow({ ...row, open: target === 'channels' && noneYet && i === 0, testText, reload })))),
    section({ id: 'setup-scores', title: group.scores.title, note: group.scores.about }, block('AA_API_KEY')),
    dailySection(schedule),
    section({ id: 'setup-more', title: group.more.title, note: group.more.about },
      h('details.extra', { open: group.more.keys.some(({ key, state }) => results.has(key) || state === 'bad') }, h('summary', '펼쳐 보기'), group.more.keys.map(({ key }) => block(key)))),
    stopSection());
}
