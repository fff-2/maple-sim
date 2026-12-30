// 피해야 할 것과 제단: 천장의 손과 붉은 실, 독 안개, 공격 범위, 투사체.
// 범위와 색, 시점은 판정을 알리는 표시이므로 꾸밈이 이를 가리지 않게 한다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, sy, TAU } from './draw-kit.js';

const WAVES = {
  green: { edge: '#5dffa0', fill: '#1f9c5c', bone: '#c9ffdc', dark: '#2f8a5e', deep: '#0d3324' },
  purple: { edge: '#d08bff', fill: '#7a35c4', bone: '#ecd6ff', dark: '#6a3aac', deep: '#24104a' },
};
const WARN = '#ffb340';
const HIT = '#ff4b3a';
const TOUCH = '#ff6a55'; // 쓰러진 잔영의 몸
const BIND = '#4f8dff'; // 맞으면 묶이는 푸른 영혼
/** 손이 화면 안으로 내려오고 물러나는 데 걸리는 프레임 */
const HAND_IN = 22;
const HAND_OUT = 34;
/** 물러난 손이 올라가 있는 거리 */
const HAND_HIDE = 260;
/** 손끝이 실의 시작점보다 얼마나 아래에 있는지 */
const FINGER_DROP = 74;

/** 스프라이트는 두 배로 그려 두어 확대해도 또렷하다 */
const SS = 2;

/** (x0, y0)이 왼쪽 위인 자기 좌표계로 그림 한 장을 미리 그린다. */
function sprite(x0, y0, w, h, paint) {
  const img = makeCanvas(w * SS, h * SS);
  const x = img.getContext('2d');
  x.scale(SS, SS);
  x.translate(-x0, -y0);
  x.lineCap = 'round';
  x.lineJoin = 'round';
  paint(x);
  return { img, x0, y0, w, h };
}
const stamp = (ctx, s, x = 0, y = 0) => ctx.drawImage(s.img, x + s.x0, y + s.y0, s.w, s.h);

/** 그림의 원점을 (x0, y0)에 두고, 가로 len이 (x1, y1)에 닿게 늘여 놓는다. */
function stampAlong(ctx, s, len, x0, y0, x1, y1, thick = 1) {
  ctx.save();
  ctx.translate(x0, y0);
  ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
  ctx.scale(Math.hypot(x1 - x0, y1 - y0) / len, thick);
  stamp(ctx, s);
  ctx.restore();
}

function linear(x, x0, y0, x1, y1, ...stops) {
  const g = x.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
}
function radial(x, cx, cy, r, ...stops) {
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
}
function path(x, d, fill, stroke, width = 1) {
  const p = new Path2D(d);
  if (fill) {
    x.fillStyle = fill;
    x.fill(p);
  }
  if (stroke) {
    x.strokeStyle = stroke;
    x.lineWidth = width;
    x.stroke(p);
  }
  return p;
}
/** 양 끝이 가늘어지는 휜 획. 휘는 점은 (cx, cy), 가운데 두께는 w. */
function swoosh(x, x0, y0, cx, cy, x1, y1, w) {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = (-(y1 - y0) / l) * w;
  const ny = ((x1 - x0) / l) * w;
  x.beginPath();
  x.moveTo(x0, y0);
  x.quadraticCurveTo(cx + nx, cy + ny, x1, y1);
  x.quadraticCurveTo(cx - nx, cy - ny, x0, y0);
  x.fill();
}

/** 뼈 기둥. 위쪽 끝을 기준으로 필요한 높이만큼 잘라 쓴다. 가로 112칸이 기둥 하나의 폭. */
function makeBonePillar({ edge, bone, dark, deep }) {
  const W = 112;
  const H = 1000;
  const c = makeCanvas(W, H);
  const x = c.getContext('2d');
  const m = W / 2;
  x.lineCap = 'round';
  x.lineJoin = 'round';
  const across = linear(x, m - 26, 0, m + 26, 0, bone, bone, dark, deep);
  const ribL = linear(x, 0, 0, m, 0, edge, bone, dark);
  const ribR = linear(x, m, 0, W, 0, deep, dark, edge);
  // 등뼈 뒤의 그늘
  x.fillStyle = deep;
  x.fillRect(m - 11, 150, 22, H - 150);
  for (let y = 176, i = 0; y < H + 40; y += 62, i++) {
    const s = Math.min(1, 0.62 + i * 0.09);
    // 갈비: 옆으로 나갔다가 위로 휘어 끝이 뾰족하다
    for (const d of [-1, 1]) {
      const px = (v) => m + d * v * s;
      x.fillStyle = d < 0 ? ribL : ribR;
      x.beginPath();
      x.moveTo(px(8), y - 4);
      x.bezierCurveTo(px(34), y - 2, px(47), y - 18, px(53), y - 58);
      x.bezierCurveTo(px(55), y - 14, px(42), y + 15, px(8), y + 13);
      x.fill();
      x.strokeStyle = deep;
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(px(12), y + 13);
      x.bezierCurveTo(px(40), y + 14, px(54), y - 12, px(53), y - 56);
      x.stroke();
    }
    // 등골 마디: 가운데가 잘록하고 앞에 돌기가 있다
    x.fillStyle = across;
    x.beginPath();
    x.moveTo(m - 19 * s, y - 22);
    x.quadraticCurveTo(m, y - 30, m + 19 * s, y - 22);
    x.quadraticCurveTo(m + 9 * s, y, m + 20 * s, y + 21);
    x.quadraticCurveTo(m, y + 29, m - 20 * s, y + 21);
    x.quadraticCurveTo(m - 9 * s, y, m - 19 * s, y - 22);
    x.fill();
    x.strokeStyle = deep;
    x.lineWidth = 2.5;
    x.stroke();
    x.fillStyle = bone;
    swoosh(x, m - 3, y - 16, m - 6, y + 6, m, y + 25, 6);
    x.strokeStyle = edge;
    x.lineWidth = 1.6;
    x.beginPath();
    x.moveTo(m + 18 * s, y - 20);
    x.quadraticCurveTo(m + 8 * s, y, m + 19 * s, y + 19);
    x.stroke();
  }
  // 창끝: 옆에 가시가 돋은 긴 뼈
  for (const d of [-1, 1]) {
    x.fillStyle = d < 0 ? bone : dark;
    x.beginPath();
    x.moveTo(m + d * 9, 118);
    x.quadraticCurveTo(m + d * 25, 106, m + d * 31, 74);
    x.quadraticCurveTo(m + d * 34, 118, m + d * 14, 150);
    x.fill();
  }
  x.beginPath();
  x.moveTo(m, 1);
  x.bezierCurveTo(m + 5, 44, m + 19, 84, m + 14, 120);
  x.quadraticCurveTo(m + 13, 140, m + 21, 158);
  x.quadraticCurveTo(m, 168, m - 21, 158);
  x.quadraticCurveTo(m - 13, 140, m - 14, 120);
  x.bezierCurveTo(m - 19, 84, m - 5, 44, m, 1);
  x.fillStyle = across;
  x.fill();
  // 날이 선 앞면의 어두운 쪽과 골
  x.fillStyle = dark;
  x.beginPath();
  x.moveTo(m, 1);
  x.bezierCurveTo(m + 5, 44, m + 19, 84, m + 14, 120);
  x.quadraticCurveTo(m + 13, 140, m + 21, 158);
  x.lineTo(m + 5, 160);
  x.quadraticCurveTo(m + 1, 90, m, 1);
  x.fill();
  x.strokeStyle = deep;
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(m - 6, 146);
  x.quadraticCurveTo(m - 9, 112, m - 4, 82);
  x.moveTo(m + 5, 104);
  x.lineTo(m + 1, 92);
  x.lineTo(m + 4, 80);
  x.stroke();
  x.strokeStyle = edge;
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(m + 1, 6);
  x.bezierCurveTo(m + 6, 46, m + 19, 84, m + 14, 120);
  x.moveTo(m - 1, 6);
  x.bezierCurveTo(m - 6, 46, m - 19, 84, m - 14, 120);
  x.stroke();
  return c;
}

