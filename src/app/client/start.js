// 시작 화면: 지금 무엇이 되는지와, 다음에 할 일 하나.
import { button, get, h, post, section } from './dom.js';

function headline({ features, next }) {
  const on = Object.fromEntries(features.map((feature) => [feature.id, feature.on]));
  if (next?.id.startsWith('fix-')) return '넣어 둔 것 가운데 통하지 않는 것이 있습니다';
  if (!next) return '모두 준비됐습니다';
  if (on.benefits) return on.channels ? '나에게 맞는 지원금과 AI 소식을 메신저로 받습니다' : '나에게 맞는 지원금과 AI 소식을 볼 수 있습니다';
  return 'AI 소식은 바로 볼 수 있고, 지원금은 조건과 키를 넣으면 켜집니다';
}

function nextTask(next, reload) {
  const frame = (...children) => h('section.night.next-task', { 'aria-labelledby': 'next-title' }, ...children);
  if (!next) {
    return frame(h('h2', { id: 'next-title', tabindex: '-1' }, '지금 할 일이 없습니다'), h('p', '마지막으로 만든 결과를 보거나, 바꾸고 싶은 조건을 고쳐 주세요.'),
      h('p.actions', h('a.button.primary', { href: '#/today' }, '오늘 결과 보기')));
  }
  const out = h('div');
  return frame(
    h('p.muted', '다음에 할 일'), h('h2', { id: 'next-title', tabindex: '-1' }, next.title), h('p', next.text),
    h('p.actions', h('a.button.primary', { href: `#/${next.view}` }, next.button),
      next.canSkip && button(next.skipLabel ?? '나중에 하기', {
        kind: 'plain', out,
        async act() {
          await post('skip', { id: next.id });
          await reload('next-title');
        },
      })), out);
}

export async function startView({ reload }) {
  const status = await get('status');
  return h('div',
    h('div.lead', h('h1', headline(status)), h('p', '하나씩 더할수록 기능이 켜집니다. 비워 둔 것이 있어도 나머지는 그대로 됩니다.')),
    nextTask(status.next, reload),
    section({ id: 'features', title: '지금 되는 것과 꺼져 있는 것' },
      h('table.features', h('thead', h('tr', h('th', { scope: 'col' }, '기능'), h('th', { scope: 'col' }, '상태'), h('th', { scope: 'col' }, '설명'))),
        h('tbody', status.features.map(({ name, on, failed, text }) => h('tr', h('th', { scope: 'row' }, name), h('td', h(`span.tag${failed ? '.bad' : on ? '.match' : ''}`, failed ? '확인 실패' : on ? '켜짐' : '꺼짐')), h('td', text)))))));
}
