// 글 하나를 보내고, 그 글이 갔는지 세 가지로 답한다.
//
//   sent    상대가 받았다고 답했다
//   failed  받지 않은 것이 확실하다. 다시 보내도 두 번 가지 않는다
//   unsure  보냈는데 답을 듣지 못했다. 갔을 수도 있다
//
// unsure인 글은 다시 보내지 않는다. 디스코드, 슬랙, 카카오톡의 이 방식에는 "방금 그 글이 들어갔는지" 물어볼 방법이나
// 같은 글을 한 번만 받게 하는 번호가 없다. 답이 자꾸 늦는 날에 다시 보내면 같은 알림이 실행할 때마다 쌓인다.
// 빠졌을 때의 손해는 작다. 지원금은 목록과 페이지에 남아 있고, 글 전체를 outbox 폴더에 남겨 다음 알림에서 알린다.
import { request } from '../core/http.js';

const MAX_WAIT = 60_000;
const MAX_TRIES = 4;
const PAUSES = [2_000, 5_000, 10_000];

// 서버와 이어지기 전에 난 오류. 글이 나가지 않은 것이 확실하다.
const NEVER_LEFT = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'BAD_URL',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID',
]);
// 중간 서버가 "뒤쪽 서버의 답을 못 들었다"고 하는 번호. 뒤쪽은 이미 받았을 수 있다.
const LOST_BEHIND = new Set([504, 520, 522, 524]);
const TRY_AGAIN = new Set([429, 502, 503]);

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// journal.begin은 보내기 직전에, journal.end는 가지 않은 것이 확실할 때 부른다.
// 성공한 글은 부르는 쪽이 "보내는 중" 표시를 지우면서 알린 기록을 한 번에 적는다. 나눠 적으면 그 사이에
// 프로그램이 꺼졌을 때 간 글이 가지 않은 것으로 남는다. 표시가 남은 기록은 다음 실행이 unsure로 다룬다.
export async function deliver(url, { body, headers, fetch, sleep = sleepFor, journal = {}, timeoutMs } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    journal.begin?.();
    let failure;
    try {
      const response = await request(url, { method: 'POST', body, headers, fetch, retries: 0, redirect: 'manual', timeoutMs });
      return { outcome: 'sent', text: response.text(), pauseMs: pauseAfter(response.headers) };
    } catch (error) {
      failure = error;
    }

    const { status = 0, code = '', body: answer = null } = failure;
    const unsure = status ? LOST_BEHIND.has(status) : !NEVER_LEFT.has(code);
    if (unsure) return { outcome: 'unsure', status, code, reason: failure.message, answer };
    journal.end?.();

    const asked = status === 429 && Number.isFinite(answer?.retry_after) ? answer.retry_after * 1000 : failure.retryAfterMs;
    const waitMs = Math.ceil(asked ?? PAUSES[attempt] ?? PAUSES.at(-1));
    const worthRetry = TRY_AGAIN.has(status) || (status === 0 && code !== 'BAD_URL');
    if (!worthRetry || attempt + 1 >= MAX_TRIES || waitMs > MAX_WAIT) {
      return { outcome: 'failed', status, code, reason: failure.message, answer };
    }
    await sleep(waitMs);
  }
}

// 디스코드는 한도를 다 쓰면 다음 글까지 얼마나 쉬어야 하는지 성공한 답에 적어 준다.
function pauseAfter(headers) {
  if (headers.get('x-ratelimit-remaining') !== '0') return 0;
  const seconds = Number(headers.get('x-ratelimit-reset-after'));
  return Number.isFinite(seconds) ? Math.min(Math.ceil(seconds * 1000), MAX_WAIT) : 0;
}
