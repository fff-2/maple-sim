// 메뉴, VS, 결과의 배경: 사선으로 자른 색면 위에 크게 선 캐릭터. 전투 캔버스 위에 겹쳐 놓는다.
// 색면과 캐릭터는 몇 장의 그림으로 미리 그려 두고 옮기기만 한다.
import { clamp, makeCanvas, mix, TAU } from './kit.js';
import { Baker } from './duel-baker.js';
import { IDLE, POSES } from './duel-figure.js';

/** 화면 전체가 함께 쓰는 기울기: 세로선에서 12도 */
const TAN = Math.tan((12 * Math.PI) / 180);
const INK = '#0a0709';
/** 1P와 2P의 색. duel.css의 --p0, --p1과 같다 */
const SIDE = ['#ff9f1c', '#2f7dff'];

/**
 * 메뉴의 장면. hot은 색면과 고른 줄의 색, on은 그 위에 얹는 글자색이다.
 * cast: 뒤에서 앞 차례로 {who(player.js의 LOOKS), pose, face, at, tall}.
 * at은 눕힌 화면의 [x, y(발), h(키)], tall은 세운 화면의 같은 값이다. x는 화면 폭, y와 h는 캐릭터가 서는 높이에 대한 비율이다.
 */
const SCENES = {
  tutorial: {
    hot: '#ffc21a', on: INK,
    cast: [
      { who: 'dummy', pose: 'rest', face: -1, at: [0.91, 1.08, 0.86], tall: [0.84, 1.19, 0.78] },
      { who: 'basic', pose: 'ready', face: 1, at: [0.555, 1.26, 1.02], tall: [0.25, 1.25, 0.9] },
    ],
  },
  bot: {
    hot: '#e5172f', on: '#fff',
    cast: [
      { who: 'bot', pose: 'ready', face: -1, at: [0.92, 1.18, 0.94], tall: [0.89, 1.15, 0.8] },
      { who: 'basic', pose: 'ready', face: 1, at: [0.555, 1.26, 1.02], tall: [0.25, 1.25, 0.9] },
    ],
  },
  watch: {
    hot: '#7a4dff', on: '#fff',
    cast: [
      { who: 'bot', pose: 'ready', face: -1, at: [0.92, 1.2, 0.96], tall: [0.88, 1.16, 0.84] },
      { who: 'ai', pose: 'ready', face: 1, at: [0.555, 1.2, 0.96], tall: [0.24, 1.16, 0.84] },
    ],
  },
  online: {
    hot: '#14b87a', on: INK,
    cast: [
      { who: 'rival', pose: 'rest', face: -1, at: [0.91, 1.18, 0.98], tall: [0.8, 1.27, 0.92], guest: true },
      { who: 'basic', pose: 'rest', face: 1, at: [0.655, 1.2, 0.86], tall: [0.28, 1.2, 0.84] },
    ],
  },
  pair: {
    hot: SIDE[0], on: INK, split: SIDE[1],
    cast: [
      { who: 'rival', pose: 'ready', face: -1, at: [0.92, 1.2, 0.96], tall: [0.88, 1.16, 0.84] },
      { who: 'basic', pose: 'ready', face: 1, at: [0.555, 1.2, 0.96], tall: [0.24, 1.16, 0.84] },
    ],
  },
  moves: { hot: '#e9e3d8', on: INK, cast: [{ who: 'basic', pose: 'rest', face: -1, at: [0.76, 1.2, 1.06], tall: [0.6, 1.28, 0.94] }] },
  boss: {
    hot: '#7d0f24', on: '#fff', moon: true,
    cast: [{ who: 'basic', pose: 'rest', face: 1, at: [0.72, 1.06, 0.8], tall: [0.58, 1.06, 0.74] }],
  },
  // 단계 고르기: 세운 화면에서는 목록 위에 얼굴이 보이게 작게 선다
  lessons: {
    hot: '#ffc21a', on: INK,
    cast: [
      { who: 'dummy', pose: 'rest', face: -1, at: [0.91, 1.08, 0.86], tall: [0.84, 0.86, 0.56] },
      { who: 'basic', pose: 'ready', face: 1, at: [0.555, 1.26, 1.02], tall: [0.42, 0.9, 0.62] },
    ],
  },
  about: { hot: '#7a4dff', on: '#fff', cast: [{ who: 'ai', pose: 'rest', face: -1, at: [0.82, 1.2, 1], tall: [0.72, 0.82, 0.52] }] },
  // 기술표: 시범(duel-demo.js)이 놓이므로 색면만 둔다
  move: { hot: '#e9e3d8', on: INK, cast: [] },
  // 튜토리얼을 마친 뒤
  taught: {
    hot: '#ffc21a', on: INK,
    cast: [
      { who: 'dummy', pose: 'rest', face: 1, at: [0.57, 1.02, 0.6], tall: [0.2, 1, 0.56] },
      { who: 'basic', pose: 'raise', face: -1, at: [0.78, 1.34, 1.14], tall: [0.66, 1.34, 1.06] },
    ],
  },
  // 결과: cast는 이긴 쪽에 따라 정한다
  result: { hot: '#3a3340', on: '#fff', cast: [] },
};
/** 장면이 바뀌는 시간(ms). duel.css의 wipe와 같다 */
const WIPE = 230;
/** 숨쉬기: 그려 두는 장수, 한 장이 나아가는 프레임, 한 장을 보이는 시간(ms) */
const BREATHS = 6;
const BREATH_STEP = 7;
const BREATH_MS = 130;
/** VS가 들어와 부딪치기까지, 갈라지는 데 걸리는 프레임 */
const CLASH = 12;
export const PART = 16;

