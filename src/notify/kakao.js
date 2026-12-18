// 카카오톡 "나에게 보내기". 200자 안에 날짜 제목과 짧은 줄을 싣고, 단추는 디스코드 채널을 연다(디스코드가 없으면 페이지나 정부24).
import { addSecret } from '../core/redact.js';
import { HttpError, getJson, postForm } from '../core/http.js';
import { deliver } from './delivery.js';
import { clip, plainWords, webUrl, width } from './text.js';

const SEND_URL = 'https://kapi.kakao.com/v2/api/talk/memo/default/send';
export const TOKEN_URL = 'https://kauth.kakao.com/oauth/token';
export const TOKEN_STORE = 'kakao-token';
const LIMIT = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
// 남은 기간이 한 달 아래로 내려가면 카카오가 갱신할 때 새 기간을 준다. 두 주까지 줄었다면 그 연장이 되지 않고 있는 것이다.
const WARN_DAYS = [14, 7, 3, 1];
export const LOGIN_FIX = 'start/more 폴더의 kakao-login을 두 번 눌러 다시 로그인해 주세요. (명령: node src/cli.js kakao-login) GitHub에서 돌리고 있으면 로그인한 뒤 GitHub에도 저절로 올립니다.';

export function renderKakao(message) {
  return kakaoTexts(message).map((text) => ({ body: template(message, text), ids: [] }));
}

function template(message, text) {
  const url = webUrl(message.link?.url) ?? 'https://www.gov.kr/';
  return {
    object_type: 'text',
    text,
    link: { web_url: url, mobile_web_url: url },
    button_title: message.link?.button ?? (message.link ? '페이지 열기' : '정부24 열기'),
  };
}

// 휴대폰 미리 보기처럼 읽히게 한다. 날짜 제목, 빈 줄, "- 이름표: 내용" 꼴의 짧은 줄.
// 글은 자르지 않는다. 줄마다 긴 꼴부터 짧은 꼴까지 후보를 두고, 한 줄 너비와 200자에 들어가는 첫 후보를 싣는다.
// 어느 후보도 들어가지 않는 줄은 뺀다.
// 휴대폰 말풍선 한 줄에 들어가는 너비. 한글은 2, 영문과 숫자는 1로 잰다.
const LINE = 60;

