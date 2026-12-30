// 손가락으로 하는 조작. 방향 패드 하나로 8방향을 받고, 손가락을 떼지 않고 미끄러져도 방향이 바뀐다.
// 스킬 버튼은 hud.js의 칸을 그대로 쓴다.

const DIRECTIONS = ['left', 'right', 'up', 'down'];
const DEAD_ZONE = 0.2; // 반지름에 대한 비율. 가운데는 아무 방향도 아니다
// 걷다가 엄지가 조금 올라가도 윗점프가 나가지 않게 위아래는 더 분명히 기울여야 한다
const SIDE = 0.38;
const VERTICAL = 0.55;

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
    return DIRECTIONS.filter((id) => ({ left: x < -SIDE, right: x > SIDE, up: y < -VERTICAL, down: y > VERTICAL })[id]);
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