/** 독 구름 한 덩이: 작은 뭉치를 겹쳐 속은 어둡고 위쪽 가장자리는 밝다. */
function makePuff(seed) {
  const c = makeCanvas(160, 160);
  const x = c.getContext('2d');
  const blob = (cx, cy, r, ...stops) => {
    x.fillStyle = radial(x, cx, cy, r, ...stops);
    x.fillRect(cx - r, cy - r, r * 2, r * 2);
  };
  blob(80, 84, 74, 'rgba(66,82,20,.75)', 'rgba(72,90,22,.5)', 'rgba(72,90,22,0)');
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + hash(seed + i);
    const d = 26 + hash(seed + i * 3) * 16;
    const cx = 80 + Math.cos(a) * d;
    const cy = 80 + Math.sin(a) * d * 0.8;
    const r = 24 + hash(seed + i * 7) * 14;
    // 밝은 뭉치 위에 조금 아래로 어두운 뭉치를 얹으면 윗선만 남는다
    blob(cx, cy, r, 'rgba(196,214,92,.55)', 'rgba(176,196,72,.4)', 'rgba(150,172,50,0)');
    blob(cx + 3, cy + r * 0.34, r * 0.9, 'rgba(58,72,18,.6)', 'rgba(66,82,20,.34)', 'rgba(72,90,22,0)');
  }
  return c;
}

function makeHatch(ctx, color) {
  const c = makeCanvas(28, 28);
  const x = c.getContext('2d');
  x.strokeStyle = color;
  // 가는 빗금과 더 가는 빗금을 번갈아
  for (const [shift, w] of [[0, 2.4], [14, 1.1]]) {
    x.lineWidth = w;
    x.beginPath();
    for (const o of [-28, 0, 28]) {
      x.moveTo(o + shift - 2, 30);
      x.lineTo(o + shift + 30, -2);
    }
    x.stroke();
  }
  const p = ctx.createPattern(c, 'repeat');
  p.setTransform(new DOMMatrix([0.5, 0, 0, 0.5, 0, 0]));
  return p;
}

/** 불꽃 한 장. 원점은 심지, 높이 100. */
function makeFlame(outer, mid, core) {
  return sprite(-34, -104, 68, 118, (x) => {
    const tongue = (w, h, lean, fill) =>
      path(x, `M0 6 C${-w} 4 ${-w * 1.15} ${-h * 0.32} ${-w * 0.45} ${-h * 0.56} C${-w * 0.1} ${-h * 0.72} ${lean - 3} ${-h * 0.8} ${lean} ${-h} C${lean + w * 0.35} ${-h * 0.7} ${w * 1.2} ${-h * 0.42} ${w * 0.95} ${-h * 0.16} C${w * 0.8} 2 ${w * 0.4} 6 0 6Z`, fill);
    tongue(27, 100, 6, linear(x, 0, 6, 0, -100, `rgba(${outer},.75)`, `rgba(${outer},.6)`, `rgba(${outer},0)`));
    tongue(18, 74, 3, linear(x, 0, 6, 0, -74, `rgba(${mid},.95)`, `rgba(${mid},.8)`, `rgba(${mid},.1)`));
    tongue(9, 42, 1, linear(x, 0, 6, 0, -42, `rgba(${core},.7)`, `rgba(${core},1)`, `rgba(${core},.3)`));
  });
}

/** 해골 앞모습. 반지름 10 안팎. 이마, 광대뼈, 코, 이빨까지 있다. */
function paintSkull(x, light, mid, dark, hole) {
  const head = 'M0 -11 C7.4 -11 10.6 -6.4 10.2 -1.2 C10 1.6 8.8 2.6 8.6 4 C8.2 5.8 5.8 5.6 5.2 7 L4.6 10.6 Q0 12 -4.6 10.6 L-5.2 7 C-5.8 5.6 -8.2 5.8 -8.6 4 C-8.8 2.6 -10 1.6 -10.2 -1.2 C-10.6 -6.4 -7.4 -11 0 -11Z';
  path(x, head, radial(x, -3, -5, 16, light, mid, dark));
  x.save();
  x.clip(new Path2D(head));
  // 관자놀이와 턱의 그늘
  path(x, 'M10.8 -8 C6.8 -4 8 0 7.4 3 C6.6 6 5 7 4.4 12 L12 12Z', dark);
  path(x, 'M-8.6 4.2 C-6.6 3 -5.4 4.6 -4.4 7.4 L-5 12 L-11 12Z', dark);
  x.restore();
  // 눈구멍은 바깥쪽이 처지고, 광대뼈 위에 빛이 걸린다
  path(x, 'M-1.5 -.6 C-2 -3.6 -7 -4 -7.6 -.8 C-8 2 -5.4 3.4 -3.4 2.4 C-2 1.8 -1.3 .8 -1.5 -.6Z M1.5 -.6 C2 -3.6 7 -4 7.6 -.8 C8 2 5.4 3.4 3.4 2.4 C2 1.8 1.3 .8 1.5 -.6Z M0 2.2 L1.6 5 L.2 4.6 L-1.6 5Z', hole);
  path(x, 'M-8 3.2 Q-5.6 4.8 -3 3.6 M7.8 3.2 Q5.6 4.8 3 3.6 M-7.4 -3.2 Q-4.6 -5.2 -1.8 -3', null, light, 0.8);
  path(x, 'M-4.7 7.6 Q0 8.8 4.7 7.6 M-3.1 6.6 V10.4 M-1.1 6.9 V10.9 M1.1 6.9 V10.9 M3.1 6.6 V10.4', null, hole, 0.75);
  path(x, 'M4 -10 L2.6 -7.4 L4.2 -6 L3.2 -4', null, dark, 0.6);
}

// ── 제단 ──

/** 새긴 문양. 앞에서부터 차례로 빛난다: 받침의 글자 → 기둥 사이의 창 → 상판의 글자. */
const ALTAR_MARKS = [
  'M-44 -5.5 h7 m-3.5 -2.5 v5', 'M37 -5.5 h7 m-3.5 -2.5 v5', 'M-4 -5.5 L0 -8 L4 -5.5 L0 -3Z',
  'M-24.5 -24 V-34 Q-24.5 -40 -20 -44 Q-15.5 -40 -15.5 -34 V-24', 'M15.5 -24 V-34 Q15.5 -40 20 -44 Q24.5 -40 24.5 -34 V-24',
  'M-7 -24 V-35 Q-7 -42 0 -47 Q7 -42 7 -35 V-24', 'M0 -43 L4 -35 L0 -27 L-4 -35Z M0 -37 V-33 M-4 -27 Q0 -22.5 4 -27',
  'M-46 -61 l3 -5 l3 5 M-43 -66 v5', 'M46 -61 l-3 -5 l-3 5 M43 -66 v5', 'M-33 -66 v5 M-35.5 -66 q0 3 2.5 3 q2.5 0 2.5 -3', 'M33 -66 v5 M35.5 -66 q0 3 -2.5 3 q-2.5 0 -2.5 -3',
  'M-21 -66 l4 2.5 l-4 2.5', 'M21 -66 l-4 2.5 l4 2.5', 'M-9 -66 v5 M-6 -66 v5 M9 -66 v5 M6 -66 v5', 'M-3 -63.5 L0 -66.6 L3 -63.5 L0 -60.4Z',
];

