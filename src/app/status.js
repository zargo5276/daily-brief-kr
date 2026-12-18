// 지금 무엇이 되고 무엇이 안 되는지, 다음에 할 일 하나가 무엇인지 정한다.
import { checkEnv } from '../core/env.js';
import { openStore } from '../core/store.js';
import { TOKEN_STORE } from '../notify/kakao.js';
import { KEY_GUIDE } from './guide.js';
import { modifiedAt, readVerdict } from './verdicts.js';

export const APP_STORE = 'app';

export function readApp() {
  return { skipped: {}, changedAt: 0, asked: { date: '', keys: [] }, ...openStore(APP_STORE, {}).get() };
}
export const changeApp = (change) => openStore(APP_STORE, {}).set({ ...readApp(), ...change });

// 마지막으로 만든 뒤에 조건이나 키를 바꿨는지.
export function isOutdated({ loaded, app }) {
  const made = modifiedAt(openStore('latest', {}).file);
  return made > 0 && Math.max(modifiedAt(loaded.file), app.changedAt) > made;
}

// AI를 켰는지와, 저장해 둔 판정이 없어 이번에 모두 물어야 하는지.
export function aiPlan(settings) {
  const on = settings.AI === 'claude';
  return { on, first: on && Boolean(settings.DATA_GO_KR_KEY) && !Object.keys(openStore('judgments', {}).get().answers ?? {}).length };
}

export function channelsOf(settings) {
  const loggedIn = Boolean(settings.KAKAO_REST_API_KEY) && Boolean(openStore(TOKEN_STORE, {}).get()?.refreshToken);
  return [
    { channel: 'discord', label: '디스코드', set: Boolean(settings.DISCORD_WEBHOOK_URL), ready: Boolean(settings.DISCORD_WEBHOOK_URL) },
    { channel: 'slack', label: '슬랙', set: Boolean(settings.SLACK_WEBHOOK_URL), ready: Boolean(settings.SLACK_WEBHOOK_URL) },
    { channel: 'kakao', label: '카카오톡', set: Boolean(settings.KAKAO_REST_API_KEY), ready: loggedIn },
  ];
}

const CHANNEL_KEYS = { discord: 'DISCORD_WEBHOOK_URL', slack: 'SLACK_WEBHOOK_URL' };
// 거절된 값마다 다음에 할 일이 하나씩 생긴다. 앞의 것부터 보인다.
const REFIX = {
  DATA_GO_KR_KEY: { view: 'setup/benefits', title: '공공데이터포털 키를 다시 넣어 주세요', button: '키 다시 넣기' },
  DISCORD_WEBHOOK_URL: { view: 'setup/channels', title: '디스코드 주소를 다시 넣어 주세요', button: '주소 다시 넣기' },
  SLACK_WEBHOOK_URL: { view: 'setup/channels', title: '슬랙 주소를 다시 넣어 주세요', button: '주소 다시 넣기' },
  AI: { view: 'setup/ai', title: 'Claude Code의 설치와 로그인을 봐 주세요', button: 'AI 설정 보기' },
  AA_API_KEY: { view: 'setup/scores', title: `${KEY_GUIDE.AA_API_KEY.short}를 다시 넣어 주세요`, button: '키 다시 넣기' },
};

