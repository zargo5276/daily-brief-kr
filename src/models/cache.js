// 받은 자료와 AI의 답을 data/models-cache.json에 잠시 둔다.
// 여기 있는 것은 다시 받으면 되는 것들이라 바로 적는다. "알렸다"는 기록은 여기에 두지 않는다.

const HOUR = 3_600_000;

export function createCache(store, nowMs) {
  const read = () => {
    const value = store?.get();
    return value && typeof value === 'object' ? value : {};
  };
  return {
    get(key) {
      const entry = read()[key];
      return entry && Number.isFinite(entry.at) ? entry : null;
    },
    set(key, value) {
      store?.set({ ...read(), [key]: { at: nowMs, value } });
    },
    ageHours(entry) {
      return (nowMs - entry.at) / HOUR;
    },
  };
}

// 최근에 받은 것이 있으면 그것을, 없으면 새로 받는다. 받다가 실패하면 마지막 값을 쓰고 issues에 그렇게 적는다.
// usable은 저장한 값을 지금도 쓸 수 있는지 보는 함수다. 설정이 바뀌어 뜻이 달라진 값을 쓰지 않게 한다.
export async function remember({ cache, key, hours, issues, name, fix = '', usable = () => true }, load) {
  const entry = cache.get(key);
  const kept = entry && usable(entry.value) ? entry : null;
  // 컴퓨터의 시계가 뒤로 간 경우에 앞날의 값을 계속 쓰지 않도록 0보다 작은 나이는 새로 받는다.
  if (kept && cache.ageHours(kept) < hours && cache.ageHours(kept) >= 0) return { value: kept.value, at: kept.at, stale: false };
  try {
    const value = await load();
    cache.set(key, value);
    return { value, at: null, stale: false };
  } catch (error) {
    issues.add({
      name,
      reason: kept ? `${error.message} 전에 받아 둔 값을 대신 씁니다.` : error.message,
      fix: error.fix || fix,
    });
    return kept ? { value: kept.value, at: kept.at, stale: true } : { value: null, at: null, stale: false };
  }
}
