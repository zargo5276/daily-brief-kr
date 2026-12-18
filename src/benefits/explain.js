// 대상 글을 이 사람의 조건으로 빠짐없이 설명할 수 있는지 본다.
//
// 나이나 "구직자"처럼 넓은 조건 하나가 맞았다고 해당이라고 하면, 같은 글에 적힌 더 좁은 대상("분양계약자",
// "25km 떨어진 곳에서 구직활동을 한 사람")을 지나친다. 위험한 낱말의 목록을 만드는 것으로는 처음 보는 조건을 막지 못한다.
// 그래서 거꾸로 한다. 맞는 것과 아무 조건도 아닌 말을 지우고, 남는 말이 있으면 설명하지 못한 조건으로 본다.
import { BROAD, GROUPS } from './groups.js';
import { ageFits, agesIn, incomeLimitsIn, splitClauses } from './rules.js';

// 누구에게나 열려 있다는 말
export const UNIVERSAL = /누구(?:나|든)|전\s*국민(?!\s*건강)|국민\s*모두|모든\s*(?:국민|시민|도민|군민|구민|주민|사람|인원|소비자)|일반\s*(?:국민|시민|인)|주민\s*모두|제한\s*없음|^(?:대한민국\s*)?(?:국민|소비자|시민|도민|군민|구민|주민)(?:\s*(?:대상|등))?$/;

// 스스로 바라거나 할 수 있는지는 본인이 안다. 앞의 낱말이 "…하고", "…한 자"처럼 다른 조건이면 거기서 멈춘다.
const WISH = /(?:[가-힣A-Za-z·]*[^\s고며한된는던은인자중서층족년생,]\s+){0,4}[가-힣A-Za-z·]*\s*(?:(?<!지)원하|희망하|희망(?=\s*(?:자|국민|구직|청년|시민|주민))|관심\s*(?:이\s*)?있|고민하고\s*있|배우고자|참여하고자|이용하고자|방문하고자|신청하고자|신청한|신청하)(?:는|고자|시는|거나)?/g;

// 조건이 되지 않는 구절
const PHRASES = [
  /(?:「[^」]{2,40}」|[가-힣·]+(?:법률?|법)(?=\s*(?:제\d|에|상|시행|의\s*규정)))\s*(?:시행령|시행규칙)?\s*(?:제?\s*\d+\s*[조항호](?:의\s*\d+)?\s*)*(?:에서\s*정(?:하는|한)|의\s*규정)?\s*(?:에\s*(?:따른|따라|의한|의하여|의거|근거한|해당하는)|상의?)?/g,
  /\([^()]*(?:무관|예시|참고|참조|포함|기준|상이|지침|관계\s*없음|이하\s*같음)[^()]*\)/g,
  /^[[(<【「][^\])>】」]{1,24}[\])>】」]\s*/g, // 줄 앞의 [이름표]
  /^[^:：\d]{2,18}[:：]\s*/g,
  /\(?출생\s*연도[^)]*\)?/g,
  /(?:중소|중견)기업\s*(?=취업)/g,
  /(?:지원\s*대상과|위와)\s*(?:동일|같음)/g,
  /[^.,]{0,60}(?:지침|공고문?|요강|조례|계획서?|법령|규정|홈페이지)[^.,]{0,14}(?:따름|따라|의함|의거|참고|참조|확인|명시|기재|검색)[^.]*/g,
  /(?:나이|연령|성별|학력|전공|소득|경력|국적|자격|거주지|직업)[,·\s]*(?:등에?\s*)?(?:제한\s*없음|무관|관계\s*없이|상관\s*없이|불문)/g,
  /(?:신청|등본|주민등록|사업)?\s*(?:신청일|공고일|접수일|시행일|사업\s*시행\s*년도\s*1월\s*1일)\s*(?:현재|기준|당시)?/g,
  /(?:20\d{2}\s*년도?|당해\s*연도|당해년도|올해)(?:\s*기준)?/g,
  WISH,
  /(?:[가-힣]+(?:을|를|에|이)?\s+){0,4}(?:전념|근무|참여|활동|수강|이수)(?:이|가|을|를)?\s*(?:할\s*수\s*있는|가능한|가능)/g,
  /[^,.]{0,40}(?:상담|자문|교육|정보|안내|도움|향상)(?:을|를|이|가)?\s*필요(?:한|로\s*하는)/g,
  /책임감이?\s*(?:있|투철|강)[가-힣]*|성실[가-힣]*/g,
  /[^.]{0,40}(?:상이하|다를\s*수\s*있|변동\s*가능|달라질\s*수)[^.]*/g,
  /\(?자세한\s*(?:내용|사항)[^.]*/g,
  /[^,.]{0,20}기회[^,.]{0,14}부족한/g,
];

