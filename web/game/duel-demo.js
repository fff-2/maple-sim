// 기술의 시범: 실제 규칙(DuelSim)에 정해 둔 버튼을 넣어 되풀이한다.
import { steady } from './clock.js';
import { DuelSim } from '../pkg/wasm_viewer.js';
import { DuelView } from '../draw/duel-view.js';
import { BUTTON } from './duel-input.js';

const TICK = 1 / 60;
/** 시범이 끝난 모습을 보여 주는 시간 (프레임) */
const HOLD = 36;
/** 보이는 폭 (px) */
const WIDE = 440;

/**
 * gap: 시작할 때의 거리(px), length: 되풀이하는 길이(프레임), still: 멈춰 둘 때 보이는 프레임, wide: 보이는 폭(px), aim: 두 사람의 가운데에서 카메라를 옮기는 거리
 * keys: [누가(0은 나), 버튼, 누르는 때, 떼는 때]. 손가락이 누르는 것처럼 보이게 10프레임은 누른다.
 */
const SCENES = {
  // 맞은 것을 보고 2타
  attack: { gap: 170, length: 110, still: 55, keys: [[0, 'attack', 20, 32], [0, 'attack', 42, 54]] },
  heavy: { gap: 150, length: 110, still: 53, wide: 380, keys: [[1, 'guard', 12, 80], [0, 'heavy', 24, 36]] },
  // 두 번 막고, 막기를 떼고 반격
  guard: { gap: 170, length: 120, still: 35, keys: [[1, 'attack', 24, 34], [1, 'attack', 42, 52], [0, 'guard', 14, 76], [0, 'attack', 80, 92]] },
  // 강공격을 지나쳐 등 뒤에서 친다
  dash: { gap: 120, length: 90, still: 44, wide: 330, keys: [[1, 'heavy', 16, 28], [0, 'dash', 28, 40], [0, 'left', 46, 56], [0, 'attack', 48, 60]] },
  jump: { gap: 250, length: 95, still: 42, keys: [[1, 'attack', 30, 40], [0, 'right', 20, 60], [0, 'jump', 24, 34], [0, 'attack', 52, 64]] },
  // 일어나는 순간에 맞춘 강공격을 굴러서 피한다
  wake: { gap: 150, length: 140, still: 114, wide: 600, aim: -45, keys: [[1, 'heavy', 12, 24], [1, 'heavy', 86, 98], [0, 'dash', 92, 112]] },
  // 물러나서 헛치게 하고 다가가서 친다
  walk: { gap: 215, length: 100, still: 42, keys: [[1, 'attack', 30, 40], [0, 'left', 18, 38], [0, 'right', 42, 64], [0, 'attack', 60, 72]] },
  crouch: { gap: 250, length: 120, still: 62, keys: [[1, 'left', 20, 60], [1, 'jump', 24, 34], [1, 'attack', 52, 64], [0, 'down', 30, 78], [0, 'attack', 82, 94]] },
};

export class Demo {
  /** @param onchange 누르고 있는 버튼이나 재생 여부가 바뀔 때 부른다 */
  constructor({ canvas, rules, names, onchange }) {
    Object.assign(this, { canvas, rules, names, onchange });
    this.sim = null;
    this.playing = false;
  }

  /** 기술의 시범을 처음부터 보인다. play가 아니면 대표 장면에서 멈춰 둔다. */
  show(id, play) {
    this.view ??= Object.assign(new DuelView(this.canvas, this.rules), { names: this.names });
    this.scene = SCENES[id];
    const { wide = WIDE, aim = 0 } = this.scene;
    this.view.shot = { wide, aim };
    this.#restart();
    this.playing = play;
    if (!play) while (this.at <= this.scene.still) this.#step(this.at > this.scene.still - 12); // 불꽃까지 나오게 직전부터 그린다
    /** 대표 장면에 멈춰 있는지. 재생하면 처음부터 한다 */
    this.posed = !play;
    this.onchange();
    if (!this.loop) this.#run(performance.now());
  }

  toggle() {
    if (this.posed) this.#restart();
    this.posed = false;
    this.playing = !this.playing;
    this.onchange();
  }

  /** 이 장면에서 who가 쓰는 버튼 */
  uses(who) { return [...new Set(this.scene.keys.filter(([w]) => w === who).map(([, id]) => id))]; }

  holds(who, id) { return this.scene.keys.some(([w, b, from, to]) => w === who && b === id && this.at > from && this.at <= to); }

  #restart() {
    this.sim?.free();
    this.sim = new DuelSim(0);
    const { ready_frames: ready, spawns, class: { physics } } = this.rules;
    const run = (ticks, ...buttons) => { for (let i = 0; i < ticks; i++) this.sim.tick_local(...buttons); };
    run(ready, 0, 0);
    run(Math.round(((spawns[1] - spawns[0] - this.scene.gap) / 2 / physics.walk_speed) * 60), BUTTON.right, BUTTON.left);
    run(20, 0, 0); // 미끄러지던 것이 멎을 때까지
    this.view.reset();
    this.at = 0;
  }

  #step(draw) {
    if (this.at >= this.scene.length + HOLD) this.#restart();
    this.at++;
    const buttons = [0, 1].map((who) => this.uses(who).filter((id) => this.holds(who, id)).reduce((all, id) => all | BUTTON[id], 0));
    this.sim.tick_local(...buttons);
    if (draw) this.#draw();
  }

  #draw() {
    this.size = `${this.canvas.clientWidth}x${this.canvas.clientHeight}`;
    this.view.drawDuel(JSON.parse(this.sim.snapshot()));
  }

  /** 화면을 나가면 스스로 멈추고 비운다. */
  #run(before, ahead = 0) {
    this.loop = requestAnimationFrame((now) => {
      if (!this.canvas.offsetParent) {
        this.sim.free();
        this.sim = this.loop = null;
        return;
      }
      let left = this.playing ? Math.min(ahead + steady((now - before) / 1000), TICK * 5) : 0;
      const ticks = Math.floor(left / TICK + 1e-6);
      left -= ticks * TICK;
      for (let i = 0; i < ticks; i++) this.#step(i === ticks - 1);
      if (ticks) this.onchange();
      else if (this.size !== `${this.canvas.clientWidth}x${this.canvas.clientHeight}`) this.#draw();
      this.#run(now, left);
    });
  }
}
