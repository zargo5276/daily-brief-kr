// 슬랙 incoming webhook. 블록으로 모양을 만들고, 휴대폰 알림에 보일 글(text)을 함께 넣는다.
import { deliver } from './delivery.js';
import { clip, plainWords, webUrl } from './text.js';
import { packLines } from './pack.js';

const ADDRESS = /^https:\/\/hooks\.slack(?:-gov)?\.com\/services\/[\w/-]+$/i;
// 문서의 한도는 블록 50개, 구역 글 3,000자, 큰 제목 150자다.
const MAX_BLOCKS = 48;
const SECTION = 2_900;
const HEADER = 145;
const LIST_PAGE_SECTIONS = 4;

// 슬랙에는 꾸밈 글자를 글자 그대로 보이게 하는 표시가 없다. 모양이 거의 같은 다른 글자로 바꾼다.
const LOOKALIKES = { '*': '∗', '~': '∼', '`': 'ˋ' };
export function escapeSlack(value) {
  return plainWords(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[*~`]/g, (ch) => LOOKALIKES[ch])
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, 'ˍ');
}

const linkAddress = (link) => webUrl(link)?.replace(/&/g, '&amp;');
const linked = (title, link) => (linkAddress(link) ? `<${linkAddress(link)}|${escapeSlack(title)}>` : escapeSlack(title));

// verbatim을 켜면 슬랙이 글 속의 주소, 채널 이름, 사람 이름을 저절로 링크나 호출로 바꾸지 않는다.
const mrkdwn = (text) => ({ type: 'mrkdwn', text, verbatim: true });
const section = (text) => ({ type: 'section', text: mrkdwn(text) });
const small = (text) => ({ type: 'context', elements: [mrkdwn(clip(text, SECTION))] });
// 큰 제목은 꾸밈 없는 글이라 &lt;로 바꾸면 그 글자가 그대로 보일 수 있다. 꺾쇠만 닮은 글자로 바꾼다.
const header = (text) => ({
  type: 'header', text: { type: 'plain_text', text: clip(plainWords(text).replace(/</g, '‹').replace(/>/g, '›'), HEADER), emoji: false },
});
const divider = { type: 'divider' };

// row는 한 줄(목록, AI 소식), 아니면 제목·날짜·설명을 줄마다 나눈 모양(지원금).
function itemText(item, row) {
  const meta = item.meta.map(escapeSlack).join(' · ');
  const note = item.note ? `\n${escapeSlack(item.note)}` : '';
  if (!row) return `*${linked(item.title, item.link)}*${meta ? `\n${meta}` : ''}${note}`;
  return `${item.label ? `*${escapeSlack(item.label)}*\n` : ''}• ${linked(item.title, item.link)}${meta ? ` · ${meta}` : ''}${note}`;
}

function payload(message, blocks, lead = message.lead) {
  return { text: escapeSlack(clip(lead, 300)), blocks, unfurl_links: false, unfurl_media: false };
}

const pageLink = (message) => (message.link && linkAddress(message.link.url) ? [small(linked(message.link.label, message.link.url))] : []);

export function renderSlack(message) {
  if (message.kind === 'list') return renderList(message);
  const closing = [
    ...(message.notes.length ? [divider, ...message.notes.map((note) => small(escapeSlack(note.text)))] : []),
    ...pageLink(message),
  ].slice(0, 12);
  const blocks = [header(message.lead)];
  for (const part of message.sections) {
    const asRows = part.tone === 'ai' || part.tone === 'news';
    const rows = part.items.map((item) => ({ text: itemText(item, asRows), item, newGroup: Boolean(item.label) }));
    const pages = packLines(rows, { limit: SECTION, gap: asRows ? '\n' : '\n\n', groupGap: '\n\n' });
    const body = [divider, section(`*${escapeSlack(part.title)}*${part.lines.length ? `\n${part.lines.map(escapeSlack).join('\n')}` : ''}`)];
    body.push(...pages.map((page) => section(page.text)));
    if (part.more) body.push(small(`그 밖에 ${part.more}건이 더 있습니다.`));
    if (blocks.length + body.length + closing.length > MAX_BLOCKS) break;
    blocks.push(...body);
  }
  return [{ body: payload(message, [...blocks, ...closing]), ids: [] }];
}

function renderList(message) {
  const rows = [];
  for (const part of message.sections) {
    part.items.forEach((item, index) => {
      const heading = index === 0 ? `*${escapeSlack(part.title)}*\n` : '';
      rows.push({ text: heading + itemText(item, true), item, newGroup: index === 0 });
    });
    if (part.more) rows.push({ text: `그 밖에 ${part.more}건이 더 있습니다.`, item: null });
  }
  const sections = packLines(rows, { limit: SECTION, groupGap: '\n\n' });
  const pages = [];
  for (let at = 0; at < sections.length; at += LIST_PAGE_SECTIONS) pages.push(sections.slice(at, at + LIST_PAGE_SECTIONS));
  return pages.map((group, index) => {
    const count = pages.length > 1 ? ` (${index + 1}/${pages.length})` : '';
    const isLast = index === pages.length - 1;
    const blocks = [
      header(index === 0 ? plainWords(message.lead) : message.title + count),
      ...group.map((page) => section(page.text)),
      ...(isLast ? [...message.notes.map((note) => small(escapeSlack(note.text))), ...pageLink(message)] : []),
    ];
    return {
      body: payload(message, blocks, index === 0 ? message.lead : message.title + count),
      ids: group.flatMap((page) => page.rows).map((row) => row.item?.id).filter(Boolean),
    };
  });
}

const SLACK_REASONS = {
  no_service: '슬랙 웹후크가 꺼졌거나 없어졌습니다.',
  no_active_hooks: '슬랙 웹후크가 꺼졌습니다.',
  invalid_token: '슬랙 웹후크 주소가 맞지 않습니다.',
  no_team: '슬랙 워크스페이스를 찾지 못했습니다.',
  channel_not_found: '웹후크에 이어진 슬랙 채널이 없어졌습니다.',
  channel_is_archived: '웹후크에 이어진 슬랙 채널이 보관 처리됐습니다.',
  action_prohibited: '슬랙 관리자가 웹후크를 막았습니다.',
};
const NEEDS_NEW_ADDRESS = new Set(['no_service', 'no_active_hooks', 'invalid_token', 'no_team', 'channel_not_found']);

function explain(result) {
  const word = typeof result.answer === 'string' ? result.answer.trim() : '';
  const gone = NEEDS_NEW_ADDRESS.has(word) || [404, 410].includes(result.status);
  return {
    gone,
    reason: SLACK_REASONS[word] ?? (gone ? '슬랙 웹후크가 없어졌습니다.' : result.reason),
    fix: gone
      ? 'api.slack.com/apps에서 앱의 Incoming Webhooks를 열어 주소를 새로 만들고 .env의 SLACK_WEBHOOK_URL을 바꿔 주세요.'
      : SLACK_REASONS[word] ? '슬랙에서 채널과 앱 설정을 확인해 주세요.' : '다음 실행에서 다시 보냅니다. 계속되면 슬랙 상태와 인터넷 연결을 확인해 주세요.',
  };
}

export const slack = {
  name: 'slack',
  label: '슬랙',
  toward: '슬랙으로',
  isSet: (settings) => Boolean(settings.SLACK_WEBHOOK_URL),
  address: (settings) => settings.SLACK_WEBHOOK_URL,
  render: renderSlack,
  toText: (body) => body.blocks.map((block) => block.text?.text ?? block.elements?.[0].text ?? '---').join('\n'),
  gapMs: 1_100, // 슬랙은 초당 한 번까지 받는다.
  async open({ settings }) {
    if (ADDRESS.test(settings.SLACK_WEBHOOK_URL)) return { ok: true };
    return {
      ok: false, gone: true, reason: 'SLACK_WEBHOOK_URL이 슬랙 incoming webhook 주소의 모양이 아닙니다.',
      fix: 'https://hooks.slack.com/services/로 시작하는 주소를 통째로 넣어 주세요. 워크플로 주소(/triggers/)는 받는 모양이 달라 쓸 수 없습니다.',
    };
  },
  async send(body, { settings, fetch, sleep, journal, timeoutMs }) {
    const result = await deliver(settings.SLACK_WEBHOOK_URL, {
      body: JSON.stringify(body), headers: { 'Content-Type': 'application/json; charset=utf-8' }, fetch, sleep, journal, timeoutMs,
    });
    return result.outcome === 'failed' ? { ...result, ...explain(result) } : result;
  },
};
