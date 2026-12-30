// 묶이는 연출. 실에 맞으면 핏빛 실에 꼭두각시처럼 매달리고, 속박에 맞으면 원혼의 사슬이 땅에서 튀어나와 붙잡는다.
import { boneHand } from './draw-grave.js';
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, ribbon, sy, TAU } from './draw-kit.js';
import { floorSigil, PALETTES, shards, sprite, stamp } from './draw-skills.js';

const chains = new Map();
const CHAIN_LEN = 512;

/** 길게 이어진 사슬 한 줄. 512x32 */
function chainStrip(color) {
  let c = chains.get(color);
  if (c) return c;
  c = makeCanvas(CHAIN_LEN, 32);
  const x = c.getContext('2d');
  const [dark, mid, light] = PALETTES[color];
  x.lineCap = 'round';
  for (let k = -1; k < 17; k++) {
    const cx = k * 32 + 16;
    // 옆으로 선 고리와 앞을 보는 고리를 번갈아 건다
    for (const [style, w] of [[dark, 9], [mid, 5.5], [light, 2]]) {
      x.strokeStyle = style;
      x.lineWidth = w;
      x.beginPath();
      x.moveTo(cx + 9, 16);
      x.lineTo(cx + 23, 16);
      x.stroke();
      x.beginPath();
      x.ellipse(cx, 16 - (w < 3 ? 1 : 0), 12, 8.5, 0, 0, TAU);
      x.stroke();
    }
  }
  chains.set(color, c);
  return c;
}

/** (x0, y0)에서 (x1, y1)로 뻗는 사슬. grow만큼만 나온다. */
function chain({ ctx }, color, x0, y0, x1, y1, w, grow, alpha) {
  const len = Math.hypot(x1 - x0, y1 - y0) * grow;
  if (len < 2 || alpha <= 0) return;
  const scale = w / 32;
  ctx.save();
  ctx.translate(x0, y0);
  ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
  ctx.globalAlpha = clamp(alpha);
  for (let at = 0; at < len; at += CHAIN_LEN * scale) {
    const part = Math.min(CHAIN_LEN * scale, len - at);
    ctx.drawImage(chainStrip(color), 0, 0, part / scale, 32, at, -w / 2, part, w);
  }
  ctx.restore();
}

/** 묶인 정도와 끊어지는 정도 */
function phaseOf(r, p) {
  const age = r.f - r.tied.from;
  return { age, wrap: easeOut(clamp(age / 12)), snap: clamp(1 - p.stun / 10) };
}

/** 실에 매달려 발이 땅에서 뜨는 높이 */
export function hangLift(r, p) {
  if (!r.tied?.sealed) return 0;
  const { age, wrap, snap } = phaseOf(r, p);
  return (15 * wrap + Math.sin(age * 0.16) * 2.5 * wrap) * (1 - snap);
}