// 조건이 되지 않는 낱말. 조사를 뗀 모양으로 견준다.
const PLAIN = new RegExp(`^(?:${[
  '지원', '대상', '대상자', '지원대상', '지원대상자', '신청', '신청자', '신청대상', '자격', '신청자격', '지원자격', '조건', '지원조건', '요건', '연령', '나이', '성별', '무관', '제한', '없음', '기준', '상세', '내용', '구분', '공통', '기본',
  '누구', '누구나', '누구든지', '모두', '모든', '전', '전체', '각', '각종', '다양', '각계각층', '기타', '등', '및', '또는', '혹은', '그', '밖', '외', '중', '해당', '해당자', '이상', '이하', '미만', '초과', '사이', '까지', '부터',
  '국민', '전국민', '일반국민', '시민', '도민', '군민', '구민', '주민', '읍면민', '일반', '일반인', '일반시민', '개인', '개별', '성인', '소비자', '고객', '이용', '이용자', '이용객', '방문', '방문객', '방문자', '관람객', '관람', '사람', '인원', '분', '자', '인', '명', '본인', '당사자', '국내',
  '가구', '세대', '세대주', '세대원', '가구원', '구성원', '가정', '가족', '보호자', '동반', '대한민국', '한국', '국적', '국적자', '국적소지자', '소지', '소지자', '외국인', '등록외국인', '국내거주외국인', '재외국민',
  '발급', '구입', '구매', '사용', '지급', '지류', '상품권', '카드', '무료', '무료이용', '보장', '보장대상', '두고있', '복지카드', '등록증', '신분증', '증명서', '지참', '전국', '현재', '당시', '포함', '관내', '도내', '시내', '군내', '구내', '거주', '거주자', '거주하', '거주지', '주소', '주소지', '주민등록', '주민등록상', '주민등록표', '주민등록표상', '등록', '두', '두고', '둔', '있', '있으면', '되어', '된', '하', '한', '살', '사는', '지역', '지역민', '지역주민', '지역사회', '우리',
  '가능', '참여', '참여자', '참가', '희망', '희망자', '원하', '필요', '온라인', '단체', '만', '년생', '출생', '출생자', '태어난', '여부', '경우', '의한', '따른', '대한', '관련', '위한', '위해', '이', '것', '수', '세', '층', '년', '월', '일', '남녀', '서민', '취약계층', '사회적', '청년기본법', '에너지', '프로그램', '서비스', '사업', '기관', '자세한', '문의', '제공', '중장년', '중장년층', '장년', '학생', '유소년', '불특정', '다수', '선착순', '예산', '범위', '내', '서',
].join('|')})$`);

const TAIL = /(?:으로서|로서|이라면|이면|이며|이고|이나|에게|에서|부터|까지|으로|들은|들이|들의|들|인|의|을|를|은|는|이|가|에|도|로|와|과|나|층|자|하는|하여|한|된|되는|함|임|상)$/;

const isPlain = (word) => {
  let rest = word;
  for (let i = 0; i < 4; i += 1) {
    if (rest.length < 2 || PLAIN.test(rest)) return true;
    const next = rest.replace(TAIL, '');
    if (next === rest) return false;
    rest = next;
  }
  return rest.length < 2 || PLAIN.test(rest);
};

const every = (pattern) => new RegExp(pattern.source, 'g');

