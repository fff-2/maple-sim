// 소환수가 나오고 돌아가는 무덤. 묘비가 솟고, 뼈만 남은 손이 흙을 뚫고 나온 뒤 몸이 기어 나온다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, rad, smooth, TAU } from './draw-kit.js';

/** 몸이 나오기 시작하는 때, 다 나오는 때, 무덤이 사라지는 때 (소환된 뒤 프레임) */
const EMERGE = 18;
export const RISEN = 62;
export const GRAVE_END = 112;
/** 남은 수명이 이만큼이면 다시 땅속으로 끌려 들어간다 */
export const SINK = 34;

const LIGHT = { greed_echo: ['green', '#d2ff9a'], necro_lotus: ['purple', '#eab8ff'], necro_damien: ['red', '#ffb0a0'] };
let tomb = null;
let mound = null;

/** 기울고 금 간 묘비. 110x150, 바닥이 아래 */
function paintTomb() {
  const c = makeCanvas(220, 300);
  const x = c.getContext('2d');
  x.scale(2, 2);
  x.lineJoin = x.lineCap = 'round';
  const face = new Path2D('M20 150 L23 56 C22 30 36 16 55 14 C74 16 88 30 87 56 L91 150Z');
  const g = x.createLinearGradient(20, 20, 92, 120);
  for (const [o, v] of [[0, '#8f8ba0'], [0.4, '#5a566c'], [1, '#242132']]) g.addColorStop(o, v);
  x.fillStyle = '#17141f'; // 옆면의 두께
  x.fill(new Path2D('M28 150 L31 54 C31 28 46 14 62 13 C84 16 97 32 96 56 L101 150Z'));
  x.fillStyle = g;
  x.fill(face);
  x.save();
  x.clip(face);
  for (let k = 0; k < 70; k++) {
    x.fillStyle = k % 2 ? 'rgba(12,10,20,.22)' : 'rgba(200,196,220,.12)';
    x.beginPath();
    x.arc(20 + hash(k) * 72, 14 + hash(k + 90) * 136, 1 + hash(k + 40) * 3.4, 0, TAU);
    x.fill();
  }
  x.fillStyle = 'rgba(74,104,62,.6)'; // 이끼
  for (let k = 0; k < 16; k++) {
    x.beginPath();
    x.ellipse(22 + hash(k + 5) * 66, 150 - hash(k + 15) ** 2 * 46, 5 + hash(k) * 7, 3, 0, 0, TAU);
    x.fill();
  }
  x.restore();
  x.strokeStyle = 'rgba(214,208,232,.6)';
  x.lineWidth = 1.6;
  x.stroke(new Path2D('M21 140 L23.6 56 C23 31 37 17 55 15 C64 16 72 19 78 25'));
  x.strokeStyle = '#1b1826';
  x.lineWidth = 2;
  x.stroke(new Path2D('M31 140 L33 58 C32 38 42 27 55 25 C68 27 78 38 77 58 L80 140'));
  // 십자와 글자
  x.lineWidth = 6;
  x.stroke(new Path2D('M55 38 V78 M43 50 H67'));
  x.lineWidth = 2.4;
  x.stroke(new Path2D('M42 92 H68 M45 101 H65 M42 110 H60'));
  x.lineWidth = 2.6; // 금
  x.stroke(new Path2D('M88 44 L76 56 L80 68 L66 82 L70 96 L58 112 M66 82 L52 86'));
  return c;
}

/** 파헤쳐진 흙더미. 200x60 */
function paintMound() {
  const c = makeCanvas(400, 120);
  const x = c.getContext('2d');
  x.scale(2, 2);
  for (const [color, h, seed] of [['#120d16', 40, 1], ['#2a2028', 32, 9], ['#43333a', 21, 23]]) {
    x.fillStyle = color;
    x.beginPath();
    x.moveTo(4, 60);
    for (let i = 0; i <= 24; i++) x.lineTo(4 + i * 8, 60 - Math.sin((i / 24) * Math.PI) ** 0.7 * h * (0.7 + hash(i + seed) * 0.4));
    x.lineTo(196, 60);
    x.fill();
  }
  for (let k = 0; k < 46; k++) {
    const u = hash(k + 3);
    x.fillStyle = ['#5e4a4c', '#1a131c', '#7a6660'][k % 3];
    x.beginPath();
    x.ellipse(12 + u * 176, 58 - Math.sin(u * Math.PI) * hash(k + 60) * 24, 1.6 + hash(k) * 3.6, 1.4 + hash(k + 7) * 2, hash(k) * 3, 0, TAU);
    x.fill();
  }
  return c;
}

