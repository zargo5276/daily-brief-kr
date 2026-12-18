// 모든 화면의 공통 동작: 밝기 단추, 다른 글로 가는 링크가 접힌 칸을 펼치기.
(() => {
  const root = document.documentElement;
  const button = document.querySelector('[data-theme-button]');
  const device = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : device.matches);

  function label() {
    if (!button) return;
    button.hidden = false;
    button.textContent = isDark() ? '밝게' : '어둡게';
    button.setAttribute('aria-label', isDark() ? '밝은 화면으로 바꾸기' : '어두운 화면으로 바꾸기');
  }
  button?.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('brief-theme', root.dataset.theme); } catch { /* 저장하지 못해도 이 화면에서는 바뀐다 */ }
    label();
  });
  device.addEventListener('change', label);
  addEventListener('storage', (event) => {
    if (event.key !== 'brief-theme') return;
    if (event.newValue) root.dataset.theme = event.newValue;
    else delete root.dataset.theme;
    label();
  });
  label();
})();