/** 이 사람으로 설명하지 못한 낱말을 돌려준다. 비어 있으면 다 설명했다는 뜻이다. */
export function leftover(clause, person) {
  let text = ` ${clause} `.replace(/[～∼〜–—]/g, '~').replace(/\s+/g, ' ').trim();
  for (const range of agesIn(text)) if (ageFits(range, person) !== 'no') text = text.replace(range.text.replace(/\s+/g, ' '), ' ');
  text = text.replace(/만?\s*\d{1,3}\s*세\s*(?:이상|이하|미만|초과|까지|부터)?/g, (age) => (agesIn(age).some((range) => ageFits(range, person) === 'no') ? age : ' '));
  const limits = incomeLimitsIn(text);
  if (person.percent !== null && limits.some(([low, high]) => person.percent > low && person.percent <= high)) text = text.replace(/(?:가구\s*)?(?:기준\s*)?중위\s*소득\s*(?:의\s*)?\(?\s*\d{2,3}\s*%?\s*(?:이하|이내|미만|초과|이상)?[~\s\d%]*(?:이하|이내|미만)?/g, ' ');
  for (const group of GROUPS) if (group.pattern.test(text) && group.state(person, text) === 'yes') text = text.replace(every(group.pattern), ' ');
  for (const place of person.places ?? []) text = text.replaceAll(place, ' ');
  for (const phrase of PHRASES) text = text.replace(phrase, ' ');
  // 장애인이라고만 적은 사람은 정도를 알 수 없다.
  const degree = /심한\s*(?:장애|경우)|장애의?\s*정도가\s*심한|중증|\d\s*급/.test(clause.replace(/[(（][^)）]*[)）]/g, ' ')) ? ['정도'] : [];
  const words = text.match(/[가-힣]+|[A-Za-z]{3,}|\d+\s*(?:km|㎞|kW|원|만|억|%|회|명|년|개월|일|점|급|평|㎡|호)/g) ?? [];
  return [...degree, ...words.filter((word) => !isPlain(word))];
}

const PREFERENCE = /우선|우대|가점|가산|권장/;
const EXCLUSION = /제외|불가(?!피)|제한(?!\s*없|\s*할\s*수)|지원하지\s*않|받을\s*수\s*없|신청할\s*수\s*없|대상\s*아님|안\s*됨/;
// 어느 사업에나 붙는 제외 사항. 같은 지원을 두 번 받지 못한다는 것과, 사람이 아닌 곳은 안 된다는 것
const USUAL = /중복|동일|유사|이미|기\s*(?:수혜|지원|선정)|타\s*(?:사업|기관|법령)|다른\s*(?:법|사업|기관|제도)|환수|부정|허위|예산|(?:법인|단체|기업|기관|시설)(?:은|는|등)?\s*(?:제외|불가)/;
const STRICT = /제외|불가|이상|이내|이하|미만|한함|한하여|한정|필수|이력|(?:자|사람|경우|가구)(?:에게)?만\s/;
const PERSON_END = /(?:자|인|층|가족|가구|세대|아동|청년|노인|어르신|여성|학생|생|주민|국민|시민|사람|분|등)\s*(?:등)?$/;
const PARTY = /(?:기업|기관|단체|업체|사업주|법인|학교|시설|지자체)(?:\s*등)?$/;
const LIST_TAIL = /\s(?:중|가운데)\s|로서|이면서|중에서/;

const quote = (clause, words = [], max = 38) => {
  const line = clause.replace(/^\s*(?:※|\*)+\s*/, '').replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const at = Math.max(0, words.length ? line.indexOf(words[0]) : 0);
  const from = at + 12 > max ? Math.max(0, at - 8) : 0;
  return `${from ? '…' : ''}${line.slice(from, from + max - 2).trim()}${from + max - 2 < line.length ? '…' : ''}`;
};