/** 초마다 [가로, 높이, 반폭] */
const ALTAR_CANDLES = [[-45, 9, 3.2], [-35, 17, 3.6], [-24, 7, 3], [25, 12, 3.4], [36, 20, 3.6], [46, 8, 3]];

/** 고딕 돌 제단. 원점은 바닥 가운데, 폭 128, 상판 높이 70. */
function paintAltar(x) {
  const stone = (y0, y1) => linear(x, 0, y0, 0, y1, '#9db0a4', '#5f7070', '#2c3642');
  const block = (hw, y0, y1, chip = 0) => {
    path(x, `M${-hw} ${y0} L${-hw + chip} ${y1} H${hw - chip} L${hw} ${y0}Z`, stone(y1, y0));
    // 옆은 어둡고 윗모서리에 빛이 걸린다
    path(x, `M${hw} ${y0} L${hw - chip} ${y1} H${hw * 0.45} Q${hw * 0.6} ${(y0 + y1) / 2} ${hw * 0.5} ${y0}Z`, 'rgba(16,20,34,.42)');
    path(x, `M${-hw + chip} ${y1} H${hw - chip}`, null, '#dbe8cf', 1.1);
    path(x, `M${-hw} ${y0 - 0.4} H${hw}`, null, '#10141f', 1);
  };
  // 층진 받침
  block(64, 1, -11, 2);
  block(53, -11, -19, 2);
  // 몸통: 세 칸의 뾰족창과 그 사이 다발 기둥
  path(x, 'M-40 -19 H40 L38 -52 H-38Z', linear(x, -40, 0, 40, 0, '#4d5b60', '#38434d', '#1a202d'));
  for (const [cx, w, h] of [[-20, 4.5, 20], [0, 7, 23], [20, 4.5, 20]]) {
    const d = `M${cx - w} -23 V${-23 - h * 0.52} Q${cx - w} ${-23 - h * 0.8} ${cx} ${-24 - h} Q${cx + w} ${-23 - h * 0.8} ${cx + w} ${-23 - h * 0.52} V-23Z`;
    path(x, d, linear(x, 0, -48, 0, -22, '#070a14', '#182430'), '#0d111c', 3);
    path(x, d, null, '#74867f', 1);
  }
  for (const cx of [-36, -31, -11, 11, 31, 36]) {
    const w = Math.abs(cx) === 11 ? 2.6 : 3;
    x.fillStyle = linear(x, cx - w, 0, cx + w, 0, '#a5b7a9', '#66777a', '#222a38');
    x.fillRect(cx - w, -48, w * 2, 26);
    path(x, `M${cx - w - 1.4} -20 h${w * 2 + 2.8} l-1.4 -3 h${-w * 2}Z M${cx - w} -47 l-1.6 -4 h${w * 2 + 3.2} l-1.6 4Z`, '#8a9c94', '#1a202d', 0.6);
  }
  // 처마와 상판
  path(x, 'M-42 -52 Q-46 -56 -53 -57 H53 Q46 -56 42 -52Z', linear(x, 0, -57, 0, -52, '#3d4a52', '#7d8f8a'));
  path(x, 'M-41 -52 H41', null, '#10141f', 1.4);
  block(56, -57, -70, -1);
  // 상판 앞면의 새김 띠
  path(x, 'M-52 -59 H52 M-52 -68 H52', null, 'rgba(14,18,30,.65)', 0.8);
  // 금 간 곳과 떨어져 나간 모서리
  path(x, 'M-27 -70 l3 5 l-2 4 l3 4 M47 -11 l-4 5 l2 6 M-58 -7 l6 2 l2 5 M27 -52 l-2 7 l3 5', null, '#151a26', 0.9);
  path(x, 'M57 -70 L50 -70 L53 -66 L56 -65Z M-64 1 L-63 -5 L-58 1Z', '#1a2030');
  // 이끼와 촛농
  x.fillStyle = 'rgba(88,132,84,.5)';
  for (let i = 0; i < 26; i++) {
    const a = hash(i + 3);
    x.beginPath();
    x.ellipse(-62 + a * 124, i % 3 ? -10 + hash(i) * 2 : -1 + hash(i) * 2, 1 + hash(i + 9) * 3.4, 0.9, 0, 0, TAU);
    x.fill();
  }
  // 새긴 홈 (빛나기 전)
  x.lineWidth = 1.5;
  for (const m of ALTAR_MARKS) {
    x.strokeStyle = 'rgba(8,12,20,.85)';
    x.stroke(new Path2D(m));
  }
  // 초: 높이가 서로 다르고 촛농이 상판 앞으로 흐른다
  for (const [cx, h, w] of ALTAR_CANDLES) {
    x.fillStyle = linear(x, cx - w, 0, cx + w, 0, '#fff3cf', '#d8c190', '#7a6446');
    x.beginPath();
    x.moveTo(cx - w, -70 - h);
    x.quadraticCurveTo(cx, -68.4 - h, cx + w, -70 - h);
    x.lineTo(cx + w, -70);
    x.quadraticCurveTo(cx + w + 1.2, -68, cx + w - 0.6, -68.4 + (h % 5) * 0.4);
    x.quadraticCurveTo(cx + 1, -69, cx, -68.6);
    x.quadraticCurveTo(cx - 1, -66.4, cx - w + 0.4, -67.6 + (h % 3) * 0.5);
    x.quadraticCurveTo(cx - w - 1.3, -68, cx - w, -70);
    x.fill();
    path(x, `M${cx} ${-69 - h} v-3`, null, '#1c1510', 1);
  }
  // 가운데 해골
  x.fillStyle = 'rgba(10,14,22,.5)';
  x.beginPath();
  x.ellipse(1, -70, 13, 2.2, 0, 0, TAU);
  x.fill();
  x.save();
  x.translate(0, -80.6);
  x.scale(0.98, 0.98);
  paintSkull(x, '#fff4d6', '#cdbd95', '#5d5446', '#16131a');
  x.restore();
}
// ── 천장의 손 ──

/** 손등과 손목. 화면에는 아래 절반만 보인다. */
function paintPalm(x) {
  const outline = 'M-46 -200 C-34 -150 -40 -122 -62 -88 C-76 -66 -74 -44 -62 -36 Q-52 -30 -40 -36 Q-26 -26 -13 -33 Q0 -24 13 -33 Q26 -26 40 -36 Q52 -30 62 -36 C74 -44 76 -66 62 -88 C40 -122 34 -150 46 -200Z';
  path(x, outline, linear(x, -70, -120, 74, -40, '#78744c', '#4d4a30', '#1d1a13'));
  x.save();
  x.clip(new Path2D(outline));
  x.fillStyle = linear(x, 0, -110, 0, -26, 'rgba(8,6,12,.75)', 'rgba(8,6,12,.1)', 'rgba(8,6,12,0)');
  x.fillRect(-90, -200, 180, 180);
  // 손등뼈 사이의 골과 그 위로 선 힘줄
  for (const s of [-1.5, -0.5, 0.5, 1.5]) {
    x.fillStyle = 'rgba(12,10,8,.72)';
    swoosh(x, s * 15, -150, s * 24, -84, s * 25, -30, 9);
  }
  for (const s of [-2, -1, 0, 1, 2]) {
    x.fillStyle = 'rgba(160,152,98,.75)';
    swoosh(x, s * 11 - 1, -160, s * 24 - 3, -90, s * 25 - 2, -42, 5);
    x.fillStyle = 'rgba(226,220,160,.6)';
    swoosh(x, s * 12 - 2, -130, s * 24 - 4, -86, s * 25 - 4, -46, 1.6);
  }
  // 핏줄
  path(x, 'M-52 -96 Q-34 -84 -38 -66 Q-42 -56 -36 -46 M-38 -70 Q-26 -66 -24 -56 M44 -98 Q30 -84 36 -70 Q42 -60 36 -48 M36 -72 Q20 -70 12 -80', null, 'rgba(66,34,52,.8)', 1.6);
  // 찢어진 살 틈으로 보이는 뼈
  path(x, 'M8 -90 Q18 -80 15 -66 Q16 -58 10 -52 Q12 -64 8 -70 Q10 -80 8 -90Z M-50 -80 Q-43 -70 -48 -54 Q-54 -66 -50 -80Z', '#120d10');
  path(x, 'M11 -80 Q15.5 -74 13 -66 Q13.5 -61 12 -58 Q13 -66 10.6 -70Z M-49.6 -74 Q-46 -68 -48.4 -59 Q-51 -66 -49.6 -74Z', '#cfc59a');
  x.restore();
  path(x, 'M-60 -90 C-74 -68 -74 -46 -62 -37', null, 'rgba(206,204,132,.8)', 1.3);
  path(x, 'M61 -90 C75 -66 73 -44 62 -37', null, 'rgba(150,120,190,.7)', 1.3);
}

