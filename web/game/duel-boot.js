// 대전을 시작한다. 휴대전화에서 바깥쪽 페이지는 틀만 만들고 대전은 틀 안에서 연다 (duel-frame.js).
const { outer, page } = window.duelFrame;
if (!outer) {
  import('./duel-swipe.js');
  import('./duel.js').then(() => {
    if (page === window) return;
    page.document.title = document.title;
    page.document.documentElement.lang = document.documentElement.lang;
  }, (error) => {
    const fatal = document.getElementById('fatal');
    if (fatal.hidden) fatal.textContent = window.BOOT_TEXT.main;
    fatal.hidden = false;
    throw error;
  });
}