const fits = (text) => width(text) <= LINE;
const noParen = (name) => name.replace(/\s*[(（[][^)）\]]*[)）\]]/g, '').trim();
// 이름이 길면 괄호 안(기관이나 지역)을 뺀 꼴을 먼저 쓴다.
const nameForms = (title) => {
  const full = plainWords(title);
  const short = noParen(full);
  return [...new Set(width(full) > 44 ? [short, full] : [full, short])].filter(Boolean);
};
const dday = (daysLeft) => (daysLeft === null || daysLeft === undefined ? '' : daysLeft === 0 ? ' (오늘 마감)' : ` (D-${daysLeft})`);
const dateTitle = (date) => (date ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일` : '');

function newsForms({ kind, company, short, what, titles }) {
  const named = short && company && !short.toLowerCase().includes(company.toLowerCase()) ? `${company} ${short}` : short;
  return [
    ...(named && what ? [`- ${kind}: ${named}, ${what}`] : []),
    ...titles.map((title) => `- ${kind}: ${title}`),
    ...(named ? [`- ${kind}: ${named}`] : []),
  ];
}

function aiLines(ai) {
  if (!ai) return [];
  if (ai.failed) return [['- 오늘은 AI 소식을 받지 못했습니다.']];
  const lines = [];
  // 화제가 된 이슈를 맨 위에. 두 개면 한 줄씩.
  for (const issue of ai.issues ?? []) {
    const talk = issue.comments ? ` (댓글 ${issue.comments.toLocaleString('ko-KR')}개)` : '';
    lines.push([...(issue.what ? [`- 이슈: ${issue.name}, ${issue.what}${talk}`, `- 이슈: ${issue.name}, ${issue.what}`] : []), `- 이슈: ${issue.name}${talk}`, `- 이슈: ${issue.name}`]);
  }
  const models = ai.newModels.length ? ai.newModels : [];
  if (models.length) {
    const names = models.map(({ name }) => name);
    lines.push([`- 새 모델 ${names.length}개: ${names.join(', ')}`, `- 새 모델 ${names.length}개: ${names[0]}${names.length > 1 ? ` 외 ${names.length - 1}개` : ''}`, `- 새 모델 ${names.length}개`]);
  } else if (ai.newest) {
    lines.push([`- 최신 모델: ${ai.newest.name} (${ai.newest.company})`, `- 최신 모델: ${ai.newest.name}`]);
  }
  const up = ai.upcoming;
  lines.push(up.length
    ? [`- 출시 예정 ${up.length}개: ${up.join(', ')}`, `- 출시 예정 ${up.length}개: ${up[0]}${up.length > 1 ? ` 외 ${up.length - 1}개` : ''}`, `- 출시 예정 ${up.length}개`]
    : ['- 출시 예정: 없음']);
  // 소식은 가장 중요한 것 하나를 "- 새 기능: 이름, 하는 일"처럼 싣는다. 들어가지 않으면 다음 소식으로 넘어간다.
  lines.push(ai.news.flatMap(newsForms));
  return lines;
}

// 프로그램이 보내는 안내(로그인이 곧 끊김 같은 것)는 제목과 고치는 법을 그대로 싣는다.
function alertText(message) {
  const lines = [plainWords(message.title), ...message.sections.flatMap((section) => section.shortLines ?? section.lines ?? [])].map((line) => clip(plainWords(line), LIMIT)).filter(Boolean);
  const kept = [...lines];
  while (kept.length > 1 && kept.join('\n').length > LIMIT) kept.pop();
  return kept.length > 1 ? kept.join('\n') : clip(kept[0] ?? '', LIMIT);
}

// 디스코드 웹후크 주소로 그 채널의 주소를 알아낸다. 웹후크 주소로 읽는 요청은 로그인이 필요 없다.
// 알아내지 못하면 디스코드 첫 화면을 연다.
export async function discordChannelLink(settings, { fetch, sleep } = {}) {
  const hook = webUrl(settings.DISCORD_WEBHOOK_URL);
  if (!hook) return null;
  const fallback = { url: 'https://discord.com/app', label: '디스코드 열기', button: '디스코드 열기' };
  try {
    const answer = await getJson(hook, { fetch, sleep, retries: 0, timeoutMs: 10_000 });
    const ok = (value) => /^\d{5,25}$/.test(String(value ?? ''));
    return ok(answer?.guild_id) && ok(answer?.channel_id)
      ? { ...fallback, url: `https://discord.com/channels/${answer.guild_id}/${answer.channel_id}` }
      : fallback;
  } catch {
    return fallback;
  }
}

// 매일 소식은 두 통으로 나눈다. AI 브리핑은 늘, 지원금은 곧 마감이나 새 지원금이 있는 날에만.
// 한 통에 섞으면 짧은 줄 몇 개에 두 이야기가 끼어 읽기 어렵다.
export function kakaoTexts(message) {
  if (message.kind === 'alert') return [alertText(message)];
  const brief = message.brief ?? {};
  const alerts = message.notes.filter((note) => !note.quiet && note.short).map((note) => [`- ${plainWords(note.short)}`]);
  if (message.kind === 'programs') {
    // 해외 서버에서 열리지 않아 읽지 못한 사이트는 이름만 적는다. 주소는 디스코드에 있다.
    const also = brief.also?.length ? [[`- ${brief.also.join('·')}도 확인해 보세요`]] : [];
    const day = dateTitle(message.date);
    return [compose(`${day ? `${day} ` : ''}${brief.title}`, [[brief.counts]], { names: brief.items ?? [], alerts: also })];
  }
  if (message.kind === 'list') {
    return [compose(`${brief.month ?? ''} 지원금`.trim(), [[`조건 맞음 ${brief.match ?? 0}건, 확인 필요 ${brief.check ?? 0}건`]], { names: brief.items ?? [], alerts, empty: '- 목록이 비어 있습니다.' })];
  }
  const day = dateTitle(brief.date) || message.title;
  const benefit = benefitPage(brief, day);
  const ai = compose(`${day} AI 브리핑`.trim(), [...aiLines(brief.ai), ...(!message.brief && message.lead ? [[`- ${plainWords(message.lead)}`]] : [])], { alerts: benefit ? [] : alerts, empty: '- 새 소식이 없습니다.' });
  return benefit ? [ai, compose(benefit.title, benefit.groups, { names: benefit.names, alerts })] : [ai];
}

export const kakaoText = (message) => kakaoTexts(message).join('\n\n');

