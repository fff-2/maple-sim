// 무적기: 빛의 방패가 몸을 감싸고, 공격을 막으면 막은 쪽에 문장이 펼쳐지며 GUARD가 뜬다.
// 부활 무적: 반투명한 넋이 은빛 막에 싸이고, 공격은 몸을 그대로 지나가며 MISS가 뜬다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, TAU } from './draw-kit.js';
import { playerFigure } from './draw-player.js';
import { floorSigil, PALETTES, shards, sprite, stamp } from './draw-skills.js';

/** GUARD 표시가 떠 있는 프레임과, 이어지는 공격을 하나로 보는 간격 */
export const GUARD_LIFE = 46;
export const GUARD_GAP = 20;

const made = new Map();
const once = (key, w, h, paint) => {
  if (!made.has(key)) {
    const c = makeCanvas(w, h);
    paint(c.getContext('2d'));
    made.set(key, c);
  }
  return made.get(key);
};

/** 육각 판을 이어 붙인 둥근 막. 가장자리로 갈수록 밝다. 320x320 */
const dome = () => once('dome', 320, 320, (x) => {
  x.translate(160, 160);
  const rim = x.createRadialGradient(0, 0, 70, 0, 0, 154);
  rim.addColorStop(0, 'rgba(255,196,84,0)');
  rim.addColorStop(0.72, 'rgba(255,190,72,.16)');
  rim.addColorStop(0.94, 'rgba(255,220,130,.6)');
  rim.addColorStop(1, 'rgba(255,240,190,0)');
  x.fillStyle = rim;
  x.fillRect(-160, -160, 320, 320);
  x.lineJoin = 'round';
  for (let q = -6; q <= 6; q++) {
    for (let p = -6; p <= 6; p++) {
      const [u, v] = [p * 40 + (q % 2 ? 20 : 0), q * 34.6];
      const d = Math.hypot(u, v);
      if (d > 176) continue;
      // 구의 겉면처럼 바깥 칸일수록 눌린다
      const at = (a, b) => {
        const l = Math.hypot(a, b) || 1;
        const s = (Math.sin(Math.min(1, l / 190) * 1.5708) * 152) / l;
        return [a * s, b * s];
      };
      x.beginPath();
      for (let k = 0; k <= 6; k++) x.lineTo(...at(u + Math.sin((k / 6) * TAU) * 21, v + Math.cos((k / 6) * TAU) * 21));
      x.fillStyle = `rgba(255,214,120,${0.05 + 0.12 * hash(p * 7 + q)})`;
      x.fill();
      x.strokeStyle = `rgba(255,226,150,${0.16 + (d / 176) * 0.6})`;
      x.lineWidth = 1.8;
      x.stroke();
    }
  }
  x.strokeStyle = '#fff3c8';
  x.lineWidth = 4;
  x.beginPath();
  x.arc(0, 0, 152, 0, TAU);
  x.stroke();
  x.lineWidth = 11; // 왼쪽 위에 맺힌 빛
  x.lineCap = 'round';
  x.globalAlpha = 0.75;
  x.beginPath();
  x.arc(0, 0, 138, 3.5, 4.4);
  x.stroke();
});

