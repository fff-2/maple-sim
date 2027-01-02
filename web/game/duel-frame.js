// 휴대전화에서 대전은 늘 가로다. 크기와 배치가 화면 단위(vw, vh)로 되어 있어, 가로 크기의 틀에 같은 페이지를 담아 틀째로 돌린다
// (css/wipe.css의 .framed). 틀 안의 손가락 좌표는 브라우저가 돌려서 준다. 첫 화면부터 정해야 해서 보통 스크립트로 둔다.
window.duelFrame = (() => {
  const inside = new URLSearchParams(location.search).has('in');
  const outer = !inside && matchMedia('(pointer: coarse)').matches;
  if (outer) {
    document.documentElement.classList.add('framed');
    document.documentElement.classList.remove('translating'); // 바깥쪽에는 옮길 글이 없다
    document.addEventListener('DOMContentLoaded', () => {
      const frame = document.createElement('iframe');
      const url = new URL(location.href);
      url.searchParams.set('in', '');
      frame.src = url;
      frame.title = document.title;
      frame.addEventListener('load', () => frame.focus());
      document.body.replaceChildren(frame);
      // 초대 코드는 틀 안에서만 읽는다
      const clear = () => location.hash && history.replaceState(null, '', location.pathname + location.search);
      clear();
      window.addEventListener('hashchange', () => {
        if (!location.hash) return;
        // 주소는 이 페이지를 기준으로 풀리므로 틀의 주소를 온전히 적는다
        const inner = frame.contentWindow.location;
        inner.replace(new URL(location.hash, inner.href));
        clear();
      });
    });
  }
  /** 페이지를 옮길 때 주소를 바꿀 창 */
  const page = inside && parent !== window ? parent : window;
  return { outer, page };
})();
