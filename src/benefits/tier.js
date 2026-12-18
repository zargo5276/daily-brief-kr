// 지원금의 쓸모를 셋으로 나눈다.
//   money    갚지 않는 돈: 수당, 이용권, 요금과 세금 감면, 장학금, 보험
//   support  생활에 도움이 되는 서비스와 빌려주는 돈: 취업, 교육, 상담, 의료, 돌봄, 주거, 대출
//   info     그 밖의 것: 견학, 시설 이용과 입장료 할인, 안내, 인증
//
// 자료의 지원유형만으로는 나눌 수 없다. 골프장 할인과 전기요금 감면이 같은 "현금(감면)"이고, 체험관 견학이 "기타(교육)"이다.
export const TIERS = ['money', 'support', 'info'];

const VISIT = /견학|관람|체험관|생태체험|운전체험|현장\s*체험(?!\s*학습)|체험\s*교육|전시관|박물관|미술관|수목원|동물원|골프|휴양림|휴양콘도|야영장|대피소|캠핑|입장료?|입장요금|이용\s*요금|이용료|대관|주차|체력단련|체육시설|수영장|관광|투어|랜드\b|문화유산|공연|텃밭/;
const NOTICE = /인증|안내|정보\s*(?:제공|망)|홍보|열람|증명서|모니터링|신고|심사|특허|상표|지재권|지식재산|변리사|검정|등록료|수수료|자원봉사|대장정|공모|경진/;
const FEE = /수수료|등록료|심사료|특허|상표|지재권|지식재산|저작권|품종보호/;
const WORK = /일자리|조사원|감시원|관리단|지원단|예방단|일경험|인턴/;
const MONEY = /^(?:현금$|이용권|현금\s*\((?:감면|장학금|보험)\))/;
const HELP = /^(?:서비스|의료|상담|기타\s*\((?:교육|상담)\)|기술지원|현물|현금\s*\(융자\))/;
const MONEY_WORDS = /안전\s*보험|상품권|수당|장려금|지원금|보조금|장학|월세\s*(?:한시\s*)?지원|현금|급여|캐시백|크레딧|바우처|이용권|환급|요금\s*(?:할인|감면|면제)|비용?\s*지원/;
const HELP_WORDS = /특별공급|고쳐|고치기|기숙사|학교|주거|주택|임대|전세|월세|대출|보증|융자|취업|구직|채용|창업|교육|강좌|훈련|상담|의료|건강|진료|검진|접종|치료|재활|돌봄|보육|금연|법률|구제|피해|심리|자립|복지/;

// 감면 대상이 아닌 사람도 이용할 수 있는 병원처럼, 글에 일반인은 혜택이 없다고 적힌 것
const NO_GAIN = /일반\s*(?:국민|인|시민|주민)[^.\n]{0,20}(?:혜택|감면|지원|할인)\s*(?:이\s*)?없음/;

export function tierOf({ title = '', kinds = [], target = '' }) {
  if (VISIT.test(title)) return 'info';
  if (WORK.test(title) || NO_GAIN.test(target)) return 'support';
  if (kinds.some((kind) => MONEY.test(kind))) return FEE.test(title) && !/의료|시험|응시/.test(title) ? 'info' : 'money';
  if (NOTICE.test(title) && !/의료|진료|취업|일자리|상담/.test(title)) return 'info';
  if (kinds.some((kind) => HELP.test(kind))) return 'support';
  if (MONEY_WORDS.test(title) && !/대출|융자/.test(title)) return 'money';
  return HELP_WORDS.test(title) ? 'support' : 'info';
}
