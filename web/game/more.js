/** 아래로 더 스크롤할 수 있는 동안 `el`에 `data-more`를 단다. 화살표는 CSS가 손가락 화면에서만 그린다. */
export function watchMore(el, scroller = el) {
  const sync = () => el.toggleAttribute('data-more', scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 16);
  (scroller === document.scrollingElement ? window : scroller).addEventListener('scroll', sync, { passive: true });
  const sizes = new ResizeObserver(sync);
  for (const part of [el, ...el.children]) sizes.observe(part);
}
