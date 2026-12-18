import { DEFAULT_MODEL } from '../core/env.js';

// 키를 하나씩 넣는 안내. 이름, 받는 곳, 비웠을 때의 설명은 ENV_SPEC의 것을 쓰고, 여기에는 화면에만 필요한 차례와 예를 둔다.
// 글에 든 주소와 메뉴 이름은 .env.example의 설명과 같다.

const KAKAO_APP = '카카오 개발자 사이트에 로그인하고 "앱 만들기"를 누릅니다. 이름은 아무거나 괜찮습니다.';

// 묶음은 화면에 나오는 차례다. title은 이것을 하면 무엇을 얻는지 말한다.
export const KEY_GROUPS = Object.freeze([
  {
    id: 'benefits', title: '정부 지원금 찾기', keys: ['DATA_GO_KR_KEY'],
    about: '정부가 공개한 지원금 목록(보조금24)을 받으려면 키가 하나 필요합니다. 키는 그 사이트가 나에게만 주는 긴 비밀번호입니다. 무료입니다.',
  },
  {
    id: 'ai', title: 'AI로 판정하고 요약하기', keys: ['AI', 'CLAUDE_MODEL', 'CLAUDE_PATH'],
    about: 'Claude를 구독하고 있으면, 이 컴퓨터에 설치된 Claude Code(터미널에서 쓰는 Claude)에게 물어 지원금 글을 자세히 읽고 소식을 요약합니다. 구독의 사용량을 쓰고 따로 요금은 나가지 않습니다.',
  },
  {
    id: 'channels', title: '메신저로 받기', keys: ['DISCORD_WEBHOOK_URL', 'SLACK_WEBHOOK_URL', 'KAKAO_REST_API_KEY', 'KAKAO_CLIENT_SECRET'],
    about: '하나만 넣어도 되고, 여럿을 넣으면 모두 보냅니다. 디스코드가 가장 쉽습니다. 모두 비우면 보낼 글을 outbox 폴더에 파일로 남깁니다.',
  },
  {
    id: 'scores', title: 'AI 모델의 종합 점수 더하기', keys: ['AA_API_KEY'],
    about: '없어도 공개된 시험 점수로 모델을 비교합니다. 넣으면 종합 점수가 더해집니다.',
  },
  {
    id: 'more', title: '그 밖의 설정', keys: ['KAKAO_REDIRECT_URI', 'PUBLISH', 'PAGES_BASE_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'], folded: true,
    about: '내 컴퓨터에서만 쓰면 모두 비워 두어도 됩니다.',
  },
]);

