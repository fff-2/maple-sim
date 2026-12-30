// 손가락으로 하는 조작. 방향 패드 하나로 8방향을 받고, 손가락을 떼지 않고 미끄러져도 방향이 바뀐다.
// 스킬 버튼은 hud.js의 칸을 그대로 쓰고, 큰 버튼 묶음은 누른 곳에서 가까운 버튼을 여기서 고른다.

const DIRECTIONS = ['left', 'right', 'up', 'down'];
const DEAD_ZONE = 0.2; // 반지름에 대한 비율. 가운데는 아무 방향도 아니다
// 걷다가 엄지가 조금 올라가도 윗점프가 나가지 않게 위아래는 더 분명히 기울여야 한다
const SIDE = 0.38;
const VERTICAL = 0.55;

/** 빠르게 미끄러뜨리면 브라우저가 화면을 넘기는 것으로 여겨 그다음에 누른 버튼을 무시한다. 그러지 않게 막는다. */
const ownTouch = (root) => root.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

export class Pad {
  constructor(root, input) {
    this.root = root;
    this.input = input;
    this.pointer = null;
    this.arrows = Object.fromEntries(DIRECTIONS.map((id) => [id, root.querySelector(`.${id}`)]));
    root.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.pointer !== null) return;
      this.pointer = e.pointerId;
      root.setPointerCapture(e.pointerId);
      this.#hold(this.#directions(e));
    });
    root.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.pointer) this.#hold(this.#directions(e));
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      root.addEventListener(type, (e) => {
        if (e.pointerId !== this.pointer) return;
        this.pointer = null;
        this.#hold([]);
      });
    }
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    ownTouch(root);
  }

  #directions({ clientX, clientY }) {
    const box = this.root.getBoundingClientRect();
    let dx = clientX - (box.left + box.width / 2);
    let dy = clientY - (box.top + box.height / 2);
    // 손가락 좌표는 기기 기준이다. 페이지를 돌려 놓았으면 되돌려서 읽는다
    if (document.body.classList.contains('turned')) [dx, dy] = [dy, -dx];
    const length = Math.hypot(dx, dy);
    if (length < (box.width / 2) * DEAD_ZONE) return [];
    const [x, y] = [dx / length, dy / length];
    // 걷다가 엄지가 처져도 점프가 막히지 않게, 아래는 거의 똑바로 기울일 때만 받는다
    return DIRECTIONS.filter((id) => ({ left: x < -SIDE, right: x > SIDE, up: y < -VERTICAL, down: y > VERTICAL && Math.abs(x) <= SIDE })[id]);
  }

  #hold(wanted) {
    for (const id of DIRECTIONS) {
      const on = wanted.includes(id);
      // 설정을 여닫으면 입력이 모두 지워지므로 기억해 둔 값이 아니라 실제 입력과 견준다
      const was = this.input.held.get(id)?.has('pad') ?? false;
      if (on && !was) this.input.press(id, 'pad');
      if (!on && was) this.input.release(id, 'pad');
      this.arrows[id].classList.toggle('on', on);
    }
  }
}

/** 버튼 테두리에서 이만큼(px) 벗어나 눌러도 받는다 */
const REACH = 24;
/** 옆 버튼 안으로 이만큼(px) 들어가야 옮겨 간 것으로 본다 */
const ENTER = 6;

/** 오른쪽의 큰 버튼 묶음. 틈을 누르면 가까운 버튼이 받고, 누른 채 옆 버튼으로 미끄러질 수 있다. */
export class Buttons {
  constructor(root, input, canPress) {
    this.root = root;
    /** 손가락 → 누르고 있는 버튼 */
    const held = new Map();
    const release = ({ pointerId }) => {
      if (held.has(pointerId)) input.release(held.get(pointerId).dataset.id, pointerId);
      held.delete(pointerId);
    };
    const press = (e, el) => {
      release(e);
      held.set(e.pointerId, el);
      input.press(el.dataset.id, e.pointerId);
    };
    root.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const el = this.#near(e, REACH);
      if (!el || !canPress()) return;
      root.setPointerCapture(e.pointerId);
      press(e, el);
    });
    root.addEventListener('pointermove', (e) => {
      const from = held.get(e.pointerId);
      const to = from && canPress() && this.#near(e, -ENTER);
      // 무적기는 쿨타임이 길고 누르는 동안 이어지므로 미끄러져서 켜지거나 끊기지 않는다
      if (to && to !== from && !('firm' in from.dataset) && !('firm' in to.dataset)) press(e, to);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(type, release);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    ownTouch(root);
  }

  /** 테두리까지의 거리가 `reach`보다 가까운 버튼 가운데 가장 가까운 것 */
  #near({ clientX, clientY }, reach) {
    let best = null;
    for (const el of this.root.children) {
      if (el.classList.contains('away')) continue;
      const r = el.getBoundingClientRect();
      const gap = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2)) - r.width / 2;
      if (gap < reach) [best, reach] = [el, gap];
    }
    return best;
  }
}
