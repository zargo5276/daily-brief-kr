// 지난 날짜의 기록. data/days-private.json과 data/days-public.json에 날마다 한 줄씩 쌓는다.
//
// data 폴더에 두는 까닭: GitHub에서 실행하면 끝날 때 만든 페이지가 모두 사라지고, 보관함(tools/vault.js)은 data만 옮긴다.
// 나만 보는 것과 공개용은 파일부터 나눈다. 공개용에는 판정 결과가 들어 있지 않다(view.js의 snapshot).
import { isDate } from '../core/time.js';

export const KEEP_DAYS = 90;
const MAX_BYTES = 4 * 1024 * 1024; // 날마다 실을 수 있는 건수가 정해져 있어 보통은 닿지 않는다.
const VERSION = 1;

export const historyName = (mode) => `days-${mode}`;
export const emptyHistory = () => ({ version: VERSION, days: [] });

const newestFirst = (a, b) => b.date.localeCompare(a.date);
const listOf = (saved) => (saved?.version === VERSION && Array.isArray(saved.days) ? saved.days : []);

// 최신 순서의 기록. 다른 종류의 페이지나 예시에서 온 것, 모양이 다른 것은 건너뛴다.
export function readHistory(store, { mode, demo = false }) {
  const seen = new Set();
  return listOf(store?.get()).filter((one) => {
    const good = one?.version === 1 && one.mode === mode && Boolean(one.demo) === demo && isDate(one.date) && !seen.has(one.date);
    if (good) seen.add(one.date);
    return good;
  }).sort(newestFirst);
}

// 오래된 것부터 버려 날수와 크기를 한도 안에 둔다. 가장 최근 하루는 늘 남긴다.
export function trimHistory(days, { keep = KEEP_DAYS, maxBytes = MAX_BYTES } = {}) {
  let size = 0;
  const fits = (one, at) => {
    size += Buffer.byteLength(JSON.stringify(one));
    return at === 0 || size <= maxBytes;
  };
  const sorted = [...days].sort(newestFirst).slice(0, keep);
  const end = sorted.findIndex((one, at) => !fits(one, at));
  return end < 0 ? sorted : sorted.slice(0, end);
}

// 오늘 것을 더한다. 오늘 두 번째 실행에서 지원금을 받지 못했으면 먼저 받은 것을 남긴다.
export function withToday(days, today) {
  const before = days.find((one) => one.date === today.date);
  const kept = !today.benefits && before?.benefits ? { ...today, benefits: before.benefits } : today;
  return trimHistory([kept, ...days.filter((one) => one.date !== today.date)]);
}

export const saveHistory = (store, days) => store?.set({ version: VERSION, days });

// 두 컴퓨터에서 따로 쌓인 기록을 합친다. 같은 날이 양쪽에 있으면 first의 것을 쓴다.
export function mergeHistory(first, second) {
  const days = listOf(first);
  const dates = new Set(days.map((one) => one.date));
  return { version: VERSION, days: trimHistory([...days, ...listOf(second).filter((one) => isDate(one?.date) && !dates.has(one.date))]) };
}
