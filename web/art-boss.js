// 보스 도감 첫 화면의 큰 그림: 붉은 월식을 등지고 큰 낫을 어깨에 멘 진 힐라.
// 인물은 높이 약 900의 좌표로 그린다. x = 0이 몸의 가운데다. 크기마다 한 번만 그려 두고 매 프레임은 움직이는 것만 얹는다.
import { clamp, hash, makeCanvas, mix, ribbon, smooth, TAU } from './draw-kit.js';

const PAGE = '8,5,15'; // 페이지 배경 #08050f
const TOP = 48; // 그림 위쪽 여백
const MOON = { x: 24, y: 318, r: 300 };
const JOINT = [335, 118]; // 자루와 날의 이음새
const DOWN = [-0.5407, 0.8412]; // 자루가 내려오는 방향
const along = (s, off = 0) => [JOINT[0] + DOWN[0] * s - DOWN[1] * off, JOINT[1] + DOWN[1] * s + DOWN[0] * off];

const P = (d) => new Path2D(d);

function ramp(ctx, [x0, y0, x1, y1], ...stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((s, i) => (Array.isArray(s) ? g.addColorStop(s[0], s[1]) : g.addColorStop(i / (stops.length - 1), s)));
  return g;
}

/** 가장자리가 흐린 타원. rgb는 '255,0,0' 꼴 */
function soft(ctx, x, y, rx, ry, rgb, a, turn = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [o, k] of [[0, 1], [0.35, 0.72], [0.7, 0.2], [1, 0]]) g.addColorStop(o, `rgba(${rgb},${a * k})`);
  ctx.fillStyle = g;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/** 빛이 오는 쪽 가장자리에만 닿는 빛. (dx, dy)는 빛이 나아가는 방향과 두께다. */
function rim(ctx, shape, dx, dy, color, blur = 0) {
  const gap = new Path2D();
  gap.rect(-3000, -3000, 6000, 6000);
  gap.addPath(shape, new DOMMatrix([1, 0, 0, 1, dx, dy]));
  ctx.save();
  ctx.clip(shape);
  ctx.fillStyle = color;
  if (blur) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
  }
  ctx.fill(gap, 'evenodd');
  ctx.restore();
}

function inside(ctx, shape, paint) {
  ctx.save();
  ctx.clip(shape);
  paint();
  ctx.restore();
}

/** 옷 주름: 어두운 골과 그 옆의 밝은 결 */
function folds(ctx, list, dark, light) {
  for (const [curve, w] of list) {
    ctx.fillStyle = dark;
    ctx.beginPath();
    ribbon(ctx, curve, w * 0.2, w);
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ribbon(ctx, curve.map((v, i) => (i % 2 ? v - w * 0.12 : v - w * 0.62)), 0.5, w * 0.24);
    ctx.fill();
  }
}

// ---------- 먼 배경 ----------

function paintSky(ctx, w, h, view) {
  ctx.fillStyle = `rgb(${PAGE})`;
  ctx.fillRect(0, 0, w, h);
  view(ctx);
  const { x, y, r } = MOON;
  soft(ctx, x, y + 40, 1150, 760, '58,23,48', 0.95);
  soft(ctx, x, y, 660, 600, '150,26,52', 0.75);
  soft(ctx, x, y, 440, 430, '236,60,62', 0.7);

  const disc = new Path2D();
  disc.arc(x, y, r, 0, TAU);
  const g = ctx.createRadialGradient(x - 120, y - 150, 30, x - 20, y - 30, r * 1.25);
  for (const [o, c] of [[0, '#ffb48a'], [0.22, '#f4705a'], [0.5, '#c22f49'], [0.78, '#711636'], [1, '#2c0b20']]) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.fill(disc);
  inside(ctx, disc, () => {
    // 달의 바다와 얼룩
    for (let k = 0; k < 70; k++) {
      const a = hash(k) * TAU;
      const d = Math.sqrt(hash(k + 90)) * r;
      const size = 14 + hash(k + 31) ** 3 * 120;
      soft(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d, size * 1.4, size, k % 4 ? '92,10,36' : '255,168,128', k % 4 ? 0.3 : 0.16, hash(k + 7) * 3);
    }
    // 오른쪽 아래에서 먹어 드는 그림자
    soft(ctx, x + 210, y + 190, 430, 400, '18,5,20', 0.95);
    soft(ctx, x + 260, y + 60, 230, 330, '18,5,20', 0.6);
  });
  rim(ctx, disc, 2, 2.4, 'rgba(255,214,176,.8)', 30);
  soft(ctx, x - 190, y - 196, 150, 60, '255,214,170', 0.5, -0.8);
  rim(ctx, disc, -4, -2, 'rgba(226,60,72,.7)', 14);

  // 달을 가르는 얇은 구름
  for (let k = 0; k < 26; k++) {
    const cy = 90 + hash(k + 3) * 560;
    const cx = mix(-620, 760, hash(k + 50));
    const lit = Math.hypot(cx - x, cy - y) < 380 && k % 3 === 0;
    soft(ctx, cx, cy, 190 + hash(k) * 260, 9 + hash(k + 8) * 20, lit ? '238,96,84' : '20,8,24', lit ? 0.3 : 0.6, -0.1 + hash(k + 21) * 0.12);
  }
  // 무너진 기둥: 멀수록 옅다
  for (const [px, top, pw, a] of [[-430, 520, 46, 0.55], [-300, 610, 36, 0.5], [480, 470, 54, 0.65], [640, 560, 42, 0.5], [330, 590, 32, 0.45]]) {
    ctx.fillStyle = ramp(ctx, [0, top, 0, 900], `rgba(26,9,28,${a})`, `rgba(26,9,28,${a})`, 'rgba(26,9,28,0)');
    const c = pw / 2;
    ctx.fill(P(`M${px - c} 900 L${px - c * 0.86} ${top + 34} L${px - c * 1.2} ${top + 26} L${px - c * 1.15} ${top + 8} L${px - c * 0.4} ${top + 12} L${px - c * 0.1} ${top - 14} L${px + c * 0.5} ${top + 4} L${px + c * 1.2} ${top - 4} L${px + c * 1.15} ${top + 24} L${px + c * 0.86} ${top + 32} L${px + c} 900Z`));
  }
}

// ---------- 바람에 날리는 망토와 머리카락 ----------

const lerpCurve = (a, b, u) => a.map((v, i) => mix(v, b[i], u));

function paintWind(ctx) {
  // 망토: 어깨에서 갈라져 나가는 자락을 뒤에서부터 겹친다
  const upper = [96, 430, 300, 372, 470, 610, 800, 470];
  const lower = [40, 520, 170, 700, 230, 860, 420, 1010];
  const n = 13;
  const flap = (u, k) => {
    const c = lerpCurve(upper, lower, u);
    const reach = 0.82 + hash(k + 5) * 0.3;
    c[6] = mix(c[0], c[6], reach);
    c[7] = mix(c[1], c[7], reach) + (hash(k + 17) - 0.5) * 60;
    c[5] += Math.sin(k * 1.9) * 26;
    return c;
  };
  const cloth = new Path2D();
  for (let k = 0; k <= n; k++) ribbon(cloth, flap(k / n, k), 80, 104);
  ctx.save();
  ctx.shadowColor = 'rgba(210,40,60,.55)';
  ctx.shadowBlur = 26;
  ctx.fillStyle = '#160917';
  ctx.fill(cloth);
  ctx.restore();
  for (let k = n; k >= 0; k--) {
    const c = flap(k / n, k);
    const one = new Path2D();
    ribbon(one, c, 70, 100);
    const lining = k % 4 === 1;
    ctx.fillStyle = lining
      ? ramp(ctx, [c[0], c[1], c[6], c[7]], '#1c0713', '#5c1029', '#a3213c', '#4a0c22')
      : ramp(ctx, [c[0], c[1], c[6], c[7]], '#0d0612', '#24101f', '#3d1a33', '#1d0b1c');
    ctx.fill(one);
    inside(ctx, one, () => {
      for (let j = 0; j < 5; j++) {
        const off = (j - 2) * 15 + (hash(k * 7 + j) - 0.5) * 12;
        const f = c.map((v, i) => (i % 2 ? v + off * (i > 1 && i < 6 ? 1 : 0.5) : v));
        ctx.fillStyle = j % 2 ? (lining ? 'rgba(255,120,110,.16)' : 'rgba(198,96,140,.15)') : 'rgba(4,1,8,.5)';
        ctx.beginPath();
        ribbon(ctx, f, 2, j % 2 ? 5 : 13);
        ctx.fill();
      }
    });
    rim(ctx, one, 1.2, 3.2, lining ? 'rgba(255,132,112,.8)' : 'rgba(214,62,78,.72)', 5);
  }

  // 머리카락: 두건 오른쪽에서 쏟아져 크게 물결친다. 뒤의 어두운 다발부터 앞의 밝은 다발까지 겹친다
  const top = [50, 286, 210, 130, 400, 430, 770, 196];
  const low = [52, 400, 170, 520, 300, 660, 590, 640];
  for (const [count, seed, wide, tones] of [
    [9, 200, 78, ['#14030b', '#2e0614', '#4a0a1c', '#22040f']],
    [10, 300, 56, ['#1c040e', '#5a0c22', '#8f1730', '#4a0a1c']],
    [9, 400, 36, ['#2a0612', '#8f1730', '#cf2c46', '#7c1029']],
    [6, 500, 17, ['#3d0819', '#c22f49', '#ff6a62', '#a3182f']],
  ]) {
    for (let k = 0; k < count; k++) {
      const q = seed + k * 3;
      const u = clamp((((k * 5) % count) + 0.5) / count + (hash(q) - 0.5) * 0.12);
      const c = lerpCurve(top, low, u);
      const reach = 0.66 + hash(q + 1) * 0.42;
      c[2] += (hash(q + 2) - 0.5) * 50;
      c[3] += (hash(q + 5) - 0.5) * 70;
      c[4] = mix(c[0], c[4], 0.6 + reach * 0.4) + (hash(q + 7) - 0.5) * 60;
      c[5] += (hash(q + 8) - 0.5) * 120;
      c[6] = mix(c[0], c[6], reach);
      c[7] = mix(c[1], c[7], reach) + (hash(q + 11) - 0.5) * 110;
      lock(ctx, c, 13, wide * (0.75 + hash(q + 13) * 0.5), tones, q);
    }
  }
}

