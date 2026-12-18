// 지원금 글에서 "누구를 위한 것인지"를 나타내는 낱말과, 사람이 거기에 드는지 정하는 방법.
//
// 정부 조건표는 담당자가 전부 켜 두거나 하나만 켜 둔 것이 많아, 글에 적힌 대상을 함께 봐야 한다.
// state는 'yes'(든다), 'no'(들지 않는다), 'assumed'(적지 않아 아닌 것으로 본다), 'unknown'(모른다)을 돌려준다.

const fromTrait = (...codes) => (person) => {
  const values = codes.map((code) => person.traits[code]);
  if (values.includes(true)) return 'yes';
  if (values.includes(null)) return 'unknown';
  return values.includes('assumed-no') ? 'assumed' : 'no';
};
const rare = () => 'assumed';

// 나이가 [min, max]에 드는 사람이 집에 있는가. 나이를 모르면 모른다고 한다.
const aged = (min, max, { self = true, kids = true } = {}) => (person) => {
  const fits = (ages) => ages.max >= min && ages.min <= max;
  if (kids && person.children.some((child) => fits(child.ages))) return 'yes';
  if (self && person.ages && fits(person.ages)) return 'yes';
  if (kids && max <= 24 && person.hasKids === true && !person.childCount) return 'unknown';
  if (kids && max <= 24 && person.hasKids === null) return 'unknown';
  if (self && !person.ages) return 'unknown';
  return 'no';
};

// 자녀가 있으면 자녀의 성별을 모르므로 아니라고 하지 않는다.
const gendered = (wanted) => (person) => {
  if (person.gender === wanted) return 'yes';
  if (person.gender === null || person.children.length) return 'unknown';
  return 'no';
};

const parents = (person) => {
  if (person.hasKids === true) return 'yes';
  return person.hasKids === null ? 'unknown' : person.hasKids === false ? 'no' : 'assumed';
};

