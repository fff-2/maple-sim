/** 끝에 이만큼(px) 남으면 여백뿐이라 다 본 것으로 친다 */
const REST = 24;

/** 위나 아래로 더 스크롤할 수 있는 동안 `el`에 `data-above`, `data-below`를 단다. 화살표는 CSS가 손가락 화면에서만 그린다. */
export function watchMore(el, scroller = el) {
  const page = scroller === document.scrollingElement;
  const sync = () => {
    // 휴대전화는 주소창이 접히면 보이는 높이가 늘어난다. clientHeight는 그대로라 innerHeight로 잰다
    const view = page ? Math.max(scroller.clientHeight, innerHeight) : scroller.clientHeight;
    el.toggleAttribute('data-above', scroller.scrollTop > REST);
    el.toggleAttribute('data-below', scroller.scrollHeight - view - scroller.scrollTop > REST);
  };
  (page ? window : scroller).addEventListener('scroll', sync, { passive: true });
  addEventListener('resize', sync);
  const sizes = new ResizeObserver(sync);
  for (const part of [el, ...el.children]) sizes.observe(part);
}