export const KEY_GUIDE = Object.freeze({
  DATA_GO_KR_KEY: {
    short: '공공데이터포털 인증키', site: '공공데이터포털 열기', sample: '영문과 숫자가 섞인 긴 글자',
    steps: [
      '공공데이터포털에 회원 가입하고 로그인합니다.',
      '아래 단추로 열리는 페이지에서 "활용신청"을 누릅니다. 바로 승인됩니다.',
      '마이페이지 > 데이터활용 > Open API > 활용신청 현황으로 갑니다.',
      '"일반 인증키(Decoding)"를 복사해 아래 칸에 붙여 넣습니다. Encoding이 아니라 Decoding입니다.',
    ],
    note: '막 받은 키는 쓸 수 있게 되기까지 시간이 걸릴 수 있습니다. 연결 확인이 안 되면 조금 뒤에 다시 눌러 주세요.',
  },
  AI: {
    short: 'AI 쓰기', site: 'Claude Code 설치 안내 열기',
    choices: [{ value: '', label: '쓰지 않음' }, { value: 'claude', label: 'Claude 쓰기' }],
    steps: [
      'Claude Code를 설치합니다. 이미 쓰고 있으면 건너뜁니다.',
      '터미널(글자로 명령을 적는 창)에 claude라고 적어 켜고, 안내대로 로그인합니다.',
      '아래에서 "Claude 쓰기"를 고르고 저장합니다.',
    ],
  },
  CLAUDE_MODEL: {
    short: 'Claude 모델',
    fallback: DEFAULT_MODEL,
    choices: [
      { value: 'haiku', label: 'haiku: 빠르고 사용량이 적음' },
      { value: 'sonnet', label: 'sonnet: 중간' }, { value: 'opus', label: 'opus: 가장 꼼꼼하고 사용량이 많음' },
    ],
  },
  CLAUDE_PATH: { short: 'Claude Code의 자리', sample: '찾지 못한다고 나올 때만 적습니다' },
  DISCORD_WEBHOOK_URL: {
    short: '디스코드', site: '디스코드 안내 열기', sample: 'discord.com/api/webhooks가 들어 있는 긴 주소',
    steps: [
      '디스코드에서 내 서버의 채널 옆 톱니바퀴를 누릅니다. 서버가 없으면 왼쪽 +로 나만 쓰는 서버를 만듭니다.',
      '연동 > 웹후크 > 새 웹후크를 누릅니다. 웹후크는 이 채널에 글을 넣을 수 있는 주소입니다.',
      '"웹후크 URL 복사"를 누르고 아래 칸에 붙여 넣습니다.',
    ],
    note: '이 주소를 아는 사람은 누구나 그 채널에 글을 쓸 수 있습니다. 남에게 보여 주지 마세요.',
  },
  SLACK_WEBHOOK_URL: {
    short: '슬랙', site: '슬랙 앱 화면 열기', sample: 'hooks.slack.com이 들어 있는 긴 주소',
    steps: [
      '"Create New App"을 누르고 "From scratch"를 고릅니다.',
      'Incoming Webhooks를 켭니다.',
      '"Add New Webhook"을 누르고 글을 받을 채널을 고릅니다.',
      '만들어진 주소를 복사해 아래 칸에 붙여 넣습니다.',
    ],
  },
  KAKAO_REST_API_KEY: {
    short: '카카오 REST API 키', site: '카카오 개발자 사이트 열기', sample: '영문과 숫자로 된 긴 글자',
    steps: [
      KAKAO_APP,
      '카카오 로그인을 켜고, Redirect URI에 {redirect} 를 등록합니다. 로그인한 뒤 이 컴퓨터로 돌아오게 하는 주소입니다.',
      '동의항목에서 "카카오톡 메시지 전송"을 켭니다.',
      '제품 링크 관리의 웹 도메인에 https://discord.com 과 https://www.gov.kr 를 등록합니다. 카카오톡 글의 단추가 여는 곳입니다(디스코드를 쓰면 디스코드 채널, 아니면 정부24).',
      '앱 키의 REST API 키를 복사해 아래 칸에 붙여 넣습니다.',
      '그다음 칸의 클라이언트 시크릿까지 넣은 뒤 "카카오 로그인"을 누릅니다.',
    ],
    note: '"나와의 채팅"으로 보냅니다. 나에게 보낸 글은 휴대폰 알림이 울리지 않습니다.',
  },
  KAKAO_CLIENT_SECRET: { short: '카카오 클라이언트 시크릿', sample: '카카오 로그인 설정 화면에 있는 값' },
  AA_API_KEY: {
    short: 'Artificial Analysis 키', site: 'Artificial Analysis 열기', sample: '영문과 숫자가 섞인 긴 글자',
    steps: ['가입하고 로그인합니다.', 'API 화면에서 키를 만듭니다. 무료입니다.', '키를 복사해 아래 칸에 붙여 넣습니다.'],
    note: '이 점수는 내 컴퓨터의 페이지에만 나오고 공개 페이지에는 싣지 않습니다. 제공하는 곳의 이용 조건입니다.',
  },
  KAKAO_REDIRECT_URI: { short: '카카오 로그인 뒤 돌아올 주소', sample: 'http://localhost:28474/callback' },
  PUBLISH: { short: '공개 페이지 만들기', choices: [{ value: '', label: '만들지 않음' }, { value: '1', label: '만들기' }] },
  PAGES_BASE_URL: { short: '공개 페이지의 주소', sample: 'https://아이디.github.io/저장소' },
  SUPABASE_URL: { short: 'Supabase 프로젝트 주소', sample: 'https://....supabase.co' },
  SUPABASE_PUBLISHABLE_KEY: { short: 'Supabase 공개 키', sample: 'sb_publishable_로 시작하는 글자' },
});

// 보관함 암호처럼 다른 명령이 만들어 적는 값은 화면에서 고치지 않는다. 지우면 잠근 기록을 다시 열 수 없다.
export const EDITABLE_KEYS = new Set(KEY_GROUPS.flatMap(({ keys }) => keys));

// 낱말을 적는 칸 옆에 놓을 예. 누르면 들어간다.
export const WORD_EXAMPLES = Object.freeze({
  status: ['청년', '대학생', '구직자', '직장인', '신혼부부', '자영업자', '부모', '어르신'],
  interests: ['주거', '취업', '교육', '창업', '생활비', '건강', '문화', '육아'],
  exclude: ['대출', '융자', '보험'],
});

// 조건을 묻는 차례. 쉬운 것부터 묻고, 망설이기 쉬운 소득은 따로 모아 왜 묻는지와 함께 보인다.
export const PROFILE_GROUPS = Object.freeze([
  { id: 'basic', title: '기본', paths: ['birthYear', 'birthMonth', 'gender', 'finder.sido', 'finder.sgg', 'regions'] },
  { id: 'words', title: '상황과 관심', paths: ['status', 'interests', 'exclude', 'notes'] },
  { id: 'family', title: '가족과 하는 일', paths: ['finder.marry', 'finder.kids', 'finder.person', 'finder.home', 'finder.size'] },
  { id: 'income', title: '소득', paths: ['finder.income'] },
]);