/** 손가락 한 마디. 가로로 누워 있고 길이 100. 양 끝 관절이 굵다. */
function paintBone(x) {
  const shape = 'M-7 0 C-7 -13 8 -14 18 -9 C36 -5.5 62 -5.5 80 -8 C92 -12 106 -11 106 0 C106 11 92 11 80 7.5 C62 6 36 6 18 9 C8 13 -7 13 -7 0Z';
  path(x, shape, linear(x, 0, -13, 0, 13, '#c0b67c', '#77704a', '#3a3424', '#15110d'));
  x.save();
  x.clip(new Path2D(shape));
  x.fillStyle = 'rgba(12,10,8,.5)';
  swoosh(x, 10, 2, 50, 3, 92, 2, 5); // 살이 꺼진 자리
  x.fillStyle = 'rgba(238,230,172,.7)';
  swoosh(x, 14, -5, 50, -2.6, 90, -5, 2);
  // 관절의 주름
  path(x, 'M-2 -11 Q2 0 -2 11 M3 -12 Q7 0 3 11 M96 -10 Q93 0 96 10 M101 -9 Q99 0 101 9', null, 'rgba(18,14,10,.75)', 1.4);
  x.restore();
  path(x, 'M4 11.6 C12 11.4 22 7.6 36 6.4 C62 6.2 74 7 84 8.6', null, 'rgba(146,118,186,.55)', 1);
}

/** 손톱. 가로로 누워 있고 끝이 (60, 0). */
function paintNail(x, base, light, dark) {
  path(x, 'M-6 0 C-6 -11 6 -12 16 -9 C34 -7 48 -4 60 0 C46 4 34 9 16 10 C4 12 -6 10 -6 0Z', linear(x, 0, -10, 0, 10, light, base, dark));
  path(x, 'M8 -7 C24 -6 40 -3 54 0', null, light, 1.6);
  path(x, 'M6 4 C22 5 36 4 48 1.4', null, dark, 1.2);
  path(x, 'M-6 0 C-6 -11 4 -13 10 -10 Q4 0 10 11 C2 12 -6 10 -6 0Z', linear(x, 0, -11, 0, 11, '#a89d68', '#5b5438', '#1a1510'));
}

/** 손등에 감긴 붉은 실. 가운데는 굵고 옆으로 돌아가며 가늘어진다. */
function paintWinding(x) {
  for (const [x0, y0, cx, cy, x1, y1, w] of [
    [-54, -104, 0, -76, 58, -98, 2.6], [-68, -78, 4, -40, 70, -74, 3.4], [-72, -56, -8, -74, 68, -44, 2.4],
    [-60, -40, 6, 0, 62, -40, 3.6], [-64, -92, -20, -40, 34, -34, 1.8],
  ]) {
    x.fillStyle = 'rgba(10,2,4,.6)';
    swoosh(x, x0, y0 + 3, cx, cy + 3, x1, y1 + 3, w + 0.8);
    x.fillStyle = '#b3141b';
    swoosh(x, x0, y0, cx, cy, x1, y1, w);
    x.fillStyle = '#ff7a66';
    swoosh(x, mix(x0, x1, 0.12), mix(y0, y1, 0.12) + (cy - y0) * 0.2, cx, cy - w * 0.35, mix(x0, x1, 0.86), mix(y0, y1, 0.86) + (cy - y1) * 0.22, w * 0.3);
  }
}

// ── 실, 투사체 ──

/** 실 무늬가 되풀이되는 길이와, 미리 그려 두는 실의 길이 */
const VEIN = 48;
const VEIN_LEN = 624;

/** 판정이 난 실의 무늬: 두 가닥이 꼬인 핏줄. 폭 12는 판정 폭과 같고 길이 48마다 되풀이된다. */
function makeVein() {
  const W = 12;
  const H = VEIN;
  const c = makeCanvas(W * SS, (VEIN_LEN + H) * SS);
  const x = c.getContext('2d');
  x.scale(SS, SS);
  x.fillStyle = linear(x, 0, 0, W, 0, '#ff3020', '#e0140f', '#e0140f', '#ff3020');
  x.fillRect(0, 0, W, VEIN_LEN + H);
  x.lineCap = 'round';
  const wave = (phase, amp, color, w) => {
    x.strokeStyle = color;
    x.lineWidth = w;
    x.beginPath();
    for (let y = -4; y <= VEIN_LEN + H + 4; y += 2) x.lineTo(W / 2 + Math.sin((y / H) * TAU + phase) * amp, y);
    x.stroke();
  };
  wave(Math.PI + 0.7, 3.4, '#8e0610', 2.4);
  wave(Math.PI, 3.2, '#ff6a4a', 2);
  wave(0.7, 3.2, '#9c0812', 2.4);
  wave(0, 1.7, '#ffc4ae', 3.6);
  wave(0, 1.6, '#fffaf2', 1.8);
  return c;
}

/** 실이 꽂힌 바닥의 균열 */
function paintCrack(x) {
  const crack = 'M0 0 L-9 2 L-15 1 L-26 5 M-9 2 L-13 6 L-21 9 M0 0 L8 3 L17 2 L28 6 M8 3 L11 8 L19 11 M0 0 L-2 6 L2 11';
  path(x, crack, null, 'rgba(12,2,6,.9)', 3.4);
  path(x, crack, null, '#ff4a2c', 1.6);
  path(x, 'M0 0 L-9 2 L-15 1 M0 0 L8 3 L17 2 M0 0 L-2 6', null, '#ffe2b8', 1);
}

/** 영혼 조각: 면이 나뉜 붉은 수정. 위아래 끝이 ±20. */
function paintShard(x) {
  const faces = [
    ['M0 -20 L-14 -5 L-4 -3Z', '#ff9aa6'], ['M0 -20 L-4 -3 L7 -5Z', '#ffd9dc'], ['M0 -20 L7 -5 L14 -3Z', '#ff5d72'],
    ['M-14 -5 L-4 -3 L-2 20Z', '#d8263f'], ['M-4 -3 L7 -5 L-2 20Z', '#ff6e80'], ['M7 -5 L14 -3 L-2 20Z', '#8e0f2a'],
  ];
  for (const [d, color] of faces) path(x, d, color, color, 0.4);
  path(x, 'M0 -20 L-4 -3 L-2 20 M-14 -5 L-4 -3 L7 -5 L14 -3', null, 'rgba(255,238,240,.75)', 0.8);
  path(x, 'M0 -20 L-14 -5 L-2 20 L14 -3Z', null, '#ffe1e4', 1.5);
}

