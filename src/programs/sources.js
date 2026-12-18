// 청년 프로그램 사이트의 목록과 글을 읽는다. 사이트마다 모양이 달라 읽는 법(kind)을 하나씩 둔다.
//
// 목록에서 얻는 것: 글의 열쇠, 제목, 주소, (있으면) 기관과 마감일.
// 글에서 얻는 것: 본문, (있으면) 모집기간, 활동기간, 지역, 신청 주소.
// 날짜가 칸으로 없는 사이트는 본문을 읽은 AI가 마감일을 찾는다.
import { decodeEntities } from '../benefits/boards.js';
import { isDate } from '../core/time.js';

const BODY_MAX = 2_000;

const withoutCode = (html) => String(html ?? '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
export const plain = (html) => decodeEntities(withoutCode(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// 줄을 살려 글만 남긴다. 그림만 있는 글은 빈 글이 된다.
export function textOf(html) {
  const text = decodeEntities(withoutCode(html)
    .replace(/[\r\n]+/g, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '));
  return text.split('\n').map((line) => line.replace(/[\u200b\ufeff]/g, '').replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, BODY_MAX);
}

// "2026.12.19", "2026-12-19", "26-12-19" → 2026-12-19
export function readDay(text) {
  const found = /(\d{2}|\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/.exec(String(text ?? ''));
  if (!found) return '';
  const year = found[1].length === 2 ? `20${found[1]}` : found[1];
  const day = `${year}-${found[2].padStart(2, '0')}-${found[3].padStart(2, '0')}`;
  return isDate(day) ? day : '';
}

// "26-12-03 ~ 26-12-24" → { start, end }. 끝만 있는 "~ 2026.12.19"도 읽는다.
export function readRange(text) {
  const [left = '', right] = String(text ?? '').split(/~|∼|〜/);
  if (right === undefined) return { start: readDay(left), end: '' };
  return { start: readDay(left), end: readDay(right) };
}

const absolute = (href, base) => (href && URL.canParse(href, base) ? new URL(decodeEntities(href), base).href : '');

// 정의 목록(<dt>이름</dt><dd>값</dd>)이나 표(<th>이름</th><td>값</td>)의 칸.
function fieldsOf(html) {
  const fields = {};
  for (const [, name, value] of withoutCode(html).matchAll(/<(?:dt|th)\b[^>]*>([\s\S]*?)<\/(?:dt|th)\s*>\s*<(?:dd|td)\b[^>]*>([\s\S]*?)<\/(?:dd|td)\s*>/gi)) {
    const key = plain(name);
    if (key && !(key in fields)) fields[key] = { text: plain(value), href: /href\s*=\s*["']([^"']+)["']/i.exec(value)?.[1] ?? '' };
  }
  return fields;
}

// class 이름으로 상자를 찾아 짝이 맞는 닫는 꼬리표까지 자른다.
function boxByClass(html, name) {
  const source = withoutCode(html);
  const open = new RegExp(`<(div|td|section|article)\\b[^>]*class\\s*=\\s*["'][^"']*\\b${name}\\b[^"']*["'][^>]*>`, 'i').exec(source);
  if (!open) return '';
  const tag = new RegExp(`<(/?)${open[1]}\\b[^>]*>`, 'gi');
  tag.lastIndex = open.index + open[0].length;
  let depth = 1;
  for (let found = tag.exec(source); found; found = tag.exec(source)) {
    depth += found[1] ? -1 : 1;
    if (!depth) return source.slice(open.index + open[0].length, found.index);
  }
  return '';
}

// ---- 젊프(대구청년커뮤니티포털). 여러 기관이 직접 올린다. search_flag=1이 "진행중"만 보여 준다.

const dgjump = {
  pageUrl: (source, page) => {
    const url = new URL(source.url);
    url.searchParams.set('page', String(page));
    return url.href;
  },
  maxPages: 15,
  readList(html, source) {
    const items = [];
    for (const [block] of withoutCode(html).matchAll(/<li\b[^>]*class\s*=\s*["'][^"']*\bgal_list\b[\s\S]*?<\/li\s*>/gi)) {
      const href = /href\s*=\s*["']([^"']*participation_view\?ap_seq=(\d+)[^"']*)["']/i.exec(block);
      const title = plain(/<p\b[^>]*class\s*=\s*["']tit["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '');
      if (!href || !title) continue;
      const hash = plain(/<p\b[^>]*class\s*=\s*["']hash["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '');
      const [org = '', dates = ''] = hash.split(/\s:\s/);
      const link = new URL(`participation_view?ap_seq=${href[2]}`, source.url).href;
      items.push({ key: href[2], title, org: org.trim(), link, applyEnd: readRange(dates.split('|')[0]).end });
    }
    return items;
  },
  readPost(html, base) {
    const fields = fieldsOf(html);
    const apply = readRange(fields['모집일시']?.text);
    const activity = readRange(fields['활동기간']?.text);
    return {
      org: fields['기관명']?.text ?? '',
      applyStart: apply.start, applyEnd: apply.end,
      activity: [activity.start, activity.end].filter(Boolean).join(' ~ '),
      region: fields['지역']?.text ?? '',
      applyLink: absolute(fields['신청링크']?.href, base),
      body: textOf(boxByClass(html, 'view_txt')),
    };
  },
};

// ---- 청년센터 프로그램 목록(달서구 청년센터 모양). pro_status=ongoing이 "모집중"만 보여 준다.

const youthCenter = {
  pageUrl: (source, page) => {
    const url = new URL(source.url);
    url.searchParams.set('page', String(page));
    return url.href;
  },
  maxPages: 5,
  readList(html, source) {
    const items = [];
    for (const [block] of withoutCode(html).matchAll(/<div\b[^>]*class\s*=\s*["']cv_post["'][\s\S]*?<\/a>/gi)) {
      const href = /href\s*=\s*["']([^"']*\/program\/view\/(\d+)\/?[^"']*)["']/i.exec(block);
      const title = plain(/class\s*=\s*["']cv_post_tit["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '');
      if (!href || !title) continue;
      const org = plain(/class\s*=\s*["']cv_post_name["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '');
      const dates = readRange(plain(/class\s*=\s*["']cv_post_date["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? ''));
      items.push({ key: href[2], title, org, link: absolute(href[1], source.url), applyStart: dates.start, applyEnd: dates.end });
    }
    return items;
  },
  readPost(html) {
    const fields = fieldsOf(html);
    const apply = readRange(fields['모집기간']?.text);
    const activity = readRange(fields['운영기간']?.text);
    return {
      applyStart: apply.start, applyEnd: apply.end,
      activity: [activity.start, activity.end].filter(Boolean).join(' ~ '),
      body: textOf(boxByClass(html, 'cp_desc')),
    };
  },
};

// ---- 카페24 갤러리 게시판. 날짜 칸이 없어 본문에서 찾는다.

const cafe24Gallery = {
  maxPages: 1,
  readList(html, source) {
    const items = [];
    for (const [block] of withoutCode(html).matchAll(/<li\b[^>]*class\s*=\s*["'][^"']*\bxans-record-[\s\S]*?<\/li\s*>/gi)) {
      const subject = /<p\b[^>]*class\s*=\s*["']subject["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '';
      const href = /href\s*=\s*["']([^"']*\/article\/[^"']*?\/(\d+)\/(\d+)\/?)["']/i.exec(subject);
      const title = plain(/<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(subject)?.[1] ?? '');
      if (!href || !title) continue;
      items.push({ key: `${href[2]}-${href[3]}`, title, org: source.name, link: absolute(href[1], source.url), postedAt: readDay(/작성일\s*:?\s*([\d-]+)/.exec(plain(block))?.[1]) });
    }
    return items;
  },
  readPost(html) {
    // 목록의 작성일은 주석 안에 숨어 있는 글이 있어 글에서 다시 읽는다.
    const postedAt = readDay(/작성일\s*:?\s*([\d-]{8,10})/.exec(plain(html))?.[1]);
    return { ...(postedAt ? { postedAt } : {}), body: textOf(boxByClass(html, 'detail')) };
  },
};

// ---- 공지 게시판. 운영 안내와 모집 글이 섞여 있어 AI가 가른다.

const noticeList = {
  maxPages: 1,
  readList(html, source) {
    const items = [];
    for (const [block] of withoutCode(html).matchAll(/<li\b[^>]*class\s*=\s*["'][^"']*\bnotice-item\b[\s\S]*?<\/li\s*>/gi)) {
      const href = /href\s*=\s*["']([^"']*\/view\?code=([\w-]+)[^"']*)["']/i.exec(block);
      const title = plain(/class\s*=\s*["']notice-title["'][^>]*>([\s\S]*?)<\/span>/i.exec(block)?.[1] ?? '');
      if (!href || !title) continue;
      items.push({ key: href[2], title, org: source.name, link: absolute(href[1], source.url), postedAt: readDay(plain(/class\s*=\s*["']notice-date["'][^>]*>([\s\S]*?)<\/span>/i.exec(block)?.[1] ?? '')) });
    }
    return items;
  },
  readPost(html) {
    return { body: textOf(boxByClass(html, 'noti-cont')) };
  },
};

// ---- 갤러리형 공지(대구광역시청년센터 모양). 목록에 접수기간이 있고, 제목은 목록에서 잘리므로 글에서 다시 읽는다.

const galleryNotice = {
  maxPages: 1,
  readList(html, source) {
    const items = [];
    for (const [block] of withoutCode(html).matchAll(/<li\b[^>]*class\s*=\s*["'][^"']*\bgallerylist01\b[\s\S]*?<\/li\s*>/gi)) {
      const href = /href\s*=\s*["']([^"']*[?&]num=(\d+)[^"']*)["']/i.exec(block);
      const title = plain(/<strong\b[^>]*>([\s\S]*?)<\/strong>/i.exec(block)?.[1] ?? '');
      if (!href || !title) continue;
      const text = plain(block);
      const apply = readRange(/접수기간\s*:?\s*([\d.()월화수목금토일\s~-]+)/.exec(text)?.[1]);
      const run = readRange(/진행기간\s*:?\s*([\d.()월화수목금토일\s~-]+)/.exec(text)?.[1]);
      items.push({ key: href[2], title, org: source.name, link: absolute(href[1], source.url), applyStart: apply.start, applyEnd: apply.end, activity: [run.start, run.end].filter(Boolean).join(' ~ ') });
    }
    return items;
  },
  readPost(html) {
    const title = plain(boxByClass(html, 'vtit')).replace(/^\[[^\]]*\]\s*/, '');
    return {
      ...(title ? { title } : {}),
      postedAt: readDay(/등록일자\s*([\d.]+)/.exec(plain(boxByClass(html, 'vinfo')))?.[1]),
      body: textOf(boxByClass(html, 'wrapcont')),
    };
  },
};

export const KINDS = { dgjump, 'youth-center': youthCenter, 'cafe24-gallery': cafe24Gallery, 'notice-list': noticeList, 'gallery-notice': galleryNotice };
