// 알림을 보낼 곳이 하나도 없을 때 글을 파일로 남긴다. 키 없이도 무엇이 올지 볼 수 있다.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { webUrl } from './text.js';

export function renderText(message) {
  const blocks = [message.lead];
  for (const section of message.sections) {
    const rows = section.items.map((item) => [
      `- ${item.label ? `${item.label}: ` : ''}${item.title}${item.meta.length ? ` (${item.meta.join(', ')})` : ''}`,
      item.note ? `  ${item.note}` : '',
      webUrl(item.link) ? `  ${webUrl(item.link)}` : '',
    ].filter(Boolean).join('\n'));
    blocks.push([
      `[${section.title}]`, ...section.lines, ...rows,
      section.more ? `그 밖에 ${section.more}건이 더 있습니다.` : '',
    ].filter(Boolean).join('\n'));
  }
  if (message.notes.length) blocks.push(message.notes.map((note) => note.text).join('\n'));
  if (message.link) blocks.push(`${message.link.label}: ${message.link.url}`);
  return blocks.join('\n\n');
}

// 한 번의 실행에서 나온 글은 파일 하나에 이어 적는다. 이름은 '2026-12-17_0703.txt'.
export function saveToOutbox(text, { dir, now, suffix = '' }) {
  mkdirSync(dir, { recursive: true });
  const clock = `${String(now.hour ?? 0).padStart(2, '0')}${String(now.minute ?? 0).padStart(2, '0')}`;
  const file = join(dir, `${now.date}_${clock}${suffix}.txt`);
  appendFileSync(file, `${text}\n\n----------------------------------------\n\n`, 'utf8');
  return file;
}

export const outbox = {
  name: 'outbox',
  label: '파일(outbox)',
  isSet: () => true,
  address: () => 'outbox',
  render: (message) => [{ body: { text: renderText(message) }, ids: [] }],
  toText: (body) => body.text,
  gapMs: 0,
  open: async () => ({ ok: true }),
  async send(body, context) {
    context.outboxFile = saveToOutbox(body.text, { dir: context.outboxDir, now: context.now });
    return { outcome: 'sent' };
  },
};
