// 세로로 늘어선 사선 띠에서 하나를 고르는 일. 키보드의 초점과 마우스, 손가락이 한 상태를 쓴다.

export class Picker {
  /**
   * root 안의 `.slabs > button, a`에서 고른다. onselect(el)는 고른 줄이 바뀔 때 부른다.
   * 줄의 차례는 `--i`로 CSS에 알린다. 아래로 갈수록 사선만큼 짧아진다.
   */
  constructor(root, onselect = () => {}) {
    this.root = root;
    this.onselect = onselect;
    root.addEventListener('focusin', (e) => this.#take(e.target));
    // 멈춰 있는 마우스 아래에 메뉴가 나타난 것만으로는 바꾸지 않는다
    root.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && this.#take(e.target));
    // 누른 줄을 먼저 고른 다음에 그 줄의 일을 한다. 사파리는 누른 버튼에 초점을 주지 않는다
    root.addEventListener('click', (e) => this.#take(e.target), true);
  }

  get items() {
    return [...this.root.querySelectorAll('.slabs > :is(button, a)')].filter((el) => !el.hidden && getComputedStyle(el).display !== 'none');
  }

  get current() { return this.items.find((el) => el.classList.contains('on')); }

  #take(target) {
    const el = target.closest?.('.slabs > :is(button, a)');
    if (el) this.select(el);
  }

  /** 줄을 고른다. focus면 키보드의 초점도 옮긴다. */
  select(el = this.current ?? this.items[0], focus = false) {
    const changed = el !== this.current;
    for (const [i, item] of this.items.entries()) {
      item.style.setProperty('--i', i);
      item.classList.toggle('on', item === el);
    }
    if (focus) el?.focus({ preventScroll: true });
    if (focus) el?.scrollIntoView({ block: 'nearest' });
    if (changed && el) this.onselect(el);
  }

  /** 위아래와 Enter, Space. 쓴 키면 true. 초점이 버튼에 있으면 브라우저가 누른다. */
  key(e) {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.code];
    if (step && !(e.target instanceof HTMLTextAreaElement)) {
      const { items } = this;
      this.select(items[(items.indexOf(this.current) + step + items.length) % items.length], true);
      e.preventDefault();
      return true;
    }
    if (!['Enter', 'Space'].includes(e.code) || e.repeat || e.target.closest?.('button, a, textarea')) return false;
    e.preventDefault(); // 그대로 두면 새 화면에서 초점을 받은 버튼까지 눌린다
    this.current?.click();
    return true;
  }
}