/** 미리 그려 두는 그림 */
export function hazardImages(ctx) {
  const box = [-80, -204, 160, 214];
  return {
    bone: { green: makeBonePillar(WAVES.green), purple: makeBonePillar(WAVES.purple) },
    mistImg: [makePuff(1), makePuff(40), makePuff(77)],
    hatch: {
      warn: makeHatch(ctx, 'rgba(255,190,84,.8)'),
      green: makeHatch(ctx, 'rgba(120,255,176,.75)'),
      purple: makeHatch(ctx, 'rgba(220,160,255,.8)'),
    },
    altarImg: sprite(-70, -108, 140, 114, paintAltar),
    altarMarks: ALTAR_MARKS.map((d) => new Path2D(d)),
    flame: {
      green: makeFlame('40,220,120', '120,255,170', '235,255,220'),
      gold: makeFlame('255,150,40', '255,214,96', '255,252,226'),
      red: makeFlame('255,30,50', '255,96,100', '255,226,220'),
    },
    handImg: {
      palm: sprite(...box, paintPalm),
      winding: sprite(...box, paintWinding),
      bone: sprite(-10, -16, 120, 32, paintBone),
      nail: sprite(-8, -15, 70, 30, (x) => paintNail(x, '#7d8038', '#c6c680', '#2c2c14')),
      hot: sprite(-8, -15, 70, 30, (x) => paintNail(x, '#dcff4a', '#fbffc8', '#7c9a1c')),
    },
    vein: makeVein(),
    crackImg: sprite(-32, -4, 64, 20, paintCrack),
    shardImg: sprite(-22, -22, 44, 44, paintShard),
    soulSkull: sprite(-14, -14, 28, 28, (x) => paintSkull(x, '#ffffff', '#dcf5d2', '#5f9a72', '#0a1f14')),
  };
}

