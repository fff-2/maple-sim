// 세워 든 휴대전화의 스크롤. 브라우저는 돌린 틀 안을 미는 손가락을 스크롤로 바꿔 주지 않아 여기서 한다 (duel-frame.js).
// 눕혀 들었을 때와 컴퓨터에서는 브라우저에 맡긴다.
const { page } = window.duelFrame;

/** 손가락이 이만큼(px) 움직여야 미는 것으로 본다. 그 전에는 누르는 것이다 */
const SLOP = 8;
/** 손을 뗀 뒤 1ms마다 남는 빠르기 */
const GLIDE = 0.996;

const scrollerOf = (el) => {
  for (; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
};

if (page !== window) {
  const upright = page.matchMedia('(orientation: portrait)');
  /** 미는 중인 것: { id, el, y, last, at, speed(px/ms), moving } */
  let swipe = null;
  let gliding = 0;
  const sync = () => {
    swipe = null;
    cancelAnimationFrame(gliding);
    document.documentElement.classList.toggle('upright', upright.matches);
  };
  sync();
  upright.addEventListener('change', sync);

  const glide = (el, speed, before) => {
    gliding = requestAnimationFrame((now) => {
      const ms = Math.min(now - before, 50);
      const top = el.scrollTop;
      el.scrollTop = top - speed * ms;
      const next = speed * GLIDE ** ms;
      if (Math.abs(next) > 0.03 && el.scrollTop !== top) glide(el, next, now);
    });
  };

  window.addEventListener('pointerdown', (e) => {
    if (!upright.matches || e.pointerType !== 'touch' || swipe) return;
    cancelAnimationFrame(gliding);
    const el = scrollerOf(e.target);
    if (el) swipe = { id: e.pointerId, el, y: e.clientY, last: e.clientY, at: e.timeStamp, speed: 0, moving: false };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== swipe?.id) return;
    if (!swipe.moving && Math.abs(e.clientY - swipe.y) < SLOP) return;
    const dy = e.clientY - swipe.last;
    const ms = Math.max(e.timeStamp - swipe.at, 1);
    if (swipe.moving) swipe.speed = 0.6 * swipe.speed + 0.4 * (dy / ms);
    Object.assign(swipe, { moving: true, last: e.clientY, at: e.timeStamp });
    swipe.el.scrollTop -= dy;
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, (e) => {
      if (e.pointerId !== swipe?.id) return;
      const { el, moving, speed, at } = swipe;
      swipe = null;
      // 멈췄다가 떼면 미끄러지지 않는다
      if (moving && type === 'pointerup' && e.timeStamp - at < 60) glide(el, speed, performance.now());
    }, true);
  }
}
