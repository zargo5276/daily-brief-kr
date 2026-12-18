// 조건 파일에 비어 있어 "확인 필요"로 남은 지원금이 많을 때, 답하면 가장 많이 가려지는 것부터 묻는다.
// 한꺼번에 많이 물으면 아무것도 답하지 않게 되므로 하루에 두 개만 묻는다.
import { ANSWER, TRAIT_LABEL } from './person.js';

export const QUESTIONS_PER_DAY = 2;
export const SKIP = '답하지 않음'; // 고르면 다시 묻지 않는다. 조건은 모르는 것으로 남는다

const yesNo = ['예', '아니오', SKIP];
const BIRTH = '태어난 해';

const QUESTIONS = {
  [BIRTH]: { text: '태어난 해가 언제인가요? 나이를 정한 지원금이 많습니다.', input: 'year', example: '1990' },
  [ANSWER.income]: { text: '가구 소득이 기준 중위소득의 어느 구간인가요? 건강보험료 고지서나 복지로의 모의 계산으로 알 수 있습니다.', options: ['50% 이하', '51~75%', '76~100%', '101~200%', '200% 초과', SKIP] },
  [ANSWER.welfare]: { text: '기초생활수급자나 차상위계층으로 정해져 있나요?', options: ['생계·의료급여', '주거·교육급여', '차상위', '아님', SKIP] },
  [ANSWER.childYears]: { text: '자녀가 태어난 해를 적어 주세요. 여럿이면 쉼표로 나눕니다.', input: 'years', example: '2015, 2018' },
  [ANSWER.children]: { text: '키우는 자녀가 있거나 임신 중인가요?', options: ['있음', '없음', SKIP] },
  [ANSWER.marital]: { text: '혼인 상태가 어떻게 되나요?', options: ['미혼', '기혼', '이혼·사별', SKIP] },
  [ANSWER.gender]: { text: '성별이 어떻게 되나요? 한쪽만 받는 지원금을 가립니다.', options: ['여성', '남성', SKIP] },
  [ANSWER.houseless]: { text: '함께 사는 가족 모두 집을 가지고 있지 않은가요?', options: yesNo },
  [ANSWER.alone]: { text: '주민등록에 혼자만 올라 있나요?', options: yesNo },
  [ANSWER.moved]: { text: '최근 1년 안에 지금 사는 시·군·구로 이사해 전입 신고를 했나요?', options: yesNo },
  [ANSWER.threeGen]: { text: '조부모, 부모, 자녀처럼 세 세대 이상이 함께 사나요?', options: yesNo },
  [ANSWER.newlywed]: { text: '혼인 신고를 한 지 7년이 지나지 않았나요?', options: yesNo },
  [ANSWER.business]: { text: '사업자등록을 했거나 창업을 준비하고 있나요?', options: yesNo },
  [ANSWER.job]: { text: '지금 주로 하는 일이 무엇인가요?', options: ['직장인', '구직 중', '대학생', '그 밖', SKIP] },
};

// 답이 어떤 글에만 영향을 주는지. 여기 없는 답(하는 일, 자녀, 혼인 등)은 전체 판정을 바꿀 수 있다.
const TOUCHES = {
  [ANSWER.income]: /소득|중위|저소득/, [ANSWER.welfare]: /수급|차상위|저소득|취약/, [ANSWER.childYears]: /자녀|아동|유아|출생|학생|세 (?:이하|미만)/,
  [ANSWER.gender]: /여성|남성|성별/, [ANSWER.houseless]: /주택|세대주|임차|전세|월세/, [ANSWER.alone]: /1인|혼자|단독|독거/,
  [ANSWER.moved]: /전입|이사|거주|이주/, [ANSWER.threeGen]: /세대|부양|조부모/, [ANSWER.newlywed]: /신혼|혼인|결혼/,
};

