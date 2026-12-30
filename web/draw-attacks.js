// 적의 공격. 범위를 알리는 상자는 draw-hazards.js가 그리고, 여기서는 그 안을 채우는 공격 자체를 그린다.
// 모든 그림은 판정 범위의 크기에 맞춰 늘이므로, 보이는 만큼만 아프다.
import { clamp, easeOut, FLOOR, hash, mix, ribbon, sy, TAU } from './draw-kit.js';
import { floorSigil, PALETTES, shards, sprite, stamp } from './draw-skills.js';

/** 베기 그림을 타원 궤도에 얹는다. 밝은 결은 한 번 더 겹쳐 빛나게 한다. */
function orbit({ ctx }, color, cx, cy, rx, ry, rot, alpha, { flip = 1, shine = 0.5 } = {}) {
  if (alpha <= 0) return;
  const img = sprite('great', color);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx / 500, (ry / 500) * flip);
  ctx.rotate(rot);
  ctx.globalAlpha = clamp(alpha);
  ctx.drawImage(img, -512, -512);
  if (shine > 0 && color !== 'gold') { // 예고로 비치는 그림은 한 겹이면 된다
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha * shine);
    ctx.drawImage(img, -512, -512);
  }
  ctx.restore();
}

/** 앞으로 휩쓰는 베기. 등 뒤로 넘어가는 꼬리는 자른다. */
function sweepOut(r, o, g, alpha, { reach = 1, cy = 0.5, ry = 0.46, tilt = 0, flip = 1 } = {}) {
  const { ctx } = r;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-14, -o.H * 1.2, o.L + 20, o.H * 1.2 + 6);
  ctx.clip();
  ctx.rotate(tilt);
  orbit(r, o.color, -6, -o.H * cy, (o.L + 6) * reach * mix(0.86, 1, g), o.H * ry, mix(-1.8, 0, g), alpha, { flip });
  ctx.restore();
}

/** 바닥을 따라 갈라지는 금. x0에서 x1까지 g만큼 뻗는다. */
function crack({ ctx }, color, x0, x1, g, alpha, h = 34) {
  if (g <= 0) return;
  ctx.globalAlpha = clamp(alpha);
  ctx.drawImage(sprite('fissure', color), 0, 0, 512 * g, 96, x0, -h / 2 + 3, (x1 - x0) * g, h);
}

/** 땅을 뚫고 나오는 수정. [가로, 높이, 늦게 나오는 프레임] */
function erupt({ ctx }, color, list, t, alpha) {
  ctx.globalAlpha = clamp(alpha);
  for (const [x, height, late] of list) {
    const h = height * easeOut(clamp((t + 2 - late) / 4));
    if (h > 1) ctx.drawImage(sprite('spike', color), x - h * 0.24, 4 - h, h * 0.48, h);
  }
}