/** 몸에 감긴 줄 하나. 앞이나 뒤의 반쪽만 그린다. */
function coil({ ctx }, [dark, mid, light], cx, cy, rx, tilt, w, front) {
  const drop = (front ? 1 : -1) * 7;
  for (const [color, k] of [[dark, 1.7], [mid, 1], [light, 0.34]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w * k;
    ctx.beginPath();
    ctx.moveTo(cx - rx, cy - tilt);
    ctx.bezierCurveTo(cx - rx * 0.7, cy - tilt * 0.6 + drop, cx + rx * 0.7, cy + tilt * 0.6 + drop, cx + rx, cy + tilt);
    ctx.stroke();
  }
}

function coils(r, p, y, colors, front, list, { wrap, snap, age }) {
  const { ctx } = r;
  const tall = p.crouching ? 0.55 : 1;
  ctx.lineCap = 'round';
  for (const [k, [h, rx, tilt, w]] of list.entries()) {
    const t = clamp(wrap * list.length * 0.8 - k * 0.6);
    if (t <= 0) continue;
    // 넓게 돌다가 몸에 조여들고, 풀릴 때 바깥으로 튕긴다
    const pull = 1 + (1 - t) * 2.2 + snap * 1.8 + Math.sin(age * 0.35 + k) * 0.03;
    ctx.globalAlpha = clamp(t * 2) * (1 - snap);
    coil(r, colors, p.x, y - h * tall, rx * pull, tilt, w, front);
  }
  ctx.globalAlpha = 1;
}

// 감긴 줄: [높이, 반폭, 기울기, 굵기]
const THREAD_COILS = [[9, 11, 5, 2.4], [15, 13, -5, 2], [23, 15, 6, 2.8], [28, 16, -7, 2], [34, 17, 5, 2.6], [40, 17, -6, 2.2], [46, 15, 7, 2.6], [51, 13, -3, 2]];
const CHAIN_COILS = [[14, 15, 5, 4], [30, 18, -6, 4.6], [43, 17, 5, 4]];

/** 몸 뒤에 그리는 것 */
export function drawTiedBack(r, p, y) {
  const s = phaseOf(r, p);
  const { ctx } = r;
  const { age, wrap, snap } = s;
  const a = 1 - snap;
  if (r.tied.sealed) {
    r.drawGlow('red', p.x, y - 36, 92 * wrap, 0.65 * a);
    floorSigil(r, 'blood', p.x, FLOOR + 3, 84 * wrap, age * 0.02, 0.85 * a, 0.16);
    coils(r, p, y, PALETTES.blood, false, THREAD_COILS, s);
    return;
  }
  r.drawGlow('ether', p.x, y - 36, 104 * wrap, 0.6 * a);
  floorSigil(r, 'azure', p.x, FLOOR + 3, 112 * wrap, age * 0.025, a, 0.16);
  floorSigil(r, 'azure', p.x, FLOOR + 3, 66 * wrap, -age * 0.04, a * 0.8, 0.16);
  // 뒤쪽 땅에서 나온 사슬
  for (const [k, side] of [-1, 1].entries()) {
    chain(r, 'azure', p.x + side * 128, FLOOR + 2, p.x + side * 6, y - 50 + Math.sin(age * 0.8 + k) * 1.2, 11, clamp(age / 7 - k * 0.2) * (1 - snap * 0.7), a * 0.8);
  }
  orbitSouls(r, p, y, s, -1);
  coils(r, p, y, PALETTES.azure, false, CHAIN_COILS, s);
}

/** 몸을 도는 원혼. side가 1이면 앞을 지나는 것만 그린다. */
function orbitSouls(r, p, y, { age, wrap, snap }, side) {
  const { ctx } = r;
  for (let k = 0; k < 3; k++) {
    const q = age * 0.075 + (k / 3) * TAU;
    if (Math.sin(q) * side < 0) continue;
    const x = p.x + Math.cos(q) * mix(120, 48, wrap) * (1 + snap);
    const cy = y - 24 - k * 13 + Math.sin(q) * 9;
    ctx.save();
    ctx.translate(x, cy);
    ctx.scale(Math.sin(q) > 0 ? -1 : 1, 1);
    ctx.globalAlpha = 0.85 * wrap * (1 - snap);
    ctx.drawImage(sprite('soul', 'azure'), -44, -13, 66, 26);
    ctx.restore();
  }
}

/** 몸 앞에 그리는 것 */
export function drawTied(r, p, y) {
  const s = phaseOf(r, p);
  if (r.tied.sealed) strung(r, p, y, s);
  else shackled(r, p, y, s);
  const { ctx, f } = r;
  // 묶이는 순간의 섬광, 풀리는 순간에 흩어지는 조각
  const color = r.tied.sealed ? 'blood' : 'azure';
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (s.age < 12) {
    const g = easeOut(clamp((s.age + 1) / 8));
    stamp(r, sprite('flare', color), p.x, y - 36, 170 * g, 170 * g, 0.3, 1 - s.age / 12);
    for (let k = 0; k < 12; k++) {
      const q = (k / 12) * TAU + 0.2;
      const d = mix(150, 24, g);
      r.streak(p.x + Math.cos(q) * d, y - 36 + Math.sin(q) * d, p.x + Math.cos(q) * (d + 34), y - 36 + Math.sin(q) * (d + 34), 3, 1 - s.age / 12, PALETTES[color][2]);
    }
  }
  if (s.snap > 0) {
    shards(r, 16, p.x, y - 36, 0, TAU, 96, easeOut(s.snap), 1 - s.snap * 0.5, PALETTES[color][2], 7);
    stamp(r, sprite('flare', color), p.x, y - 36, 130 * s.snap, 130 * s.snap, f * 0.1, (1 - s.snap) * 1.4);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** 꼭두각시: 손목, 목, 발목에 묶인 실이 천장으로 팽팽하게 이어지고, 영혼이 실을 타고 빨려 올라간다. */
function strung(r, p, y, s) {
  const { ctx } = r;
  const { age, wrap, snap } = s;
  const tall = p.crouching ? 0.55 : 1;
  const top = sy(620);
  const twitch = Math.sin(age * 0.9) * 1.6 * (age % 26 < 9 ? 2.2 : 0.6);
  coils(r, p, y, PALETTES.blood, true, THREAD_COILS, s);
  ctx.lineCap = 'round';
  // [몸에 묶인 자리, 천장의 자리, 굵기]
  for (const [k, [bx, by, tx, w]] of [[-17, 34, -96, 2.6], [17, 36, 88, 2.6], [-5, 58, -34, 2], [6, 56, 30, 2], [-9, 8, -150, 1.8], [9, 8, 142, 1.8]].entries()) {
    const x0 = p.x + bx;
    const y0 = y - by * tall;
    const x1 = p.x + tx + twitch;
    const reach = clamp(age / 7 - k * 0.08) * (1 - snap * 0.75); // 위에서 내려와 묶고, 끊어지면 말려 올라간다
    const [ex, ey] = [mix(x1, x0, reach), mix(top, y0, reach)];
    const bow = Math.sin(age * 1.1 + k * 2) * (1.5 + 14 * snap) + snap * 60 * Math.sign(tx);
    for (const [color, q] of [['#3a0410', 2.4], ['#e01f34', 1], ['#ffc2b4', 0.36]]) {
      ctx.globalAlpha = 1 - snap * 0.8;
      ctx.strokeStyle = color;
      ctx.lineWidth = w * q;
      ctx.beginPath();
      ctx.moveTo(x1, top);
      ctx.quadraticCurveTo((x1 + ex) / 2 + bow, (top + ey) / 2, ex, ey);
      ctx.stroke();
    }
    if (reach < 1) continue;
    // 매듭과 실을 타고 오르는 영혼의 빛
    r.drawGlow('red', x0, y0, 10, 0.9);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffd9cc';
    ctx.beginPath();
    ctx.arc(x0, y0, 2.4, 0, TAU);
    ctx.fill();
    for (let n = 0; n < 3; n++) {
      const u = (age * 0.017 + n / 3 + k * 0.13) % 1;
      const [px, py] = [mix(x0, x1, u) + bow * 2 * u * (1 - u), mix(y0, top, u)];
      r.drawGlow('red', px, py, 13, 0.9 * (1 - u));
      const v = Math.max(0, u - 0.04);
      r.streak(mix(x0, x1, v) + bow * 2 * v * (1 - v), mix(y0, top, v), px, py, 3.4, 1 - u, '#fff0e6');
    }
  }
  // 몸에서 뽑혀 나오는 넋
  const u = clamp((age - 8) / 60);
  if (u > 0 && u < 1) {
    ctx.save();
    ctx.translate(p.x + Math.sin(age * 0.12) * 9, y - 62 - u * 210);
    ctx.rotate(-Math.PI / 2 + Math.sin(age * 0.12) * 0.14);
    ctx.globalAlpha = Math.sin(u * Math.PI) * 0.95;
    ctx.drawImage(sprite('soul', 'blood'), -86, -22, 110, 44);
    ctx.restore();
  }
  // 떨어지는 핏방울
  ctx.fillStyle = '#d0142c';
  for (let k = 0; k < 5; k++) {
    const t = (age * 0.03 + hash(k)) % 1;
    const dy = y - 6 + t * t * (FLOOR - y + 8);
    ctx.globalAlpha = wrap * (1 - snap) * (1 - t * 0.4);
    ctx.beginPath();
    ribbon(ctx, [p.x + (hash(k + 5) - 0.5) * 26, dy + 5, 0, dy, 0, dy, p.x + (hash(k + 5) - 0.5) * 26, dy - 6].map((v, i) => (i === 2 || i === 4 ? p.x + (hash(k + 5) - 0.5) * 26 : v)), 3.4, 2.6);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** 원혼의 사슬: 땅에서 솟은 사슬이 양쪽에서 당기고 뼈 손이 다리를 붙든다. */
function shackled(r, p, y, s) {
  const { ctx } = r;
  const { age, wrap, snap } = s;
  const a = 1 - snap;
  coils(r, p, y, PALETTES.azure, true, CHAIN_COILS, s);
  for (const [k, [gx, bx, by, w]] of [[-96, -16, 30, 14], [96, 16, 32, 14], [-58, -9, 12, 12], [60, 9, 12, 12]].entries()) {
    const shake = Math.sin(age * 1.2 + k * 2) * 1.4;
    chain(r, 'azure', p.x + gx, FLOOR + 3, p.x + bx, y - by + shake, w, clamp(age / 6 - k * 0.12) * (1 - snap * 0.7), a);
    // 사슬이 뚫고 나온 땅
    const out = clamp(age / 5) * a;
    ctx.globalAlpha = out;
    ctx.drawImage(sprite('fissure', 'azure'), 160, 0, 192, 96, p.x + gx - 26, FLOOR - 8, 52, 20);
    r.drawGlow('ether', p.x + gx, FLOOR, 24, 0.8 * out);
    r.drawGlow('ether', p.x + bx, y - by, 13, 0.7 * out);
  }
  ctx.save();
  ctx.translate(0, FLOOR + 3);
  const grab = clamp(age / 8) * a;
  ctx.globalAlpha = 0.95;
  for (const [k, dx] of [-25, 24].entries()) boneHand(ctx, p.x + dx, grab, -Math.sign(dx) * -0.42 + Math.sin(age * 0.3 + k) * 0.06, 1, ['#0c2a66', '#9cc8ff', '#f2f9ff']);
  ctx.restore();
  orbitSouls(r, p, y, s, 1);
  for (let k = 0; k < 6; k++) {
    const u = (hash(k) + age * 0.02) % 1;
    const x = p.x + (hash(k + 6) - 0.5) * 110;
    r.streak(x, FLOOR - u * 120 + 12, x, FLOOR - u * 120 - 12, 2.6, wrap * a * Math.sin(u * Math.PI), PALETTES.azure[2]);
  }
}

/** 아델의 바인드에 묶인 보스: 검이 박힌 사슬이 사방에서 조인다. */
export function drawBossBind(r, x, left) {
  const { ctx, f } = r;
  const a = left < 60 ? 0.5 + 0.4 * Math.sin(f * 0.6) : 1; // 풀리기 1초 전부터 깜빡인다
  floorSigil(r, 'ether', x, FLOOR + 3, 176, f * 0.012, a, 0.14);
  for (const [k, [gx, gy, bx, by]] of [[-190, 0, -30, 150], [190, 0, 34, 150], [-170, 250, -24, 70], [170, 250, 30, 70]].entries()) {
    const shake = Math.sin(f * 0.9 + k * 2) * 1.5;
    chain(r, 'ether', x + gx, sy(gy), x + bx, sy(by) + shake, 17, 1, a);
    r.drawSword(x + gx * 0.99, sy(gy + (gy ? 8 : 26)), gy ? Math.PI + Math.sign(gx) * 0.6 : Math.PI, 78, a);
  }
  ctx.globalAlpha = a;
  for (const [h, rx, tilt] of [[52, 58, 12], [104, 34, -10], [146, 34, 9]]) coil(r, PALETTES.ether, x, sy(h), rx, tilt, 6, true);
  ctx.globalAlpha = 1;
}
