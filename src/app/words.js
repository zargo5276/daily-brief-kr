// 다른 부품이 적은 "고치는 법"은 파일과 명령을 기준으로 쓰여 있다. 이 화면을 보는 사람이 할 수 있는 말로 바꾼다.
import { withParticle } from '../site/layout.js';
import { KEY_GUIDE } from './guide.js';

const nameOf = (key) => KEY_GUIDE[key]?.short ?? key;
const KEY = '((?:DATA_GO|AA|DISCORD|SLACK|KAKAO|CLAUDE|PAGES|SUPABASE)_[A-Z_]*[A-Z])';

const RULES = [
  [new RegExp(`새로 만들고 \\.env의 ${KEY}[을를] 바꿔 주세요`, 'g'), () => '새로 만든 뒤 "다른 값 넣기"를 눌러 새 주소를 넣어 주세요'],
  [/ ?\(명령: node src\/cli\.js [^)]*\)/g, () => ''],
  [/node src\/cli\.js doctor(?: --online)?(으로|로|에서)?/g, (whole, particle = '') => `start/more 폴더의 check${particle === '에서' ? '에서' : particle ? '로' : ''}`],
  [/ ?node src\/cli\.js open으로 여는 화면에서도 넣을 수 있습니다\./g, () => ''],
  [/start\/more 폴더의 kakao-login을 두 번 눌러/g, () => '연결 설정의 "카카오 로그인" 단추를 눌러'],
  [new RegExp(`(?:\\.env의 )?${KEY}(을|를)?`, 'g'), (whole, key, particle) => (!KEY_GUIDE[key] ? whole : particle ? withParticle(`"${nameOf(key)}" 칸`, '을/를') : `"${nameOf(key)}" 칸`)],
  [/\.env에서/g, () => '연결 설정에서'],
  [/\.env에/g, () => '연결 설정에'],
];

export const forScreen = (text) => RULES.reduce((now, [pattern, change]) => now.replace(pattern, change), String(text ?? ''));