/** 펼쳐지는 문장: 날개 달린 방패. 360x360 */
const crest = () => once('crest', 360, 360, (x) => {
  x.translate(180, 180);
  x.lineJoin = x.lineCap = 'round';
  const gold = x.createLinearGradient(0, -140, 0, 150);
  for (const [o, c] of [[0, '#fffbe4'], [0.4, '#ffd670'], [0.75, '#d98a26'], [1, '#7c3f0c']]) gold.addColorStop(o, c);
  for (const side of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      const [a, l] = [-0.95 + k * 0.27, 158 - k * 15];
      const [ex, ey] = [side * (54 + Math.cos(a) * l * 0.74), -14 + Math.sin(a) * l];
      x.beginPath();
      x.moveTo(side * 44, -34 + k * 15);
      x.quadraticCurveTo(side * (70 + k * 3), ey - 10, ex, ey);
      x.quadraticCurveTo(side * (84 - k * 2), ey + 24, side * 44, -12 + k * 15);
      x.fillStyle = gold;
      x.fill();
      x.strokeStyle = '#5a2c08';
      x.lineWidth = 2.5;
      x.stroke();
    }
  }
  const shield = new Path2D('M0 -112 C26 -92 52 -86 76 -88 C80 -14 66 62 0 122 C-66 62 -80 -14 -76 -88 C-52 -86 -26 -92 0 -112Z');
  x.fillStyle = '#4a2208';
  x.lineWidth = 12;
  x.strokeStyle = '#4a2208';
  x.stroke(shield);
  x.fillStyle = gold;
  x.fill(shield);
  x.save();
  x.scale(0.8, 0.8);
  const field = x.createLinearGradient(-60, -90, 70, 110);
  for (const [o, c] of [[0, '#7fd0ff'], [0.45, '#2a62c8'], [1, '#101f5c']]) field.addColorStop(o, c);
  x.fillStyle = field;
  x.fill(shield);
  x.restore();
  x.strokeStyle = '#fff6d6';
  x.lineWidth = 3;
  x.stroke(shield);
  // 가운데의 검과 빛살
  x.fillStyle = '#fffbe8';
  x.fill(new Path2D('M0 -84 L9 -62 L8 22 L30 26 L30 34 L8 38 L6 70 L0 84 L-6 70 L-8 38 L-30 34 L-30 26 L-8 22 L-9 -62Z'));
  x.fillStyle = '#ffcf5e';
  for (let k = 0; k < 8; k++) {
    const q = (k / 8) * TAU + 0.39;
    x.beginPath();
    x.moveTo(Math.cos(q) * 50, -18 + Math.sin(q) * 50);
    x.lineTo(Math.cos(q + 0.24) * 24, -18 + Math.sin(q + 0.24) * 24);
    x.lineTo(Math.cos(q - 0.24) * 24, -18 + Math.sin(q - 0.24) * 24);
    x.fill();
  }
});

/** 금속 느낌의 글자. 440x130 */
const word = (text, [outer, rim, inner], shine) => once(text, 440, 130, (x) => {
  x.translate(220, 68);
  x.transform(1, 0, -0.18, 1, 0, 0);
  x.font = '900 86px "Arial Black", Impact, system-ui, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  for (const [c, w] of [[outer, 20], [rim, 11], [inner, 6]]) {
    x.strokeStyle = c;
    x.lineWidth = w;
    x.strokeText(text, 0, 0, 390);
  }
  const g = x.createLinearGradient(0, -36, 0, 36);
  for (const [k, c] of shine.entries()) g.addColorStop([0, 0.42, 0.5, 0.56, 1][k], c);
  x.fillStyle = g;
  x.fillText(text, 0, 0, 390);
});
const guardWord = () => word('GUARD', ['#2a1204', '#fff4c4', '#8a4a10'], ['#ffffff', '#ffe28a', '#c97a1c', '#ffc648', '#fff2b8']);
const missWord = () => word('MISS', ['#10142c', '#e8eeff', '#4a5688'], ['#ffffff', '#cfdaff', '#7384bc', '#a9bbee', '#f2f6ff']);

/** 크게 찍혔다가 떠오르며 사라지는 글자 */
function drawWord(r, img, color, x, y, age, size = 1) {
  const t = clamp(age / GUARD_LIFE);
  const w = 176 * size * (age < 6 ? mix(1.9, 0.92, easeOut(age / 6)) : mix(0.92, 1, clamp((age - 6) / 5)));
  const ty = Math.max(130 - r.cam.y, y - 108 - easeOut(t) * 24);
  const tx = clamp(x, r.left + 110, r.right - 110);
  stamp(r, img, tx, ty, w, (w * 130) / 440, 0, clamp((age + 3) / 4) * clamp((1 - t) * 3.2));
  if (age < 18) {
    r.ctx.save();
    r.ctx.globalCompositeOperation = 'lighter';
    stamp(r, sprite('cut', color), tx, ty + 4, 330 * easeOut(clamp(age / 8)), 26, 0, (1 - age / 18) * 0.9);
    r.ctx.restore();
  }
  r.ctx.globalAlpha = 1;
}

export function prepareGuard() {
  dome();
  crest();
  guardWord();
  missWord();
  for (const name of ['soul', 'sigil', 'cut', 'flare']) sprite(name, 'spirit');
}

/** 몸을 도는 방패 조각. side가 1이면 앞을 지나는 것만 그린다. */
function plates(r, x, cy, a, spread, side) {
  const { ctx, f } = r;
  for (let k = 0; k < 6; k++) {
    const q = f * 0.055 + (k / 6) * TAU;
    if (Math.sin(q) * side < 0) continue;
    const near = 0.8 + 0.2 * Math.sin(q);
    ctx.save();
    ctx.translate(x + Math.cos(q) * spread, cy + Math.sin(q) * spread * 0.24);
    ctx.scale(Math.max(0.25, Math.abs(Math.sin(q))) * near * 0.15, near * 0.15);
    ctx.globalAlpha = clamp(a * (side > 0 ? 1 : 0.5));
    ctx.drawImage(crest(), 90, 50, 180, 270, -90, -130, 180, 270);
    ctx.restore();
  }
}

