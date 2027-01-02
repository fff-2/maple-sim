// 보스전과 1대1 대전을 오갈 때의 가림막 (css/wipe.css). 새 페이지의 첫 화면부터 덮어야 해서 보통 스크립트로 둔다.
window.wipe = (() => {
  const page = document.documentElement;
  /** 대전을 담은 틀 안이면 바깥 페이지를 옮긴다 (duel-frame.js) */
  const main = window.duelFrame?.page ?? window;
  const CLOSE_MS = 200;
  /** 새 페이지가 늦게 준비되어도 이때는 걷는다 */
  const LATEST_MS = 1500;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let covered = null;
  try {
    covered = sessionStorage.getItem('wipe');
    sessionStorage.removeItem('wipe');
  } catch { /* 저장이 막힌 브라우저 */ }

  /** 준비가 끝난 페이지가 부른다. 덮여 있지 않으면 아무 일도 하지 않는다. */
  function open() {
    if (main !== window) main.wipe?.open();
    if (page.classList.contains('arriving')) page.classList.replace('arriving', 'opening');
  }

  /** 가림막을 닫고 다른 페이지로 간다. */
  function to(href) {
    if (calm.matches) {
      main.location.href = href;
      return;
    }
    page.classList.remove('opening');
    page.classList.add('leaving');
    setTimeout(() => {
      try { sessionStorage.setItem('wipe', 'on'); } catch { /* 저장이 막힌 브라우저 */ }
      main.location.href = href;
    }, CLOSE_MS);
  }

  if (covered) {
    page.classList.add('arriving');
    setTimeout(open, LATEST_MS);
  }
  window.addEventListener('pageshow', () => page.classList.remove('leaving')); // 뒤로 가기로 돌아왔을 때
  return { open, to };
})();
