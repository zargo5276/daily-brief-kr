// 틀이 다 읽힌 뒤 화면을 시작한다.
import('/app/main.js').catch(() => {
  document.getElementById('view').textContent = '화면을 여는 파일을 받지 못했습니다. 프로그램이 켜져 있는지 보고 새로 고쳐 주세요.';
});
