// 검사에서 함께 쓰는 지어낸 자료. 인터넷과 AI를 쓰지 않는다.
import { deflateRawSync } from 'node:zlib';
import { loadModelsConfig } from '../../src/models/index.js';
import { createCache } from '../../src/models/cache.js';
import { now } from '../../src/core/time.js';

export const NOW = now('2030-03-10T00:00:00Z');
export const TODAY = NOW.date;

const base = loadModelsConfig();
export const config = {
  ...base,
  companies: [
    { key: 'acme', name: 'Acme', tier: 'main', prefixes: ['acme/'] },
    { key: 'birch', name: 'Birch', tier: 'main', prefixes: ['birch/'] },
    { key: 'cedar', name: 'Cedar', tier: 'other', prefixes: ['cedar/'], aliases: ['Cedar Labs'] },
  ],
  aliases: { _설명: '', 'Beta Nine': 'birch/beta-9-preview' },
  sites: { official: ['acme.com', 'cedar.com'], press: ['press.com'] },
  news: { days: 3, feeds: [{ name: 'Acme 소식', company: 'acme', kind: 'rss', url: 'https://acme.com/rss' }] },
};

export const listing = (id, name, date, { input = 2, output = 10, out = ['text'], open = false, slug, index, ...rest } = {}) => ({
  id,
  name,
  created: Date.parse(`${date}T12:00:00Z`) / 1000,
  canonical_slug: slug ?? `${id}-${date.replaceAll('-', '')}`,
  pricing: { prompt: String(input / 1e6), completion: String(output / 1e6) },
  architecture: { output_modalities: out },
  is_open_weight: open,
  ...(index ? { benchmarks: { artificial_analysis: { intelligence_index: index } } } : {}),
  ...rest,
});

export function memoryStore(value = {}) {
  return {
    value,
    get() { return structuredClone(this.value); },
    set(next) { this.value = structuredClone(next); },
  };
}

export const memoryCache = (at = NOW.iso, store = memoryStore()) => createCache(store, Date.parse(at));

export const OFF = { enabled: false, blocked: null, failures: [], ask: async () => { throw new Error('꺼진 AI를 불렀습니다.'); } };

// answers: {질문 이름: 답 또는 (옵션) => 답}
export function fakeClaude(answers) {
  const calls = [];
  return {
    enabled: true, blocked: null, failures: [], calls,
    async ask(options) {
      calls.push(options);
      const answer = answers[options.label];
      return (typeof answer === 'function' ? answer(options) : answer) ?? null;
    },
  };
}

export function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const title = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(title.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(title.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, title, data);
    centrals.push(central, title);
    offset += 30 + title.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