// 줄을 조건과 제외 사항으로 나눈다. "… 수급자, 다만 재산이 6억 원을 넘으면 제외"는 둘이다.
function divide(clause) {
  const exclusions = [];
  // 줄 뒤에 붙은 "※ 저소득층 우선선발"은 조건과 따로 읽는다.
  const note = /\S\s*※\s*(.+)$/.exec(clause)?.[1];
  if (note && EXCLUSION.test(note)) exclusions.push(note);
  const body = note ? clause.slice(0, clause.lastIndexOf(note)).replace(/\s*※\s*$/, '') : clause;
  let main = body.replace(/[(（][^()（）]*(?:[)）]|$)/g, (inside) => {
    if (PREFERENCE.test(inside) || (/포함/.test(inside) && !/\d/.test(inside))) return ' ';
    if (EXCLUSION.test(inside)) {
      exclusions.push(inside.replace(/^[(（]|[)）]$/g, ''));
      return ' ';
    }
    if (/^[(（]\s*(?:다만|단)[,\s]/.test(inside) && !STRICT.test(inside)) return ' ';
    return inside;
  });
  const turn = /(?:^|[\s,.])(?:다만|단)[,\s]/.exec(main);
  if (turn) {
    const rest = main.slice(turn.index);
    main = main.slice(0, turn.index);
    if (EXCLUSION.test(rest)) exclusions.push(rest.trim());
    else if (STRICT.test(rest) && !PREFERENCE.test(rest)) exclusions.push(rest.trim());
  }
  // "버섯 농가를 대상으로 하며 참여하지 않는 농가는 제외"처럼 한 줄에 대상과 제외가 이어지면 나눈다.
  if (EXCLUSION.test(main)) {
    const pieces = main.split(/(?<=[가-힣](?:며|하되|지만))[,\s]+|[.,]\s+/);
    exclusions.push(pieces.filter((piece) => EXCLUSION.test(piece)).join(', '));
    main = pieces.filter((piece) => !EXCLUSION.test(piece)).join(', ');
  }
  return { main: main.replace(/\s*[※*]+\s*$/, '').trim(), exclusions };
}

// 이 제외 사항이 이 사람과 상관없다고 말할 수 있는가
function isHarmless(text, person) {
  if (/(?:소득|금액|부담금|비용|시설|품목|기기|객실|비|료)\s*(?:은|는|을|를|등)?\s*(?:일부\s*)?(?:제외|불가)|시설을\s/.test(text)) return true;
  if (USUAL.test(text)) return true;
  const ages = agesIn(text.replace(/제외|불가|제한/g, ' '));
  if (ages.length && ages.every((range) => ageFits(range, person) === 'no')) return true;
  const groups = GROUPS.filter((group) => group.pattern.test(text));
  if (groups.length && groups.every((group) => ['no', 'assumed'].includes(group.state(person, text)))) return true;
  return !leftover(text.replace(EXCLUSION, ' '), person).length;
}

function readLine(line, person) {
  const groups = GROUPS.filter((group) => group.pattern.test(line.replace(WISH, ' ')));
  const states = groups.map((group) => group.state(person, line));
  const ages = agesIn(line);
  let left = leftover(line, person);
  const away = states.some((state) => state === 'no' || state === 'assumed') || (ages.length > 0 && ages.every((range) => ageFits(range, person) === 'no'));
  const universal = UNIVERSAL.test(line);
  // 낱말은 다 지워졌어도 이 사람과 다른 대상이 적혀 있으면 설명한 것이 아니다.
  if (away && !universal && !left.length) left = [line.split(' ')[0]];
  const strong = groups.some((group, i) => states[i] === 'yes' && !BROAD.has(group.key)) || ages.some((range) => range.min >= 60 && ageFits(range, person) === 'yes');
  return { line, left, away, strong, universal, named: groups.length > 0, claims: states.includes('yes') || ages.length > 0 || universal || /거주|주소|주민|[시도군구]민/.test(line) };
}

// "영유아, 청년, 노인 등 전 국민"처럼 나란히 적힌 것 가운데 하나가 다 설명되면, 나머지는 다른 대상이다.
function readList(line, person) {
  const whole = readLine(line, person);
  if (!whole.left.length || LIST_TAIL.test(line)) return whole;
  const parts = line.split(/,(?!\d{3})|、|\s\/\s|또는|혹은|\s및\s|\s·\s|등\s(?=(?:전|일반|각)\s*(?:국민|지역|인))|와\s(?=모든\s*국민)/).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return whole;
  const read = parts.map((part) => readLine(part, person));
  const best = read.find((part) => !part.left.length && part.claims && part.universal) ?? read.find((part) => !part.left.length && part.claims);
  if (!best) return whole;
  const others = read.filter((part) => part !== best && part.left.length);
  const listed = best.universal || ((parts.length >= 3 || /등|또는|및|혹은/.test(line)) && others.every((part) => part.away || PARTY.test(part.line) || (part.line.length <= 14 && PERSON_END.test(part.line))));
  return listed ? { ...best, line } : whole;
}

/**
 * 대상 글과 선정 기준을 이 사람으로 다 설명할 수 있으면 null, 아니면 설명하지 못한 조건을 글에서 따와 돌려준다.
 */
export function unexplained(target, criteria, person) {
  const asides = [];
  const lines = [];
  const clauses = splitClauses(target).slice(0, 40);
  for (const [i, clause] of clauses.entries()) {
    const side = /^\s*(?:※|\*)/.test(clause);
    if (side && !STRICT.test(clause)) continue;
    // "농업인: 「…기본법」 제3조제2호"는 앞 줄에 나온 말의 뜻풀이다.
    if (lines.length && /^[^:：「]{2,14}[:：]\s*「/.test(clause)) continue;
    const { main, exclusions } = divide(clause);
    asides.push(...exclusions);
    if (main.length < 2 || PREFERENCE.test(main)) continue;
    const line = readList(main, person);
    // "HPV 접종비 지원 대상"처럼 이름만 적은 줄은 조건이 아니다.
    if (/^(?:지원\s*)?대상/.test(clauses[i + 1] ?? '') && main.length <= 30 && !line.away) continue;
    if (!line.named && main.length <= 30 && !/\d|이상|경우/.test(main) && /(?:사업|서비스|센터|지원|대상|프로그램|기준|조건|요건|유형|과정)$/.test(main)) continue;
    lines.push(line);
  }
  const barred = asides.find((text) => !isHarmless(text, person));
  const bars = barred ? { kind: '제외되는 경우', text: quote(barred) } : null;

  const others = lines.filter((line) => line.left.length && line.away);
  const missing = lines.filter((line) => line.left.length && !line.away);
  // 누구나 받는 줄이 있으면 된다. 다만 여러 사업을 한 글에 묶은 것이면 그 줄이 일부에만 해당한다.
  if (lines.some((line) => line.universal && !line.left.length) && missing.length < 3) return bars;
  const fitting = lines.filter((line) => !line.left.length && line.claims);
  // 서로 다른 사람들을 줄마다 나열한 글에서는 한 줄만 맞으면 된다.
  const parallel = fitting.length > 0 && others.length >= 2;
  if (!(parallel && !(missing[0] === lines[0] && /(?:자|사람|가구|세대|청년)(?:로서|으로서|\s*중|가운데|$)/.test(lines[0].line)))) {
    if (missing.length) return { kind: '글의 조건', text: quote(missing[0].line, missing[0].left) };
    if (others.length && !fitting.some((line) => line.strong)) return { kind: '글의 대상', text: quote(others[0].line, others[0].left) };
  }

  if (bars) return bars;

  for (const clause of splitClauses(criteria).slice(0, 40)) {
    const { main, exclusions } = divide(clause);
    const bar = exclusions.find((text) => !isHarmless(text, person));
    if (bar) return { kind: '제외되는 경우', text: quote(bar) };
    if (main.length < 2 || PREFERENCE.test(main) || /^\s*(?:※|\*)/.test(clause)) continue;
    const line = readList(main, person);
    if (line.universal && !line.left.length) return null;
    if (line.left.length && !line.away && /(?:자|사람|분|가구|세대|농가|농업인|경영체|경우|이상|이하|이내|미만|초과)(?:\s*\)?)$|납부|이수|충족|해당하는|요건/.test(main)) return { kind: '선정 기준', text: quote(line.line, line.left) };
  }
  return null;
}
