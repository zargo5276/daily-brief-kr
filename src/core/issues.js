// 막힌 것을 모은다. 하나가 실패해도 나머지를 계속 만들기 위한 장치다.
import { safeReason } from './redact.js';

export function createIssues({ onAdd } = {}) {
  const list = [];

  function add({ name, reason, fix = '' }) {
    const issue = { name: safeReason(name), reason: safeReason(reason), fix: fix ? safeReason(fix) : '' };
    if (list.some((item) => item.name === issue.name && item.reason === issue.reason)) return;
    list.push(issue);
    onAdd?.(issue);
  }

  // fn이 실패하면 이유를 적고 fallback을 돌려준다. 오류에 fix가 있으면 그것이 더 정확하므로 앞세운다.
  async function run(name, fn, fallback = null, { fix = '' } = {}) {
    try {
      return await fn();
    } catch (error) {
      add({ name, reason: error ?? '', fix: error?.fix || fix });
      return fallback;
    }
  }

  return { run, add, list };
}