// ask는 모를 때 물어볼 질문의 이름(questions.js), code는 조건표의 같은 항목이다.
export const GROUPS = [
  { key: 'disabled', label: '장애인', code: 'JA0328', pattern: /(?<!비)장애인|장애아|장애\s*학생|장애\s*청소년|장애\s*여성|장애\s*청년|장애의?\s*정도|농아인|(?:시각|청각|발달|지적|자폐성?|뇌병변|신장|언어)\s*장애|장애를\s*가진|특수\s*교육\s*(?:대상|학생)/, state: fromTrait('JA0328') },
  { key: 'veteran', label: '국가보훈대상자', code: 'JA0329', pattern: /국가\s*유공|보훈|참전|독립\s*유공|유공자|민주화\s*운동|고엽제|상이\s*(?:군경|등급|자)|제대\s*군인|의사상자|특수\s*임무|전몰|순직|애국지사|보국수훈|무공수훈|병역명문가|재일학도의용군/, state: fromTrait('JA0329') },
  { key: 'farmer', label: '농업인', code: 'JA0313', pattern: /농업인|농가|농민|농어[민가]|농어업인|영농|농업경영|농업법인|귀농|후계농|청년농|농작물|농작업|경작(?:하는|자|\s*농)|농사|벼\s*재배|재배\s*(?:농|하는|면적)|과수|시설\s*하우스|비료|농기계|농약|농산물\s*(?:생산|출하)|쌀\s*전업|친환경\s*인증|작목반/, state: fromTrait('JA0313', 'JA0315') },
  { key: 'livestock', label: '축산업인', code: 'JA0315', pattern: /축산|한우|젖소|양돈|양계(?!약)|낙농|가축|사육\s*(?:농|하는|두수)|양봉|염소|말산업/, state: fromTrait('JA0315') },
  { key: 'fisher', label: '어업인', code: 'JA0314', pattern: /어업인|어업\s*(?:경영|종사|허가|면허)|(?<![가-힣])어가|어선|어민|수산업|귀어|양식\s*(?:어업|장|업)|선원|해녀|나잠|맨손\s*어업|수산공익|어촌계/, state: fromTrait('JA0314') },
  { key: 'forester', label: '임업인', code: 'JA0316', pattern: /임업|산주|임산물|독림가|산림\s*(?:경영|소유)|임가/, state: fromTrait('JA0316') },
  { key: 'defector', label: '북한이탈주민', code: 'JA0402', pattern: /북한\s*이탈|탈북|새터민|납북|이산가족|국군포로/, state: fromTrait('JA0402') },
  { key: 'multicultural', label: '다문화 가족이나 외국인', code: 'JA0401', pattern: /다문화|이주\s*(?:여성|배경|민)|결혼\s*이민|외국인|이민자|난민|고려인|재외동포|중도입국/, state: fromTrait('JA0401') },
  { key: 'singleParent', label: '한부모·조손 가정', code: 'JA0403', pattern: /한부모|조손|미혼모|미혼부|모자\s*가정|부자\s*가정|청소년\s*부모/, state: fromTrait('JA0403') },
  { key: 'patient', label: '질병이 있는 사람', code: 'JA0330', pattern: /(?<![상전교])(?<!내원\s*)환자|환아|질환자|투석|진폐|한센|난치|중독자|희귀\s*(?:질환|병)|암\s*(?:진단|치료|생존)|감염인|결핵|에이즈|산정특례|치매\s*(?:어르신|노인|진단|치료)/, state: fromTrait('JA0330') },
  { key: 'victim', label: '피해를 입은 사람', pattern: /피해\s*(?:자|여성|아동|주민|학생|청소년|근로자|가정|가구|농가|임차인|이주|사실|를?\s*입은)|이재민|범죄\s*피해|성폭력|성매매|가정폭력|학대\s*(?:피해|아동)|재난을?\s*(?:당|입)|침수|화재\s*(?:피해|로\s*인)/, state: rare },
  { key: 'protected', label: '보호아동, 자립준비청년, 노숙인 같은 처지의 사람', pattern: /가정\s*위탁|위탁\s*(?:아동|가정|부모)|보호\s*아동|보호\s*대상\s*아동|보호\s*종료|보호\s*연장|자립\s*준비\s*청년|시설\s*(?:퇴소|입소|보호)|퇴소\s*(?:아동|청소년|자|장애인|예정)|소년소녀\s*(?:가정|가장)|그룹홈|공동생활가정|학교\s*밖|(?<!졸음\s*)쉼터|가출\s*청소년|위기\s*(?:청소년|아동)|고립[·\s]*은둔|가족\s*돌봄\s*청[소년]|경계선\s*지능|출소|수형|보호관찰|노숙/, state: rare },
  { key: 'unpaid', label: '임금을 받지 못했거나 일터가 문을 닫은 근로자', pattern: /체불|도산|퇴직\s*(?:근로자|자|예정)/, state: (person) => (person.traits.JA0327 === true ? 'unknown' : 'assumed') },
  { key: 'debtor', label: '빚을 갚지 못하고 있는 사람', pattern: /연체자|채무\s*조정|개인\s*회생|파산|신용\s*(?:불량|유의|도\s*판단)|과중\s*채무/, state: rare },
  { key: 'adoption', label: '입양 가정', code: 'JA0303', pattern: /입양/, state: rare },
  { key: 'pregnant', label: '임신이나 출산', code: 'JA0302', pattern: /임산부|임신|산모|출산|산후|신생아|미숙아|태아|모유|수유부|분만|출생\s*(?:신고|아|축하|일|한)|첫만남|첫돌/, state: fromTrait('JA0302', 'JA0303') },
  { key: 'fertility', label: '난임 부부', code: 'JA0301', pattern: /난임|불임|난자|정자\s*냉동|가임력/, state: fromTrait('JA0301') },
  { key: 'marriage', label: '결혼을 앞두었거나 신혼인 부부', pattern: /결혼(?!\s*이민)|혼인|신혼|예비\s*부[부모]|웨딩/, state: (person) => {
    if (person.traits.JA0301 === true || person.newlywed === true) return 'yes';
    if (person.marital === 'married') return person.newlywed === null ? 'unknown' : 'no';
    return person.marital === null ? 'unknown' : 'assumed';
  } },
  { key: 'business', label: '사업자나 창업자', pattern: /소상공인|자영업|사업자\s*등록|사업주|(?<!이)상인(?!\s*접객)|창업자|창업\s*(?:기업|희망|예정|지원|자금|준비)|예비\s*창업|중소기업(?!\s*(?:에\s*)?(?:재직|근무|취업|근로|청년|.{0,12}(?:재직|근로|근무)))|중소기업자|기업체|업체|(?<!영)업소|음식점|점포|법인|공장|제조업|수출\s*기업|스타트업을/, state: (person) => (person.business === true ? 'yes' : person.business === false ? 'no' : 'assumed') },
  { key: 'occupation', label: '정해진 직업이나 일터의 사람', pattern: /공무원(?!\s*(?:시험|채용))|공무직|군인|군무원(?!\s*채용)|장병|병사|현역|군\s*복무|예비군|사회복무|소방관|소방\s*공무원|의용소방|경찰관|교직원|교원|교사|종사자|사회복지사|요양보호사|예술인|체육인|운동\s*선수|국가대표|체육\s*(?:특기|꿈나무)|연구자|연구원|연구자|과학기술인|건설\s*(?:일용|근로|노동)|광업|광산|폐광|탄광|무역\s*관련|일용\s*근로|택시|운수|화물\s*(?:운송|운전|차주|기사)|버스\s*(?:기사|운전)|산재\s*(?:근로|환자|보험)|의료인|간호사|학예사|뮤지션|해설사(?!\s*(?:양성|모집))|문화예술\s*단체|활동가|봉사자|자원\s*봉사|이[·\s]*통장|통[·\s]*(?:리[·\s]*)?[이반]장|통장\s*(?:자녀|협의)|주민자치|배달\s*(?:노동|종사)|이동\s*노동|플랫폼|특수고용|노무\s*제공|프리랜서|방과후\s*강사|강사|해외\s*파견|(?<![가-힣])작가|기초의원/, state: rare },
  { key: 'bereaved', label: '장례를 치르는 유족', pattern: /유[가]?족|(?<!보)장제|장례|사망(?!\s*(?:보험|\s*시))|화장(?:장|\s*장려|\s*비|\s*지원)|묘지|봉안|분묘|개장|무연고/, state: rare },
  { key: 'parent', label: '아이를 키우는 집', ask: 'children', pattern: /육아|양육|학부모|(?<!노)부모(?!님|와|\s*중|\s*부양|\s*급여)|자녀|보육(?!\s*센터)|어린이집|유치원|아이\s*돌봄|돌봄\s*교실|영유아|영아|유아|아동(?!\s*안전)/, state: parents },
  { key: 'multiChild', label: '다자녀 가구', code: 'JA0411', pattern: /다자녀|(?:둘|셋|넷|두|세|네|[2-5])\s*(?:째|자녀|아이|명\s*이상(?:의)?\s*(?:미성년\s*)?자녀)|자녀\s*(?:가\s*)?[2-5]\s*(?:명|인)/, state: fromTrait('JA0411') },
  { key: 'threeGen', label: '3대가 함께 사는 집', code: 'JA0414', pattern: /3\s*(?:대|세대)\s*(?:이상|가|가정|가구)|효도|효행|효자|부모님?\s*(?:를|을)?\s*부양|노부모|직계\s*존속을/, state: fromTrait('JA0414') },
  { key: 'moved', label: '새로 이사 온 집', code: 'JA0413', pattern: /전입\s*(?:세대|자|가구|학생|한|하여|축하|장려|주민|청년|신고\s*(?:한|후))|새로\s*이사|귀향|이주\s*정착|이사\s*온/, state: fromTrait('JA0413') },
  { key: 'women', label: '여성', ask: 'gender', pattern: /여성(?!\s*(?:가족|친화|폭력))|여학생|여대생|부녀자/, state: gendered('F') },
  { key: 'men', label: '남성', ask: 'gender', pattern: /남성|아빠|남학생/, state: gendered('M') },
  { key: 'alone', label: '1인 가구', code: 'JA0404', pattern: /1인\s*가구|독거|홀로\s*(?:사는|거주)|혼자\s*(?:사는|거주)|고독사|홀몸/, state: fromTrait('JA0404') },
  { key: 'elder', label: '어르신', pattern: /어르신|노인(?!\s*(?:장기요양|(?:및|·)?\s*(?:어린이)?\s*시설))|경로|고령자|고령층|기초연금|실버|시니어|장수\s*(?:수당|축하)|백세|치매/, state: aged(60, 200, { kids: false }) },
  { key: 'youth', label: '청년', pattern: /청년(?!\s*(?:농|어업|후계|창업농))/, state: aged(18, 49) },
  { key: 'teen', label: '청소년', pattern: /청소년(?!\s*부모)|아동[·,‧\s]*청소년/, state: aged(9, 24) },
  { key: 'child', label: '아이', pattern: /어린이(?!집|\s*시설)|초등|신입생|입학|취학/, state: aged(0, 18) },
  { key: 'infant', label: '영유아', pattern: /영유아|영아|미취학/, state: aged(0, 6) },
  { key: 'school', label: '초·중·고 학생', code: 'JA0317', pattern: /초[·,\s‧]*중[·,\s‧]*고|초등학[생교]|중학[생교]|고등학[생교]|고교|중[·,\s‧]*고교?생|중고생/, state: (person, text = '') => {
    // "고등학교 1학년"처럼 한 학교만 적혀 있으면 그 학교에 다니는 아이가 있는지 본다.
    const named = /초[·,\s‧]*중|중[·,\s‧]*고/.test(text) ? [] : [['JA0317', /초등학[생교]/], ['JA0318', /(?<!초등\S*)중학[생교]/], ['JA0319', /고등학[생교]|고교/]].filter(([, pattern]) => pattern.test(text)).map(([code]) => code);
    const codes = named.length ? named : ['JA0317', 'JA0318', 'JA0319'];
    if (fromTrait(...codes)(person) === 'yes' || person.children.some((child) => codes.includes(child.school))) return 'yes';
    if (person.hasKids === null || (person.hasKids === true && !person.childCount)) return 'unknown';
    return 'no';
  } },
  { key: 'college', label: '대학생', code: 'JA0320', pattern: /대학생|대학원|대학(?:교)?에?\s*(?:재학|입학|신입)|대학\s*\(?교?\)?\s*재학|학부생|로스쿨/, state: (person) => {
    const own = fromTrait('JA0320')(person);
    if (own === 'yes' || person.children.some((child) => child.yearAge >= 19 && child.yearAge <= 24)) return own === 'yes' ? 'yes' : 'unknown';
    return own;
  } },
  { key: 'jobseeker', label: '구직자', code: 'JA0327', ask: 'job', pattern: /구직|미취업|실업|취업\s*(?:준비|희망|취약)|취준|실직|경력\s*(?:단절|보유)/, state: fromTrait('JA0327') },
  { key: 'worker', label: '직장인', code: 'JA0326', ask: 'job', pattern: /근로자|직장인|재직|노동자|근무(?:하는|\s*중|자)|(?<!미)취업자|육아\s*휴직|사업장에|일하는\s*(?:만|청년|사람|국민|시민|도민|저소득|가구|수급)|근로\s*소득이?\s*(?:있|발생)|근로\s*활동/, state: fromTrait('JA0326') },
  { key: 'houseless', label: '무주택', code: 'JA0412', pattern: /무주택|(?:공공|영구|국민|매입|전세|행복)\s*임대|임대\s*주택\s*(?:공급|입주|지원)|행복주택|특별\s*공급/, state: fromTrait('JA0412') },
  { key: 'welfare', label: '기초생활수급자나 차상위계층', ask: 'welfare', pattern: /수급(?:권)?자|차상위|생계\s*급여|의료\s*급여|주거\s*급여|교육\s*급여|국민\s*기초\s*생활|기초\s*생활\s*(?:보장|수급)|기초\s*수급/, state: (person) => {
    if (person.welfare === 'basic') return 'yes';
    if (person.welfare === 'none') return 'no';
    return person.welfare === null ? 'unknown' : 'yes';
  } },
  { key: 'lowIncome', label: '저소득층', ask: 'income', pattern: /저소득|소득이?\s*낮은|생활이?\s*어려운|생계가?\s*(?:어려|곤란)|가정\s*형편/, state: (person) => {
    if (person.welfare === 'basic' || person.welfare === 'near' || person.welfare === 'partial') return 'yes';
    if (person.percent === null) return 'unknown';
    return person.percent <= 50 ? 'yes' : person.percent <= 80 ? 'unknown' : 'no';
  } },
];