/** 머리카락 한 다발: 끝이 모이는 덩어리 안에 결을 채우고, 위쪽 가장자리에 달빛을 얹는다. */
function lock(ctx, c, w0, w, tones, seed) {
  const body = new Path2D();
  ribbon(body, c, w0, w);
  ctx.save();
  ctx.shadowColor = 'rgba(10,0,6,.8)';
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 5;
  const fill = ramp(ctx, [c[0], c[1], c[6], c[7]], tones[0], [0.3, tones[1]], [0.62, tones[2]], [1, tones[3]]);
  ctx.fillStyle = fill;
  ctx.fill(body);
  ctx.restore();
  const l = Math.hypot(c[6] - c[0], c[7] - c[1]) || 1;
  const [nx, ny] = [-(c[7] - c[1]) / l, (c[6] - c[0]) / l]; // 아래쪽
  const strands = Math.round(5 + w / 5);
  for (let k = 0; k < strands; k++) {
    const f = ((k + hash(seed + k)) / strands) * 1.7 - 0.85; // -1 위쪽, 1 아래쪽
    const d = [w0 * 0.5 * f, w * 0.5 * f, w * 0.5 * f, 0];
    const line = c.map((v, i) => v + (i % 2 ? ny : nx) * d[i >> 1]);
    const dark = f > 0.15 || hash(seed + k + 9) < 0.45;
    ctx.fillStyle = dark ? 'rgba(18,1,9,.38)' : `rgba(255,150,128,${0.12 + 0.2 * hash(seed + k + 4)})`;
    ctx.beginPath();
    ribbon(ctx, line, 0.3, dark ? w * 0.13 : w * 0.06 + 0.5);
    ctx.fill();
  }
  rim(ctx, body, nx * 1.6 + 0.4, ny * 1.8, 'rgba(255,150,124,.62)', 3);
}

// ---------- 낫 ----------

const BLADE = P('M352 74 C250 -28 -150 -66 -520 218 C-190 62 110 66 306 146 C330 140 352 110 352 74Z');

