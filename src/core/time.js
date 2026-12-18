// 날짜와 시각. 컴퓨터의 시간대와 상관없이 늘 한국 시각이다.
const KST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function currentInstant(env) {
  const fixed = env.BRIEF_NOW?.trim();
  if (!fixed) return new Date();
  // 시간대를 적지 않은 값을 그대로 읽으면 컴퓨터마다 다른 시각이 된다. 한국 시각으로 본다.
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(fixed);
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(fixed) && !dateOnly;
  const instant = new Date(dateOnly ? `${fixed}T00:00:00+09:00` : hasZone ? fixed : `${fixed}+09:00`);
  if (Number.isNaN(instant.getTime())) {
    throw new Error('BRIEF_NOW를 읽지 못했습니다. 2026-12-31T07:00처럼 적어 주세요.');
  }
  return instant;
}

// instant를 주면 그 순간을, 주지 않으면 지금(또는 BRIEF_NOW)을 한국 시각으로 바꾼다.
export function now(instant, env = process.env) {
  const at = instant === undefined ? currentInstant(env) : new Date(instant);
  if (Number.isNaN(at.getTime())) throw new Error('읽을 수 없는 시각입니다.');
  const korea = new Date(at.getTime() + KST_MS);
  const date = korea.toISOString().slice(0, 10);
  return {
    date,
    hour: korea.getUTCHours(),
    minute: korea.getUTCMinutes(),
    year: korea.getUTCFullYear(),
    month: date.slice(0, 7),
    label: `${korea.getUTCMonth() + 1}월 ${korea.getUTCDate()}일 ${WEEKDAYS[korea.getUTCDay()]}요일`,
    iso: at.toISOString(),
  };
}

function toUtc(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return null;
  const at = new Date(`${date}T00:00:00Z`);
  // 2월 31일처럼 달력에 없는 날은 다음 달로 넘어가므로 다시 적어 견준다.
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === date ? at.getTime() : null;
}

export function isDate(date) {
  return toUtc(date) !== null;
}

// a에서 b까지의 날수. 오늘과 마감일을 주면 남은 날이 된다. 날짜가 아니면 null.
export function daysBetween(a, b) {
  const from = toUtc(a);
  const to = toUtc(b);
  return from === null || to === null ? null : Math.round((to - from) / DAY_MS);
}

export function addDays(date, days) {
  const at = toUtc(date);
  return at === null ? null : new Date(at + days * DAY_MS).toISOString().slice(0, 10);
}