/**
 * 질문의 답을 둘로 나눈다. 답을 하나 할 때마다 저장한 판정을 모두 버리지 않기 위해서다.
 * wide는 전체를 다시 봐야 하는 답, narrow(글)은 그 글의 판정에 영향을 줄 수 있는 답이다.
 * "답하지 않음"은 조건을 바꾸지 않고, "아니오"는 적지 않은 것과 같게 보므로 어느 쪽에도 넣지 않는다.
 */
export function splitAnswers(answers = {}) {
  const told = Object.entries(answers).filter(([, value]) => value !== SKIP);
  const narrow = told.filter(([key]) => Object.hasOwn(TOUCHES, key));
  return {
    wide: told.filter(([key, value]) => !Object.hasOwn(TOUCHES, key) && value !== false),
    narrow: (text) => narrow.filter(([key]) => TOUCHES[key].test(text)),
  };
}

const traitQuestion = (label) => ({ text: `본인이나 가구가 "${label}"에 해당하나요?`, options: yesNo });
const TRAITS = new Set(Object.values(TRAIT_LABEL));

const definitionOf = (key) => (Object.hasOwn(QUESTIONS, key) ? QUESTIONS[key] : null) ?? (TRAITS.has(key) ? traitQuestion(key) : null);

/**
 * entries는 [{unknown:[], assumed:[], open}]. open이면 아직 확인 필요로 남은 것이고,
 * assumed는 "적지 않았으니 아닐 것"이라고 보고 뺀 특성의 번호다.
 * affects는 그 답으로 달라질 수 있는 지원금의 수다.
 */
export function pickQuestions(entries, profile, { limit = QUESTIONS_PER_DAY } = {}) {
  const answers = profile.answers ?? {};
  const unknown = new Map();
  const assumed = new Map();
  const count = (map, key) => {
    if (!Object.hasOwn(answers, key) && definitionOf(key)) map.set(key, (map.get(key) ?? 0) + 1);
  };
  for (const entry of entries) {
    if (entry.open) for (const key of new Set(entry.unknown ?? [])) count(unknown, key);
    // 여러 특성 가운데 하나만 맞으면 되는 것은 무엇을 물을지 알 수 없어 세지 않는다.
    else if (entry.assumed?.length === 1) count(assumed, TRAIT_LABEL[entry.assumed[0]]);
  }
  const sorted = (map) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
  // 모르는 것을 먼저 묻고, 남는 자리에만 "아닐 것"으로 본 것을 확인한다.
  return [...sorted(unknown), ...sorted(assumed)].slice(0, limit).map(([key, affects]) => {
    const { text, options = [], input = 'choice', example = '' } = definitionOf(key);
    return { key, text, options: [...options], input, example, affects };
  });
}

// 답을 조건에 더한 새 조건을 돌려준다. 정한 모양이 아니면 무엇이 틀렸는지 적은 오류를 낸다.
export function applyAnswer(profile, key, value, { year = new Date().getFullYear() } = {}) {
  const definition = definitionOf(key);
  if (!definition) throw new Error('모르는 질문입니다.');
  const text = String(value ?? '').trim();
  if (definition.options) {
    if (!definition.options.includes(text)) throw new Error(`${definition.options.join(', ')} 가운데 하나를 골라 주세요.`);
    return withAnswer(profile, key, text === '예' ? true : text === '아니오' ? false : text);
  }
  if (text === SKIP) return withAnswer(profile, key, SKIP);
  const years = text.split(/[\s,]+/).filter(Boolean).map((word) => (/^(?:19|20)\d{2}년?$/.test(word) ? Number(word.slice(0, 4)) : NaN));
  if (!years.length || years.some((one) => !(one >= 1900 && one <= year + 1))) throw new Error(`네 자리 해로 적어 주세요. 예: ${definition.example}`);
  if (key === BIRTH) return { ...profile, birthYear: years[0] };
  return withAnswer(profile, key, years.join(', '));
}

const withAnswer = (profile, key, value) => ({ ...profile, answers: { ...profile.answers, [key]: value } });