/** VS: 칼을 비스듬히 세워 두 칼이 가운데에서 엇갈린다 */
const CROSS = { ...POSES.ready, hand: [24, -36, 0.2] };

const easeOut = (t) => 1 - (1 - clamp(t)) ** 3;
const easeIn = (t) => clamp(t) ** 2;

export class Poster {
  /** root: 겹칠 자리, behind: 색면의 어두운 쪽에 비치는 전투 캔버스 */
  constructor(root, behind) {
    this.root = root;
    this.behind = behind;
    /** 그리는 크기 (px) */
    this.size = { width: 0, height: 0 };
    this.baker = new Baker();
    /** VS의 그림 */
    this.cards = null;
    /** 온라인: 상대의 코드를 받았는지. 그 전에는 물음표가 있는 그림자만 서 있다 */
    this.met = false;
    /** 움직임을 줄이는 설정. 장면은 바로 바뀌고 캐릭터는 멈춰 있다 */
    this.calm = false;
    /** 사람마다 처음 한 장. 장면을 오갈 때 다시 그리지 않는다 */
    this.stills = new Map();
    this.grounds = new Map();
    this.scene = null;
    this.looks = ['basic', 'rival'];
    /** 지금 화면에 놓인 장면 {scene, el, actors, at}와, 놓으려고 준비하는 장면 */
    this.shown = this.turn = null;
  }

  /** 새 경기: 두 자리에 세울 사람을 정하고 메뉴의 그림을 치운다. player.js의 LOOKS 이름이다 */
  dress(looks) {
    this.looks = looks;
    this.#drop();
  }