/** 무적인 동안의 세기. 끝나기 직전에는 깜빡인다. */
const strength = (r, left) => (left < 20 ? 0.45 + 0.35 * Math.sin(r.f * 0.7) : 1);

export function drawShieldBack(r, p, y) {
  const a = strength(r, p.iframe);
  const open = easeOut(clamp((r.f - r.guardFrom) / 9));
  r.drawGlow('gold', p.x, y - 36, 110 * open, 0.5 * a);
  if (p.y < 90) {
    floorSigil(r, 'gold', p.x, FLOOR + 3, 104 * open, r.f * 0.03, 0.9 * a, 0.16);
    floorSigil(r, 'gold', p.x, FLOOR + 3, 62 * open, -r.f * 0.05, 0.7 * a, 0.16);
  }
  plates(r, p.x, y - 38, a * open, 64, -1);
}

export function drawShield(r, p, y) {
  const { ctx, f } = r;
  const a = strength(r, p.iframe);
  const age = f - r.guardFrom;
  const open = easeOut(clamp(age / 9));
  const size = (126 + Math.sin(f * 0.12) * 3) * mix(1.7, 1, open);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  stamp(r, dome(), p.x, y - 36, size, size, 0, a * open * 0.85);
  // 막을 훑고 지나가는 빛
  const run = (f % 46) / 46;
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, y - 36, size * 0.475, 0, TAU);
  ctx.clip();
  stamp(r, sprite('beam', 'gold'), p.x + mix(-90, 90, run), y - 36, 40, 190, 0.5, a * 0.55 * Math.sin(run * Math.PI));
  ctx.restore();
  if (age < 16) {
    const t = age / 16;
    stamp(r, sprite('flare', 'gold'), p.x, y - 36, 230 * easeOut(t), 230 * easeOut(t), t, 1 - t);
    ctx.globalAlpha = 0.85 * (1 - t);
    ctx.drawImage(sprite('beam', 'gold'), p.x - 40 * (1 - t), y - 300, 80 * (1 - t), 340);
  }
  ctx.restore();
  plates(r, p.x, y - 38, a * open, 64, 1);
  ctx.globalAlpha = 1;
}

/** 공격을 막은 순간. dir은 공격이 온 쪽. */
export function drawGuarded(r, e, age) {
  const { ctx } = r;
  const { x, y, dir } = e;
  const hit = easeOut(clamp((age + 1) / 7));
  const fade = clamp((1 - age / 26) * 1.6);
  const cx = x + dir * 74;
  if (fade > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    r.drawGlow('gold', cx, y, 130, 0.65 * fade);
    // 막은 면에서 퍼지는 물결
    for (const [k, d] of [[0, 1], [4, 0.75], [8, 0.5]]) {
      const g = easeOut(clamp((age - k) / 18));
      if (g > 0) r.ellipse(cx, y, 34 + g * 74 * d, 60 + g * 120 * d, k ? '#ffc65a' : '#fff4cc', 5 * (1 - g) + 0.6, (1 - g) * 0.9);
    }
    stamp(r, sprite('cut', 'gold'), cx, y, 60 + 360 * hit, 44, Math.PI / 2 + dir * 0.1, fade);
    stamp(r, sprite('flare', 'gold'), cx, y, 230 * hit, 230 * hit, age * 0.04, fade * 0.8);
    // 튕겨 나간 힘은 공격이 온 쪽으로 돌아간다
    const q = dir > 0 ? 0 : Math.PI;
    shards(r, 22, cx, y, q - 1.15, q + 1.15, 210, hit, fade, '#fff0b8', 71);
    ctx.restore();
    const s = 126 * mix(1.5, 1, hit);
    stamp(r, crest(), cx, y, s * mix(0.5, 0.72, hit), s, dir * 0.05, fade * 0.95);
  }
  drawWord(r, guardWord(), 'gold', x, y, age);
}

/** 부활한 넋의 불투명도 */
export const spiritAlpha = (r) => 0.56 + 0.08 * Math.sin(r.f * 0.16);

