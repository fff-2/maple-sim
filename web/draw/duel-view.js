// 1대1 대전의 그림. 배경과 캐릭터는 보스전의 것을 쓰고, 두 사람의 상태를 번갈아 끼워 그린다.
import { clamp, dropStills, easeOut, FLOOR, hash, makeCanvas, mix, smooth, sy, TAU, VIEW_H } from './kit.js';
import { drawAir, GROUND, LAYERS, paintVignette } from './stage.js';
import { drawAct } from './skills.js';
import { LOOKS, makeBlade, playerFigure } from './player.js';
import { t } from '../i18n/lang.js';
import { Renderer } from './renderer.js';
import { BLOCK_LIFE, BREAK_LIFE, drawBlocked, drawBroken, drawHeld, drawOutline, drawPierce, drawSkid, hush, jolt, react } from './duel-guard.js';

/** 사람마다 따로 기억해야 하는 값 */
const OWN = ['look', 'grad', 'plainBlade', 'prev', 'trail', 'guardFrom', 'revived', 'barrierFrom', 'shieldAt', 'stanceFrom',
  'steelHit', 'tied', 'tookOffAt', 'landedAt', 'flashAt', 'upAt'];
/** 1P와 2P의 글자색. duel.css의 --p0, --p1-text와 같다 */
const COLORS = ['#ff9f1c', '#6ba4ff'];
const INK = '#0a0709';
const BLOOD = '#e5172f';
const PAPER = '#f6f1ea';
/** duel.css의 --num, --display와 본문 글꼴 */
const NUM = '400 {}px DuelNum, Impact, sans-serif';
const TITLE = `400 {}px ${globalThis.document ? getComputedStyle(document.documentElement).getPropertyValue('--display') : ''}`;
const BODY = '800 {}px Pretendard, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

/** 두 사람이 이만큼 가까우면 끝까지 당긴다. 이보다 멀면 그만큼 넓게 본다 */
const CLOSE = 320;
/** 좁은 화면에서 가장 가까이 본 폭, 넓은 화면에서 당기는 정도 */
const NARROW = 460;
const PUSH_IN = 1.6;
/** 뛰어올라도 이름표까지 보이는 높이 */
const HEADROOM = 250;
/** 시범에서 위아래로 보이는 높이 */
const SHOT_H = 190;
/** 캐릭터가 화면 끝에서 떨어져 있는 거리 */
const EDGE = 60;
/** 머리 위의 글자가 떠 있는 프레임. 그 안에 또 맞으면 피해를 더해 적는다 */
const WORD_LIFE = 48;
/** 결정타가 닿은 순간을 붙잡아 두는 프레임 */
const FREEZE = 9;

export class DuelView extends Renderer {
  constructor(canvas, rules) {
    super(canvas, { classDef: rules.class, bossDef: { arena_width: rules.arena_width, patterns: [], minions: [], body: { width: 1, height: 1 } } });
    /** 메뉴 뒤: 사람 없이 무대만 화면에 가득 그린다 */
    this.empty = false;
    /** 바닥 아래에 비워 둘 높이(px). 스킬 칸이 캐릭터를 가리지 않게 한다 */
    this.under = 0;
    /** 손가락 버튼이 가리는 왼쪽과 오른쪽의 폭(px). 무대는 그 뒤까지 그리고, 두 사람은 그 사이에 잡는다 */
    this.sides = [0, 0];
    /** 결정타의 순간: 무대를 진홍과 검정 두 색으로 그린다 */
    this.duo = false;
    /** 기술의 시범: 맵이 아니라 두 사람만 담는다. {wide: 보이는 폭, aim: 두 사람의 가운데에서 카메라를 옮기는 거리} */
    this.shot = null;
    /** 튜토리얼: 무대를 어둡게 하는 정도와, 쓰러진 사람이 언제 일어나는지 발밑에 보일지 */
    this.dim = 0;
    this.rises = false;
    /** 움직임을 줄이는 설정 */
    this.calm = false;
    this.rules = rules;
    this.names = ['', ''];
    /** 겹쳤을 때 앞에 그릴 사람. 내 캐릭터가 가려지지 않게 한다 */
    this.front = 1;
    this.dress(['basic', 'rival']);
    /** 따라가는 카메라의 폭과 가운데 */
    this.wide = this.center = 0;
    this.reset();
  }

