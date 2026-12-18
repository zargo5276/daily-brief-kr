// AI 회사의 공식 소식. 제목, 날짜, 주소는 받은 그대로 쓰고 AI는 한국어 제목과 중요도만 답한다.
import { addDays, isDate } from '../core/time.js';
import { cleanAnswer, clip, decodeEntities, htmlToText, onlyKnownNumbers, tidy } from './text.js';

const MODEL_NAMES = /\b(?:gpt|chatgpt|codex|sora|claude|gemini|gemma|veo|imagen|lyria|nano banana|llama|muse|grok|mistral|voxtral|deepseek|qwen)\b|\b(?:gpt|qwen|llama|gemma)[-\d]/i;
const MODEL_WORDS = /\b(?:models?|reasoning|api|benchmarks?)\b|모델|추론/i;
const RELEASE_WORDS = /\b(?:introduc\w+|launch\w*|releas\w+|announc\w+|unveil\w*|now available|general(?:ly)? availab\w+|meet|preview)\b|출시|공개/i;

const pick = (block, tag) => {
  const found = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  if (!found) return '';
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(found[1]);
  return cdata ? cdata[1] : decodeEntities(found[1]);
};

const safeLink = (value) => {
  try {
    const url = new URL(decodeEntities(value).trim());
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
};

// 원문 페이지에 보이는 날짜와 맞도록 글에 적힌 날짜를 그대로 쓴다. 시간대가 없으면 한국 시각으로 읽는다.
function writtenDate(text) {
  const clean = tidy(text);
  if (isDate(clean)) return { date: clean, at: `${clean}T00:00:00Z` };
  const hasZone = /(?:Z|GMT|UTC|[A-Z]{3}|[+-]\d{2}:?\d{2})$/.test(clean);
  const value = Date.parse(hasZone ? clean : `${clean.replace(' ', 'T')}+09:00`);
  if (Number.isNaN(value)) return null;
  const at = new Date(value).toISOString();
  return { date: hasZone ? at.slice(0, 10) : clean.slice(0, 10), at };
}

// RSS와 Atom을 함께 읽는다. 서버가 적은 형식 이름은 틀릴 때가 있어 내용만 본다.
export function parseFeed(xml) {
  const items = [];
  for (const [, , block] of String(xml ?? '').matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const atomLink = /<link\b(?=[^>]*\brel=["']alternate["'])[^>]*\bhref=["']([^"']+)["']/i.exec(block) ?? /<link\b[^>]*\bhref=["']([^"']+)["']/i.exec(block);
    const url = safeLink(pick(block, 'link') || atomLink?.[1] || '');
    const when = writtenDate(pick(block, 'pubDate') || pick(block, 'published') || pick(block, 'updated') || pick(block, 'dc:date'));
    const title = htmlToText(pick(block, 'title'));
    if (title && url && when) items.push({ title, url, summary: clip(htmlToText(pick(block, 'description') || pick(block, 'summary')), 300), ...when });
  }
  return items;
}

// 괄호의 짝을 세어 start에서 시작하는 JSON 객체 하나를 잘라 낸다.
function cutObject(text, start) {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '\\') i += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
}

// Anthropic은 회사 소식 RSS가 없다. 소식 페이지에 박혀 있는 기사 자료(제목, 날짜, 주소 끝부분)를 읽는다.
export function parseAnthropicNews(html, pageUrl = 'https://www.anthropic.com/news') {
  let data = '';
  for (const [, piece] of String(html ?? '').matchAll(/self\.__next_f\.push\(\[1,\s*("(?:[^"\\]|\\.)*")\]\)/g)) {
    try {
      data += JSON.parse(piece);
    } catch {
      // 읽지 못한 조각은 건너뛴다. 전부 실패하면 아래에서 0건이 된다.
    }
  }
  const links = [...String(html ?? '').matchAll(/href="([^"#?]+)"/g)].map(([, href]) => href);
  const found = new Map();
  for (const match of data.matchAll(/\{"_id":"[^"]*","_type":"article",/g)) {
    let article;
    try {
      article = JSON.parse(cutObject(data, match.index));
    } catch {
      continue;
    }
    const slug = article.slug?.current;
    if (!slug || !article.title || !isDate(article.publishedOn)) continue;
    // 주소를 짐작해 만들지 않는다. 기사마다 앞부분이 달라, 같은 페이지의 링크에서 찾고 없으면 목록 주소를 쓴다.
    const href = links.find((link) => link.endsWith(`/${slug}`));
    const url = href ? safeLink(new URL(href, pageUrl).href) : '';
    const item = { title: htmlToText(article.title), url: url || pageUrl, summary: clip(htmlToText(article.summary), 300), date: article.publishedOn, at: `${article.publishedOn}T00:00:00Z` };
    const kept = found.get(slug);
    if (!kept || (!kept.summary && item.summary)) found.set(slug, item);
  }
  return [...found.values()];
}

// 켜진 피드를 모두 읽는다. 하나가 실패해도 나머지는 쓴다. failed는 읽지 못한 수.
export async function loadNews(http, feedConfig, issues) {
  const feeds = feedConfig.feeds.filter((feed) => feed.enabled !== false);
  let failed = 0;
  const lists = await Promise.all(feeds.map((feed) => issues.run(feed.name, async () => {
    const body = await http.getText(feed.url, { timeoutMs: 30_000 });
    const items = feed.kind === 'anthropic' ? parseAnthropicNews(body, feed.url) : parseFeed(body);
    if (items.length === 0) throw new Error('글을 하나도 읽지 못했습니다. 페이지의 모양이 바뀌었을 수 있습니다.');
    return items
      .filter((item) => !(feed.skipLinks ?? []).some((part) => item.url.includes(part)))
      .filter((item) => !feed.onlyModels || MODEL_NAMES.test(`${item.title} ${item.summary}`))
      .map((item) => ({ ...item, company: feed.company, source: feed.name }));
  }, null, { fix: '하루 이틀 이어지면 config/feeds.json의 주소가 지금도 맞는지 확인해 주세요.' })));
  for (const list of lists) if (list === null) failed += 1;
  return { items: lists.flatMap((list) => list ?? []), failed, total: feeds.length };
}

export function isAboutModels(item) {
  const text = `${item.title} ${item.summary}`;
  return MODEL_NAMES.test(text) || MODEL_WORDS.test(text);
}

function ruleImportance(item) {
  // "이름 4: 설명"처럼 모델 이름과 번호로 시작하는 제목은 그 모델을 내놓는 글이다.
  const leads = /^(?:the )?[\w. -]{2,30}\d(?:\.\d+)?\s*[:–—]/i.test(item.title);
  if (MODEL_NAMES.test(item.title) && (leads || RELEASE_WORDS.test(item.title))) return 3;
  return MODEL_NAMES.test(item.title) || RELEASE_WORDS.test(item.title) ? 2 : 1;
}

// AI가 없을 때의 이름표. 모델을 내놓는 글이면 새 모델, 아니면 소식.
function ruleKind(item) {
  return ruleImportance(item) === 3 ? '새 모델' : '회사 소식';
}

// 오늘과 그 앞 days일 안의, 모델이나 제품을 말하는 글만. 두 블로그에 함께 실린 글은 하나로 친다.
export function selectRecent(items, { today, days, companies }) {
  const since = addDays(today, -days);
  const tomorrow = addDays(today, 1);
  const seen = new Set();
  return items
    .filter((item) => item.date >= since && item.date <= tomorrow && isAboutModels(item))
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter((item) => {
      const title = `title:${item.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`;
      // 주소를 찾지 못해 목록 주소를 쓴 글끼리는 주소가 같아도 다른 글이다.
      const keys = item.url.endsWith('/news') ? [title] : [title, item.url.replace(/\/$/, '')];
      const isNew = keys.every((key) => !seen.has(key));
      keys.forEach((key) => seen.add(key));
      return isNew;
    })
    .map((item) => {
      const company = companies.find((one) => one.key === item.company);
      return { ...item, company: { key: item.company, name: company?.name ?? item.company, tier: company?.tier ?? 'other' } };
    });
}

// 알림에서 "새 기능: …"처럼 앞에 붙이는 이름표.
export const NEWS_KINDS = ['새 모델', '새 기능', '가격', '정책', '보안', '연구', '회사 소식'];

const SCHEMA = {
  type: 'object',
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['n', 'title', 'short', 'kind', 'what', 'importance'],
        properties: {
          n: { type: 'integer' },
          title: { type: 'string' },
          short: { type: 'string' },
          kind: { type: 'string', enum: NEWS_KINDS },
          what: { type: 'string' },
          importance: { type: 'integer' },
        },
      },
    },
  },
};

const SYSTEM = `AI 회사의 공식 소식 목록을 한국어 독자에게 전하는 편집자다. 독자는 AI를 일상에서 쓰는 사람이고 개발자가 아니다.
소식마다 여섯 가지를 답한다.
- n: 소식의 번호 그대로.
- title: 무슨 일인지 알 수 있는 한국어 한 줄. 40자 안팎. 제품과 모델의 이름은 원래 글자대로 쓴다.
- short: 알림에 쓸 아주 짧은 제목. 한글로 16자 안쪽, 제품 이름과 핵심만, 명사로 끝낸다.
- kind: 새 모델, 새 기능, 가격, 정책, 보안, 연구, 회사 소식 가운데 하나. 새 제품이나 앱 기능은 새 기능이다.
- what: 그것이 무엇을 하는지 한국어로 아주 짧게. 15자 안쪽, 명사로 끝낸다(예: 실시간 음성 대화 모델, Mac 화면을 보고 조작). 글에 없으면 빈 글.
- importance: 3은 누구나 쓸 수 있는 주력 모델이나 큰 제품의 출시. 2는 쓰는 사람에게 영향이 있는 새 기능, 값, 정책, 특정 분야용 모델. 1은 그 밖(연구, 협업, 행사, 채용, 고객 사례).
지킬 것.
- 제목과 요약에 적힌 것만 쓴다. 숫자는 글에 적힌 모양 그대로만 쓰고, 단위를 바꿔야 하면 숫자를 빼고 쓴다.
- 과장하는 말과 느낌표를 쓰지 않는다.
- "그 밖의 회사"의 글은, Anthropic·OpenAI·Google의 대표 모델과 견줄 대화형 모델을 낸 소식일 때만 3을 준다.`;

// 소식에 한국어 제목과 중요도를 붙이고 늘어놓는다. 이미 물어본 글은 저장한 답을 쓴다.
export async function describeNews(items, { claude, cache }) {
  const kept = cache.get('news')?.value ?? {};
  // 이름표(kind)가 없는 옛 답은 한 번 다시 묻는다.
  const keptFor = (item) => (kept[`${item.url} ${item.title}`]?.kind ? kept[`${item.url} ${item.title}`] : null);
  const answers = new Map(items.filter(keptFor).map((item) => [item, keptFor(item)]));
  const asked = items.filter((item) => !answers.has(item)).slice(0, 30);
  if (claude.enabled && asked.length > 0) {
    const prompt = `소식 ${asked.length}건이다. 모두 답한다.\n\n${JSON.stringify(asked.map((item, i) => ({
      n: i + 1, 회사: item.company.name, 구분: item.company.tier === 'main' ? '주요 회사' : '그 밖의 회사', 날짜: item.date, 제목: item.title, 요약: item.summary,
    })), null, 1)}`;
    const reply = await claude.ask({ label: '소식 제목', system: SYSTEM, prompt, schema: SCHEMA, timeoutMs: 120_000 });
    for (const row of reply?.items ?? []) {
      const item = asked[row.n - 1];
      if (item && !answers.has(item)) answers.set(item, checkAnswer(row, item));
    }
  }
  const described = items.map((item) => {
    const answer = answers.get(item);
    return {
      title: item.title,
      titleKo: answer?.title || null,
      // 짧은 제목이 없으면 비워 둔다. 알림은 들어가는 다른 꼴을 고르고, 잘라서 싣지 않는다.
      short: answer?.short || '',
      kind: answer?.kind || ruleKind(item),
      what: answer?.what || '',
      summary: item.summary,
      company: item.company,
      source: item.source,
      date: item.date,
      url: item.url,
      importance: answer?.importance ?? ruleImportance(item),
      by: answer ? 'ai' : 'rule',
    };
  });
  if (answers.size > 0) {
    const recent = [...answers].map(([item, answer]) => [`${item.url} ${item.title}`, answer]);
    cache.set('news', Object.fromEntries([...recent, ...Object.entries(kept)].slice(0, 100)));
  }
  return described
    // 그 밖의 회사의 글은 AI가 큰 소식이라고 본 것만. AI가 없으면 가릴 수 없어 뺀다.
    .filter((item) => item.company.tier === 'main' || (item.by === 'ai' && item.importance === 3))
    .sort((a, b) => b.importance - a.importance || b.date.localeCompare(a.date) || (a.company.tier === 'main' ? 0 : 1) - (b.company.tier === 'main' ? 0 : 1));
}

function checkAnswer(row, item) {
  const source = `${item.title} ${item.summary}`;
  const usable = (text, max) => {
    const clean = cleanAnswer(text, max);
    return clean && /[가-힣]/.test(clean) && onlyKnownNumbers(clean, source) ? clean : '';
  };
  return {
    title: usable(row.title, 110),
    short: usable(row.short, 34),
    kind: NEWS_KINDS.includes(row.kind) ? row.kind : ruleKind(item),
    what: usable(row.what, 30),
    importance: [1, 2, 3].includes(row.importance) ? row.importance : ruleImportance(item),
  };
}