/** 흔들리는 불꽃 모양의 막 */
function veil({ ctx, f }, x, y, w, h, phase) {
  ctx.beginPath();
  for (let k = 0; k <= 40; k++) {
    const q = (k / 40) * TAU - Math.PI / 2;
    const up = Math.max(0, -Math.sin(q)); // 위로 갈수록 크게 일렁인다
    const wave = 1 + (0.03 + 0.09 * up) * Math.sin(q * 5 + f * 0.13 + phase) + 0.03 * Math.sin(q * 9 - f * 0.17);
    ctx.lineTo(x + Math.cos(q) * w * wave * (1 - 0.3 * up * up), y + Math.sin(q) * h * wave - up * up * 14);
  }
  ctx.closePath();
}

export function drawSpiritBack(r, p, y) {
  const a = strength(r, p.iframe);
  r.drawGlow('smoke', p.x, y - 36, 90, 0.5 * a);
  if (p.y < 90) floorSigil(r, 'spirit', p.x, FLOOR + 3, 74, -r.f * 0.02, 0.55 * a, 0.16);
  // 뒤의 그림과 섞이지 않게 막 안을 어둡게 받친다
  const open = easeOut(clamp((r.f - r.guardFrom) / 12));
  veil(r, p.x, y - 36, 39 * open, 48 * open, 0.8);
  r.ctx.globalAlpha = 0.5 * a;
  r.ctx.fillStyle = '#0c1a44';
  r.ctx.fill();
  r.ctx.globalAlpha = 1;
  spirits(r, p.x, y, a, -1);
}

/** 곁을 맴도는 작은 넋 둘 */
function spirits(r, x, y, a, side) {
  const { ctx, f } = r;
  for (const k of [0, 1]) {
    const q = f * 0.06 + k * Math.PI;
    if (Math.sin(q) * side < 0) continue;
    ctx.save();
    ctx.translate(x + Math.cos(q) * 46, y - 34 - k * 14 + Math.sin(q) * 9);
    ctx.scale(Math.sin(q) > 0 ? -1 : 1, 1);
    ctx.globalAlpha = clamp(0.8 * a);
    ctx.drawImage(sprite('soul', 'spirit'), -38, -11, 56, 22);
    ctx.restore();
  }
}

export function drawSpirit(r, p, y) {
  const { ctx, f } = r;
  const a = strength(r, p.iframe);
  const open = easeOut(clamp((f - r.guardFrom) / 12));
  const [, mid, light] = PALETTES.spirit;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [k, [s, color, w, q]] of [[1.14, mid, 6, 0.28], [1, mid, 3, 0.6], [0.95, light, 1.1, 0.5]].entries()) {
    veil(r, p.x, y - 36, 39 * s * open, 48 * s * open, k * 0.8);
    if (k === 1) {
      ctx.globalAlpha = 0.13 * a;
      ctx.fillStyle = mid;
      ctx.fill();
    }
    ctx.globalAlpha = clamp(q * a);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  }
  // 몸에서 피어오르는 김
  for (let k = 0; k < 7; k++) {
    const u = (hash(k + 3) + f * (0.012 + hash(k) * 0.008)) % 1;
    const x = p.x + (hash(k + 9) - 0.5) * 50 + Math.sin(f * 0.07 + k) * 4;
    r.streak(x, y - u * 118 + 9, x + 2, y - u * 118 - 9, 2.4, 0.75 * a * Math.sin(u * Math.PI), light);
  }
  ctx.restore();
  spirits(r, p.x, y, a, 1);
  ctx.globalAlpha = 1;
}

/** 부활 무적 중에 받은 공격: 몸이 흩어졌다 모이고, 공격은 그대로 지나간다. */
export function drawPassed(r, e, age) {
  const { ctx } = r;
  const { x, y, dir, p } = e;
  const go = easeOut(clamp((age + 1) / 10));
  const fade = clamp((1 - age / 26) * 1.5);
  if (fade > 0) {
    // 공격이 지나간 쪽으로 밀려났다가 사라지는 잔상
    for (const [k, d] of [46, 76].entries()) playerFigure(r, p, x - dir * d * go, y + 36, (0.4 - k * 0.14) * fade * go);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const dy of [-26, -2, 20]) stamp(r, sprite('cut', 'spirit'), x - dir * mix(-70, 60, go), y + dy, 210, 15, dir > 0 ? Math.PI : 0, 0.85 * fade);
    for (const k of [0, 5]) {
      const g = easeOut(clamp((age - k) / 20));
      if (g > 0) r.ellipse(x, y, 30 + g * 66, 42 + g * 52, PALETTES.spirit[2], 3.4 * (1 - g) + 0.5, (1 - g) * 0.8);
    }
    ctx.restore();
  }
}

export function drawMissed(r, { x, y }, age) {
  drawWord(r, missWord(), 'spirit', x, y, age, 0.8);
}