// o: t(판정이 시작된 뒤 지난 프레임), a(불투명도), L(앞으로 닿는 거리), B(뒤로 닿는 거리), H(높이), color
// 좌표는 공격하는 쪽의 발이 원점이고 앞이 +x다.
const ATTACKS = {
  /** 전방 베기: 낮고 길게 한 번 훑는다 */
  forward_slash(r, o) {
    const { t, a, L, H, color } = o;
    const g = easeOut(clamp((t + 2) / 5));
    const late = easeOut(clamp((t - 1) / 6));
    sweepOut(r, o, late, a * 0.45, { reach: 0.86, cy: 0.42, ry: 0.4 });
    sweepOut(r, o, g, a);
    crack(r, color, 10, L, g, a * 0.8);
    r.ctx.globalCompositeOperation = 'lighter';
    stamp(r, sprite('cut', color), L * 0.52, -H * 0.42, L * g, H * 0.2, 0.03, a * 0.8);
    stamp(r, sprite('flare', color), L * 0.86 * g, -H * 0.36, H * 0.9, H * 0.9, t * 0.05, a * (1 - late * 0.6));
    shards(r, 12, L * 0.7, -H * 0.35, -0.8, 0.5, L * 0.26, g, a, PALETTES[color][2], 5);
  },

  /** 내려찍기: 머리 위에서 떨어진 낫이 땅을 가른다 */
  downward_slash(r, o) {
    const { t, a, L, B, H, color } = o;
    const { ctx } = r;
    const g = easeOut(clamp((t + 2) / 4));
    const hit = easeOut(clamp(t / 5));
    // 등 뒤는 짧고 앞은 길므로 반쪽씩 폭을 달리해, 잘린 자리 없이 범위에 맞춘다
    for (const [from, wide] of [[0, L], [-B, B]]) {
      if (wide < 4) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(from, -H * 1.04, wide, H * 1.04 + 4);
      ctx.clip();
      orbit(r, color, 0, -6, wide, H - 8, mix(-2.9, -1.36, g), a * 0.88, { shine: 0.4 });
      orbit(r, color, 0, -4, wide * 0.74, H * 0.74, mix(-3.1, -1.3, hit), a * 0.28, { shine: 0 });
      ctx.restore();
    }
    crack(r, color, -B, L, 1, a * clamp(hit * 2), 52);
    erupt(r, color, [[L * 0.5, 120, 1], [L * 0.68, 168, 0], [L * 0.87, 128, 1], [L * 0.28, 84, 2], [-B * 0.5, 70, 3]], t, a * 0.95);
    ctx.globalCompositeOperation = 'lighter';
    stamp(r, sprite('cut', color), L * 0.7, -H * 0.5, H * 1.05 * g, 46, Math.PI / 2 + 0.12, a * 0.9);
    stamp(r, sprite('flare', color), L * 0.7, -14, 250 * hit, 170 * hit, 0.2, a);
    shards(r, 18, L * 0.68, -8, -Math.PI * 0.95, -0.15, H * 0.72, hit, a, PALETTES[color][2], 17);
  },

  /** 속박: 울부짖는 원혼 떼가 쏟아진다 */
  bind_volley(r, o) {
    const { t, a, L, H, color } = o;
    const { ctx } = r;
    ctx.globalCompositeOperation = 'lighter';
    for (const [y, k] of [[-H * 0.72, 0.6], [-H * 0.3, 1]]) {
      const run = (t * 0.045 * k) % 1;
      ctx.globalAlpha = clamp(a * 0.4);
      ctx.drawImage(sprite('cut', color), 0, y - H * 0.3, L, H * 0.6);
      stamp(r, sprite('wave', color), L * run, y, H * 0.9, H * 0.7, 0, a * Math.sin(run * Math.PI) * 0.7);
    }
    ctx.globalCompositeOperation = 'source-over';
    for (let k = 0; k < 11; k++) {
      const p = (hash(k + 2) + (t + 6) * (0.03 + hash(k + 7) * 0.02)) % 1;
      const size = H * (0.36 + hash(k + 12) * 0.26);
      const x = mix(size * 0.6, L - size * 0.7, p);
      const y = -H * (0.2 + 0.62 * hash(k + 20)) + Math.sin(t * 0.25 + k) * 5;
      stamp(r, sprite('soul', color), x, y, size * 2.5, size, Math.sin(t * 0.2 + k * 2) * 0.1, a * Math.min(1, Math.sin(p * Math.PI) * 2.4));
    }
    crack(r, color, 0, L, 1, a * 0.6, 26);
  },

  /** 묶은 뒤의 큰 휘두르기: 세 겹의 칼바람이 끝까지 밀어낸다 */
  bind_swing(r, o) {
    const { t, a, L, H, color } = o;
    const g = easeOut(clamp((t + 2) / 5));
    const late = easeOut(clamp((t - 1) / 7));
    sweepOut(r, o, late, a * 0.55, { reach: 0.92, cy: 0.62, ry: 0.36, flip: -1 });
    sweepOut(r, o, g, a);
    crack(r, color, 10, L, g, a, 44);
    erupt(r, color, [0.3, 0.46, 0.62, 0.78, 0.92].map((u, k) => [L * u, 46 + k * 15, k]), t, a * 0.85);
    r.ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 3; k++) {
      const p = clamp((t + 3 - k * 2) / 11);
      stamp(r, sprite('wave', color), L * (0.2 + p * 0.7), -H * 0.48, H * 0.9, H * 0.86, 0, a * Math.sin(p * Math.PI) * 0.8);
    }
    stamp(r, sprite('cut', color), L * 0.52, -H * 0.4, L * g, H * 0.24, 0.02, a * 0.9);
    stamp(r, sprite('flare', color), L * 0.88 * g, -H * 0.4, H, H, t * 0.05, a * (1 - late * 0.5));
    shards(r, 18, L * 0.6, -H * 0.4, -0.5, 0.4, L * 0.38, g, a, PALETTES[color][2], 9);
  },

  /** 회전 베기: 낫을 돌려 몸 둘레에 칼날의 소용돌이를 만든다 */
  spinning_slash(r, o) {
    const { t, a, L, H, color } = o;
    const g = easeOut(clamp((t + 3) / 5));
    // 낫날을 뒤따라 도는 칼바람. draw-boss.js의 spinTurn과 같은 각도다
    const blade = ((160 + t * 30) * Math.PI) / 180;
    for (const [k, [y, w, h]] of [[0.24, 1, 0.21], [0.62, 0.97, 0.3]].entries()) {
      const turn = blade - 1.4 - k * 0.15;
      orbit(r, color, 0, -H * y, L * w * g, H * h, turn, a * 0.9, { shine: 0.4 });
      orbit(r, color, 0, -H * y, L * w * g * 0.94, H * h * 0.94, turn + Math.PI, a * 0.55, { shine: 0 });
    }
    crack(r, color, -L, L, 1, a * 0.7, 30);
    r.ctx.globalCompositeOperation = 'lighter';
    for (const side of [-1, 1]) {
      stamp(r, sprite('flare', color), side * L * 0.93 * g, -H * 0.5, H * 0.8, H * 0.8, t * 0.2, a * (0.5 + 0.4 * Math.sin(t * 0.9 + side)));
      shards(r, 7, side * L * 0.6, -H * 0.4, side > 0 ? -0.6 : Math.PI - 0.6, side > 0 ? 0.4 : Math.PI + 0.6, L * 0.32, (t % 9) / 9, a, PALETTES[color][2], 30 + side);
    }
  },

  /** 잔영: 양손의 발톱으로 엇갈려 할퀸다 */
  echo_attack(r, o) {
    const { t, a, L, H, color } = o;
    const { ctx } = r;
    const cuts = [['#1c2606', 25], ['#a4cc34', 15], ['#fbffdc', 5.5]];
    for (const [n, side] of [1, -1].entries()) {
      const old = n ? 1 : mix(1, 0.3, clamp((t - 3) / 4)); // 두 번째 할퀴기가 나오면 첫 자국은 식는다
      ctx.save();
      ctx.scale(side, 1);
      for (let k = 0; k < 4; k++) {
        // 위에서 아래로 굽어 내려오는 발톱 자국
        const g = easeOut(clamp((t + 3 - n * 3 - k * 0.5) / 4));
        const [x0, y0] = [L * (0.72 - k * 0.27), -H * (0.98 - Math.abs(k - 1.5) * 0.05)];
        const [x1, y1] = [x0 - L * 0.34, -H * (0.03 + Math.abs(k - 1.5) * 0.05)];
        for (const [c, w] of n ? [['#3a0410', 25], ['#e8283a', 15], ['#ffeadc', 5.5]] : cuts) {
          ctx.globalAlpha = clamp(a * old * (w > 20 ? 0.7 : 1));
          ctx.fillStyle = c;
          ctx.beginPath();
          ribbon(ctx, [x0, y0, mix(x0, x1, -0.2 * g), mix(y0, y1, 0.35 * g), mix(x0, x1, 0.3 * g), mix(y0, y1, 0.75 * g), mix(x0, x1, g), mix(y0, y1, g)], 1, w * g);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    r.ctx.globalCompositeOperation = 'lighter';
    shards(r, 16, 0, -H * 0.45, 0, TAU, H * 0.42, easeOut(clamp(t / 9)), a, PALETTES.venom[2], 44);
    r.ctx.globalCompositeOperation = 'source-over';
    crack(r, 'venom', -L, L, 1, a * 0.7, 26);
  },

  /** 스우의 충격파: 전기를 띤 반구가 터져 나온다 */
  super_knockback(r, o) {
    const { t, a, L, H, color } = o;
    const { ctx } = r;
    const g = easeOut(clamp((t + 2) / 6));
    ctx.save();
    ctx.beginPath();
    ctx.rect(-L, -H, L * 2, H + 2);
    ctx.clip();
    for (const [k, s] of [1, 0.8, 0.58].entries()) {
      orbit(r, 'violet', 0, 0, L * s * g, H * 0.99 * s * g, -1.2 + t * 0.12 + k, a * (0.95 - k * 0.2));
      orbit(r, 'violet', 0, 0, L * s * g, H * 0.99 * s * g, 1.4 - t * 0.12 - k, a * (0.8 - k * 0.2), { flip: -1, shine: 0 });
    }
    ctx.restore();
    floorSigil(r, 'violet', 0, 2, L * g, t * 0.08, a, 0.09);
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 7; k++) {
      const q = -Math.PI * ((k + 0.5) / 7);
      const [dx, dy] = [Math.cos(q) * L * 0.46 * g, Math.sin(q) * H * 0.46 * g];
      if ((k + Math.floor(t / 2)) % 3) stamp(r, sprite('bolt', 'violet'), dx, dy, Math.hypot(dx, dy) * 2, 42, Math.atan2(dy, dx), a);
    }
    stamp(r, sprite('flare', color), 0, -H * 0.3, H * 1.3 * g, H * 1.1 * g, t * 0.06, a);
  },

  /** 스우의 광선 */
  lotus_beam(r, o) {
    const { t, a, L, H, color } = o;
    const { ctx } = r;
    const open = easeOut(clamp((t + 2) / 3)) * clamp(a * 1.6);
    const h = H * (0.9 + 0.08 * Math.sin(t * 1.3)) * open;
    ctx.globalAlpha = clamp(a);
    ctx.drawImage(sprite('laser', 'violet'), 0, -H * 0.5 - h / 2, L, h);
    ctx.globalCompositeOperation = 'lighter';
    const run = (t * 60) % 512;
    ctx.drawImage(sprite('bolt', 'violet'), 0, 0, 512, 96, 0, -H * 0.5 - h * 0.36, L, h * (0.5 + 0.2 * Math.sin(t * 2)));
    // 광선을 감고 나아가는 고리
    for (let k = 0; k < 5; k++) {
      const p = (k / 5 + run / 512 / 5 + t * 0.03) % 1;
      stamp(r, sprite('wave', 'violet'), L * p, -H * 0.5, H * 0.4, h, 0, a * 0.8);
    }
    stamp(r, sprite('flare', 'violet'), 18, -H * 0.5, H * 1.2, H * 1.2, t * 0.15, a);
    stamp(r, sprite('flare', color), L - 26, -H * 0.5, H * 0.9, H * 0.9, -t * 0.2, a * 0.8);
    ctx.globalCompositeOperation = 'source-over';
    crack(r, 'violet', 0, L, 1, a * 0.7, 26);
  },

  /** 데미안의 돌진: 대검을 앞세운 붉은 유성 */
  charge(r, o) {
    const { t, a, L, H, color } = o;
    const { ctx } = r;
    const tail = Math.min(420, 60 + t * 34); // 지나온 자리에 남는 꼬리
    ctx.globalCompositeOperation = 'lighter';
    for (const [y, w, q] of [[0.52, 0.8, 0.9], [0.3, 0.34, 0.7], [0.76, 0.34, 0.7]]) {
      ctx.globalAlpha = clamp(a * q);
      ctx.drawImage(sprite('cut', color), 0, 0, 340, 64, -tail, -H * y - (H * w) / 2, tail + L * 0.7, H * w);
    }
    for (const [k, x] of [L - 46, L - 72, L - 104].entries()) stamp(r, sprite('wave', color), x, -H * 0.5, H * 0.9, H * 0.98, 0, a * (1 - k * 0.28));
    stamp(r, sprite('flare', color), L - 24, -H * 0.5, H * 0.9, H * 0.9, t * 0.3, a);
    ctx.globalCompositeOperation = 'source-over';
    crack(r, color, -tail, L, 1, a * 0.8, 28);
  },

  /** 데미안의 강하: 붉은 빛줄기와 함께 땅을 찍는다 */
  dive(r, o) {
    const { t, a, L, H, color } = o;
    const { ctx } = r;
    const g = easeOut(clamp((t + 2) / 4));
    floorSigil(r, color, 0, 2, L * g, t * 0.06, a, 0.12);
    crack(r, color, -L, L, 1, a, 44);
    erupt(r, color, [[-28, 104, 0], [28, 112, 0], [-62, 84, 1], [62, 78, 1], [-92, 50, 2], [92, 56, 2]], t, a);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(a * 0.85);
    ctx.drawImage(sprite('beam', color), -52, -H * 1.5, 104, H * 1.5 + 4);
    stamp(r, sprite('cut', color), 0, -H * 0.55, H * 1.1, 52, Math.PI / 2, a);
    stamp(r, sprite('flare', color), 0, -10, L * 1.9 * g, H * g, 0, a);
    shards(r, 16, 0, -6, -Math.PI, 0, H * 0.8, g, a, PALETTES[color][2], 51);
  },
};

/** 땅을 뚫고 솟는 뼈의 숲. 끝이 범위의 윗선에 닿는다. rise는 솟은 정도(0~1). */
export function drawBones(r, z, wave, t, rise, alpha) {
  const { ctx } = r;
  const w = z.x_max - z.x_min;
  const n = Math.max(2, Math.round(w / 40));
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(z.x_min, FLOOR + 4);
  ctx.lineTo(z.x_min, sy(z.height_left));
  ctx.lineTo(z.x_max, sy(z.height_right));
  ctx.lineTo(z.x_max, FLOOR + 4);
  ctx.clip();
  // 뒤쪽 줄은 어둡고 촘촘하게, 앞쪽 줄은 밝고 굵게
  for (const [row, shade, tall] of [[0, 0.5, 0.86], [1, 1, 1]]) {
    ctx.globalAlpha = clamp(alpha * shade);
    for (let i = 0; i < n; i++) {
      const u = (i + (row ? 0.5 : 0) + (hash(i + row * 50) - 0.5) * 0.4) / n;
      const x = mix(z.x_min, z.x_max, u);
      const top = mix(z.height_left, z.height_right, clamp(u));
      const up = clamp(rise * 1.25 - hash(i + row * 9) * 0.25);
      const h = top * tall * (row ? 0.9 + 0.1 * hash(i + 4) : 1) * up;
      if (h < 3) continue;
      const wide = clamp(top * 0.24, 46, 92) * (row ? 1 : 0.8);
      ctx.setTransform(r.k, 0, r.k * (hash(i + 77 + row) - 0.5) * 0.24, r.k, r.worldX + x * r.k, r.worldY + (FLOOR + 6) * r.k);
      ctx.drawImage(sprite(`fang${(i * 7 + row) % 3}`, wave), 0, 0, 160, 640 * mix(0.35, 1, up), -wide / 2, -h, wide, h);
    }
  }
  r.toWorld();
  // 뿌리에서 타오르는 기운
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = clamp(alpha * 0.55);
  ctx.drawImage(r.glow[wave], z.x_min - w * 0.1, FLOOR - 70 * rise, w * 1.2, 140 * rise);
  for (let i = 0; i < n; i++) {
    const p = (hash(i + 5) + (t + 20) * (0.018 + hash(i) * 0.02)) % 1;
    const x = mix(z.x_min, z.x_max, hash(i + 31));
    const y = sy(p * mix(z.height_left, z.height_right, hash(i + 31)) * rise);
    r.streak(x, y + 13, x, y - 13, 3, alpha * 0.8 * Math.sin(p * Math.PI), PALETTES[wave][2]);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** 공격하는 쪽을 원점으로 옮겨 그린다. ghost면 다가올 공격을 예고 색으로 비춘다. */
export function drawAttack(r, z, { id, x, dir, bind }, t, alpha, ghost = false) {
  const { ctx } = r;
  const o = {
    t,
    a: alpha,
    L: Math.max(20, dir < 0 ? x - z.x_min : z.x_max - x),
    B: Math.max(0, dir < 0 ? z.x_max - x : x - z.x_min),
    H: Math.max(z.height_left, z.height_right),
    color: ghost ? 'gold' : bind ? 'azure' : 'blood',
  };
  ctx.save();
  ctx.translate(x, FLOOR);
  ctx.scale(dir, 1);
  (ATTACKS[id] ?? ATTACKS.forward_slash)(r, o);
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** 전투가 멈칫하지 않도록 자주 쓰는 그림을 미리 그린다. */
export function prepareAttacks() {
  for (const name of ['great', 'cut', 'wave', 'spike', 'flare', 'fissure', 'sigil', 'beam', 'soul']) sprite(name, 'blood');
  for (const name of ['great', 'cut', 'spike', 'flare', 'fissure', 'wave', 'soul']) sprite(name, 'gold');
  for (const name of ['cut', 'wave', 'soul', 'fissure', 'sigil', 'flare']) sprite(name, 'azure');
  for (const name of ['great', 'cut', 'wave', 'flare', 'fissure', 'sigil', 'bolt', 'laser']) sprite(name, 'violet');
  for (const name of ['fissure', 'soul']) sprite(name, 'venom');
  for (const wave of ['green', 'purple']) for (let k = 0; k < 3; k++) sprite(`fang${k}`, wave);
}