  /** 두 사람의 모습을 정한다. ids: [왼쪽, 오른쪽]의 LOOKS 이름 */
  dress(ids) {
    this.own = ids.map((id) => {
      this.look = LOOKS[id];
      this.makeGradients();
      return { look: this.look, grad: this.grad, plainBlade: makeBlade(this.look) };
    });
  }

  /** 그리는 데 쓸 모습. 막는 중인지(guarding), 쓰러진 정도(fallen)와 구른 정도(rolling)를 더한다. */
  #dressed(snap) {
    const { rules } = this;
    const { stun } = rules.down;
    return snap.players.map((p, i) => {
      const lost = p.hp <= 0 && snap.phase !== 'fight';
      const down = snap.down[i];
      const skill = p.act && this.cls.skills[p.act.skill];
      const rolls = skill?.id === 'roll';
      return {
        ...p,
        iframe: 0,
        guarding: snap.guarding[i] && !lost,
        hurt_iframe: down || lost || snap.guarding[i] ? 0 : p.hurt_iframe,
        fallen: lost ? smooth(clamp((rules.rest_frames - snap.left) / 14)) : Math.min(smooth(clamp((stun - down) / 12)), smooth(clamp(down / 14))),
        rolling: rolls && p.act.phase === 'active' ? 1 - p.act.left / skill.active : 0,
        crouching: !lost && (p.crouching || rolls),
      };
    });
  }

  reset() {
    this.resetEffects();
    const fresh = Object.fromEntries(OWN.map((k) => [k, this[k]]));
    this.own = this.own.map(({ look, grad, plainBlade }) => ({ ...fresh, trail: [], look, grad, plainBlade }));
    /** 머리 위의 글자: 피해나 막기 */
    this.words = [null, null];
    /** 결정타가 닿은 때의 {snap, x, y}와, 두 색으로 바뀐 프레임 */
    this.blow = this.duoFrom = null;
    this.duo = false;
    /** 막아 낸 순간과 뚫린 순간의 그림 */
    this.guards = [];
    this.seen = new Map();
    this.last = -1;
    this.phase = '';
  }

  /** i번 사람의 상태를 끼우고 `paint`를 한다. */
  #as(i, paint) {
    Object.assign(this, this.own[i]);
    paint();
    for (const k of OWN) this.own[i][k] = this[k];
  }

  /** 화면 크기에 맞춰 바닥의 자리와 당길 수 있는 범위를 정하고 배경을 그려 둔다. 바뀌었으면 true */
  resize() {
    const [w, h, dpr] = this.pixels();
    const { shot } = this;
    const key = [w, h, dpr, this.under, ...this.sides, this.empty, this.calm, shot?.wide].join();
    if (key === this.size) return false;
    this.size = key;
    dropStills(this);
    Object.assign(this.canvas, { width: w, height: h });
    this.dpr = dpr;
    this.floorY = this.empty ? h : Math.round(h - Math.max(this.under * dpr, h * (shot ? 0.16 : 0.08)));
    const [left, right] = this.empty || shot ? [0, 0] : this.sides.map((px) => px * dpr);
    /** 두 사람을 담는 폭과 그 가운데 */
    const clear = w - left - right;
    this.clear = { width: clear, middle: left + clear / 2 };
    const wide = this.empty ? h / FLOOR : Math.min(this.floorY / 540, clear / (h > w ? 1010 : 1100));
    const narrow = Math.min(clear / NARROW, (this.calm ? 1 : 1.8) * dpr);
    const room = (this.floorY - h * 0.2) / HEADROOM;
    const close = shot ? Math.min(w / shot.wide, h / SHOT_H) : this.empty ? wide : Math.max(wide, Math.min(room, Math.max(narrow, this.calm ? 0 : wide * PUSH_IN)));
    /** 보이는 폭의 [최소, 최대] */
    this.span = [clear / close, clear / (shot ? close : wide)];
    /** 카메라가 벽 너머로 나가는 폭과, 버튼 뒤까지 그려 둘 폭 */
    this.past = Math.max(30, (this.span[1] - this.arenaW) / 2);
    this.outside = this.past + Math.max(left, right) / (shot ? close : wide);

    // 먼 배경은 당기지 않고 늘 화면 위까지 채운다. 세운 화면에서도 하늘이 비지 않는다
    const back = Math.max(wide, this.floorY / FLOOR);
    const paint = (layer, k, width, ...sides) => {
      const img = makeCanvas(width * k, VIEW_H * k);
      const b = img.getContext('2d');
      b.scale(k, k);
      layer.paint(b, width, ...sides);
      return img;
    };
    const near = LAYERS.at(-1);
    // 반만 한 크기로 그렸다가 늘려서, 뒤가 조금 흐리고 사람이 또렷하다
    this.soft = this.empty ? 1 : 2;
    this.far = LAYERS.slice(0, -1).map((layer) => ({ speed: layer.speed, img: paint(layer, back / this.soft, Math.max(1010, w / back + 240)) }));
    this.backY = Math.round(this.floorY - FLOOR * back);
    this.near = paint(near, close, this.arenaW + this.outside * 2, this.outside, this.outside);
    this.vignette = makeCanvas(w, h);
    const v = this.vignette.getContext('2d');
    if (!this.empty) {
      v.fillStyle = 'rgba(8,5,14,.34)';
      v.fillRect(0, 0, w, h);
    }
    v.scale(h / VIEW_H, h / VIEW_H);
    paintVignette(v, (w / h) * VIEW_H);
    return true;
  }

  /** 두 사람이 늘 보이게 하면서, 가까이 있으면 당긴다. frames가 null이면 곧바로 그 자리로 간다. */
  #follow({ players: [a, b] }, frames) {
    const [min, max] = this.span;
    const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const want = this.empty ? max : clamp(right - left + min - CLOSE, min, max);
    const ease = (from, to, keep) => (frames === null ? to : mix(from, to, 1 - keep ** frames));
    const edge = Math.min(EDGE, (max - right + left) / 2);
    // 멀어질 때는 빨리, 가까워질 때는 천천히 따라간다
    this.wide = clamp(ease(this.wide, want, want > this.wide ? 0.86 : 0.95), Math.max(min, right - left + edge * 2), max);
    const half = this.wide / 2;
    const middle = this.empty ? this.arenaW / 2 : (left + right) / 2 + (this.shot?.aim ?? 0);
    this.center = clamp(clamp(ease(this.center, middle, 0.86), right + edge - half, left - edge + half), half - this.past, this.arenaW + this.past - half);
    // 결정타에는 벽을 생각하지 않고 두 사람을 한가운데에 더 크게 잡는다
    if (this.duo) this.#aim(middle, Math.max(min * 0.78, right - left + edge * 4), this.canvas.width / 2); // 이때는 버튼이 없다
    else this.#aim(this.center, this.wide);
  }

  /** x를 화면의 middle에 두고, 버튼 사이에 width만큼 보이게 한다. */
  #aim(x, width, middle = this.clear.middle) {
    this.k = this.clear.width / width;
    this.viewW = this.canvas.width / this.k;
    this.cam = { x: x - middle / this.k, y: 0 };
    this.worldX = -this.cam.x * this.k;
    this.worldY = this.floorY - FLOOR * this.k;
    this.crop = Math.max(0, -this.worldY / this.k);
  }

  drawDuel(snap) {
    const { ctx } = this;
    const sized = this.resize();
    this.f = snap.frame;
    if (snap.frame < this.last) this.reset();
    const jumped = this.last < 0 || snap.frame - this.last > 30 || (snap.phase === 'ready' && this.phase === 'rest');
    this.#follow(snap, sized || jumped ? null : snap.frame - this.last);
    if (snap.frame !== this.last) this.#ingest(snap, jumped);
    const broke = !this.calm && this.guards.findLast((g) => g.broken);
    if (broke) this.worldX += jolt(broke, this.f - broke.born) * this.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.save();
    if (this.duo) this.#duotone(snap);
    else this.#scene(snap);
    ctx.restore();
  }

  #scene(snap) {
    const { ctx, k, canvas: { width: W, height: H } } = this;
    ctx.fillStyle = GROUND;
    ctx.fillRect(0, 0, W, H);
    for (const { img, speed } of this.far) {
      const [w, h] = [img.width * this.soft, img.height * this.soft];
      const spare = (w - W) / 2;
      ctx.drawImage(img, -Math.round(spare + clamp((this.center - this.arenaW / 2) * speed * k, -spare, spare)), this.backY, w, h);
    }
    ctx.drawImage(this.near, this.worldX - this.outside * k, this.worldY, (this.arenaW + this.outside * 2) * k, VIEW_H * k);
    ctx.fillRect(0, this.worldY + VIEW_H * k - 1, W, H);
    ctx.drawImage(this.vignette, 0, 0);
    this.toWorld();
    drawAir(this);
    if (this.empty) return;
    this.#walls();
    const broke = !this.calm && this.guards.findLast((g) => g.broken);
    const dim = Math.max(this.dim, broke ? hush(this.f - broke.born) : 0);
    if (dim > 0) this.#shade(dim);
    this.drawEffects('back');
    this.drawEffects('skill');
    const people = this.#dressed(snap);
    if (this.rises) people.forEach((p, i) => snap.down[i] && this.#rising(p, snap.down[i]));
    for (const g of this.guards) {
      const age = this.f - g.born;
      if (g.broken) {
        drawPierce(this, g, age, this.calm);
        continue;
      }
      if (age < 16) g.end = people[g.who].x;
      drawSkid(this, g, age);
    }
    for (const i of this.#order) this.#as(i, () => this.#person(people[i], i));
    this.drawSparks();
    for (const g of this.guards) (g.broken ? drawBroken : drawBlocked)(this, g, this.f - g.born, this.calm);
    this.drawEffects('top');
    if (snap.phase === 'done') return;
    const at = this.#spread(people);
    for (const i of this.#order) this.#tag(people[i], i, at[i]);
  }

  /** 그리는 차례 */
  get #order() {
    const last = this.guards.findLast((g) => g.broken)?.who ?? this.front; // 뚫은 칼이 맞은 사람의 얼굴을 덮지 않게
    return [1 - last, last];
  }

  /** 이름표의 x. 겹쳐 서면 왼쪽 사람의 것은 왼쪽으로, 오른쪽 사람의 것은 오른쪽으로 벌린다. */
  #spread([a, b]) {
    const { ctx } = this;
    ctx.font = BODY.replace('{}', this.#nameSize);
    const [wa, wb] = this.names.map((name) => ctx.measureText(name).width);
    // 한 사람이 높이 떠 있으면 벌리지 않아도 된다
    const need = ((wa + wb) / 2 + 14) * clamp((64 - Math.abs(a.y - b.y)) / 24);
    const short = need - Math.abs(a.x - b.x);
    if (short <= 0) return [a.x, b.x];
    const dir = a.x <= b.x ? 1 : -1;
    const half = need / 2;
    const middle = clamp((a.x + b.x) / 2, this.left + half + wa / 2, this.right - half - wb / 2);
    return [middle - dir * half, middle + dir * half];
  }

  get #nameSize() { return Math.max(16, Math.round((14 * this.dpr) / this.k)); }

  /** 결정타: 진홍 바탕에 두 사람의 그림자와 흰 칼자국, 맞은 자리로 몰리는 검은 선만 남긴다. 처음에는 닿은 순간에 멈춰 있다. */
  #duotone(now) {
    const { ctx, blow, canvas: { width: W, height: H } } = this;
    this.duoFrom ??= this.f;
    const age = this.f - this.duoFrom;
    const snap = blow && age < FREEZE ? blow.snap : now;
    ctx.fillStyle = BLOOD;
    ctx.fillRect(0, 0, W, H);
    this.toWorld();
    const people = this.#dressed(snap);
    const { x } = people.reduce((a, b) => (b.hp < a.hp ? b : a));
    const y = FLOOR - 46;
    ctx.fillStyle = INK;
    ctx.beginPath();
    for (let i = 0; i < 26; i++) {
      const a = ((i + hash(i + 3) * 0.7) / 26) * TAU;
      const from = 190 + hash(i + 40) * 170;
      const w = 0.012 + hash(i + 80) * 0.03;
      ctx.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from);
      for (const side of [-w, w]) ctx.lineTo(x + Math.cos(a + side) * 2400, y + Math.sin(a + side) * 2400);
    }
    ctx.fill();
    ctx.fillRect(-2000, FLOOR, 5000, 2000);
    if (blow && age < FREEZE) {
      this.#flat(PAPER, () => people.forEach((p, i) => p.hp > 0 && this.#as(i, () => drawAct(this, p))));
      this.#flat(INK, () => this.#figures(people));
      this.toWorld();
      this.#star(blow.x, blow.y, 46 * (this.calm ? 1 : 1.6 - 0.6 * easeOut(clamp(age / 5))));
    } else this.#flat(INK, () => this.#figures(people));
  }

  #figures(people) {
    people.forEach((p, i) => this.#as(i, () => {
      this.bladeImg = this.plainBlade;
      playerFigure(this, p, p.x, sy(p.y), 1);
    }));
  }

  /** 맞은 자리의 흰 별 */
  #star(x, y, r) {
    const { ctx } = this;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const far = i % 2 ? 0.26 : i % 4 ? 0.6 : 1;
      const a = (i / 16) * TAU + 0.21;
      ctx.lineTo(x + Math.cos(a) * r * far, y + Math.sin(a) * r * far);
    }
    ctx.closePath();
    ctx.lineJoin = 'miter';
    ctx.lineWidth = 6;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = PAPER;
    ctx.fill();
  }

  /** paint가 그리는 것을 색 하나로만 칠해 얹는다. */
  #flat(color, paint) {
    const { ctx, canvas: { width: W, height: H } } = this;
    this.shadow ??= makeCanvas(1, 1);
    if (this.shadow.width !== W || this.shadow.height !== H) Object.assign(this.shadow, { width: W, height: H });
    const own = this.shadow.getContext('2d');
    own.setTransform(1, 0, 0, 1, 0, 0);
    own.globalAlpha = 1;
    own.globalCompositeOperation = 'source-over';
    own.clearRect(0, 0, W, H);
    this.ctx = own;
    this.toWorld();
    paint();
    this.ctx = ctx;
    own.globalAlpha = 1;
    own.setTransform(1, 0, 0, 1, 0, 0);
    own.globalCompositeOperation = 'source-in';
    own.fillStyle = color;
    own.fillRect(0, 0, W, H);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.shadow, 0, 0);
  }

  /** 맵의 끝. 바깥은 어둡게 덮는다. */
  #walls() {
    const { ctx } = this;
    // 버튼 뒤로 벽 너머가 넓게 보일 때는 검은 칸처럼 보이지 않게 덜 어둡게 한다
    const [near, far] = this.sides[0] ? [0.2, 0.42] : [0.55, 0.94];
    for (const [x, dir] of [[0, -1], [this.arenaW, 1]]) {
      const g = ctx.createLinearGradient(x, 0, x + dir * 120, 0);
      g.addColorStop(0, `rgba(8,5,15,${near})`);
      g.addColorStop(1, `rgba(8,5,15,${far})`);
      ctx.fillStyle = g;
      ctx.fillRect(dir < 0 ? x - 2000 : x, -2000, 2000, 4000);
      ctx.fillStyle = 'rgba(160,172,230,.35)';
      ctx.fillRect(x - 1, FLOOR - 420, 2, 420);
    }
  }

  /** 사람만 남기고 무대를 어둡게 한다. */
  #shade(dim) {
    const { ctx, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgba(10,7,9,${0.72 * dim})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    this.toWorld();
  }

  /** 일어날 때까지 남은 시간: 발밑의 고리가 다 차면 일어난다. */
  #rising(p, left) {
    const { ctx } = this;
    const full = 1 - left / this.rules.down.stun;
    const ring = (to, color, width) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.ellipse(p.x, FLOOR, 54, 13, 0, -TAU / 4, to * TAU - TAU / 4);
      ctx.stroke();
    };
    ring(1, INK, 11);
    ring(1, '#6d6168', 5);
    ring(full, left <= 8 ? '#fff' : '#ffc21a', 6);
  }

  /** 사람의 몸 가운데가 캔버스의 어디인지 (px) */
  spot({ x, y }) {
    return { x: (this.worldX + x * this.k) / this.dpr, y: (this.worldY + (sy(y) - 34) * this.k) / this.dpr };
  }

  #person(p, i) {
    const { ctx } = this;
    const y = sy(p.y);
    const act = p.act && this.cls.skills[p.act.skill];
    if (act?.id === 'heavy' && p.act.phase === 'startup') {
      // 강공격은 보고 대응할 수 있게 크게 알린다
      const t = 1 - p.act.left / act.startup;
      this.drawGlow('red', p.x, y - 40, 70 + 60 * t, 0.35 + 0.5 * t);
      this.ellipse(p.x, y - 38, 78 - 40 * t, 78 - 40 * t, '#ff7a6a', 3, 0.4 + 0.6 * t);
    }
    const g = this.guards.at(-1);
    const age = g ? this.f - g.born : 0;
    const mine = g?.who === i;
    // 막힌 칼의 궤적은 닿은 자리에서 꺾인 것으로 바꿔 그린다 (drawBlocked)
    const stopped = g && !mine && !g.broken && p.act?.skill === g.skill && p.act.phase !== 'startup';
    if (act?.hitbox && !stopped && !(p.fallen > 0)) drawAct(this, p);
    const { p: body, shift, squash } = g ? react(this, p, g, age, mine) : { p, shift: 0, squash: 0 };
    const glows = mine && !g.broken && !(p.fallen > 0);
    ctx.save();
    ctx.translate(shift, 0);
    if (glows) drawOutline(this, body, p.x, y, age);
    this.drawPlayer(body);
    if (p.guarding) {
      // 고리도 맞은 쪽에서 눌렸다가 돌아온다
      ctx.translate(p.x, y - 36);
      ctx.scale(1 - 0.1 * squash, 1 + 0.05 * squash);
      drawHeld(this, 0, 0, this.f - this.guardFrom);
    }
    ctx.restore();
  }

  /** 머리 위의 이름과, 그 위의 피해나 막기. 한 사람에게 글자가 한 줄씩만 있어 겹치지 않는다. at은 글자의 x */
  #tag(p, i, at) {
    const { ctx, f } = this;
    const px = this.dpr / this.k; // 화면의 1px
    const top = sy(p.y) - (p.crouching || p.fallen > 0.5 ? 62 : 92) + Math.sin(f * 0.08) * 2;
    ctx.fillStyle = COLORS[i];
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const [x, y] of [[-7, -10], [7, -10], [0, 0]]) ctx.lineTo(p.x + x, top + y);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    const size = this.#nameSize;
    this.#write(this.names[i], at, top - 16, BODY, size, COLORS[i]);
    const above = top - 26 - size;
    const act = p.act && this.cls.skills[p.act.skill];
    if (act?.id === 'heavy' && p.act.phase === 'startup') {
      // 누구의 강공격인지 편의 색으로 두른다
      const big = Math.max(40, 30 * px);
      this.#write('!', at, above, NUM, big, COLORS[i], 1, 0.62);
      return this.#write('!', at, above, NUM, big, '#fff', 1, 0.3, COLORS[i]);
    }
    const word = this.words[i];
    if (!word || f - word.born >= WORD_LIFE) return undefined;
    const age = f - word.born;
    const pop = 1 + 0.5 * (1 - easeOut(clamp(age / 7)));
    return this.#write(word.text, at, above - 8 * easeOut(clamp(age / WORD_LIFE)), word.damage ? NUM : TITLE, Math.max(word.damage ? 34 : 26, 22 * px) * pop, word.color, clamp((WORD_LIFE - age) / 8));
  }

  #write(text, x, y, font, size, color, alpha = 1, edge = 0.28, line = INK) {
    const { ctx } = this;
    ctx.font = font.replace('{}', size.toFixed(1));
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * edge;
    ctx.strokeStyle = line;
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    const half = ctx.measureText(text).width / 2 + 4;
    const at = clamp(x, this.left + half, this.right - half);
    ctx.strokeText(text, at, y);
    ctx.fillText(text, at, y);
    ctx.globalAlpha = 1;
  }

  #ingest(snap, jumped) {
    this.last = snap.frame;
    this.phase = snap.phase;
    if (snap.players.every((p) => p.hp > 0)) this.blow = this.duoFrom = null; // 새 라운드이거나 되감겨서 살아났다
    const held = this.own.map((o) => o.prev?.guarding);
    this.#dressed(snap).forEach((p, i) => this.#as(i, () => {
      if (this.prev && !jumped) this.trackPlayer(p, this.prev);
      if (p.guarding && !this.prev?.guarding) this.guardFrom = this.f;
      this.prev = p;
    }));
    // 되감기로 같은 일이 다시 와도 한 번만 그린다. 피해 숫자는 확정된 뒤에 띄운다
    for (const [frame, e] of snap.events) {
      const key = `${frame} ${e.kind} ${e.who} ${e.skill}`;
      const state = this.seen.get(key);
      if (!state) {
        if (e.kind === 'hit') this.#hit(e, snap, held[e.who]);
        if (e.kind === 'block') this.#block(e, snap.players);
      }
      const settled = frame <= snap.settled;
      if (settled && state !== 'done' && e.kind === 'hit') this.#hurt(e);
      this.seen.set(key, settled ? 'done' : 'shown');
    }
    for (const key of this.seen.keys()) if (parseInt(key, 10) < snap.frame - 120) this.seen.delete(key);
    for (const list of ['fx', 'sparks', 'guards']) this[list] = this[list].filter((e) => this.f - e.born < e.life);
  }

  /** guarded: 막고 있었는데 맞았다 */
  #hit(e, snap, guarded) {
    const from = snap.players[1 - e.who];
    const broken = guarded && this.cls.skills[e.skill].id === 'heavy';
    if (broken) this.#guard(e, from, true);
    if (snap.players[e.who].hp <= 0) this.blow = { snap, x: e.x + Math.sign(from.x - e.x) * 22, y: sy(e.y) - 36 };
    if (broken) return; // 그냥 맞은 것과 다르게, 붉은 빛 대신 깨진 고리를 보인다
    this.addSpark(`s${e.who}`, e.x, e.y + 40, from, e.damage * 4);
    this.addFx('burst', 18, { x: e.x, y: e.y + 36, glow: 'red', r: e.damage > 15 ? 150 : 90 });
  }

  /** 피해 숫자. 이어서 맞으면 더한 값으로 바꿔 적는다. K.O. 글자가 뜬 뒤에 늦게 나오지 않게 결정타의 것은 적지 않는다. */
  #hurt({ who, damage }) {
    if (this.blow) {
      this.words = [null, null];
      return;
    }
    const old = this.words[who];
    const sum = damage + (old && this.f - old.born < WORD_LIFE ? old.damage : 0);
    this.words[who] = { text: `-${sum}`, damage: sum, color: COLORS[1 - who], born: this.f };
  }

  #block(e, players) {
    const from = players[1 - e.who];
    this.#guard(e, from, false);
    this.words[e.who] = { text: t('막기'), damage: 0, color: COLORS[e.who], born: this.f };
  }

  #guard(e, from, broken) {
    this.guards.push({ who: e.who, skill: e.skill, guardSkill: this.cls.skills.findIndex((s) => s.id === 'guard'), x: e.x, y: sy(e.y) - 36, ground: e.y < 2, end: e.x, from: { x: from.x, y: from.y }, dir: from.x < e.x ? -1 : 1, broken, born: this.f, life: broken ? BREAK_LIFE : BLOCK_LIFE });
  }
}