// schedule은 매일 실행을 예약했는지: 'on', 'off', 'unknown'
export function readStatus({ settings, loaded, latest, app, schedule = 'unknown' }) {
  const verdicts = Object.fromEntries(Object.keys(REFIX).map((key) => [key, readVerdict(key, settings, latest)]));
  const refused = (key) => verdicts[key]?.result === 'rejected';
  const channels = channelsOf(settings);
  const works = channels.filter((item) => item.ready);
  const ready = works.filter(({ channel }) => !refused(CHANNEL_KEYS[channel])).map((item) => item.label);
  const broken = works.filter(({ channel }) => refused(CHANNEL_KEYS[channel])).map((item) => item.label);
  const problems = new Set(checkEnv().map(({ key }) => key));
  const hasKey = Boolean(settings.DATA_GO_KR_KEY) && !problems.has('DATA_GO_KR_KEY');
  const outdated = isOutdated({ loaded, app });

  const features = [
    { id: 'models', name: 'AI 모델 소식', on: true, text: '키 없이 됩니다.' },
    {
      id: 'benefits', name: '나에게 맞는 지원금', on: hasKey && loaded.ready && !refused('DATA_GO_KR_KEY'), failed: refused('DATA_GO_KR_KEY'),
      text: refused('DATA_GO_KR_KEY') ? verdicts.DATA_GO_KR_KEY.text : hasKey && loaded.ready ? `내 조건으로 찾습니다.${verdicts.DATA_GO_KR_KEY?.result === 'ok' ? '' : ' 키가 통하는지는 아직 확인하지 못했습니다.'}` : !loaded.ready && !hasKey ? '내 조건과 인증키가 필요합니다.' : hasKey ? '내 조건을 적으면 켜집니다.' : '인증키를 넣으면 켜집니다.',
    },
    { id: 'ai', name: 'AI 판정과 요약', on: settings.AI === 'claude' && !refused('AI'), failed: refused('AI'), text: refused('AI') ? verdicts.AI.text : settings.AI === 'claude' ? `Claude ${settings.CLAUDE_MODEL} 모델을 씁니다.` : '지금은 정해진 규칙으로만 고르고 요약합니다.' },
    {
      id: 'channels', name: '메신저로 받기', on: ready.length > 0, failed: !ready.length && broken.length > 0,
      text: ready.length ? `${ready.join(', ')}로 보냅니다.${schedule === 'off' ? ' 이 컴퓨터에는 매일 실행이 아직 예약되어 있지 않습니다.' : ''}` : broken.length ? `${broken.join(', ')} 주소가 통하지 않습니다.` : '지금은 글을 outbox 폴더에 파일로 남깁니다.',
    },
  ];

  // 다시 넣어야 하는 값은 미룰 수 없다. 그 기능이 켜져 있다고 믿게 되기 때문이다.
  const fixes = Object.entries(REFIX).filter(([key]) => refused(key)).map(([key, words]) => ({ id: `fix-${key}`, done: false, canSkip: false, text: `${verdicts[key].text} ${verdicts[key].fix}`.trim(), ...words }));
  const steps = [
    ...fixes,
    { id: 'profile', done: loaded.ready, view: 'profile', title: '내 조건을 적어 주세요', text: '나이와 사는 곳만 적어도 맞는 지원금을 가릴 수 있습니다. 모르는 것은 비워도 됩니다.', button: '내 조건 적기', canSkip: true },
    { id: 'benefits', done: hasKey, view: 'setup/benefits', title: '정부 지원금을 받을 키를 넣어 주세요', text: '공공데이터포털에서 무료로 받습니다. 받는 차례를 하나씩 안내합니다.', button: '키 넣으러 가기', canSkip: true },
    {
      id: 'make', done: Boolean(latest?.date) && !outdated, view: 'today',
      title: outdated ? '바꾼 설정으로 다시 만들어 주세요' : '이제 한 번 만들어 보세요',
      text: '자료를 모아 결과를 보여 줍니다. 메신저로는 아무것도 보내지 않습니다.', button: '만들러 가기', canSkip: false,
    },
    { id: 'channels', done: works.length > 0, view: 'setup/channels', title: '메신저를 연결하면 아침마다 글이 옵니다', text: '디스코드가 가장 쉽습니다. 연결하지 않으면 글을 파일로 남깁니다.', button: '메신저 연결하기', canSkip: true },
    { id: 'ai', done: settings.AI === 'claude', view: 'setup/ai', title: 'Claude를 구독하고 있으면 연결해 주세요', text: '지원금 글을 더 자세히 읽고 소식을 요약합니다. 없어도 프로그램은 그대로 돕니다.', button: 'AI 연결하기', canSkip: true },
    { id: 'schedule', done: schedule === 'on', view: 'setup/daily', title: '매일 아침 저절로 돌게 해 주세요', text: '지금은 사람이 켤 때만 만듭니다. 예약해 두면 아침 7시가 지난 뒤 저절로 만들어 보냅니다.', button: '방법 보기', canSkip: true, skipLabel: '이미 했습니다' },
  ];
  const next = steps.find((step) => !step.done && !app.skipped[step.id]) ?? null;
  return { features, channels, next, outdated, schedule };
}