  /** 그려 둔 것을 모두 버린다. 경기 중에 메뉴의 그림이 메모리를 차지하지 않게 한다 */
  #drop() {
    this.clear();
    this.cards = null;
    for (const still of this.stills.values()) still.then((image) => image.close?.()); // 그리는 중이면 끝난 뒤에
    this.stills.clear();
    this.grounds.clear();
  }

  /** 장면을 바꾼다. extra는 장면의 값을 덮어쓴다 (결과의 cast와 색) */
  show(name, extra = {}) {
    const next = { ...SCENES[name], ...extra, name };
    next.key = JSON.stringify(next);
    if (this.scene?.key === next.key) return next;
    this.scene = next;
    return next;
  }

  /** 부른 장면이 화면에 놓였는지 */
  get landed() { return this.shown?.scene === this.scene; }

  /** 그 장면이 화면을 다 덮었는지 */
  covers(now) { return this.landed && now - this.shown.at > WIPE + 100; }

  /** 결과: 이긴 쪽은 칼을 들고, 진 쪽은 그림자로 무릎을 꿇는다. 비기면 마주 서고, 중단되면 둘 다 그림자다 */
  #result(winner) {
    const lone = winner === 0 || winner === 1;
    const [a, b] = this.looks;
    const both = { pose: 'rest', shade: winner === null };
    return lone
      ? [
        { who: this.looks[1 - winner], pose: 'kneel', face: 1, at: [0.53, 1, 0.5], tall: [0.2, 0.98, 0.5], shade: true },
        { who: this.looks[winner], pose: 'raise', face: -1, at: [0.78, 1.34, 1.14], tall: [0.66, 1.34, 1.06] },
      ]
      : [
        { ...both, who: a, face: 1, at: [0.62, 1.14, 0.86], tall: [0.3, 1.14, 0.86] },
        { ...both, who: b, face: -1, at: [0.88, 1.14, 0.86], tall: [0.76, 1.14, 0.86] },
      ];
  }

  /** 승패가 정해지면 결과의 그림을 미리 그려 둔다 */
  prepare(winner) {
    for (const actor of this.#result(winner)) this.#still(actor);
  }

  showResult(winner) {
    const lone = winner === 0 || winner === 1;
    this.grounds.delete('result'); // 어두운 쪽에 지금의 전투가 비친다
    return this.show('result', { cast: this.#result(winner), hot: lone ? SIDE[winner] : SCENES.result.hot, on: winner === 0 ? INK : '#fff', at: performance.now() });
  }

  /** 크기가 바뀌면 그려 둔 것을 모두 버린다 */
  #fit() {
    const { clientWidth, clientHeight } = this.root;
    const k = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.3e6 / (clientWidth * clientHeight || 1)));
    const [w, h] = [Math.round(clientWidth * k), Math.round(clientHeight * k)];
    if (this.size.width === w && this.size.height === h) return;
    this.size = { width: w, height: h };
    this.#drop();
  }

  /** 놓인 그림을 모두 치운다. VS는 다시 부르면 그대로 나온다 */
  clear() {
    for (const el of this.root.querySelectorAll('.scene')) el.remove();
    this.shown = this.turn = null;
  }

  /** 세운 화면에서는 위쪽에만 캐릭터가 선다 */
  get #tall() { return this.size.width < this.size.height; }

  /** 메뉴와 결과 */
  draw(now) {
    this.#fit();
    const key = `${this.scene.key} ${this.met}`;
    if (this.turn?.key !== key) this.#mount(key);
    if (this.calm || !this.shown) return;
    const tick = Math.floor((now - this.shown.at) / BREATH_MS) - 1; // 들어오는 동안에는 새로 그리지 않아 끊기지 않는다
    const step = Math.max(0, tick) % (BREATHS * 2 - 2);
    for (const actor of this.shown.actors) this.#breathe(actor, step < BREATHS ? step : BREATHS * 2 - 2 - step); // 갔다가 되돌아온다
  }

  /** 장면을 화면에 놓는다. 새 장면이 오른쪽에서 사선으로 덮고, 먼저 있던 장면은 그 뒤에 치운다. */
  async #mount(key) {
    const { scene } = this;
    const turn = (this.turn = { key });
    const stills = await Promise.all(scene.cast.map((actor) => this.baker.rush(this.#still(actor))));
    if (this.turn !== turn) return; // 그리는 사이에 다른 장면을 골랐다
    const before = this.shown;
    this.cards?.el.remove();
    const same = before?.scene.name === scene.name; // 온라인에서 상대를 만났을 때는 덮지 않는다
    const el = document.createElement('div');
    el.className = same ? 'scene' : 'scene enter';
    el.append(this.#ground(scene), ...this.#streaks(scene));
    const actors = scene.cast.map((actor, i) => {
      const { left, top, w, h } = this.#frame(actor);
      const c = makeCanvas(w, h);
      c.className = 'actor';
      const k = this.root.clientWidth / this.size.width;
      Object.assign(c.style, { left: `${left * k}px`, top: `${top * k}px`, width: `${w * k}px`, animationDelay: `0s, ${-1.7 * i}s` });
      c.style.setProperty('--from', `${((actor.face < 0 ? 1 : -1) * 7 * (i + 1)) / scene.cast.length}vw`);
      el.append(c);
      const made = { actor, ctx: c.getContext('2d'), frames: [stills[i]], n: -1 };
      this.#breathe(made, 0);
      return made;
    });
    this.root.append(el);
    if (same) before.el.remove();
    else if (before) setTimeout(() => before.el.remove(), this.calm ? 0 : WIPE + 30);
    this.shown = { el, actors, scene, at: performance.now() };
    // 다음에 고를 장면을 미리 그려 둔다
    for (const { cast } of Object.values(SCENES)) for (const actor of cast) this.#still(actor);
  }

  /** 숨쉬기의 n번째 장으로 바꾼다. 아직 그리는 중이면 지금의 장에 머문다 */
  #breathe(made, n) {
    const { actor, ctx, frames } = made;
    if (made.n === n) return;
    if (!frames[n]) {
      frames[n] = this.#bake(actor, n).then((image) => { frames[n] = image; });
      return;
    }
    if (frames[n] instanceof Promise) return;
    made.n = n;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(frames[n], 0, 0);
  }

  /** 숨쉬기의 첫 장 */
  #still(actor) {
    const id = `${JSON.stringify(actor)} ${this.met}`;
    if (!this.stills.has(id)) this.stills.set(id, this.#bake(actor, 0));
    return this.stills.get(id);
  }

  #bake(actor, n) {
    const { who, pose, face, shade, guest } = actor;
    const { left, top, w, h } = this.#frame(actor);
    const { x, y, k } = this.#place(actor);
    const mark = Boolean(guest && !this.met);
    const fill = mark ? '#171016' : shade ? 'rgba(10,7,9,.9)' : null;
    return this.baker.paint({
      who, w, h, mark, p: { facing: face, pose: POSES[pose], fierce: pose === 'ready' },
      look: { x: x - left, y: y - top, k, f: IDLE + 8 + n * BREATH_STEP, fill, line: shade ? 0 : 0.75 },
    });
  }

  /** 발의 자리와 크기를 지금 화면에 맞춘다. */
  #place({ at, tall }) {
    const { width: W, height: H } = this.size;
    const [x, y, h] = this.#tall ? tall : at;
    const room = this.#tall ? Math.min(H * 0.56, W * 1.15) : H;
    return { x: x * W, y: y * room, k: (h * room) / 70 };
  }

  /** 캐릭터를 그려 둘 네모. 밀려 들어오고 떠오르는 만큼 화면 밖까지 담는다. */
  #frame(actor) {
    const { x, y, k } = this.#place(actor);
    const { width: W, height: H } = this.size;
    const [mx, my] = [W * 0.08, H * 0.03];
    const left = Math.round(Math.max(-mx, x - 80 * k));
    const top = Math.round(Math.max(-my, y - 126 * k));
    return { left, top, w: Math.round(Math.min(W + mx, x + 80 * k)) - left, h: Math.round(Math.min(H + my, y + 12 * k)) - top };
  }

  /** 색면. 장면마다 한 번만 그려 둔다 */
  #ground({ hot, split, moon, name }) {
    if (this.grounds.has(name)) return this.grounds.get(name);
    const { width: W, height: H } = this.size;
    const c = makeCanvas(W, H);
    c.className = 'ground';
    const g = c.getContext('2d', { alpha: false });
    const u = Math.min(W, H) / 720;
    const band = (x0, x1, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(x0, 0);
      g.lineTo(x1, 0);
      g.lineTo(x1 - H * TAN, H);
      g.lineTo(x0 - H * TAN, H);
      g.fill();
    };
    g.drawImage(this.behind, 0, 0, W, H);
    g.fillStyle = 'rgba(8,5,8,.84)';
    g.fillRect(0, 0, W, H);
    const from = (this.#tall ? 0.3 : 0.47) * W;
    const far = W + H * TAN;
    band(from - 26 * u, from - 14 * u, hot);
    band(from, far, hot);
    // 넓이가 다른 결을 겹쳐 색면이 납작해 보이지 않게 한다
    for (const [x, w, a] of [[0.1, 0.05, 0.1], [0.3, 0.2, 0.13], [0.62, 0.035, 0.2], [0.72, 0.4, 0.2]]) {
      const x0 = mix(from, far, x);
      band(x0, x0 + (far - from) * w, `rgba(0,0,0,${a})`);
    }
    if (split) {
      const middle = mix(from, W, 0.5) + (H * TAN) / 2;
      band(middle, far, split);
      band(mix(middle, far, 0.45), far, 'rgba(0,0,0,.16)');
      band(middle - 9 * u, middle + 9 * u, INK);
    }
    if (moon) {
      const r = (this.#tall ? 0.34 * W : 0.36 * H);
      const [x, y] = this.#tall ? [W * 0.6, H * 0.28] : [W * 0.73, H * 0.42];
      for (const [size, color] of [[1.1, '#ff5a5f'], [1.03, INK], [1, '#f0273c']]) {
        g.fillStyle = color;
        g.beginPath();
        g.arc(x, y, r * size, 0, TAU);
        g.fill();
      }
    }
    this.#dots(g, from, u);
    // 아래를 눌러 캐릭터의 발치와 안내 글이 잘 보이게 한다
    const low = g.createLinearGradient(0, H * 0.62, 0, H);
    low.addColorStop(0, 'rgba(8,5,8,0)');
    low.addColorStop(1, 'rgba(8,5,8,.62)');
    g.fillStyle = low;
    g.fillRect(0, 0, W, H);
    this.grounds.set(name, c);
    return c;
  }

  /** 인쇄물 같은 망점: 오른쪽 위에서 왼쪽 아래로 갈수록 작아진다. */
  #dots(g, from, u) {
    const { width: W, height: H } = this.size;
    const step = 13 * u;
    g.fillStyle = 'rgba(0,0,0,.2)';
    g.beginPath();
    for (let j = 0, y = 0; y < H * 0.62; j++, y += step * 0.87) {
      for (let x = W + (j % 2 ? step / 2 : 0); x > from - y * TAN; x -= step) {
        const r = step * 0.46 * clamp(1 - (W - x) / (W - from) - (y / H) * 0.9);
        if (r < 0.6) continue;
        g.moveTo(x + r, y);
        g.arc(x, y, r, 0, TAU);
      }
    }
    g.fill();
  }

  /** 색면 위를 지나가는 가는 사선. 쉬는 동안에도 화면이 멈춰 보이지 않게 한다 */
  #streaks({ on }) {
    if (this.calm) return [];
    return [[7, 15, 0.4, 0.3], [36, 10, 0.18, 0.45], [17, 21, 1.1, 0.1]].map(([ago, seconds, width, alpha]) => {
      const el = document.createElement('i');
      Object.assign(el.style, { width: `${width}%`, opacity: alpha, background: on, animationDuration: `${seconds}s`, animationDelay: `${-ago}s` });
      return el;
    });
  }

  // ── VS ──

  /**
   * 경기를 시작할 때 두 사람이 부딪치는 장면. 두 면이 갈라지면 뒤의 전투가 드러난다.
   * since: 시작한 뒤의 프레임, part: 갈라지기 시작하는 프레임
   */
  drawVersus(since, part) {
    this.#fit();
    if (this.turn) this.clear();
    this.cards ??= this.#deal();
    const { el, fields, fighters, flash } = this.cards;
    if (!el.isConnected) this.root.append(el);
    const [W, H] = [this.root.clientWidth, this.root.clientHeight];
    const away = this.calm ? 0 : Math.max((1 - easeOut(since / CLASH)) * 0.75, easeIn((since - part) / PART) * 1.15);
    const after = since - CLASH;
    const jolt = !this.calm && after >= 0 && after < 10 ? Math.sin(after * 2.4) * (10 - after) * 0.0016 * W : 0;
    const drift = this.calm || this.#tall ? 0 : clamp(after / 70) * 0.014 * W; // 서로에게 조금씩 다가간다
    for (const side of [0, 1]) {
      const dir = side ? 1 : -1;
      const [x, y] = [dir * away * W + jolt, this.#tall ? dir * away * H * 0.1 : 0];
      fields[side].style.transform = `translate(${x}px, ${y}px)`;
      fighters[side].style.transform = `translate(${x - dir * drift}px, ${y}px)`;
    }
    flash.style.opacity = !this.calm && after >= 0 && after < 5 ? 0.6 - after * 0.12 : 0;
  }

  /** VS의 그림을 한 번만 그려 두고 옮기기만 한다: 편마다 색면 한 장, 사람 한 장 */
  #deal() {
    const { width: W, height: H } = this.size;
    const tall = this.#tall;
    const k = this.root.clientWidth / W;
    const el = document.createElement('div');
    el.className = 'scene';
    const margin = Math.ceil(W * 0.03); // 조금 움직여도 화면 끝에서 잘린 자리가 보이지 않을 만큼
    const layer = (left, w) => {
      const c = makeCanvas(w, H);
      c.className = 'layer';
      Object.assign(c.style, { left: `${left * k}px`, width: `${w * k}px` });
      c.getContext('2d').translate(-left, 0);
      return c;
    };
    // 나누는 선: 눕힌 화면은 세로에 가깝게, 세운 화면은 가로에 가깝게
    const line = tall
      ? [[-W, H * 0.5 + W * 0.3], [W * 2, H * 0.5 - W * 0.3]]
      : [[W / 2 + (H * TAN) / 2, 0], [W / 2 - (H * TAN) / 2, H]];
    /** 편의 면 안에만 그리고 나누는 선을 긋는다 */
    const inside = (ctx, side, paint) => {
      const dir = side ? 1 : -1;
      const far = tall ? [[W * 2, side ? H * 2 : -H], [-W, side ? H * 2 : -H]] : [[dir * W * 2, H], [dir * W * 2, 0]];
      ctx.save();
      ctx.beginPath();
      for (const [x, y] of [...line, ...far]) ctx.lineTo(x, y);
      ctx.clip();
      paint();
      ctx.restore();
      ctx.strokeStyle = INK;
      ctx.lineWidth = (15 * Math.min(W, H)) / 720;
      ctx.beginPath();
      for (const [x, y] of line) ctx.lineTo(x, y);
      ctx.stroke();
    };
    const fields = SIDE.map((color, side) => {
      const c = layer(-margin, W + margin * 2);
      const ctx = c.getContext('2d');
      inside(ctx, side, () => {
        ctx.fillStyle = color;
        ctx.fillRect(-W, -H, W * 3, H * 3);
        this.#rays(ctx, side);
      });
      return c;
    });
    const fighters = this.looks.map((who, side) => {
      const face = side ? -1 : 1;
      const at = tall
        ? { x: W * (side ? 0.6 : 0.4), y: H * (side ? 1.32 : 0.78), k: (H * 0.5) / 44 }
        : { x: W * (side ? 0.815 : 0.185), y: H * 1.5, k: H / 59 };
      const left = Math.round(Math.max(-margin, at.x - 80 * at.k));
      const w = Math.round(Math.min(W + margin, at.x + 80 * at.k)) - left;
      const c = layer(left, w);
      const job = { who, w, h: H, p: { facing: face, pose: CROSS, fierce: true }, look: { ...at, x: at.x - left, line: 0.75, turn: face * 0.05 } };
      this.baker.rush(this.baker.paint(job)).then((image) => {
        const ctx = c.getContext('2d');
        const paint = () => ctx.drawImage(image, left, 0);
        // 위아래로 나뉘면 위쪽 사람의 다리가 아래를 가리지 않게 면 안에만 그린다. 나란히 서면 두 칼이 선을 넘어 엇갈린다
        if (tall) inside(ctx, side, paint);
        else paint();
      });
      return c;
    });
    const flash = document.createElement('div');
    flash.className = 'flash';
    el.append(...fields, fighters[1], fighters[0], flash);
    return { el, fields, fighters, flash };
  }

  /** 가운데로 몰리는 굵은 선 */
  #rays(ctx, side) {
    const { width: W, height: H } = this.size;
    const u = Math.min(W, H) / 720;
    for (let i = 0; i < 9; i++) {
      const at = ((i * 0.377) % 1) * W * 1.1;
      ctx.fillStyle = i % 3 ? 'rgba(0,0,0,.15)' : 'rgba(255,255,255,.2)';
      const w = (i % 3 ? 54 : 7) * u;
      const x = side ? W * 1.1 - at : at;
      ctx.beginPath();
      for (const [px, py] of [[x, 0], [x + w, 0], [x + w - H * TAN, H], [x - H * TAN, H]]) ctx.lineTo(px, py);
      ctx.fill();
    }
  }
}