function paintScythe(ctx) {
  paintShaft(ctx, 0, 905);
  // 날
  // 등의 가시: 날의 등(첫 곡선)을 따라 뒤로 눕는다
  for (const [u, l] of [[0.2, 40], [0.33, 34], [0.46, 26]]) {
    const v = 1 - u;
    const at = (a, b, c, d) => v ** 3 * a + 3 * v * v * u * b + 3 * v * u * u * c + u ** 3 * d;
    const [x, y] = [at(352, 250, -150, -520), at(74, -28, -66, 218)];
    const spike = P(`M${x + 24} ${y + 7} C${x + 16} ${y - 6} ${x + 18} ${y - l * 0.6} ${x + 30} ${y - l} C${x + 4} ${y - l * 0.7} ${x - 14} ${y - 10} ${x - 26} ${y + 5}Z`);
    ctx.fillStyle = ramp(ctx, [x, y - l, x, y + 6], '#a8888c', '#3b2a3c');
    ctx.fill(spike);
    rim(ctx, spike, 1.4, 1.4, 'rgba(255,150,120,.9)', 3);
  }
  ctx.save();
  ctx.shadowColor = 'rgba(255,60,60,.7)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#12070f';
  ctx.fill(BLADE);
  ctx.restore();
  ctx.fillStyle = ramp(ctx, [-60, -20, -30, 110], '#1a0f1c', [0.3, '#3b2a3c'], [0.52, '#6d5a6c'], [0.56, '#241523'], [0.8, '#8d7c8c'], [1, '#f4eaea']);
  ctx.fill(BLADE);
  inside(ctx, BLADE, () => {
    // 달빛이 훑고 지나가는 자리
    soft(ctx, -210, 60, 190, 70, '255,210,190', 0.42, -0.35);
    soft(ctx, 150, 40, 150, 60, '255,120,110', 0.28, 0.2);
    soft(ctx, 300, 90, 130, 80, '10,3,10', 0.75);
    // 갈아 낸 날의 결
    for (let k = 0; k < 46; k++) {
      const u = 0.06 + (k / 46) * 0.88 + (hash(k) - 0.5) * 0.02;
      const v = 1 - u;
      const x = v ** 3 * -520 + 3 * v * v * u * -190 + 3 * v * u * u * 110 + u ** 3 * 306;
      const y = v ** 3 * 218 + 3 * v * v * u * 62 + 3 * v * u * u * 66 + u ** 3 * 146;
      ctx.strokeStyle = `rgba(255,236,228,${0.1 + hash(k + 9) * 0.22})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 9 - 6 * u, y - 12 - hash(k + 4) * 15);
      ctx.stroke();
    }
    // 홈과 핏빛 무늬
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = 'rgba(8,2,8,.8)';
    const groove = P('M322 96 C230 14 -120 -16 -420 150');
    ctx.stroke(groove);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,130,120,.75)';
    ctx.stroke(P('M322 99 C230 17 -120 -13 -420 153'));
  });
  ctx.save();
  ctx.lineCap = 'round';
  ctx.shadowColor = '#ff3040';
  ctx.shadowBlur = 9;
  ctx.strokeStyle = 'rgba(255,84,84,.95)';
  ctx.lineWidth = 2;
  for (const [x, y, a, s] of [[214, 46, 0.35, 11], [160, 30, 0.22, 12], [102, 21, 0.1, 12], [42, 19, 0, 12], [-18, 24, -0.1, 11], [-76, 34, -0.2, 10]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.scale(s / 12, s / 12);
    ctx.stroke(P('M-13 4 L-4 -5 L0 8 L4 -5 L13 4 M0 -9 L0 -4'));
    ctx.restore();
  }
  ctx.restore();
  rim(ctx, BLADE, -1, -3.2, 'rgba(255,250,244,.98)', 5); // 날 끝
  rim(ctx, BLADE, 1.4, 3, 'rgba(255,128,104,.9)', 6);
  // 이음새: 뼈로 된 받침에 붉은 눈
  const [jx, jy] = JOINT;
  const mount = P(`M${jx - 44} ${jy + 22} C${jx - 34} ${jy - 24} ${jx - 6} ${jy - 48} ${jx + 26} ${jy - 58} C${jx + 34} ${jy - 30} ${jx + 60} ${jy - 26} ${jx + 74} ${jy - 44} C${jx + 74} ${jy - 2} ${jx + 44} ${jy + 22} ${jx + 12} ${jy + 30} C${jx + 4} ${jy + 48} ${jx - 12} ${jy + 58} ${jx - 28} ${jy + 62} C${jx - 24} ${jy + 44} ${jx - 30} ${jy + 30} ${jx - 44} ${jy + 22}Z`);
  ctx.fillStyle = ramp(ctx, [jx - 30, jy - 50, jx + 40, jy + 50], '#f3e2bd', '#b7986c', '#5a3a34', '#22101a');
  ctx.fill(mount);
  inside(ctx, mount, () => {
    soft(ctx, jx + 40, jy + 30, 60, 40, '30,8,18', 0.85);
    soft(ctx, jx - 34, jy + 46, 26, 40, '30,8,18', 0.7);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(58,22,22,.8)';
    ctx.stroke(P(`M${jx - 30} ${jy + 20} C${jx - 26} ${jy - 14} ${jx} ${jy - 36} ${jx + 22} ${jy - 44} M${jx + 60} ${jy - 24} C${jx + 58} ${jy} ${jx + 32} ${jy + 14} ${jx + 4} ${jy + 22} C${jx - 4} ${jy + 36} ${jx - 12} ${jy + 46} ${jx - 22} ${jy + 52} M${jx + 26} ${jy - 26} L${jx + 40} ${jy - 14} M${jx + 32} ${jy - 32} L${jx + 48} ${jy - 18}`));
  });
  rim(ctx, mount, 1.5, 2, 'rgba(255,240,206,.9)', 3);
  ctx.fillStyle = '#1a0610';
  ctx.beginPath();
  ctx.ellipse(jx, jy, 21, 17, -0.7, 0, TAU);
  ctx.fill();
  const eye = ctx.createRadialGradient(jx - 3, jy - 4, 1, jx, jy, 16);
  for (const [o, c] of [[0, '#ffe9c8'], [0.25, '#ff6a50'], [0.7, '#c01630'], [1, '#4a0616']]) eye.addColorStop(o, c);
  ctx.fillStyle = eye;
  ctx.beginPath();
  ctx.ellipse(jx, jy, 15, 12, -0.7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#16030a';
  ctx.beginPath();
  ctx.ellipse(jx, jy, 2.6, 10, 0.5, 0, TAU);
  ctx.fill();
  soft(ctx, jx, jy, 34, 32, '255,60,60', 0.4);
}

/** 자루. 이음새에서 잰 거리 s0..s1만 그린다. */
function paintShaft(ctx, s0, s1) {
  const quad = (a, b, w0, w1) => {
    const p = new Path2D();
    p.moveTo(...along(a, -w0));
    p.lineTo(...along(b, -w1));
    p.lineTo(...along(b, w1));
    p.lineTo(...along(a, w0));
    p.closePath();
    return p;
  };
  const [ax, ay] = along(s0, 8);
  const [bx, by] = along(s0, -8);
  const wood = quad(s0, s1, 8, 7);
  ctx.fillStyle = ramp(ctx, [ax, ay, bx, by], '#d0626a', [0.14, '#6a2a34'], [0.45, '#36151f'], [0.8, '#16080f'], [1, '#5a1a2a']);
  ctx.fill(wood);
  // 가죽 감개와 금테
  for (let s = 470; s < 760; s += 11) {
    if (s < s0 || s > s1) continue;
    ctx.strokeStyle = 'rgba(10,2,8,.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(...along(s, -8));
    ctx.lineTo(...along(s + 8, 8));
    ctx.stroke();
  }
  for (const s of [70, 84, 240, 452, 462, 772, 782, 880]) {
    if (s < s0 || s > s1) continue;
    const ring = quad(s, s + 7, 10.5, 10.5);
    ctx.fillStyle = ramp(ctx, [...along(s, 10), ...along(s, -10)], '#fff0c4', '#d9a855', '#5d3a20', '#a87838');
    ctx.fill(ring);
  }
  if (s1 > 900) {
    const tip = new Path2D();
    tip.moveTo(...along(887, -12));
    tip.quadraticCurveTo(...along(925, -11), ...along(990, 0));
    tip.quadraticCurveTo(...along(925, 11), ...along(887, 12));
    tip.closePath();
    ctx.fillStyle = ramp(ctx, [...along(900, 12), ...along(900, -12)], '#f3dfd8', '#8d7c8c', '#2a1826');
    ctx.fill(tip);
  }
}

// ---------- 인물 ----------

const GOLD = ['#fff0c4', '#e8c27a', '#8c5c2e', '#e0b060'];

function goldLine(ctx, d, w) {
  ctx.lineCap = 'round';
  const p = P(d);
  ctx.strokeStyle = '#3a1c14';
  ctx.lineWidth = w + 1.8;
  ctx.stroke(p);
  ctx.strokeStyle = ramp(ctx, [-200, 380, 220, 900], '#ffe6ae', '#c08a44', '#f4d28a', '#8c5c2e', '#e8c27a', '#7a4c28');
  ctx.lineWidth = w;
  ctx.stroke(p);
}

function gem(ctx, x, y, w, h) {
  const cut = (k) => P(`M${x} ${y - h * k} L${x + w * k} ${y} L${x} ${y + h * k} L${x - w * k} ${y}Z`);
  ctx.fillStyle = ramp(ctx, [x - w, y - h, x + w, y + h], ...GOLD);
  ctx.fill(cut(1.42));
  ctx.fillStyle = '#23040f';
  ctx.fill(cut(1.12));
  ctx.fillStyle = ramp(ctx, [x - w, y - h, x + w, y + h], '#ff9a86', '#d4183a', '#5a0618');
  ctx.fill(cut(1));
  ctx.fillStyle = 'rgba(255,236,220,.9)';
  ctx.fill(P(`M${x} ${y - h * 0.8} L${x - w * 0.7} ${y - h * 0.05} L${x - w * 0.12} ${y - h * 0.2}Z`));
  soft(ctx, x, y, w * 3.4, h * 2.6, '255,50,70', 0.35);
}

function paintSkirt(ctx) {
  const skirt = P('M-60 612 C-88 690 -170 800 -262 1010 L250 1010 C196 860 100 720 64 612 C30 634 -26 636 -60 612Z');
  ctx.fillStyle = ramp(ctx, [-240, 0, 230, 0], '#4a1f48', '#2c1232', '#4c2250', '#25102c', '#3a183c', '#1a0a1e');
  ctx.fill(skirt);
  inside(ctx, skirt, () => {
    folds(ctx, [[[-46, 626, -78, 720, -130, 830, -210, 1010], 26], [[-34, 630, -52, 730, -96, 850, -150, 1010], 20], [[-22, 632, -30, 740, -62, 860, -96, 1010], 22], [[40, 628, 66, 720, 110, 850, 158, 1010], 24], [[52, 622, 90, 720, 150, 840, 214, 1010], 18]], 'rgba(8,2,14,.72)', 'rgba(206,120,186,.4)');
    // 앞트임 속의 붉은 안감
    const slit = P('M2 624 C-6 740 -36 880 -66 1010 L112 1010 C78 880 26 740 10 624Z');
    ctx.fillStyle = ramp(ctx, [0, 640, 20, 1000], '#3a0818', '#8f1a36', '#4a0c22');
    ctx.fill(slit);
    inside(ctx, slit, () => folds(ctx, [[[4, 640, 2, 760, -14, 880, -30, 1010], 17], [[6, 640, 12, 760, 24, 880, 36, 1010], 20], [[8, 640, 28, 760, 58, 880, 84, 1010], 14]], 'rgba(24,2,12,.8)', 'rgba(255,120,110,.45)'));
    soft(ctx, 0, 640, 130, 60, '6,2,10', 0.7);
  });
  goldLine(ctx, 'M2 628 C-6 740 -36 880 -66 1010', 3.4);
  goldLine(ctx, 'M10 628 C26 740 78 880 112 1010', 3.4);
  rim(ctx, skirt, 3.4, 1, 'rgba(255,110,104,.85)', 7);
  rim(ctx, skirt, -3, 0, 'rgba(196,44,70,.7)', 6);
}

function paintTorso(ctx) {
  // 목
  ctx.fillStyle = ramp(ctx, [-30, 360, 30, 430], '#8a5058', '#5a2a3a', '#2a101e');
  ctx.fill(P('M-26 350 L-28 420 L30 420 L26 350Z'));
  const body = P('M-116 440 C-84 414 -40 408 -26 396 L28 396 C44 408 88 414 118 440 C104 500 74 552 64 616 C34 638 -28 640 -60 616 C-70 552 -100 500 -116 440Z');
  ctx.fillStyle = ramp(ctx, [-110, 0, 112, 0], '#54285a', '#2e1434', '#5d2f60', '#351740', '#1c0b22');
  ctx.fill(body);
  inside(ctx, body, () => {
    // 가운데 판과 몸을 감는 결
    ctx.fillStyle = ramp(ctx, [0, 410, 0, 630], '#7c1a38', '#4a0f28', '#2a0818');
    ctx.fill(P('M-38 404 C-34 470 -22 560 -14 640 L20 640 C28 560 38 470 42 404Z'));
    folds(ctx, [[[-84, 430, -76, 500, -58, 560, -48, 630], 15], [[-62, 424, -54, 500, -42, 570, -34, 636], 10], [[70, 428, 64, 500, 50, 560, 42, 632], 14], [[92, 436, 86, 500, 68, 560, 56, 626], 12]], 'rgba(8,2,14,.6)', 'rgba(214,130,190,.38)');
    soft(ctx, 4, 400, 90, 60, '6,1,8', 0.85);
    soft(ctx, -70, 500, 34, 80, '200,90,130', 0.18);
    soft(ctx, 90, 540, 60, 120, '6,1,8', 0.7);
  });
  goldLine(ctx, 'M-38 412 C-34 480 -22 560 -14 630', 3);
  goldLine(ctx, 'M42 412 C38 480 28 560 20 630', 3);
  // 엇갈려 조인 끈
  for (let k = 0; k < 7; k++) {
    const y = 470 + k * 20;
    const w = 27 - k * 2.2;
    goldLine(ctx, `M${2 - w} ${y} L${3 + w} ${y + 15} M${3 + w} ${y} L${2 - w} ${y + 15}`, 1.5);
  }
  // 허리띠
  const belt = P('M-64 600 C-30 626 34 626 68 600 L70 626 C36 652 -32 652 -66 626Z');
  ctx.fillStyle = ramp(ctx, [-60, 600, 66, 640], '#7a4c28', '#e8c27a', '#5d3a20', '#c89850', '#3a2016');
  ctx.fill(belt);
  rim(ctx, belt, 0, 2.4, 'rgba(255,240,200,.9)');
  rim(ctx, belt, 0, -3, 'rgba(40,14,10,.7)');
  gem(ctx, 3, 632, 13, 19);
}

function paintMantle(ctx) {
  // 어깨를 덮는 망토 깃
  const mantle = P('M-70 356 C-96 398 -150 412 -170 462 C-150 456 -136 462 -128 482 C-112 462 -92 458 -84 484 C-66 452 -48 446 -34 470 C-22 446 -8 432 4 428 C16 432 28 446 38 470 C52 446 72 452 88 484 C98 458 118 462 132 480 C140 460 156 456 178 460 C156 410 102 398 76 356Z');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.8)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#1a0b18';
  ctx.fill(mantle);
  ctx.restore();
  ctx.fillStyle = ramp(ctx, [-160, 380, 160, 470], '#5a2440', '#2a1022', '#160814', '#241020', '#3a1426');
  ctx.fill(mantle);
  inside(ctx, mantle, () =>
    folds(ctx, [[[-66, 372, -90, 420, -116, 430, -140, 470], 13], [[-58, 376, -72, 410, -84, 440, -98, 476], 12], [[-44, 384, -48, 410, -52, 430, -60, 466], 11], [[52, 384, 56, 410, 62, 430, 70, 466], 12], [[62, 376, 78, 410, 96, 440, 110, 472], 12], [[70, 372, 96, 420, 124, 430, 150, 466], 12]], 'rgba(4,1,6,.75)', 'rgba(230,110,130,.42)'),
  );
  rim(ctx, mantle, 2.6, 3, 'rgba(255,130,112,.85)', 5);
  rim(ctx, mantle, -2.4, 2.4, 'rgba(210,52,76,.8)', 5);
  // 뼈로 된 어깨 장식
  for (const [x, y, s] of [[-128, 432, -1], [134, 432, 1]]) {
    for (const [a, l, w] of [[1.12, 58, 13], [0.72, 82, 16], [0.3, 72, 14]]) {
      const [dx, dy] = [Math.sin(a) * s, -Math.cos(a)];
      const [nx, ny] = [-dy, dx];
      const [bx, by] = [x + dx * 6 - s * 10 * (0.7 - a), y + 8];
      const horn = P(`M${bx - nx * w} ${by - ny * w} Q${bx + dx * l * 0.55 - nx * w * 0.5} ${by + dy * l * 0.5 - ny * w * 0.5} ${bx + dx * l * 0.9} ${by + dy * l * 1.12} Q${bx + dx * l * 0.62 + nx * w * 0.8} ${by + dy * l * 0.42 + ny * w * 0.8} ${bx + nx * w} ${by + ny * w}Z`);
      ctx.fillStyle = ramp(ctx, [bx - 12, by, bx + dx * l, by + dy * l], '#4a2c30', '#a88a68', '#f3e4c0');
      ctx.fill(horn);
      rim(ctx, horn, 1.6, 1.4, 'rgba(255,226,190,.9)', 2);
      rim(ctx, horn, -2.6, 0, 'rgba(64,18,34,.6)');
    }
    const cap = P(`M${x - 38 * s} ${y + 6} C${x - 26 * s} ${y - 20} ${x + 14 * s} ${y - 22} ${x + 36 * s} ${y + 26} C${x + 18 * s} ${y + 16} ${x - 16 * s} ${y + 14} ${x - 38 * s} ${y + 6}Z`);
    ctx.fillStyle = ramp(ctx, [x - 30, y - 18, x + 30, y + 24], ...(s < 0 ? ['#fff0c4', '#c89850', '#5d3420'] : ['#c89850', '#7a4c28', '#2c1614']));
    ctx.fill(cap);
    rim(ctx, cap, 1.4, 2, 'rgba(255,244,214,.9)', 2);
  }
}

const SLEEVES = {
  right: {
    outer: P('M92 440 C130 414 170 434 186 474 C206 514 246 560 246 600 C254 660 240 728 216 806 C196 746 146 688 108 584 L94 524 C128 540 160 548 182 552 C158 522 112 490 92 440Z'),
    lining: P('M94 524 C110 540 112 566 108 584 C146 688 196 746 216 806 C212 740 176 660 142 590 C130 566 116 540 94 524Z'),
    hem: 'M94 524 C110 540 112 566 108 584 C146 688 196 746 216 806',
    folds: [[[186, 552, 206, 610, 214, 680, 216, 780], 18], [[166, 552, 180, 610, 194, 670, 208, 750], 13], [[206, 556, 230, 600, 236, 660, 228, 740], 11], [[128, 446, 160, 480, 186, 520, 214, 570], 14]],
  },
  left: {
    outer: P('M-92 440 C-128 414 -160 438 -170 480 C-190 534 -222 580 -214 626 C-206 690 -222 780 -198 884 C-172 818 -112 784 -72 734 L-88 682 C-112 676 -136 654 -146 628 C-136 570 -110 500 -92 440Z'),
    lining: P('M-88 682 C-72 696 -68 716 -72 734 C-112 784 -172 818 -198 884 C-200 810 -152 750 -112 712 C-104 702 -98 690 -88 682Z'),
    hem: 'M-88 682 C-72 696 -68 716 -72 734 C-112 784 -172 818 -198 884',
    folds: [[[-150, 632, -176, 690, -192, 770, -198, 860], 18], [[-136, 652, -150, 700, -172, 750, -188, 820], 13], [[-184, 600, -200, 680, -206, 750, -204, 840], 12], [[-130, 450, -152, 510, -172, 570, -176, 630], 15]],
  },
};

function paintSleeve(ctx, { outer, lining, hem, folds: list }, lit) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.75)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#1a0a1e';
  ctx.fill(outer);
  ctx.restore();
  const xs = lit ? [-220, 460, -80, 720] : [90, 460, 250, 720];
  ctx.fillStyle = ramp(ctx, xs, ...(lit ? ['#8a4688', '#5a2a62', '#34163e', '#1e0c26'] : ['#4a2050', '#2c1234', '#3c1a40', '#200c26']));
  ctx.fill(outer);
  inside(ctx, outer, () => folds(ctx, list, 'rgba(8,2,14,.68)', 'rgba(232,150,206,.42)'));
  ctx.fillStyle = ramp(ctx, [0, 530, 0, 880], '#1c0410', '#6d1430', '#b02a44');
  ctx.fill(lining);
  goldLine(ctx, hem, 3);
  rim(ctx, outer, 3, 2.4, `rgba(255,122,120,${lit ? 0.9 : 0.35})`, 6);
  rim(ctx, outer, -3, 1.6, `rgba(220,54,80,${lit ? 0.25 : 0.9})`, 6);
}

/** 자루를 쥔 손. s는 자루에서의 자리, side는 손목이 오는 쪽(1이면 왼쪽)이다. */
function paintHand(ctx, s, side, wrist) {
  const [x, y] = along(s);
  const skin = (a) => ramp(ctx, [0, -26, 0, 26], ...a);
  // 손목
  ctx.fillStyle = ramp(ctx, [wrist[0], wrist[1], mix(wrist[0], x, 0.75), mix(wrist[1], y, 0.75)], 'rgba(44,6,20,0)', 'rgba(74,26,42,.9)', '#c08a8c'); // 소매 속에서 나온다
  ctx.beginPath();
  ribbon(ctx, [wrist[0], wrist[1], mix(wrist[0], x, 0.3), mix(wrist[1], y, 0.3), mix(wrist[0], x, 0.7), mix(wrist[1], y, 0.7), x, y], 13, 17);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y);
  ctx.transform(DOWN[0], DOWN[1], -DOWN[1], DOWN[0], 0, 0); // x는 자루 아래쪽, y는 화면 왼쪽
  ctx.scale(1, -side);
  ctx.transform(1, 0, 0.22, 1, 0, 0); // 손가락은 조금 비껴 감는다
  // 손등: 손목 쪽에서 자루로 온다
  const back = P('M-26 -8 C-28 -24 -16 -34 2 -34 C18 -34 28 -24 26 -8 C16 0 -14 0 -26 -8Z');
  ctx.fillStyle = skin(['#c08a8c', '#eec6ba', '#b07a80']);
  ctx.fill(back);
  rim(ctx, back, 1.6, 2, 'rgba(255,214,196,.8)', 2);
  // 손가락 넷과 뾰족한 손톱
  [[-19, 15, 11], [-7, 18, 12], [5.5, 17, 12], [17, 13, 10.5]].forEach(([fx, reach, fw], k) => {
    const c = fw / 2;
    const finger = P(`M${fx - c} -13 C${fx - c - 0.5} -20 ${fx + c + 0.5} -20 ${fx + c} -13 L${fx + c * 0.9} ${reach - 8} C${fx + c * 0.8} ${reach} ${fx - c * 0.8} ${reach} ${fx - c * 0.9} ${reach - 8}Z`);
    ctx.fillStyle = skin(['#f6d6ca', '#dca8a2', '#7c444e']);
    ctx.fill(finger);
    ctx.strokeStyle = 'rgba(70,20,36,.75)';
    ctx.lineWidth = 1.1;
    ctx.stroke(finger);
    ctx.strokeStyle = 'rgba(120,56,66,.6)';
    ctx.lineWidth = 0.8;
    ctx.stroke(P(`M${fx - c * 0.6} -2 Q${fx} -0.5 ${fx + c * 0.6} -2`));
    ctx.fillStyle = ramp(ctx, [0, reach - 9, 0, reach + 7], '#e2344c', '#5a0618');
    ctx.fill(P(`M${fx - c * 0.62} ${reach - 6} Q${fx} ${reach - 11} ${fx + c * 0.62} ${reach - 6} Q${fx + c * 0.5} ${reach + 3} ${fx + (k - 1.5) * 0.8} ${reach + 8} Q${fx - c * 0.5} ${reach + 3} ${fx - c * 0.62} ${reach - 6}Z`));
  });
  ctx.restore();
}

function paintHead(ctx) {
  // 두건 안쪽
  const hollow = P('M-2 214 C-52 220 -72 268 -68 318 C-66 350 -56 374 -40 398 L40 398 C60 372 68 340 66 306 C64 256 42 218 -2 214Z');
  ctx.fillStyle = ramp(ctx, [0, 220, 0, 400], '#070208', '#14060e', '#2c0a18');
  ctx.fill(hollow);

  // 고개를 숙인 얼굴. 이마와 눈가는 그늘에 잠기고 코 아래만 달빛을 받는다
  const face = P('M-46 212 C-54 226 -54 240 -54 256 C-60 296 -56 326 -44 346 C-36 358 -24 370 -12 376 C-7 378 -2 377 3 374 C18 364 34 350 41 334 C48 314 50 290 46 256 C46 240 44 226 40 212Z');
  ctx.fillStyle = ramp(ctx, [-52, 330, 50, 350], '#f7dcd0', '#ecc4ba', '#c48c8e', '#6e3a4a');
  ctx.fill(face);
  inside(ctx, face, () => {
    soft(ctx, 34, 350, 30, 44, '70,20,44', 0.7);
    soft(ctx, -40, 338, 20, 24, '255,150,140', 0.3); // 볼에 비친 달빛
    ctx.fillStyle = ramp(ctx, [0, 212, 0, 330], [0, '#0a0309'], [0.55, 'rgba(12,3,12,.97)'], [0.8, 'rgba(22,4,18,.62)'], [1, 'rgba(30,6,24,0)']);
    ctx.fillRect(-80, 200, 160, 140);
    // 눈구멍의 그늘
    soft(ctx, -31, 306, 25, 14, '58,6,30', 0.85, 0.12);
    soft(ctx, 17, 306, 25, 14, '58,6,30', 0.85, -0.12);
    // 코: 콧등의 빛과 옆 그늘
    ctx.fillStyle = 'rgba(96,30,50,.55)';
    ctx.fill(P('M-6 306 C-2 318 4 330 2 338 C-2 342 -8 342 -12 340 C-6 338 -5 330 -6 306Z'));
    soft(ctx, -11, 329, 4, 11, '255,240,230', 0.75);
    ctx.fillStyle = 'rgba(70,14,34,.8)';
    ctx.fill(P('M-16 339 C-14 336.8 -11 338 -9.6 340 C-12 341.4 -15 341 -16 339Z M-5 340 C-3 338 1 337.4 2.4 339.4 C0 341.4 -3 341.6 -5 340Z'));
  });
  // 입술
  ctx.fillStyle = ramp(ctx, [-26, 350, 10, 360], '#b81c3a', '#8f1230', '#4e081e');
  ctx.fill(P('M-26 352 C-20 348.6 -14 346.8 -9.6 349 C-5 346.8 2 348.6 9 351.4 C3 353.4 -4 354 -9.4 353.6 C-15 354.2 -21 353.6 -26 352Z'));
  ctx.fillStyle = ramp(ctx, [-20, 354, 6, 360], '#d8344e', '#8f1230');
  ctx.fill(P('M-21 353.6 C-15 355 -4 355 3 353.4 C0 359.6 -5 361.6 -9.6 361.6 C-14 361.6 -18.6 359 -21 353.6Z'));
  soft(ctx, -12, 357, 5, 1.8, '255,214,206', 0.8);
  ctx.strokeStyle = '#33040f';
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.stroke(P('M-28 351.4 C-20 353.4 -14 352.8 -9.6 353.6 C-4 352.8 3 353 11 350.6'));
  soft(ctx, -9, 366, 9, 3, '90,30,50', 0.4);

  // 눈: 그늘 속에서 붉게 빛난다
  for (const [d, lash, ix, iy] of [
    ['M-47 302 C-40 299 -28 300 -17 311 C-25 315.4 -40 314 -47 302Z', 'M-52 299 C-43 296 -29 297 -15 311.6', -31, 306.6],
    ['M34 302 C27 299 14 300 3 311 C11 315.4 27 314 34 302Z', 'M39 299 C30 296 15 297 1 311.6', 18, 306.6],
  ]) {
    const eye = P(d);
    ctx.save();
    ctx.shadowColor = '#ff2038';
    ctx.shadowBlur = 9;
    ctx.fillStyle = '#ff4a50';
    ctx.fill(eye);
    ctx.restore();
    inside(ctx, eye, () => {
      soft(ctx, ix, iy, 13, 9, '255,232,200', 1);
      ctx.fillStyle = '#7a0418';
      ctx.beginPath();
      ctx.ellipse(ix, iy, 1.7, 6.4, 0, 0, TAU);
      ctx.fill();
    });
    ctx.strokeStyle = '#120208';
    ctx.lineWidth = 3;
    ctx.stroke(P(lash));
  }

  // 얼굴 양옆으로 흘러내린 머리카락
  const locks = [
    [[-16, 226, -70, 262, -50, 330, -72, 420], 30, 0], [[26, 226, 66, 262, 46, 330, 58, 414], 28, 0],
    [[-14, 224, -58, 250, -62, 330, -58, 430], 18, 1], [[-10, 224, -46, 246, -52, 300, -46, 372], 11, 2],
    [[22, 224, 54, 252, 58, 320, 52, 424], 18, 1], [[16, 224, 44, 246, 46, 296, 42, 366], 11, 2],
    [[-2, 224, -30, 240, -46, 270, -50, 318], 9, 2], [[8, 224, 28, 240, 40, 268, 46, 308], 8, 2],
  ];
  const tones = [['#1c040e', '#4a0a1c', '#7c1029'], ['#3d0819', '#a3182f', '#d6304a'], ['#5a0c22', '#d6304a', '#ff7468']];
  for (const [c, w, tone] of locks) {
    ctx.fillStyle = ramp(ctx, [0, 224, 0, c[7]], ...tones[tone]);
    ctx.beginPath();
    ribbon(ctx, c, 5, w);
    ctx.fill();
  }

  // 두건
  const hood = P('M4 172 C-60 176 -104 232 -100 300 C-98 344 -92 376 -70 420 C-58 426 -44 416 -34 404 C-60 372 -70 346 -70 312 C-72 262 -46 222 -2 218 C42 220 66 258 67 304 C68 340 60 372 38 404 C50 418 66 426 82 418 C98 380 108 340 105 300 C102 232 66 174 4 172Z');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.9)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#1a0b18';
  ctx.fill(hood);
  ctx.restore();
  ctx.fillStyle = ramp(ctx, [-100, 200, 110, 330], '#6d2c4a', '#331428', '#1a0a18', '#120710', '#32111f');
  ctx.fill(hood);
  inside(ctx, hood, () => {
    folds(ctx, [[[-20, 182, -78, 214, -90, 290, -84, 390], 13], [[-40, 196, -76, 240, -80, 300, -76, 360], 9], [[40, 184, 84, 220, 92, 290, 88, 390], 13], [[30, 194, 74, 232, 80, 300, 76, 380], 9]], 'rgba(4,1,6,.7)', 'rgba(240,120,140,.4)');
  });
  goldLine(ctx, 'M-36 402 C-60 372 -70 346 -70 312 C-72 262 -46 222 -2 218 C42 220 66 258 67 304 C68 340 60 372 40 402', 3.2);
  rim(ctx, hood, 3, 3, 'rgba(255,140,116,.95)', 6);
  rim(ctx, hood, -2.6, 2.4, 'rgba(214,56,80,.85)', 5);

  // 뼈로 된 관
  for (const [x, y, tx, ty, w] of [[-66, 232, -104, 176, 11], [66, 232, 108, 178, 11], [-44, 214, -66, 146, 12], [46, 214, 72, 148, 12], [-22, 202, -30, 128, 12], [26, 202, 38, 130, 12], [2, 200, 4, 104, 14]]) {
    const bone = P(`M${x - w} ${y + 6} C${x - w * 0.9} ${mix(y, ty, 0.35)} ${mix(x, tx, 0.7) - w * 0.45} ${mix(y, ty, 0.62)} ${tx} ${ty} C${mix(x, tx, 0.8) + w * 0.5} ${mix(y, ty, 0.6)} ${x + w * 0.9} ${mix(y, ty, 0.3)} ${x + w} ${y + 6}Z`);
    ctx.save();
    ctx.shadowColor = 'rgba(20,2,8,.8)';
    ctx.shadowBlur = 7;
    ctx.fillStyle = ramp(ctx, [x - w, y, x + w, y], '#fff2d0', [0.35, '#d8bd90'], [0.62, '#8c6250'], [1, '#3a1a22']);
    ctx.fill(bone);
    ctx.restore();
    inside(ctx, bone, () => soft(ctx, x, y + 6, 26, 34, '40,10,18', 0.85));
    rim(ctx, bone, 1.4, 1, 'rgba(255,248,228,.95)', 2);
    rim(ctx, bone, -1.6, 0, 'rgba(232,70,84,.7)', 2);
  }
  const band = P('M-82 246 C-60 208 -34 194 2 192 C40 194 66 210 88 246 C84 252 80 256 74 260 C56 226 34 212 2 210 C-32 212 -52 226 -70 260 C-76 256 -80 252 -82 246Z');
  ctx.fillStyle = ramp(ctx, [-80, 200, 88, 250], '#ffe9b4', '#c89850', '#f0cd80', '#8c5c2e', '#c08a44', '#4a2a1a');
  ctx.fill(band);
  rim(ctx, band, 0.6, 2, 'rgba(255,248,220,.95)', 2);
  rim(ctx, band, 0, -2.4, 'rgba(70,26,16,.75)');
  gem(ctx, 2, 203, 8, 12);
  gem(ctx, -40, 215, 5, 7);
  gem(ctx, 45, 215, 5, 7);
}

/** 두건 밖으로 흘러 가슴 앞에 놓인 머리카락 */
function paintFrontHair(ctx) {
  const dark = ['#12030a', '#3d0819', '#5a0c22', '#2a0612'];
  const mid = ['#1c040e', '#7c1029', '#b51e37', '#4a0a1c'];
  const bright = ['#2a0612', '#b51e37', '#ff6a62', '#8f1730'];
  [
    [[-52, 414, -92, 470, -20, 520, -84, 640], 40, dark], [[46, 416, 70, 460, 34, 490, 88, 566], 24, dark],
    [[-58, 412, -104, 470, -40, 510, -108, 606], 28, mid], [[-40, 418, -70, 480, -20, 500, -52, 610], 24, mid],
    [[52, 414, 80, 450, 48, 480, 104, 530], 15, mid], [[-52, 414, -88, 480, -32, 520, -74, 668], 15, bright],
    [[-64, 410, -108, 460, -62, 490, -126, 560], 9, bright],
  ].forEach(([c, w, tones], k) => lock(ctx, c, 9, w, tones, 700 + k * 11));
}

/** 두건 아래로 목을 감싼 천 */
function paintCowl(ctx) {
  const cowl = P('M-88 398 C-62 414 -34 408 -30 402 C-14 418 20 420 34 404 C48 410 70 410 90 394 C98 424 60 452 6 460 C-48 454 -98 428 -88 398Z');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.85)';
  ctx.shadowBlur = 12;
  ctx.fillStyle = ramp(ctx, [-90, 396, 90, 450], '#6d2c4a', '#331428', '#1a0a18', '#2c1020');
  ctx.fill(cowl);
  ctx.restore();
  inside(ctx, cowl, () =>
    folds(ctx, [[[-90, 404, -50, 424, 10, 430, 60, 412], 8], [[-86, 416, -44, 440, 20, 444, 90, 404], 9], [[-60, 436, -20, 454, 30, 452, 88, 420], 7]], 'rgba(4,1,6,.7)', 'rgba(240,120,140,.4)'),
  );
  rim(ctx, cowl, 1.6, 2.4, 'rgba(255,140,116,.75)', 4);
}

/** 등 뒤로 떨어지는 망토의 안쪽 */
function paintBackCloak(ctx) {
  const back = P('M-96 424 C-150 560 -196 760 -182 1010 L300 1010 C262 800 190 600 104 424Z');
  ctx.fillStyle = ramp(ctx, [0, 430, 0, 900], '#12040e', '#3a0a1e', '#240716');
  ctx.fill(back);
  inside(ctx, back, () => folds(ctx, [[[-86, 440, -110, 600, -130, 760, -140, 1010], 26], [[-70, 440, -84, 600, -90, 760, -96, 1010], 22], [[80, 440, 120, 600, 170, 760, 200, 1010], 28]], 'rgba(4,1,6,.75)', 'rgba(224,70,86,.3)'));
}

/** 고개를 왼쪽으로 기울인다. 목(0, 400)이 축이다. */
const HEAD = [Math.cos(-0.1), Math.sin(-0.1), -Math.sin(-0.1), Math.cos(-0.1), 400 * Math.sin(-0.1) - 6, 400 - 400 * Math.cos(-0.1) + 6];
const onHead = (x, y) => [HEAD[0] * x + HEAD[2] * y + HEAD[4], HEAD[1] * x + HEAD[3] * y + HEAD[5]];

function paintFigure(ctx) {
  paintScythe(ctx);
  paintBackCloak(ctx);
  ctx.save();
  ctx.transform(1, 0, 0.16, 1, -0.16 * 620, 0); // 바람에 오른쪽으로 쏠린다
  paintSkirt(ctx);
  ctx.restore();
  paintTorso(ctx);
  paintSleeve(ctx, SLEEVES.right, false);
  paintSleeve(ctx, SLEEVES.left, true);
  paintMantle(ctx);
  ctx.save();
  ctx.transform(...HEAD);
  paintHead(ctx);
  ctx.restore();
  paintFrontHair(ctx);
  paintCowl(ctx);
  gem(ctx, 2, 446, 11, 16);
  paintHandsAndShaft(ctx);
}

function paintHandsAndShaft(ctx) {
  // 어깨를 넘어온 자루는 몸 앞을 지난다
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.85)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 5;
  ctx.shadowOffsetY = 7;
  paintShaft(ctx, 372, 905);
  ctx.restore();
  paintShaft(ctx, 372, 905);
  paintHand(ctx, 498, -1, [112, 552]);
  paintHand(ctx, 700, 1, [-86, 708]);
}

// ---------- 해골, 촛불 ----------

/** 영혼 해골. 빛무리까지 한 장에 그린다. */
function skullSprite(px, red) {
  const c = makeCanvas(px, px);
  const x = c.getContext('2d');
  x.scale(px / 280, px / 280);
  x.translate(140, 140);
  const [glow, tones, dark] = red
    ? ['255,46,60', ['#fff0e6', '#f0a89c', '#b83248', '#4a0a1e'], '#2c0410']
    : ['60,240,150', ['#f4fff0', '#a8f0c0', '#2f9c70', '#0c3a34'], '#04201c'];
  soft(x, 0, 0, 138, 138, glow, 0.55);
  // 위로 끌리는 넋의 불꽃
  x.save();
  x.shadowColor = `rgba(${glow},.9)`;
  x.shadowBlur = 14;
  x.fillStyle = ramp(x, [0, -20, 0, -136], `rgba(${glow},.6)`, `rgba(${glow},.28)`, `rgba(${glow},0)`);
  x.fill(P('M-58 -20 C-66 -62 -44 -78 -46 -112 C-28 -98 -26 -84 -20 -78 C-14 -100 4 -112 0 -138 C22 -116 20 -96 24 -80 C34 -88 36 -98 36 -108 C54 -84 64 -58 58 -20Z'));
  x.restore();
  const head = P('M0 -74 C40 -74 62 -46 60 -14 C59 4 50 12 46 24 C44 34 34 38 26 36 L23 50 L-23 50 L-26 36 C-34 38 -44 34 -46 24 C-50 12 -59 4 -60 -14 C-62 -46 -40 -74 0 -74Z');
  const jaw = P('M-36 34 C-34 66 -22 84 0 86 C22 84 34 66 36 34 L27 40 C24 56 16 62 0 63 C-16 62 -24 56 -27 40Z');
  for (const shape of [jaw, head]) {
    const g = x.createRadialGradient(-22, -44, 4, 0, -6, 92);
    tones.forEach((t, i) => g.addColorStop(i / 3, t));
    x.fillStyle = g;
    x.fill(shape);
    inside(x, shape, () => {
      soft(x, 52, 10, 34, 60, red ? '40,0,14' : '2,24,26', 0.7);
      soft(x, -50, 16, 16, 26, red ? '40,0,14' : '2,24,26', 0.5);
    });
    rim(x, shape, 3, 3.4, 'rgba(255,255,244,.8)', 4);
    rim(x, shape, -3, -2, `rgba(${glow},.95)`, 5);
  }
  x.fillStyle = dark;
  x.fill(P('M-46 -12 C-42 -30 -14 -26 -9 -9 C-9 8 -22 14 -34 9 C-43 5 -48 -3 -46 -12Z M46 -12 C42 -30 14 -26 9 -9 C9 8 22 14 34 9 C43 5 48 -3 46 -12Z M0 8 L9 27 L2 24 L0 28 L-2 24 L-9 27Z'));
  for (let k = -2; k <= 2; k++) {
    x.fillStyle = tones[0];
    x.fill(P(`M${k * 9 - 3.6} 37 L${k * 9 + 3.6} 37 L${k * 9 + 2.8} ${50 - Math.abs(k)} L${k * 9 - 2.8} ${50 - Math.abs(k)}Z`));
    x.fillStyle = tones[1];
    x.fill(P(`M${k * 8.4 - 3} ${66 - k * k * 1.6} L${k * 8.4 + 3} ${66 - k * k * 1.6} L${k * 8.4 + 2.6} ${55 - k * k * 0.8} L${k * 8.4 - 2.6} ${55 - k * k * 0.8}Z`));
  }
  x.strokeStyle = dark;
  x.lineWidth = 2.6;
  if (red) x.stroke(P('M10 -73 L4 -56 L14 -46 L6 -34 M14 -46 L27 -41 M-34 -58 L-28 -46 L-37 -37'));
  for (const s of [-1, 1]) {
    soft(x, s * 27, -7, 20, 18, glow, 0.9);
    soft(x, s * 27, -7, 7, 7, '255,250,226', 1);
  }
  return c;
}

// [x, y, 크기, 빨강, 흔들리는 박자]
const SKULLS = [[-292, 462, 104, 0, 0], [-392, 300, 66, 0, 1.7], [-236, 214, 54, 1, 3.1], [404, 214, 84, 1, 4.2], [492, 560, 100, 0, 5.3]];
const SKULLS_NARROW = [[-300, 452, 118, 0, 0], [-392, 300, 74, 1, 1.7], [398, 176, 82, 1, 4.2], [372, 470, 112, 0, 5.3], [-250, 610, 66, 0, 3]];
// 촛불 [x, 바닥 y, 높이, 굵기]
const CANDLES = [[-352, 818, 44, 15], [-316, 826, 74, 17], [-282, 832, 34, 16], [262, 826, 40, 16], [298, 822, 82, 18], [336, 828, 54, 16], [372, 834, 28, 17]];
// 실 [위쪽 x, 아래쪽 x, 끝 y, 진하기]. x는 인물 기준
const THREADS = [[-700, -684, 520, 0.28], [-470, -452, 640, 0.5], [-440, -446, 420, 0.4], [-168, -186, 560, 0.6], [214, 236, 700, 0.75], [246, 240, 520, 0.45], [520, 500, 640, 0.65], [640, 652, 480, 0.4]];

function paintCandles(ctx, lift) {
  // 제단의 돌: 윗면만 촛불을 받는다
  for (const [x0, x1, y] of [[-420, -226, 826], [214, 440, 826]]) {
    const slab = P(`M${x0} ${y - lift + 6} L${x0 + 18} ${y - lift - 6} L${x1 - 24} ${y - lift - 8} L${x1} ${y - lift + 8} L${x1 - 10} ${y - lift + 26} L${x1 + 8} ${y - lift + 34} L${x1 + 12} ${y - lift + 120} L${x0 - 14} ${y - lift + 120} L${x0 - 8} ${y - lift + 30} L${x0 + 8} ${y - lift + 24}Z`);
    ctx.fillStyle = ramp(ctx, [0, y - lift - 8, 0, y - lift + 110], '#8a5040', [0.16, '#3a1c28'], [0.4, '#1c0c1a'], [1, 'rgba(10,5,16,0)']);
    ctx.fill(slab);
    rim(ctx, slab, 0, 1.6, 'rgba(255,196,130,.4)', 4);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = ramp(ctx, [0, y - lift + 14, 0, y - lift + 74], 'rgba(0,0,0,0)', '#000');
    ctx.fillRect(x0 - 30, y - lift + 14, x1 - x0 + 60, 200);
    ctx.restore();
  }
  for (const [x, y0, tall, wide] of CANDLES) {
    const y = y0 - lift;
    const c = wide / 2;
    const wax = P(`M${x - c} ${y - tall + 3} Q${x} ${y - tall - 3} ${x + c} ${y - tall + 2} L${x + c} ${y} Q${x} ${y + 5} ${x - c} ${y}Z M${x - c - 2} ${y - tall + 4} Q${x - c + 5} ${y - tall + 2} ${x - c + 4} ${y - tall * 0.5} Q${x - c} ${y - tall * 0.36} ${x - c - 2} ${y - tall * 0.52}Z`);
    ctx.fillStyle = ramp(ctx, [0, y - tall, 0, y + 4], '#ffe6b0', [0.22, '#d98a5a'], [0.6, '#7a2a34'], [1, '#2c0c1c']);
    ctx.fill(wax);
    ctx.fillStyle = ramp(ctx, [x - c, 0, x + c, 0], 'rgba(255,230,180,.35)', 'rgba(255,230,180,0)', 'rgba(20,4,14,.6)');
    ctx.fill(wax);
    ctx.fillStyle = '#1a0608';
    ctx.fillRect(x - 0.9, y - tall - 6, 1.8, 7);
  }
}

// ---------- 준비와 매 프레임 ----------

const EYES = [onHead(-31, 307), onHead(18, 307)];
const scenes = new Map();
const WIND = [0, 130, 900, 900]; // 바람에 날리는 부분의 [왼쪽, 위, 폭, 높이]
const FIGURE = [-560, -80, 1000, 1100];

function build(w, h, ratio) {
  const wide = clamp((w / h - 1.05) / 0.35);
  const s = mix(Math.min(h / 960, w / 1010), h / 900, wide);
  const ox = w * mix(0.52, 0.68, wide);
  const lift = mix(150, 66, wide);
  const place = (k) => (ctx) => ctx.setTransform(k * s, 0, 0, k * s, k * ox, k * TOP * s);
  const layer = ([x, y, lw, lh], paint) => {
    const img = makeCanvas(lw * s * ratio, lh * s * ratio);
    const c = img.getContext('2d');
    c.scale(s * ratio, s * ratio);
    c.translate(-x, -y);
    paint(c);
    return img;
  };
  const sky = makeCanvas(w * ratio, h * ratio);
  const back = sky.getContext('2d');
  back.scale(ratio, ratio);
  paintSky(back, w, h, place(ratio));
  const figure = layer(FIGURE, (c) => {
    paintFigure(c);
    // 치맛자락은 안개 속으로 사라진다
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = ramp(c, [0, 760 - lift * 0.4, 0, 930 - lift * 0.4], 'rgba(0,0,0,0)', 'rgba(0,0,0,1)');
    c.fillRect(-600, 700 - lift * 0.4, 1200, 500);
  });
  const wind = layer(WIND, paintWind);
  const altar = layer([-440, 540, 910, 460], (c) => paintCandles(c, lift));

  // 가장자리와 글 자리를 페이지 색으로 가라앉힌다
  const veil = makeCanvas(w / 2, h / 2);
  const v = veil.getContext('2d');
  v.scale(veil.width / w, veil.height / h);
  const fade = (x0, y0, x1, y1, stops) => {
    const g = v.createLinearGradient(x0, y0, x1, y1);
    for (const [o, a] of stops) g.addColorStop(o, `rgba(${PAGE},${a})`);
    v.fillStyle = g;
    v.fillRect(0, 0, w, h);
  };
  const ease = [[0, 1], [0.12, 0.94], [0.35, 0.62], [0.65, 0.22], [1, 0]];
  fade(0, 0, 0, h * 0.13, ease);
  fade(w, 0, w - w * 0.12, 0, ease);
  fade(0, h, 0, h * mix(0.6, 0.8, wide), [[0, 1], [0.3, mix(0.93, 0.66, wide)], [0.65, mix(0.45, 0.24, wide)], [1, 0]]);
  fade(0, 0, w * mix(0.12, 0.5, wide), 0, [[0, 1], [0.4, mix(0.62, 0.93, wide)], [0.72, mix(0.22, 0.55, wide)], [1, 0]]);

  // 되풀이해 쓰는 빛
  const dot = (rgb) => {
    const c = makeCanvas(128, 128);
    soft(c.getContext('2d'), 64, 64, 64, 64, rgb, 1);
    return c;
  };
  return {
    s, ox, lift, wide, sky, figure, wind, altar, veil, ratio,
    skulls: wide > 0.5 ? SKULLS : SKULLS_NARROW,
    green: skullSprite(Math.ceil(230 * s * ratio), false),
    red: skullSprite(Math.ceil(230 * s * ratio), true),
    glow: { red: dot('255,64,64'), gold: dot('255,186,96'), mist: dot('74,30,62'), dusk: dot('16,8,24'), flame: dot('255,240,200') },
  };
}

function sceneFor(w, h, ratio) {
  const key = `${w}x${h}@${ratio}`;
  let scene = scenes.get(key);
  if (!scene) {
    if (scenes.size > 2) scenes.delete(scenes.keys().next().value); // 창 크기를 바꾸는 동안 쌓이지 않게
    scenes.set(key, (scene = build(w, h, ratio)));
  }
  return scene;
}

/** 진 힐라. t는 초이고 0이면 멈춘 그림이다. */
export function drawBossArt(ctx, w, h, t) {
  const m = ctx.getTransform();
  const scene = sceneFor(Math.round(w), Math.round(h), clamp(Math.hypot(m.a, m.b), 1, 3));
  const { s, ox, lift, glow, ratio } = scene;
  const spot = (img, x, y, rx, ry, a) => {
    ctx.globalAlpha = clamp(a);
    ctx.drawImage(img, x - rx, y - ry, rx * 2, ry * 2);
  };
  ctx.save();
  ctx.drawImage(scene.sky, 0, 0, w, h);
  ctx.translate(ox, TOP * s);
  ctx.scale(s, s);

  // 달빛의 숨쉬기
  ctx.globalCompositeOperation = 'lighter';
  spot(glow.red, MOON.x - 60, MOON.y - 60, 520, 500, 0.1 + 0.05 * Math.sin(t * 0.7));
  threads(ctx, t, 0, 5, scene);
  ctx.globalCompositeOperation = 'source-over';

  // 망토와 머리카락은 세로로 잘게 나눠 물결치게 한다
  const breath = Math.sin(t * 0.9) * 2;
  const [wx, wy, ww, wh] = WIND;
  const px = s * ratio;
  const cut = Math.max(6, Math.round(22 * px)); // 장치 픽셀
  const wave = (at) =>
    22 * smooth(clamp((at - 70) / 620)) * (Math.sin(at * 0.011 - t * 1.5) + 0.45 * Math.sin(at * 0.021 - t * 2.3 + 1)) + breath;
  ctx.globalAlpha = 1;
  for (let x = 0; x < scene.wind.width; x += cut) {
    const cw = Math.min(cut + 1, scene.wind.width - x); // 한 픽셀 겹쳐 이음새를 없앤다
    const at = x / px;
    if (ox + at * s > w) break;
    const [y0, y1] = [wave(at), wave(at + cut / px)];
    ctx.save();
    ctx.transform(1, ((y1 - y0) * px) / cut, 0, 1, wx + at, wy + y0); // 조각마다 기울여 물결이 계단지지 않게
    ctx.drawImage(scene.wind, x, 0, cw, scene.wind.height, 0, 0, cw / px, wh);
    ctx.restore();
  }

  spot(glow.dusk, 0, 880 - lift, 700, 170, 0.8);
  ctx.globalAlpha = 1;
  ctx.drawImage(scene.figure, FIGURE[0], FIGURE[1] + breath, FIGURE[2], FIGURE[3]);

  ctx.globalCompositeOperation = 'lighter';
  // 눈빛과 낫의 눈
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
  for (const [x, y] of EYES) spot(glow.red, x, y + breath, 26, 15, 0.22 + 0.25 * pulse);
  spot(glow.red, JOINT[0], JOINT[1] + breath, 46, 46, 0.12 + 0.25 * pulse);
  threads(ctx, t, 5, THREADS.length, scene);
  ctx.globalCompositeOperation = 'source-over';

  // 안개
  for (let k = 0; k < 9; k++) {
    const x = Math.sin(t * (0.1 + hash(k) * 0.08) + k * 2.1) * 90 + mix(-520, 620, k / 8);
    spot(k % 3 ? glow.mist : glow.dusk, x, 880 - lift * 1.1 - hash(k + 5) * 90, 290, 70 + hash(k + 9) * 40, k % 3 ? 0.6 : 0.75);
  }
  ctx.globalAlpha = 1;
  ctx.drawImage(scene.altar, -440, 540, 910, 460);
  ctx.globalCompositeOperation = 'lighter';
  CANDLES.forEach(([x, y, tall], k) => {
    const flick = 1 + 0.1 * Math.sin(t * 7.3 + k * 2) + 0.07 * Math.sin(t * 12.7 + k * 5);
    const fy = y - lift - tall - 5;
    spot(glow.gold, x, fy - 8, 74 * flick, 74 * flick, 0.42);
    const lean = Math.sin(t * 3.1 + k) * 2 + 3;
    const l = 25 * flick;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ff9a3c';
    ctx.beginPath();
    ctx.moveTo(x, fy + 2);
    ctx.bezierCurveTo(x - 8, fy - 3, x - 4, fy - l * 0.6, x + lean, fy - l);
    ctx.bezierCurveTo(x + 4, fy - l * 0.55, x + 8, fy - 3, x, fy + 2);
    ctx.fill();
    spot(glow.flame, x, fy - 6, 5, 9, 1);
  });
  ctx.globalCompositeOperation = 'source-over';

  for (const [x, y, size, red, beat] of scene.skulls) {
    const r = size * 0.9;
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(x + Math.sin(t * 0.5 + beat) * 5, y + Math.sin(t * 0.9 + beat * 1.3) * 9);
    ctx.rotate(Math.sin(beat * 2.4) * 0.2 + Math.sin(t * 0.6 + beat) * 0.05);
    ctx.drawImage(red ? scene.red : scene.green, -r, -r, r * 2, r * 2);
    ctx.restore();
  }

  // 앞을 지나는 불티
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 40; k++) {
    const near = hash(k + 70);
    const u = (hash(k) + t * (0.03 + 0.05 * near)) % 1;
    const x = mix(-480, 640, hash(k + 20)) + u * (60 + 120 * near) + Math.sin(u * 9 + k) * 14;
    const y = mix(900 - lift, 20, u);
    const size = 2.4 + near ** 3 * 8;
    spot(k % 4 ? glow.red : glow.gold, x, y, size * 1.9, size * 1.9, Math.sin(u * Math.PI) * (0.5 + 0.5 * Math.sin(t * 2 + k)) * 0.5 + Math.sin(u * Math.PI) * 0.45);
    spot(glow.flame, x, y, size * 0.6, size * 0.6, Math.sin(u * Math.PI) * 0.9);
  }
  ctx.restore();
  ctx.drawImage(scene.veil, 0, 0, w, h);
}

/** 위에서 내려온 붉은 실과 그 위를 미끄러지는 빛 */
function threads(ctx, t, from, to, { glow }) {
  for (let k = from; k < to; k++) {
    const [x0, x1, end, a] = THREADS[k];
    const sway = Math.sin(t * 0.6 + k * 1.9) * 4;
    const y0 = -TOP - 10;
    const g = ctx.createLinearGradient(0, y0, 0, end);
    g.addColorStop(0, `rgba(255,60,70,${a})`);
    g.addColorStop(0.7, `rgba(255,60,70,${a * 0.7})`);
    g.addColorStop(1, 'rgba(255,60,70,0)');
    ctx.globalAlpha = 1;
    ctx.strokeStyle = g;
    for (const [lw, al] of [[7, 0.16], [1.7, 1]]) {
      ctx.lineWidth = lw;
      ctx.globalAlpha = al;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo((x0 + x1) / 2 + sway, end * 0.5, x1 + sway * 0.6, end);
      ctx.stroke();
    }
    const u = (hash(k + 3) + t * 0.09) % 1;
    const x = mix(mix(x0, (x0 + x1) / 2 + sway, u), mix((x0 + x1) / 2 + sway, x1 + sway * 0.6, u), u);
    ctx.globalAlpha = a * Math.sin(u * Math.PI);
    ctx.drawImage(glow.red, x - 7, mix(y0, end, u * u) - 30, 14, 60);
  }
}