/** 흔들리는 불꽃. 스냅샷 프레임으로만 움직인다. */
function drawFlame(r, name, x, y, w, h, seed, alpha = 1) {
  const { ctx, f } = r;
  const s = r.flame[name];
  for (const [k, scale] of [[0, 1], [1, 0.78]]) {
    ctx.globalAlpha = alpha * (k ? 0.5 : 1);
    const sway = Math.sin(f * 0.13 + seed * 2.1 + k * 2) * 0.16;
    const tall = 1 + 0.16 * Math.sin(f * 0.23 + seed + k * 1.7);
    ctx.save();
    ctx.translate(x, y);
    ctx.transform(((k ? -1 : 1) * w * scale) / 50, 0, (-sway * h) / 100, (h * scale * tall) / 100, 0, 0);
    stamp(ctx, s);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/** 천장의 손. 실을 내릴 때만 내려왔다가 물러난다. */
export function drawHands(r, gim) {
  const def = r.boss.gimmick?.threads;
  if (!def?.hands) return;
  const { f } = r;
  const all = (gim.threads ?? []).filter((t) => t && t.delay <= def.telegraph);
  def.hands.forEach((x, i) => {
    const gap = (t) => Math.abs((t.x_top + t.x_bottom) / 2 - x);
    const mine = all.filter((t) => gap(t) < 170 && def.hands.every((o) => Math.abs((t.x_top + t.x_bottom) / 2 - o) >= gap(t)));
    if (mine.length) {
      const delay = Math.min(...mine.map((t) => t.delay));
      const age = def.telegraph - delay;
      r.hands[i] = {
        last: f,
        show: delay > 0 ? easeOut(clamp(age / HAND_IN)) : 1,
        power: delay > 0 ? clamp(age / def.telegraph) : 1,
        tips: fingerTips(r, x, mine),
      };
    }
    const hand = r.hands[i];
    if (!hand) return;
    const out = (f - hand.last) / HAND_OUT;
    if (out >= 1 || x < r.left - 160 || x > r.right + 160) return;
    const show = hand.show * (1 - out * out);
    handFigure(r, x, hand.tips, show, hand.power * (1 - out));
  });
}

/** 손가락 다섯 개의 끝. 실이 나오는 손가락은 그 실 위에 끝을 맞춘다. */
export function fingerTips(r, x, threads) {
  const tips = [-2, -1, 0, 1, 2].map((s) => ({ x: s * 44, y: FINGER_DROP - Math.abs(s) * 13, thread: false }));
  let from = 0;
  const sorted = threads
    .map((t) => mix(t.x_top, t.x_bottom, FINGER_DROP / t.top) - x)
    .sort((a, b) => a - b);
  sorted.forEach((tx, n) => {
    const last = tips.length - (sorted.length - n);
    let best = Math.min(from, last);
    for (let k = best; k <= last; k++) if (Math.abs(tips[k].x - tx) < Math.abs(tips[best].x - tx)) best = k;
    tips[best] = { x: tx, y: FINGER_DROP, thread: true };
    from = best + 1;
  });
  return tips;
}

export function handFigure(r, x, tips, show, power) {
  const { ctx, f } = r;
  const { palm, winding, bone, nail, hot } = r.handImg;
  const top = sy(r.boss.gimmick.threads.top ?? 600);
  r.drawGlow('green', x, top + 20, 150, 0.35 * show + 0.2 * power);
  ctx.save();
  ctx.translate(x, top - (1 - show) * HAND_HIDE);
  stamp(ctx, palm);
  // 손가락: 마디에서 한 번 꺾이고 끝은 긴 손톱
  tips.forEach((tip, k) => {
    const s = k - 2;
    const bx = s * 25;
    const jx = mix(bx, tip.x, 0.62) + s * 9;
    const jy = -4 + Math.abs(s) * -3 + Math.sin(f * 0.05 + k) * 1.5;
    const ny = tip.y - 34;
    const nx = mix(jx, tip.x, 0.7);
    const thick = s === 0 ? 1.02 : 0.98 - Math.abs(s) * 0.05;
    const heat = tip.thread && power > 0.02 ? clamp(0.35 + power) : 0;
    if (heat < 1) stampAlong(ctx, nail, 60, nx, ny, tip.x, tip.y, 0.9);
    if (heat > 0) {
      ctx.globalAlpha = heat;
      stampAlong(ctx, hot, 60, nx, ny, tip.x, tip.y, 0.9);
      ctx.globalAlpha = 1;
    }
    stampAlong(ctx, bone, 100, jx, jy, nx, ny, thick * 0.86);
    stampAlong(ctx, bone, 100, bx, -46, jx, jy, thick);
    if (tip.thread) {
      // 손가락을 감고 내려가 손톱 끝으로 나가는 실
      for (const [color, drop, w] of [['rgba(10,2,4,.6)', 1.6, 2.2], ['#d81f22', 0, 1.9], ['#ff8a72', -0.5, 0.6]]) {
        ctx.fillStyle = color;
        for (const q of [0.28, 0.4, 0.56]) {
          const [cx, cy] = [mix(jx, nx, q), mix(jy, ny, q) + drop];
          swoosh(ctx, cx - 8, cy - 3 + q * 4, cx, cy + 4, cx + 8, cy, w);
        }
      }
      ctx.strokeStyle = '#d81f22';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(nx + 7, ny - 6);
      ctx.quadraticCurveTo(nx + 5, ny + 12, tip.x, tip.y);
      ctx.stroke();
    }
  });
  stamp(ctx, winding);
  ctx.restore();
  for (const tip of tips) {
    if (tip.thread) r.drawGlow('green', x + tip.x, top + tip.y - (1 - show) * HAND_HIDE, 22, 0.7 * power);
  }
}

export function drawAltar(r, a) {
  const def = r.boss.gimmick?.altar ?? {};
  const { ctx, f } = r;
  const progress = clamp(a.taps / (def.taps || 1));
  const size = def.radius ?? 80;
  const y = FLOOR;
  r.drawGlow('gold', a.x, y - 60, 120, 0.3 + 0.08 * Math.sin(f * 0.1) + progress * 0.15);
  // 바닥의 룬 원. 바깥 선이 누를 수 있는 범위
  const cy = y + 6;
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#ffd75e';
  ctx.beginPath();
  ctx.ellipse(a.x, cy, size, 10, 0, 0, TAU);
  ctx.fill();
  r.ellipse(a.x, cy, size, 10, '#ffe08a', 2.5, 0.95);
  r.ellipse(a.x, cy, size - 13, 7, '#ffe08a', 1.2, 0.7);
  const runes = 20;
  for (const lit of [false, true]) {
    ctx.strokeStyle = lit ? '#eafff0' : '#c99a45';
    ctx.lineWidth = lit ? 2.6 : 1.6;
    ctx.beginPath();
    for (let i = 0; i < runes; i++) {
      if (i < Math.round(progress * runes) !== lit) continue;
      const q = -Math.PI / 2 + ((i + 0.5) / runes) * TAU;
      const [c, s] = [Math.cos(q), Math.sin(q)];
      const bend = i % 2 ? 3 : -3;
      ctx.moveTo(a.x + c * (size - 11), cy + s * 7.4);
      ctx.lineTo(a.x + c * (size - 7) + bend, cy + s * 8.4);
      ctx.lineTo(a.x + c * (size - 3), cy + s * 9.4);
    }
    ctx.stroke();
  }
  stamp(ctx, r.altarImg, a.x, y);
  // 누른 만큼 문양이 차례로 빛난다
  const marks = r.altarMarks;
  const lit = progress * marks.length;
  const beat = 0.8 + 0.2 * Math.sin(f * 0.12);
  ctx.save();
  ctx.translate(a.x, y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  for (const [color, width, alpha] of [['#2fe08a', 4.5, 0.35], ['#fff0b0', 1.5, 1]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    marks.forEach((m, i) => {
      const on = clamp(lit - i);
      if (on <= 0) return;
      ctx.globalAlpha = alpha * beat * on;
      ctx.stroke(m);
    });
  }
  // 초마다 녹색 혼불, 해골 위에는 금색 큰 불
  ALTAR_CANDLES.forEach(([x, h], i) => {
    drawFlame(r, 'green', x, -73 - h, 8, 15 + progress * 7, i, 0.95);
  });
  drawFlame(r, 'gold', 0, -90, 16, 22 + progress * 8, 7, 0.95);
  ctx.globalAlpha = 0.5 + progress * 0.5;
  ctx.fillStyle = '#7dffb0';
  ctx.beginPath();
  ctx.arc(-4.5, -80.6, 1.7, 0, TAU);
  ctx.arc(4.5, -80.6, 1.7, 0, TAU);
  ctx.fill();
  ctx.restore();
  altarBar(r, a.x, y - 139, 96, 9, progress, '#ffd75e', '#fff3c0');
  altarBar(r, a.x, y - 125, 96, 3, a.life / (def.lifetime || a.life || 1), '#7dffb0', '#d8ffe6');
}

/** 돌 틀에 끼운 막대. 양 끝에 마름모 장식이 있다. */
function altarBar(r, x, y, w, h, ratio, color, shine) {
  const { ctx } = r;
  const l = x - w / 2;
  ctx.fillStyle = 'rgba(4,8,12,.85)';
  ctx.fillRect(l - 3, y - 3, w + 6, h + 6);
  ctx.strokeStyle = '#b89a58';
  ctx.lineWidth = 1;
  ctx.strokeRect(l - 2.5, y - 2.5, w + 5, h + 5);
  const n = w * clamp(ratio);
  ctx.fillStyle = color;
  ctx.fillRect(l, y, n, h);
  ctx.fillStyle = shine;
  ctx.fillRect(l, y, n, Math.max(1, h * 0.28));
  ctx.fillStyle = '#e8cf8a';
  const d = h / 2 + 2;
  for (const cx of [l - 4, l + w + 4]) {
    ctx.beginPath();
    ctx.moveTo(cx, y + h / 2 - d);
    ctx.lineTo(cx + d * 0.7, y + h / 2);
    ctx.lineTo(cx, y + h / 2 + d);
    ctx.lineTo(cx - d * 0.7, y + h / 2);
    ctx.fill();
  }
}

/** 상자의 네 귀퉁이에 꺾쇠를 더해 점선이어도 끝이 분명하게 한다. */
function corners(ctx, x0, x1, yl, yr, len) {
  const w = Math.min(len, (x1 - x0) / 3);
  const slope = (yr - yl) / (x1 - x0 || 1);
  ctx.beginPath();
  ctx.moveTo(x0, Math.min(yl + len, FLOOR));
  ctx.lineTo(x0, yl);
  ctx.lineTo(x0 + w, yl + slope * w);
  ctx.moveTo(x1 - w, yr - slope * w);
  ctx.lineTo(x1, yr);
  ctx.lineTo(x1, Math.min(yr + len, FLOOR));
  ctx.stroke();
}

export function drawMist(r, m) {
  const def = r.boss.mist;
  const { ctx, f } = r;
  const hw = def.half_width;
  const warn = m.delay > 0;
  const p = warn ? 1 - m.delay / Math.max(1, def.telegraph) : 1;
  const fade = warn ? 0.4 + p * 0.2 : clamp(m.left / 40, 0.25, 1);
  ctx.save();
  ctx.beginPath();
  const y0 = Math.max(0, m.y - def.half_height);
  const high = m.y + def.half_height - y0;
  const yt = sy(y0 + high);
  ctx.rect(m.x - hw, yt, hw * 2, high);
  ctx.clip();
  ctx.globalAlpha = fade * 0.5;
  for (let i = 11; i >= 0; i--) {
    // 4칸 x 3줄에 고르게 놓고 조금씩 흔든다. 위쪽 줄부터 그려 아래쪽이 앞에 온다.
    const size = (64 + hash(i) * 26) * (warn ? 0.7 + p * 0.3 : 1);
    const x = m.x + (((i % 4) + 0.5) / 2 - 1) * (hw - 6) + Math.sin(f * 0.02 + i * 1.9) * 14;
    const y = sy(y0 + 22 + Math.floor(i / 4) * (high / 3) * p + hash(i + 11) * 26) + Math.cos(f * 0.017 + i) * 9;
    ctx.drawImage(r.mistImg[i % 3], x - size, y - size, size * 2, size * 2);
  }
  if (!warn) {
    // 올라오다 터지는 거품
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 7; i++) {
      const life = 90 + hash(i + 2) * 60;
      const t = f / life + hash(i + 21);
      const u = t - Math.floor(t);
      const n = Math.floor(t) * 7 + i;
      const size = (2.5 + hash(n + 5) * 4.5) * (0.5 + u * 0.5) * (u > 0.93 ? 1.5 : 1);
      const x = m.x + (hash(n) * 2 - 1) * (hw - 14) + Math.sin(f * 0.05 + i) * 4;
      const y = sy(y0 + high * (0.05 + u * (0.45 + hash(n + 9) * 0.4)));
      ctx.globalAlpha = fade * (u > 0.93 ? 0.35 : 0.75) * clamp(u * 6);
      ctx.strokeStyle = '#e6f58a';
      ctx.beginPath();
      ctx.arc(x, y, size, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = '#f6ffc0';
      ctx.fillRect(x - size * 0.5, y - size * 0.55, 1.6, 1.6);
    }
  }
  ctx.restore();
  // 실제 범위의 테두리: 예고는 점선, 발동 중은 실선
  ctx.strokeStyle = ctx.fillStyle = warn ? WARN : '#dcef5a';
  ctx.lineWidth = warn ? 3 : 2;
  ctx.globalAlpha = warn ? 0.9 : 0.8;
  if (warn) ctx.setLineDash([12, 9]);
  ctx.strokeRect(m.x - hw, yt, hw * 2, high);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 3.5;
  corners(ctx, m.x - hw, m.x + hw, yt, yt, 16);
  ctx.fillRect(m.x - hw * p, FLOOR, hw * 2 * p, 5);
}

/** 공격 범위마다 색과 예고 길이를 정해 넘긴다. 앞쪽 칸은 보스, 뒤쪽은 소환수. */
export function eachZone(r, snap, visit) {
  const zones = snap.zones ?? [];
  const minions = snap.minions ?? [];
  const own = zones.length - minions.length;
  zones.forEach((z, i) => {
    if (!z) return;
    const m = i >= own ? minions[i - own] : null;
    const pats = m ? r.boss.minions[m.kind]?.patterns : r.boss.patterns;
    const pat = pats?.[(m ?? snap.boss).actor.pattern];
    const id = pat?.id ?? '';
    const wave = /green/.test(id) ? 'green' : /purple/.test(id) ? 'purple' : null;
    const { phase, left, facing } = (m ?? snap.boss).actor;
    // 판정이 시작된 뒤 지난 프레임
    const age = phase === 'active' ? Math.max(0, (pat?.active ?? 0) - left) : 0;
    visit(z, { key: `${i}`, age, dir: facing < 0 ? -1 : 1, wave, bind: id === 'bind_volley', telegraph: pat?.telegraph || 1, touch: !!m && m.downed > 0 });
  });
}

export function zonePath(r, z, scale = 1) {
  const { ctx } = r;
  ctx.beginPath();
  ctx.moveTo(z.x_min, FLOOR);
  ctx.lineTo(z.x_min, sy(z.height_left * scale));
  ctx.lineTo(z.x_max, sy(z.height_right * scale));
  ctx.lineTo(z.x_max, FLOOR);
  ctx.closePath();
}

/** 비스듬한 윗선을 따라가는 띠. 위에서 d0..d1만큼 아래. */
function topBand(r, z, scale, d0, d1) {
  const { ctx } = r;
  const at = (h, d) => sy(Math.max(0, h * scale - d));
  ctx.beginPath();
  ctx.moveTo(z.x_min, at(z.height_left, d0));
  ctx.lineTo(z.x_max, at(z.height_right, d0));
  ctx.lineTo(z.x_max, at(z.height_right, d1));
  ctx.lineTo(z.x_min, at(z.height_left, d1));
  ctx.fill();
}

export function drawZones(r, snap) {
  const { ctx, f } = r;
  for (const e of r.fading) drawHitZone(r, e.z, e.style, (1 - (f - e.born) / 12) * 0.35);
  eachZone(r, snap, (z, style) => {
    if (style.touch) return;
    if (z.frames_to_hit === 0) {
      drawHitZone(r, z, style, 1);
      return;
    }
    const p = clamp(1 - z.frames_to_hit / style.telegraph);
    const color = style.wave ? WAVES[style.wave].edge : WARN;
    if (style.wave) drawPillars(r, z, style.wave, 0.24 + p * 0.14);
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = color;
    zonePath(r, z);
    ctx.fill();
    ctx.globalAlpha = 0.45 + p * 0.3;
    ctx.fillStyle = r.hatch[style.wave ?? 'warn'];
    zonePath(r, z);
    ctx.fill();
    // 바닥부터 차오르며, 끝까지 차면 판정
    ctx.globalAlpha = 0.17 + p * 0.12;
    ctx.fillStyle = color;
    zonePath(r, z, p);
    ctx.fill();
    // 차오르는 면의 윗선에 걸린 빛
    ctx.globalAlpha = 0.075;
    for (const d of [30, 23, 16, 10, 5]) topBand(r, z, p, 0, d);
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(z.x_min, sy(z.height_left * p));
    ctx.lineTo(z.x_max, sy(z.height_right * p));
    ctx.stroke();
    ctx.strokeStyle = '#fff6dc';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.setLineDash([14, 9]);
    ctx.lineWidth = 2.5;
    zonePath(r, z);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 4.5;
    corners(ctx, z.x_min, z.x_max, sy(z.height_left), sy(z.height_right), 22);
    ctx.globalAlpha = 1;
  });
  // 쓰러진 잔영에 닿아도 아프다는 표시. 다른 예고에 묻히지 않게 마지막에 그린다.
  eachZone(r, snap, (z, style) => {
    if (!style.touch) return;
    ctx.fillStyle = TOUCH;
    ctx.globalAlpha = 0.13;
    zonePath(r, z);
    ctx.fill();
    ctx.globalAlpha = 0.1;
    zonePath(r, z, 0.45);
    ctx.fill();
    zonePath(r, z, 0.2);
    ctx.fill();
    ctx.strokeStyle = TOUCH;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.9;
    ctx.setLineDash([10, 5]);
    zonePath(r, z);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 4;
    corners(ctx, z.x_min, z.x_max, sy(z.height_left), sy(z.height_right), 12);
    ctx.globalAlpha = 1;
  });
}

export function drawHitZone(r, z, { wave, bind, age = 9, dir = 1 }, alpha) {
  const { ctx } = r;
  const hit = bind ? BIND : HIT;
  const color = wave ? WAVES[wave].edge : hit;
  ctx.globalAlpha = 0.34 * alpha;
  ctx.fillStyle = wave ? WAVES[wave].fill : hit;
  zonePath(r, z);
  ctx.fill();
  if (wave) {
    drawPillars(r, z, wave, alpha * 0.86);
    drawShards(r, z, wave, age, alpha);
  } else {
    drawCuts(r, z, bind, age, dir, alpha);
  }
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  zonePath(r, z);
  ctx.stroke();
  ctx.globalAlpha = alpha * 0.8;
  ctx.strokeStyle = wave ? WAVES[wave].bone : bind ? '#d6e8ff' : '#ffd2c2';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** 범위를 가로지르는 베기 세 줄. 범위 밖으로 나가지 않는다. */
function drawCuts(r, z, bind, age, dir, alpha) {
  const { ctx } = r;
  const w = z.x_max - z.x_min;
  const h = Math.max(z.height_left, z.height_right);
  const [glow, body, core] = bind ? ['#2f6cff', '#7fb8ff', '#f0f8ff'] : ['#d8121c', '#ff8168', '#fff1e2'];
  const thick = Math.min(15, h * 0.1);
  ctx.save();
  zonePath(r, z);
  ctx.clip();
  // [시작 높이, 끝 높이, 휘는 높이, 굵기]
  for (const [k, [a, b, c, t]] of [[0.1, 0.3, 0.06, 0.75], [0.34, 0.66, 0.36, 1], [0.66, 0.92, 0.74, 0.7]].entries()) {
    const grow = clamp((age + 3 - k) / 3); // 때린 쪽에서부터 순식간에 그어진다
    const x0 = dir < 0 ? z.x_max - w * 0.015 : z.x_min + w * 0.015;
    const x1 = x0 + dir * w * 0.97 * grow;
    const cx = mix(x0, x1, 0.56);
    const [ya, yb, yc] = [sy(h * a), sy(mix(h * a, h * b, grow)), sy(mix(h * a, h * c, grow))];
    const cut = (shift, width, color, q) => {
      ctx.globalAlpha = alpha * q;
      ctx.fillStyle = color;
      swoosh(ctx, x0, ya, cx, yc + shift, x1, yb, width);
    };
    cut(3, thick * t * 2, glow, 0.2);
    cut(0, thick * t * 1.3, body, 0.75);
    cut(-1.5, thick * t * 0.5, core, 0.95);
    // 베인 자리에서 갈라져 나온 가는 줄
    cut(thick * 3 * (k % 2 ? 1 : -1), 1.6, core, 0.5);
  }
  ctx.restore();
}

export function drawPillars(r, z, wave, alpha) {
  const { ctx } = r;
  const w = z.x_max - z.x_min;
  const n = Math.max(1, Math.round(w / 48));
  const step = w / n;
  ctx.globalAlpha = clamp(alpha);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const h = Math.min(500, mix(z.height_left, z.height_right, u));
    ctx.drawImage(r.bone[wave], 0, 0, 112, h * 2, z.x_min + i * step, sy(h), step, h);
  }
  ctx.globalAlpha = 1;
}

/** 뼈가 솟는 순간 바닥에서 튀는 돌과 뼛조각. 범위 안에서만 튄다. */
function drawShards(r, z, wave, age, alpha) {
  if (age > 22) return;
  const { ctx } = r;
  const n = Math.round((z.x_max - z.x_min) / 30);
  const { bone, deep } = WAVES[wave];
  ctx.globalAlpha = alpha * clamp((22 - age) / 8);
  for (const part of [0, 1]) {
    ctx.fillStyle = part ? bone : deep;
    ctx.beginPath();
    for (let i = part; i < n; i += 2) {
      const x = clamp(mix(z.x_min, z.x_max, (i + 0.5) / n) + (hash(i) - 0.5) * age * 3, z.x_min + 6, z.x_max - 6);
      const y = FLOOR - 4 - Math.max(0, age * (3 + hash(i + 7) * 4.5) - age * age * 0.24);
      const s = 3 + hash(i + 3) * 4;
      const q = hash(i + 5) * 6 + age * 0.3;
      for (const [k, d] of [[0, 1], [2, 0.7], [3.6, 0.9]]) {
        const [px, py] = [x + Math.cos(q + k) * s * d, y + Math.sin(q + k) * s * d];
        if (k) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.closePath();
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function drawThreads(r, gim) {
  const def = r.boss.gimmick?.threads ?? {};
  const { ctx, f } = r;
  ctx.lineCap = 'round';
  for (const t of gim.threads ?? []) {
    if (!t || t.delay > def.telegraph) continue;
    // 손톱 끝에서 시작해 바닥까지. 손이 내려오는 동안은 손을 따라간다.
    const show = t.delay > 0 ? easeOut(clamp((def.telegraph - t.delay) / HAND_IN)) : 1;
    const from = (FINGER_DROP - (1 - show) * HAND_HIDE) / t.top;
    const y0 = sy(t.top);
    const at = (q) => [mix(t.x_top, t.x_bottom, q), mix(y0, FLOOR, q)];
    const line = (color, width, alpha, to = 1) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(...at(from));
      ctx.lineTo(...at(to));
      ctx.stroke();
    };
    if (t.delay > 0) {
      const p = clamp(1 - t.delay / (def.telegraph || 60));
      // 초록 궤적이 먼저 바닥까지 닿고, 빛이 바닥에 도착하는 순간 붉은 실이 된다
      const reach = mix(from, 1, easeOut(clamp(p * 3)));
      const pulse = 0.85 + 0.15 * Math.sin(f * 0.3);
      line('#7dff2a', 8, 0.16 + p * 0.12, reach);
      line('#c8ff4a', 2.4, (0.65 + p * 0.35) * pulse, reach);
      // 궤적을 따라 흘러내리는 잔빛
      ctx.setLineDash([7, 41]);
      ctx.lineDashOffset = -f * 3;
      line('#fbffd8', 2, 0.9, reach);
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      // 때를 알리는 구슬과 꼬리
      const q = mix(from, 1, p);
      const [bx, by] = at(q);
      const [tx, ty] = at(Math.max(from, q - 0.13));
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = '#d6ff6a';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(bx - 4, by);
      ctx.arc(bx, by, 4, Math.PI, 0, true);
      ctx.fill();
      r.drawGlow('green', bx, by, 18, 0.95);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(bx, by, 2.6, 0, TAU);
      ctx.fill();
      if (reach >= 1) {
        const c = p > 0.75 ? '#ff6a4a' : '#c8ff4a';
        r.ellipse(t.x_bottom, FLOOR + 3, 18, 4, c, 2.5, 0.45 + p * 0.5);
        r.ellipse(t.x_bottom, FLOOR + 3, 8, 1.8, c, 1.4, 0.45 + p * 0.5);
      }
    } else {
      const half = def.half_thickness ?? 6;
      line('#ff2a1c', half * 4.8, 0.3);
      // 꼬인 핏줄 무늬를 판정 폭 그대로 채우고 아래로 흘린다
      const [ax, ay] = at(from);
      const len = Math.hypot(t.x_bottom - ax, FLOOR - ay);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(Math.atan2(FLOOR - ay, t.x_bottom - ax) - Math.PI / 2);
      ctx.globalAlpha = 1;
      const run = VEIN - ((f * 5) % VEIN);
      ctx.drawImage(r.vein, 0, run * SS, 12 * SS, VEIN_LEN * SS, -half, 0, half * 2, len);
      ctx.restore();
      drawImpact(r, t.x_bottom, t.x_top);
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = 'butt';
}

/** 실이 꽂힌 바닥: 균열과 튀는 불티 */
function drawImpact(r, x, seed) {
  const { ctx, f } = r;
  r.drawGlow('red', x, FLOOR, 44, 0.9);
  stamp(ctx, r.crackImg, x, FLOOR);
  for (let i = 0; i < 4; i++) {
    const n = Math.floor(seed) * 13 + i;
    const u = (f / 14 + hash(n)) % 1;
    const vx = (hash(n + 1) - 0.5) * 60;
    const px = x + vx * u;
    const py = FLOOR - (50 + hash(n + 2) * 50) * u * (1.25 - u);
    r.streak(px - vx * 0.1, py + 6 * (1 - u), px, py, 1.5, 1 - u, i % 2 ? '#ffe2b0' : '#ff7a4a');
  }
}

export function drawProjectile(r, p) {
  const { ctx, f } = r;
  ctx.save();
  ctx.translate(p.x, sy(p.y));
  if (Math.abs(p.vy) > 1) {
    // 영혼 조각: 꼬리가 달린 붉은 수정
    const a = Math.atan2(-p.vy, p.vx);
    r.drawGlow('red', 0, 0, 40, 0.8);
    ctx.save();
    ctx.rotate(a - Math.PI / 2); // 불꽃은 나아가는 쪽의 반대로 뻗는다
    ctx.globalCompositeOperation = 'lighter';
    drawFlame(r, 'red', 0, 6, 26, 62, p.x, 0.85);
    ctx.restore();
    ctx.rotate(f * 0.08);
    const size = (p.half_width * 1.15) / 20;
    ctx.scale(size, size);
    stamp(ctx, r.shardImg);
  } else {
    // 해골: 뒤로 흐르는 혼불
    const dir = p.vx < 0 ? -1 : 1;
    r.drawGlow('green', 0, 0, 46, 0.75);
    ctx.scale((dir * p.half_width) / 22, p.half_height / 14);
    ctx.save();
    ctx.rotate(-Math.PI / 2);
    ctx.globalCompositeOperation = 'lighter';
    drawFlame(r, 'green', 0, -2, 30, 66, 1, 0.75);
    ctx.restore();
    ctx.rotate(0.12 + Math.sin(f * 0.2) * 0.05);
    ctx.scale(1.85, 1.65);
    stamp(ctx, r.soulSkull);
  }
  ctx.restore();
}
