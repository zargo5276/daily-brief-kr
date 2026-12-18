// 어떤 일을 겪어야 받는 지원. 조건 파일에 적을 일이 아니므로 "아니다"라고 빼지 않고, 그 일이 있을 때 볼 묶음으로 남긴다.

// 이 처지 때문에 빠진 것만 묶음에 넣는다. groups.js의 key와 조건표의 번호다.
export const EVENT_KEYS = new Set(['victim', 'patient', 'bereaved', 'unpaid', 'debtor', 'JA0330']);

const EVENTS = [
  [/장례|장제|유[가]?족|사망|화장|봉안|묘지/, '가족이 세상을 떠났다면'],
  [/성폭력|가정폭력|성매매|학대|스토킹|데이트\s*폭력|교제\s*폭력/, '폭력이나 학대 피해를 입었다면'],
  [/범죄|사기|보이스\s*피싱|불법\s*사금융|금융\s*피해/, '범죄 피해를 입었다면'],
  [/화재|불이\s*(?:나|났)/, '화재를 겪었다면'],
  [/재난|재해(?!\s*근로)|침수|이재민|태풍|호우|지진/, '재난 피해를 입었다면'],
  [/체불|도산|대지급금/, '임금을 받지 못했다면'],
  [/퇴직|실직|실업/, '일자리를 잃었다면'],
  [/연체|회생|파산|채무|신용\s*(?:불량|회복|유의)/, '빚을 갚기 어려워졌다면'],
  [/산재|산업\s*재해|재해\s*근로/, '일하다가 다치거나 병을 얻었다면'],
  [/치매/, '치매 진단을 받았다면'],
  [/암\s*(?:환자|진단|치료|생존)/, '암 진단을 받았다면'],
  [/결핵/, '결핵 진단을 받았다면'],
  [/중독/, '중독으로 어려움을 겪는다면'],
  [/환자|환아|질환|질병|투석|난치|병원|치료/, '병을 앓고 있다면'],
];

const ILLNESS = new Set(EVENTS.map(([, label]) => label).filter((label) => /진단|중독|병을/.test(label)));

// 사람이 글로 적어 둔 사정에 이 일이 나오는가. 나오면 그 지원은 AI가 글과 함께 다시 본다.
export function toldIn(notes, situation) {
  const told = EVENTS.filter(([pattern]) => pattern.test(notes ?? '')).map(([, label]) => label);
  return told.includes(situation) || (situation === '병을 앓고 있다면' && told.some((label) => ILLNESS.has(label))) || (situation === '피해를 입었다면' && /피해/.test(notes ?? ''));
}

const BY_KEY = {
  bereaved: '가족이 세상을 떠났다면', unpaid: '임금을 받지 못했다면', debtor: '빚을 갚기 어려워졌다면',
  patient: '병을 앓고 있다면', JA0330: '병을 앓고 있다면', victim: '피해를 입었다면',
};
const FAMILY = EVENTS[0][0];

// 제목에 적힌 일이 가장 정확하다. 대상 글에는 유족처럼 곁가지로 적힌 사람이 많아, 피해의 종류를 알아볼 때만 읽는다.
export function situationOf(title, target, keys = []) {
  const match = (text, events) => events.find(([pattern]) => pattern.test(text ?? ''))?.[1];
  const key = Object.keys(BY_KEY).find((one) => keys.includes(one));
  return match(title, EVENTS)
    ?? (key && key !== 'victim' ? BY_KEY[key] : null)
    ?? match(target, EVENTS.filter(([pattern]) => pattern !== FAMILY))
    ?? BY_KEY[key] ?? '피해를 입었다면';
}