export const GROUP_BY_KEY = new Map(GROUPS.map((group) => [group.key, group]));

// 뜻이 넓어, 들어도 그것만으로 자격이 있다고 볼 수 없는 것
export const BROAD = new Set(['women', 'men', 'youth', 'elder', 'parent', 'teen', 'child', 'jobseeker', 'worker', 'houseless']);

// 글에 있지만 조건 파일로는 알 수 없는 조건. 있으면 "확인 필요"로 두고 무엇을 볼지 알린다.
export const OPEN_CONDITIONS = [
  ['맞벌이처럼 낮에 아이를 볼 사람이 없는지', /양육\s*공백/],
  ['거주 기간', /(?:\d+|일|이|삼|육)\s*(?:년|개월|월)\s*(?:이상|이전|전)\s*(?:부터)?\s*(?:계속|연속)?\s*(?:하여|해서)?\s*.{0,12}(?:주민등록|거주|주소)|(?:거주|주소|주민등록).{0,20}\d+\s*(?:년|개월|월|일)\s*(?:이상|이전|전|경과)|계속\s*(?:하여|해서)?\s*(?:거주|주소)|거주\s*기간/],
  ['재산이나 건강보험료', /(?<!지식|산업)재산(?!\s*권)|자산(?!\s*관리)|건강\s*보험료|보험료\s*(?:본인|납부|기준)/],
  ['소득 기준', /소득\s*(?:기준|인정액|요건|수준|금액|이|분위)|연\s*소득|연간\s*소득|총\s*급여|월평균|월급여|학자금\s*지원\s*\d*\s*구간|기초연금/],
  ['월세·전세 계약', /월세|임차|전세|임대차|보증금|세입자/],
  ['대출이 있는지', /대출\s*(?:을|받|자|이자|잔액|금)|채무|연체|신용\s*(?:회복|등급|점수)/],
  ['건강 상태나 등급', /진단(?:을|받|서|\s*기준)|장기\s*요양|등급\s*(?:판정|자|을|이)|질환|증상|처방|수술|거동|정서[·\s]*(?:행동)?적|부적응|과의존|우울|불안|어려움이\s*있|검진\s*결과|이용이\s*어려운|인지\s*저하/],
  ['근무 조건', /근속|고용\s*보험|재직\s*기간|\d+\s*(?:년|개월)\s*이상\s*(?:근무|재직|근로)|주\s*\d+\s*시간|정규직|계약직/],
  ['성적, 추천, 응시 같은 조건', /성적|입상|대회|추천(?!\s*인원)|수상|자격증|응시(?!료)|시험|합격|학점|평점|경진/],
  ['가지고 있는 차, 땅, 반려동물 같은 것', /소유|보유|면허\s*(?:를\s*)?소지|자동차|차량|경유차|전기차|이륜차|반려|길고양이|유기견|빈집|농지|토지|건물|건축물|주택을|단독\s*주택|공동\s*주택|아파트|보일러|지하수|정화조|태양광|슬레이트|텃밭을/],
  ['갑작스러운 어려움이 있었는지', /위기\s*(?:사유|상황|가구|가정)|긴급|실직|폐업|휴업|체납|단전|단수/],
  ['가입이나 이용 여부', /가입자|가입한|가입\s*(?:대상|기간|중)|이용자|회원|수강|카드\s*(?:발급|를\s*소지)|계좌|(?:구직|실업)\s*급여/],
  ['사는 동네가 정해져 있는지', /사업\s*대상\s*지역|(?<!각\s*)지역\s*주민(?!이면|\s*(?:누구|모두))|소재지|주변\s*(?:지역|마을)|인근|상수원|보호구역|소음|댐|발전소\s*주변|비행장|접경|도서\s*지역|섬\s*지역|농어?촌\s*지역|해당\s*(?:읍|면|동)|[가-힣]{1,4}(?:읍|면|[0-9]*동)\s*(?:에|내|주민|관내|거주)/],
  ['기르는 작물이나 가축', /재배|사육하|작물|품목|종자|시설\s*원예|과수|화훼|직불|목적물/],
  ['장애의 종류와 정도', /(?:시각|청각|발달|지적|자폐성?|뇌병변|신장|언어|중증|심한)\s*장애|장애의?\s*정도|휠체어|보장구/],
  ['휴직이나 휴가를 쓰는지', /육아\s*휴직|출산\s*(?:전후)?\s*휴가|돌봄\s*휴[가직]/],
  ['졸업이나 재학 여부', /졸업|(?<!수)수료|중퇴|학력|재학|휴학/],
  ['정해진 날의 기준', /공고일\s*(?:기준|현재)|기준일/],
];