/** 흙을 뚫고 나온 뼈 손. (x, 0)이 땅, up만큼 나온다. 땅 아래로는 그리지 않는다. */
export function boneHand(ctx, x, up, lean, grip, [dark, mid, light] = ['#1a1420', '#cfc6a6', '#fff8de']) {
  if (up <= 0) return;
  const bone = (w, color, d) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke(d);
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 60, -90, 120, 86);
  ctx.clip();
  ctx.translate(x, (1 - up) * 56);
  ctx.rotate(lean);
  ctx.lineCap = ctx.lineJoin = 'round';
  const curl = 5 * grip;
  const d = new Path2D('M-3 6 L-2 -26 M4 6 L3 -26 M-2 -28 L4 -28');
  for (const [i, dx] of [-9, -4, 1.5, 7].entries()) d.addPath(new Path2D(`M${dx * 0.4} -30 L${dx} -41 L${dx * 1.25 + curl * 0.5} ${-51 + Math.abs(i - 1.5)} L${dx * 1.2 + curl} ${-57 + curl + Math.abs(i - 1.5) * 2}`));
  d.addPath(new Path2D('M5 -29 L12 -35 L15 -42'));
  bone(6.6, dark, d);
  bone(3.8, mid, d);
  bone(1.2, light, d);
  ctx.restore();
}

/** 몸이 땅에서 나온 정도 0..1. 다 나오면 1. */
export const emerged = (age) => (age >= RISEN ? 1 : easeOut(clamp((age - EMERGE) / (RISEN - EMERGE))));

/** 몸 뒤에 서는 묘비와 새어 나오는 빛. fade: 투명도에 곱하는 값 */
export function graveBack(r, x, age, id, sinking, fade = 1) {
  const { ctx } = r;
  const show = sinking ?? Math.min(easeOut(clamp(age / 16)), 1 - smooth(clamp((age - 78) / (GRAVE_END - 78))));
  if (show <= 0) return;
  const [glow, color] = LIGHT[id] ?? LIGHT.greed_echo;
  tomb ??= paintTomb();
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.beginPath();
  ctx.rect(x - 140, FLOOR - 260, 280, 264);
  ctx.clip();
  ctx.translate(x - 58, FLOOR + 3 + (1 - show) * 130);
  ctx.rotate(rad(-9 + Math.sin(age * 1.3) * 2 * clamp(1 - age / 20)));
  ctx.drawImage(tomb, -45, -122, 90, 123);
  ctx.restore();
  // 갈라진 땅에서 올라오는 빛
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.75 * show * fade;
  ctx.drawImage(r.glow[glow], x - 90, FLOOR - 120, 180, 160);
  ctx.restore();
  for (let k = 0; k < 9; k++) {
    const p = (hash(k) + age * 0.022) % 1;
    const px = x + (hash(k + 4) - 0.5) * 120;
    r.streak(px, FLOOR - p * 130 + 12, px, FLOOR - p * 130 - 12, 2.6, show * fade * Math.sin(p * Math.PI) * 0.8, color);
  }
}

/** 몸 앞의 흙더미, 손, 튀는 흙 */
export function graveFront(r, x, age, sinking, fade = 1) {
  const { ctx } = r;
  const show = sinking ?? Math.min(easeOut(clamp(age / 10)), 1 - smooth(clamp((age - 74) / (GRAVE_END - 74))));
  if (show <= 0) return;
  mound ??= paintMound();
  ctx.globalAlpha = fade;
  ctx.save();
  ctx.translate(x, FLOOR + 4);
  const h = 40 * show;
  // 손이 먼저 나와 땅을 짚고, 몸이 나오면 들어간다
  const reach = sinking === undefined ? Math.min(easeOut(clamp((age - 5) / 9)), 1 - clamp((age - 44) / 14)) : Math.sin(clamp(sinking) * Math.PI);
  boneHand(ctx, -46, reach, -0.3 + Math.sin(age * 0.35) * 0.1, clamp((age - 14) / 10));
  boneHand(ctx, 44, reach * clamp((age - 9) / 6), 0.34 + Math.sin(age * 0.3 + 2) * 0.1, clamp((age - 18) / 10));
  ctx.drawImage(mound, -78, -h, 156, h);
  ctx.restore();
  // 몸이 나오는 동안 튀는 흙덩이
  for (const [n, from] of [[14, 4], [16, EMERGE], [12, 34]]) {
    const t = age - from;
    if (t < 0 || t > 34) continue;
    for (let k = 0; k < n; k++) {
      const s = k + from * 7;
      const px = x + (hash(s) - 0.5) * 70 + (hash(s + 9) - 0.5) * 5.6 * t;
      const py = FLOOR - Math.max(0, t * (3.4 + hash(s + 3) * 4.4) - t * t * 0.24);
      const q = 2.4 + hash(s + 5) * 5;
      ctx.fillStyle = ['#5e4a4c', '#2a2028', '#8a746a'][k % 3];
      ctx.globalAlpha = fade * clamp((34 - t) / 8);
      ctx.beginPath();
      ctx.moveTo(px - q, py);
      ctx.lineTo(px - q * 0.2, py - q * 0.9);
      ctx.lineTo(px + q, py - q * 0.1);
      ctx.lineTo(px + q * 0.3, py + q * 0.8);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
