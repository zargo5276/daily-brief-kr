// 마감일이 있는 지원금을 달력 파일(.ics, RFC 5545)로 만든다. 사흘 전 아침 9시에 알린다.
import { addDays } from '../core/time.js';

const MAX_BYTES = 75; // 줄바꿈을 뺀 한 줄의 길이
const encoder = new TextEncoder();

// 글자 수가 아니라 바이트로 접는다. 한글은 한 글자가 3바이트고, 글자 가운데를 자르면 깨진다.
export function foldLine(line) {
  const out = [];
  let current = '';
  let size = 0;
  for (const letter of line) {
    const bytes = encoder.encode(letter).length;
    if (size + bytes > MAX_BYTES) {
      out.push(current);
      current = ' '; // 이어지는 줄은 공백 하나로 시작하고, 그것도 길이에 든다
      size = 1;
    }
    current += letter;
    size += bytes;
  }
  out.push(current);
  return out.join('\r\n');
}

const escapeText = (text) => String(text ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '');
const compact = (date) => date.replaceAll('-', '');

function eventOf(item, stamp) {
  const { date } = item.deadline;
  const link = URL.canParse(item.link) ? new URL(item.link).href : '';
  const notes = [item.agency, item.verdict === 'check' && item.reason ? `확인할 것: ${item.reason}` : '', item.deadline.text ? `신청 기한: ${item.deadline.text}` : '', link ? `원문: ${link}` : '', '신청하기 전에 원문에서 조건과 마감일을 확인해 주세요.'];
  return [
    'BEGIN:VEVENT',
    // 같은 지원금의 같은 마감이면 늘 같은 이름이라, 파일을 다시 가져와도 일정이 겹치지 않는다.
    `UID:${item.id.replace(/[^\w.-]/g, '-')}-${compact(date)}@daily-brief-kr`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${compact(date)}`,
    `DTEND;VALUE=DATE:${compact(addDays(date, 1))}`,
    `SUMMARY:${escapeText(`[마감] ${item.title}`)}`,
    `DESCRIPTION:${escapeText(notes.filter(Boolean).join('\n'))}`,
    ...(link ? [`URL:${link}`] : []),
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(`마감 3일 전: ${item.title}`)}`,
    'TRIGGER:-P2DT15H',
    'END:VALARM',
    'END:VEVENT',
  ];
}

// 해당하는 것만 넣는다. 확인 필요도 넣으려면 verdicts에 'check'를 더한다. 넣을 것이 없으면 null.
export function buildCalendar(items, { now, verdicts = ['match'] }) {
  const events = items.filter((item) => verdicts.includes(item.verdict) && item.deadline?.status === 'dated' && item.deadline.date >= now.date);
  if (!events.length) return null;
  const stamp = `${now.iso.replace(/[-:]/g, '').slice(0, 15)}Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//daily-brief-kr//KO', 'CALSCALE:GREGORIAN', ...events.flatMap((item) => eventOf(item, stamp)), 'END:VCALENDAR'];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