function benefitPage(brief, day) {
  if (!brief.closing && !brief.fresh) return null;
  const counts = [brief.closing && `곧 마감 ${brief.closing.count}건`, brief.fresh && `새 지원금 ${brief.fresh.count}건`].filter(Boolean).join(', ');
  const names = [...(brief.closing?.items ?? []), ...(brief.fresh?.items ?? [])];
  const seen = new Set();
  return { title: `${day} 지원금`, groups: [[counts]], names: names.filter((item) => !seen.has(item.title) && seen.add(item.title)) };
}

function compose(title, groups, { names = [], alerts = [], empty = '' } = {}) {
  const head = [title, ''];
  const lines = [...head];
  const size = (more) => [...lines, ...more].join('\n').length;
  const add = (candidates, reserve = []) => {
    const line = candidates.find((text) => fits(text) && size([text, ...reserve]) <= LIMIT);
    if (line) lines.push(line);
  };
  // 알림 줄은 자리를 먼저 맡아 두고, 소식과 이름은 남는 자리에 싣는다.
  const reserved = alerts.map((candidates) => candidates.find(fits)).filter(Boolean);
  for (const candidates of groups) add(candidates, reserved);
  // 제목이 한 줄에 들어가지 않으면 짧은 이름(청년 프로그램은 AI가 쓴 요약)을 쓴다.
  for (const item of names) add([...nameForms(item.title), ...(item.short ? [plainWords(item.short)] : [])].map((name) => `- ${name}${dday(item.daysLeft)}`), reserved);
  for (const candidates of alerts) add(candidates);
  if (lines.length === head.length && empty) lines.push(empty);
  return lines.join('\n');
}

// 응답의 기간(초)을 끝나는 때로 바꿔 둔다. 새 갱신 토큰이 오지 않으면 쓰던 것과 그 끝나는 때를 그대로 둔다.
export function toToken(answer, before = null, at = Date.now()) {
  const token = {
    accessToken: answer.access_token,
    accessExpiresAt: new Date(at + Number(answer.expires_in ?? 0) * 1000).toISOString(),
    refreshToken: answer.refresh_token ?? before?.refreshToken ?? null,
    refreshExpiresAt: answer.refresh_token && answer.refresh_token_expires_in
      ? new Date(at + Number(answer.refresh_token_expires_in) * 1000).toISOString()
      : answer.refresh_token ? null : before?.refreshExpiresAt ?? null,
    savedAt: new Date(at).toISOString(),
  };
  addSecret(token.accessToken);
  addSecret(token.refreshToken);
  return token;
}

const LOGIN_AGAIN = new Set(['KOE322', 'KOE319']);
const APP_REASONS = {
  KOE010: ['카카오 클라이언트 시크릿이 맞지 않거나 빠졌습니다.', '카카오 앱의 카카오 로그인 설정에서 시크릿을 확인해 .env의 KAKAO_CLIENT_SECRET에 넣어 주세요.'],
  KOE101: ['카카오 REST API 키가 맞지 않습니다.', '카카오 앱의 REST API 키를 .env의 KAKAO_REST_API_KEY에 넣어 주세요.'],
  KOE303: ['돌아올 주소가 카카오 앱에 등록한 것과 다릅니다.', '카카오 앱의 Redirect URI와 .env의 KAKAO_REDIRECT_URI를 한 글자도 다르지 않게 맞춰 주세요.'],
  KOE320: ['카카오가 준 확인 코드의 시간이 지났거나 이미 쓴 코드입니다.', '처음부터 다시 로그인해 주세요.'],
};

export function explainToken(error) {
  const code = error instanceof HttpError ? error.body?.error_code ?? '' : '';
  if (LOGIN_AGAIN.has(code)) return { gone: true, reason: '카카오 로그인이 끊겼습니다.', fix: LOGIN_FIX };
  if (APP_REASONS[code]) return { reason: APP_REASONS[code][0], fix: APP_REASONS[code][1] };
  return { reason: error instanceof HttpError ? error.message : '카카오 토큰을 받거나 저장하지 못했습니다.', fix: '다음 실행에서 다시 해 봅니다. 계속되면 인터넷 연결과 카카오 앱 설정을 확인해 주세요.' };
}

export function tokenRequest(settings, fields, { fetch, sleep } = {}) {
  addSecret(fields.code);
  return postForm(TOKEN_URL, {
    ...fields,
    client_id: settings.KAKAO_REST_API_KEY,
    ...(settings.KAKAO_CLIENT_SECRET ? { client_secret: settings.KAKAO_CLIENT_SECRET } : {}),
  }, { fetch, sleep, retries: 0, redirect: 'manual' });
}

