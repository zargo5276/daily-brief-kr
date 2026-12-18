// 넣은 값이 실제로 통하는지 한 번 물어본다. 어디에도 글을 보내지 않고, AI에게 묻지도 않는다.
import { safeReason } from '../core/redact.js';
import { AppError } from './server.js';
import { KEY_REFUSED, recordCheck } from './verdicts.js';
import { forScreen } from './words.js';

const ONCE = { retries: 0, timeoutMs: 20_000 };

const CHECKS = {
  async DATA_GO_KR_KEY({ settings, http }) {
    const body = await http.getJson('https://api.odcloud.kr/api/gov24/v3/serviceList?page=1&perPage=1', { ...ONCE, headers: { Authorization: `Infuser ${settings.DATA_GO_KR_KEY}` } });
    if (!Array.isArray(body?.data)) throw new Error(body?.msg ?? '받은 자료의 모양이 다릅니다.');
    return `연결됐습니다. 정부 지원금 ${Number(body.totalCount).toLocaleString('ko-KR')}건을 볼 수 있습니다.`;
  },
  async AA_API_KEY({ settings, http }) {
    await http.getJson('https://artificialanalysis.ai/api/v2/language/models/free?page=1', { ...ONCE, headers: { 'x-api-key': settings.AA_API_KEY } });
    return '연결됐습니다. 종합 점수를 받을 수 있습니다.';
  },
  async DISCORD_WEBHOOK_URL({ settings, http }) {
    await http.getJson(settings.DISCORD_WEBHOOK_URL, ONCE); // 읽기만 하면 글이 가지 않는다.
    return '주소가 살아 있습니다. 글은 보내지 않았습니다.';
  },
  async AI({ settings, inspect }) {
    const claude = await inspect({ settings });
    if (!claude.installed || claude.loggedIn === false) throw Object.assign(new Error(claude.reason), { fix: claude.fix, rejected: true });
    if (claude.loggedIn === null) throw Object.assign(new Error('Claude Code는 있지만 로그인했는지 알 수 없습니다.'), { fix: '터미널에서 claude를 켜서 로그인되어 있는지 봐 주세요.' });
    return `Claude Code${claude.version ? ` ${claude.version}` : ''}에 로그인되어 있습니다. 사용량은 쓰지 않았습니다.`;
  },
};

// 상대가 그 값을 받아들이지 않았을 때의 말. 무엇이라고 답했는지는 따로 덧붙인다.
const REFUSED = {
  DATA_GO_KR_KEY: KEY_REFUSED,
  AA_API_KEY: { text: 'Artificial Analysis가 이 키를 받아들이지 않았습니다.', fix: '키를 다시 복사해 넣어 주세요.' },
  DISCORD_WEBHOOK_URL: { text: '디스코드에 이 주소가 없습니다.', fix: '디스코드의 채널 설정 > 연동 > 웹후크에서 주소를 다시 복사하거나 새로 만들어 넣어 주세요.' },
};
// 주소나 키가 틀렸을 때 오는 번호. 429(너무 잦음)와 500대(서버 고장)는 값이 틀렸다는 뜻이 아니다.
const REFUSED_STATUS = new Set([400, 401, 403, 404, 410]);

export const CHECKABLE = Object.freeze(Object.keys(CHECKS));

export async function checkKey(key, { settings, http, inspect }) {
  if (typeof key !== 'string' || !CHECKABLE.includes(key)) throw new AppError('이 값은 연결을 확인할 수 없습니다.');
  if (!settings[key]) throw new AppError('먼저 값을 넣고 저장해 주세요.');
  try {
    const text = await CHECKS[key]({ settings, http, inspect });
    recordCheck(key, settings[key], { result: 'ok' });
    return { ok: true, result: 'ok', text };
  } catch (error) {
    const reason = safeReason(error);
    if (error.rejected || REFUSED_STATUS.has(error.status)) {
      const words = error.rejected ? { text: reason, fix: forScreen(safeReason(error.fix)) } : { ...REFUSED[key] };
      recordCheck(key, settings[key], { result: 'rejected', ...words });
      return { ok: false, result: 'rejected', ...words, detail: error.rejected ? '' : reason };
    }
    recordCheck(key, settings[key], { result: 'unknown' });
    return {
      ok: false, result: 'unknown', text: '지금은 확인하지 못했습니다. 값이 틀렸다는 뜻은 아닙니다.', detail: reason,
      fix: forScreen(safeReason(error.fix || '저장은 되어 있습니다. 인터넷 연결을 보고 조금 뒤에 "연결 확인"을 눌러 주세요.')),
    };
  }
}
