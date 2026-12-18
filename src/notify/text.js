// 알림 글을 다듬는 도구. 글자 수를 맞추되 이모지나 한글을 중간에서 자르지 않는다.

const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏！-｠￠-￦]|\p{Extended_Pictographic}/u;

// 줄바꿈과 보이지 않는 글자(너비 없는 빈칸, 글 방향을 뒤집는 글자)를 없앤 한 줄.
// 이모지를 잇는 글자(U+200D)는 남긴다. 떼면 이모지 하나가 여럿으로 갈라진다.
export function oneLine(value) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[​⁠﻿‪-‮⁦-⁩]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
}

// 자료 글에 섞인 주소는 앞부분(https://)을 떼어 메신저가 링크로 바꾸지 않게 한다.
export function plainWords(value) {
  return oneLine(value).replace(/\b[a-z][a-z0-9+.-]*:\/\//gi, '');
}

function cut(text, limit, measure) {
  if (measure(text) <= limit) return text;
  if (limit < 1) return '';
  let kept = '';
  let used = 1; // 줄임표 자리
  for (const { segment } of graphemes.segment(text)) {
    const size = measure(segment);
    if (used + size > limit) break;
    kept += segment;
    used += size;
  }
  const space = kept.lastIndexOf(' ');
  const splitsWord = text[kept.length] !== ' ';
  if (splitsWord && space > kept.length * 0.6) kept = kept.slice(0, space);
  return `${kept.replace(/[\s,·(]+$/u, '')}…`;
}

// 길이는 JavaScript의 length(UTF-16)로 잰다. 서비스가 글자를 다르게 세더라도 이 값이 가장 크므로 한도를 넘지 않는다.
export const clip = (value, limit) => cut(oneLine(value), limit, (text) => text.length);

// 한글과 이모지는 두 칸, 영문과 숫자는 한 칸으로 잰 너비.
export function width(value) {
  let total = 0;
  for (const { segment } of graphemes.segment(String(value ?? ''))) total += WIDE.test(segment) ? 2 : 1;
  return total;
}
export const clipWidth = (value, limit) => cut(oneLine(value), limit, width);

// 웹 주소만 링크로 쓴다. 파일 경로나 너무 긴 주소는 null.
export function webUrl(value) {
  if (typeof value !== 'string' || value.length > 600) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return url.href.replace(/[()<>|\s*_`~\\]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

// '2026-12-17' → '12월 17일(목)'
export function dayLabel(date, { weekday = true } = {}) {
  const [year, month, day] = String(date).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return '';
  const name = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${month}월 ${day}일${weekday ? `(${name})` : ''}`;
}

export const hasText = (value) => oneLine(value) !== '';
