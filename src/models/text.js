// 글을 다루는 작은 함수들. 자료에서 온 글은 모두 여기를 지나 한 줄짜리 글자로 바뀐다.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', copy: '©', reg: '®', trade: '™' };

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] !== '#') return NAMED[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  });
}

// 눈에 같아 보이는 줄표와 빈칸을 하나로 모은다. "GPT‑6"의 줄표는 흔한 줄표와 다른 글자라 그대로 두면 이름이 맞지 않는다.
export function tidy(text) {
  return String(text ?? '')
    .replace(/[\u2010\u2011\u2012\u2212]/g, '-')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function htmlToText(html) {
  // 피드의 설명은 HTML이 한 번 더 싸여 올 때가 있어, 특수 글자를 푼 뒤 태그를 지우고 다시 푼다.
  let text = decodeEntities(html);
  text = text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' ');
  return tidy(decodeEntities(text));
}

const isWide = (char) => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(char);

// 한글은 2, 영문과 숫자는 1로 센 너비.
export function widthOf(text) {
  let width = 0;
  for (const char of String(text ?? '')) width += isWide(char) ? 2 : 1;
  return width;
}

// 너비를 넘으면 낱말 사이에서 끊고 줄임표를 붙인다.
export function clip(text, max) {
  const clean = tidy(text);
  if (widthOf(clean) <= max) return clean;
  let cut = '';
  for (const char of clean) {
    if (widthOf(cut + char) > max - 1) break;
    cut += char;
  }
  const space = cut.lastIndexOf(' ');
  if (space > cut.length * 0.6) cut = cut.slice(0, space);
  return `${cut.replace(/[\s,.:;·-]+$/, '')}…`;
}

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function numbersIn(text) {
  return (tidy(text).match(/\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? []).map((value) => String(Number(value.replaceAll(',', ''))));
}

// AI의 답에 자료에 없는 숫자가 하나라도 있으면 거짓으로 본다.
// 자료가 낱말로 적은 숫자(three)와 달 이름(March)은 숫자로 옮겨 적어도 된다.
export function onlyKnownNumbers(answer, source) {
  const clean = tidy(source);
  const known = new Set(numbersIn(clean));
  for (const [, word] of clean.toLowerCase().matchAll(/\b([a-z]{3,9})\b/g)) {
    if (WORD_NUMBERS[word]) known.add(String(WORD_NUMBERS[word]));
    const month = MONTHS.indexOf(word.slice(0, 3));
    if (month >= 0 && /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/.test(word)) known.add(String(month + 1));
  }
  return numbersIn(answer).every((value) => known.has(value));
}

// AI가 쓴 짧은 글을 받아들일 모양으로 다듬는다. 주소나 태그가 들어 있으면 쓰지 않는다.
export function cleanAnswer(text, max) {
  if (typeof text !== 'string') return '';
  const clean = tidy(text);
  if (!clean || /https?:\/\/|www\.|<[a-z/]/i.test(clean)) return '';
  return clip(clean, max);
}

// "~습니다"로 끝나는 글에 마침표를 채운다. AI가 붙일 때도 있고 빠뜨릴 때도 있다.
export const withPeriod = (text) => (/다$/.test(text) ? `${text}.` : text);

// CSV를 {칸 이름: 값}의 배열로. 따옴표 안의 쉼표와 줄바꿈을 지킨다.
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header = [], ...body] = rows;
  return body.filter((cells) => cells.some(Boolean)).map((cells) => Object.fromEntries(header.map((name, i) => [name.trim(), cells[i] ?? ''])));
}
