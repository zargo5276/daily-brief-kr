// 화면이 그려지기 전에 밝기를 정한다. 저장한 선택이 없으면 기기의 설정을 따른다.
(() => {
  try {
    const saved = localStorage.getItem('brief-theme');
    if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
  } catch { /* 저장소를 막아 둔 브라우저 */ }
})();
