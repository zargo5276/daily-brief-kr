// 디스코드 웹후크. 휴대폰 알림에는 본문(content)이 먼저 보이므로 첫 줄을 본문에, 자세한 내용을 카드(embed)에 둔다.
import { deliver } from './delivery.js';
import { plainWords, webUrl } from './text.js';
import { packLines } from './pack.js';

const ADDRESS = /^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?(?:\?[\w=&-]*)?$/i;
const COLORS = { urgent: 0xc0392b, benefit: 0x0f766e, program: 0xb45309, issue: 0x7c3aed, ai: 0x1e3a5f, news: 0x1e3a5f, note: 0x6b7280 };
// 문서의 한도(카드 설명 4,096, 한 글의 카드 합 6,000)보다 조금 낮게 잡는다. SHARE는 카드 하나가 쓸 수 있는 몫이다.
const LIST_PAGE = 3_900;
const ALL_CARDS = 5_800;
const SHARE = { urgent: 1_600, benefit: 2_600, issue: 1_400, ai: 1_900, news: 3_900, note: 900 };

// 자료 글의 꾸밈 글자, 링크 문법, 호출(@everyone, <@번호>)이 작동하지 않게 글자 그대로 보이게 한다.
export function escapeDiscord(value) {
  return plainWords(value)
    .replace(/[\\*_~|`[\]<>]/g, '\\$&')
    .replace(/^[#-]/, '\\$&')
    .replace(/^(\d+)\./, '$1\\.')
    .replace(/@(?=everyone|here)/gi, '@​');
}

const linked = (title, link) => (webUrl(link) ? `[${escapeDiscord(title)}](${webUrl(link)})` : escapeDiscord(title));

// row는 한 줄(목록, AI 소식), 아니면 제목·날짜·설명을 줄마다 나눈 모양(지원금).
function itemText(item, row) {
  const meta = item.meta.map(escapeDiscord).join(' · ');
  // 여러 줄인 설명(오늘의 이슈)은 줄마다 나눠 싣는다.
  const note = item.lines?.length ? `\n${item.lines.map(escapeDiscord).join('\n')}` : item.note ? `\n${row ? '  ' : ''}${escapeDiscord(item.note)}` : '';
  const extra = (item.links ?? []).filter((one) => webUrl(one.url)).map((one) => linked(one.label, one.url)).join(' · ');
  if (!row) return `**${linked(item.title, item.link)}**${meta ? `\n${meta}` : ''}${note}${extra ? `\n${extra}` : ''}`;
  return `${item.label ? `**${escapeDiscord(item.label)}**\n` : ''}- ${linked(item.title, item.link)}${meta ? ` · ${meta}` : ''}${note}`;
}

function card(section, room) {
  const limit = Math.min(SHARE[section.tone], room - section.title.length);
  if (limit < 200) return null;
  const lines = section.lines.map(escapeDiscord);
  while (lines.join('\n').length > limit - 60) lines.pop();
  const intro = lines.join('\n');
  const asRows = section.tone === 'ai';
  const rows = section.items.map((item) => ({ text: itemText(item, asRows), item, newGroup: Boolean(item.label) }));
  const left = limit - intro.length - 60; // 60은 "그 밖에 n건" 자리
  const [first] = packLines(rows.filter((row) => row.text.length <= left), { limit: left, gap: asRows ? '\n' : '\n\n', groupGap: '\n\n' });
  const hidden = section.more + rows.length - (first?.rows.length ?? 0);
  const more = hidden && section.tone !== 'ai' ? `그 밖에 ${hidden}건이 더 있습니다.` : '';
  const description = [intro, first?.text, more].filter(Boolean).join('\n\n');
  return description ? { title: section.title, description, color: COLORS[section.tone] } : null;
}

export const cardSize = (embed) => (embed.title?.length ?? 0) + (embed.description?.length ?? 0);

function payload(content, embeds) {
  return { username: '데일리 브리핑', content, embeds, allowed_mentions: { parse: [] } };
}

function pageLink(message) {
  return message.link && webUrl(message.link.url) ? `\n[${escapeDiscord(message.link.label)}](<${webUrl(message.link.url)}>)` : '';
}

export function renderDiscord(message) {
  const lead = escapeDiscord(message.lead);
  if (message.kind === 'list' || message.kind === 'programs') return renderList(message, lead);

  // 차례: 지원금과 AI 카드, 공식 소식, 알림. 알림 자리를 먼저 떼어 두고,
  // 공식 소식은 남은 자리에 들어가는 만큼 싣고 나머지는 다음 글로 이어 보낸다(빠지는 것이 없게).
  const news = message.sections.filter((section) => section.tone === 'news');
  const sections = message.sections.filter((section) => section.tone !== 'news');
  const noteCard = message.notes.length
    ? card({ title: '알림', tone: 'note', lines: message.notes.map((note) => note.text), items: [], more: 0 }, ALL_CARDS)
    : null;
  const embeds = [];
  let room = ALL_CARDS - (noteCard ? cardSize(noteCard) : 0);
  for (const section of sections) {
    const embed = card(section, room);
    if (!embed) continue;
    room -= cardSize(embed);
    embeds.push(embed);
  }
  const rest = [];
  for (const section of news) {
    const rows = section.items.map((item) => ({ text: itemText(item, true), item }));
    const limit = Math.min(SHARE.news, room - section.title.length - 20);
    const [first] = limit >= 200 && embeds.length < 9 ? packLines(rows, { limit, gap: '\n' }) : [];
    if (first) {
      embeds.push({ title: section.title, description: first.text, color: COLORS.news });
      room -= section.title.length + first.text.length;
    }
    const left = rows.slice(first ? first.rows.length : 0);
    if (left.length) rest.push(...newsPages(first ? `${section.title} (이어서)` : section.title, left));
  }
  if (noteCard) embeds.push(noteCard);
  return [{ body: payload(lead + pageLink(message), embeds), ids: [] }, ...rest];
}

function newsPages(title, rows) {
  return packLines(rows, { limit: LIST_PAGE, gap: '\n' }).map((page) => ({
    body: payload('', [{ title, description: page.text, color: COLORS.news }]),
    ids: [],
  }));
}

function renderList(message, lead) {
  const rows = [];
  for (const section of message.sections) {
    section.items.forEach((item, index) => {
      const heading = index === 0 ? `**${escapeDiscord(section.title)}**\n` : '';
      rows.push({ text: heading + itemText(item, true), item, newGroup: index === 0 });
    });
    if (section.more) rows.push({ text: `그 밖에 ${section.more}건이 더 있습니다.`, item: null });
  }
  const pages = packLines(rows, { limit: LIST_PAGE, gap: '\n', groupGap: '\n\n' });
  const notes = message.notes.map((note) => escapeDiscord(note.text));
  while (notes.join('\n').length > SHARE.note) notes.pop();
  // 읽지 못한 사이트의 주소. 링크는 escapeDiscord를 거치면 깨지므로 따로 붙인다.
  if (message.also) notes.unshift(`${escapeDiscord(message.also.text)}: ${message.also.links.filter((one) => webUrl(one.url)).map((one) => linked(one.label, one.url)).join(' · ')}`);
  const color = message.kind === 'programs' ? COLORS.program : COLORS.benefit;
  return pages.map((page, index) => {
    const isLast = index === pages.length - 1;
    const count = pages.length > 1 ? ` (${index + 1}/${pages.length})` : '';
    const embeds = [{ title: message.title + count, description: page.text, color }];
    if (isLast && notes.length) embeds.push({ description: notes.join('\n'), color: COLORS.note });
    return {
      body: payload(index === 0 ? lead + pageLink(message) : '', embeds),
      ids: page.rows.map((row) => row.item?.id).filter(Boolean),
    };
  });
}

// 실패한 답을 사람이 할 일로 바꾼다. gone이면 주소를 바꿀 때까지 다시 보내지 않는다.
function explain(result) {
  if ([401, 404, 410].includes(result.status)) {
    return {
      gone: true, reason: '디스코드 웹후크가 없어졌습니다.',
      fix: '디스코드의 채널 설정 > 연동 > 웹후크에서 새로 만들고 .env의 DISCORD_WEBHOOK_URL을 바꿔 주세요.',
    };
  }
  return { reason: result.reason, fix: '다음 실행에서 다시 보냅니다. 계속되면 디스코드 상태와 인터넷 연결을 확인해 주세요.' };
}

export const discord = {
  name: 'discord',
  label: '디스코드',
  toward: '디스코드로',
  isSet: (settings) => Boolean(settings.DISCORD_WEBHOOK_URL),
  address: (settings) => settings.DISCORD_WEBHOOK_URL,
  render: renderDiscord,
  toText: (body) => [body.content, ...body.embeds.flatMap((embed) => [embed.title, embed.description])].filter(Boolean).join('\n\n'),
  gapMs: 500,
  async open({ settings }) {
    if (ADDRESS.test(settings.DISCORD_WEBHOOK_URL)) return { ok: true };
    return {
      ok: false, gone: true, reason: 'DISCORD_WEBHOOK_URL이 디스코드 웹후크 주소의 모양이 아닙니다.',
      fix: '디스코드의 채널 설정 > 연동 > 웹후크에서 "웹후크 URL 복사"로 받은 주소를 통째로 넣어 주세요.',
    };
  },
  async send(body, { settings, fetch, sleep, journal, timeoutMs }) {
    const url = new URL(settings.DISCORD_WEBHOOK_URL);
    // wait=true가 없으면 디스코드가 저장에 실패해도 성공이라고 답한다.
    url.searchParams.set('wait', 'true');
    const result = await deliver(url.href, {
      body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, fetch, sleep, journal, timeoutMs,
    });
    return result.outcome === 'failed' ? { ...result, ...explain(result) } : result;
  },
};
