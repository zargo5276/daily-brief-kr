// 용도별 추천: 일을 고르면 그 일의 답만 보인다. 이 창에서 전에 고른 것이 있으면 그것부터 보인다.
(() => {
  const box = document.querySelector('[data-tasks]');
  if (!box) return;
  const buttons = [...box.querySelectorAll('button[data-task]')];
  const answers = [...box.querySelectorAll('[data-answer]')];
  function choose(key) {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.task === key));
    for (const answer of answers) answer.hidden = answer.dataset.answer !== key;
  }
  let saved = null;
  try { saved = sessionStorage.getItem('brief-task'); } catch { /* 저장소를 막아 둔 브라우저 */ }
  choose(buttons.some((button) => button.dataset.task === saved) ? saved : buttons[0].dataset.task);
  box.querySelector('.tasks').hidden = false;
  for (const button of buttons) {
    button.addEventListener('click', () => {
      choose(button.dataset.task);
      try { sessionStorage.setItem('brief-task', button.dataset.task); } catch { /* 다음에는 첫째 일부터 보인다 */ }
    });
  }
})();