async function renew(context) {
  const { settings, openStore, fetch, sleep, at } = context;
  const store = openStore(TOKEN_STORE, null);
  const before = store.get();
  const answer = await tokenRequest(settings, { grant_type: 'refresh_token', refresh_token: before.refreshToken }, { fetch, sleep });
  if (!answer?.access_token) throw new Error('no token');
  const token = toToken(answer, before, at());
  // 새 갱신 토큰이 오면 쓰던 것은 바로 못 쓰게 되므로, 보내기 전에 먼저 저장한다.
  store.set(token);
  return token;
}

function expiryWarning(token, at) {
  if (!token.refreshExpiresAt) return null;
  const days = Math.floor((Date.parse(token.refreshExpiresAt) - at) / DAY_MS);
  const step = WARN_DAYS.filter((limit) => days <= limit).at(-1);
  if (step === undefined) return null;
  return {
    key: `kakao-expiry-${token.refreshExpiresAt.slice(0, 10)}-${step}`,
    reason: `카카오 로그인이 ${Math.max(days, 0)}일 뒤에 끊깁니다.`, fix: LOGIN_FIX,
  };
}

export const kakao = {
  name: 'kakao',
  label: '카카오톡',
  toward: '카카오톡으로',
  isSet: (settings) => Boolean(settings.KAKAO_REST_API_KEY),
  missing: (openStore) => (openStore(TOKEN_STORE, null).get()?.refreshToken
    ? null
    : { reason: '카카오 로그인을 아직 하지 않았습니다.', fix: 'start/more 폴더의 kakao-login을 두 번 눌러 한 번 로그인해 주세요. (명령: node src/cli.js kakao-login)' }),
  // 다시 로그인하면 저장한 때가 달라지므로, "다시 로그인해야 함"으로 멈춘 것이 풀린다.
  address: (settings, openStore) => `${settings.KAKAO_REST_API_KEY}:${openStore(TOKEN_STORE, null).get()?.savedAt ?? ''}`,
  render: renderKakao,
  toText: (body) => body.text,
  gapMs: 300,
  async open(context) {
    const saved = context.openStore(TOKEN_STORE, null).get();
    addSecret(saved.accessToken);
    addSecret(saved.refreshToken);
    try {
      const token = await renew(context);
      context.kakaoToken = token;
      context.kakaoLink = await discordChannelLink(context.settings, context);
      return { ok: true, warning: expiryWarning(token, context.at()), link: context.kakaoLink };
    } catch (error) {
      const why = explainToken(error);
      // 갱신 서버만 잠깐 막혔고 지난번 토큰이 살아 있으면 그것으로 보낸다.
      if (!why.gone && Date.parse(saved.accessExpiresAt) - context.at() > 5 * 60_000) {
        context.kakaoToken = saved;
        context.kakaoLink = await discordChannelLink(context.settings, context);
        return { ok: true, link: context.kakaoLink };
      }
      return { ok: false, ...why };
    }
  },
  async send(body, context) {
    const { fetch, sleep, journal, timeoutMs } = context;
    const post = () => deliver(SEND_URL, {
      body: new URLSearchParams({ template_object: JSON.stringify(body) }).toString(),
      headers: { Authorization: `Bearer ${context.kakaoToken.accessToken}`, 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      fetch, sleep, journal, timeoutMs,
    });
    let result = await post();
    if (result.status === 401) {
      try {
        context.kakaoToken = await renew(context);
      } catch (error) {
        return { ...result, ...explainToken(error) };
      }
      result = await post();
    }
    return result.outcome === 'failed' ? { ...result, ...explainSend(result) } : result;
  },
};

function explainSend(result) {
  const code = result.answer?.code;
  if (code === -402) return { reason: '카카오톡 메시지 전송에 동의하지 않은 로그인입니다.', fix: `${LOGIN_FIX} 동의 화면에서 "카카오톡 메시지 전송"을 켜야 합니다.` };
  if (code === -3) return { reason: '카카오 앱에서 메시지 전송 동의항목이 꺼져 있습니다.', fix: '카카오 앱의 동의항목에서 "카카오톡 메시지 전송"을 켠 뒤 다시 로그인해 주세요.' };
  if (code === -10) return { reason: '카카오가 정한 보내기 한도를 넘었습니다.', fix: '내일 다시 보냅니다.' };
  if (result.status === 401) return { reason: '카카오가 로그인을 받아들이지 않았습니다.', fix: LOGIN_FIX };
  return { reason: result.reason, fix: '다음 실행에서 다시 보냅니다. 계속되면 카카오 앱 설정을 확인해 주세요.' };
}
