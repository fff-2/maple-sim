// 영혼베기 때의 보스: 붉은 달을 등진 새까만 그림자가 몸을 눕혀 덮쳐 온다.
// 몸, 머리카락, 옷자락을 한 경로에 모아 붉은 선을 먼저 긋고 검게 채운다. 그러면 바깥 윤곽에만 빛이 남는다.
import { clamp, hash, makeCanvas, mix, rad, ribbon, smooth, still, TAU, track } from './kit.js';

const BLACK = '#060207';
/** 윤곽의 빛 [색, 굵기, 불투명도]. 넓고 흐린 것부터 */
const RIM = [['#8a0c20', 24, 0.3], ['#c01a2e', 11, 0.42], ['#b81c2c', 1.7, 0.9]];

/** 몸을 눕힌 각도(도). 손의 자리는 바꾸지 않고 가슴을 축으로 몸만 기운다 */
const DIVE = [[-46, 0], [-22, 30], [-10, 36], [-3, 52], [1, 66], [6, 62], [22, 49], [86, 42]];
/** 머리카락과 옷자락이 뒤로 쓸리는 정도. 몸보다 늦게 따라온다 */
const SWEEP = [[-46, 0], [-24, 0.45], [-9, 0.25], [1, 1.4], [6, 1.15], [26, 0.6], [86, 0.75]];
/** 베는 순간에만 몸이 조금 커진다 */
const PUNCH = [[-5, 1], [0, 1.07], [3, 1.06], [9, 1]];

// 가슴이 원점이고 오른쪽을 본다
const TORSO = 'M-9 33 C-12 20 -18 10 -17 0 L-37 -17 L-19 -13 L-27 -33 L-9 -17 L-5 -26 L7 -26 L11 -16 L24 -18 L19 -8 L27 -4 L17 3 C20 12 11 20 9 33Z';
/** 목이 원점인 옆얼굴 */
const HEAD = 'M-6 12 L-6 -4 C-18 -8 -24 -24 -21 -40 C-17 -56 0 -62 12 -56 C19 -52 22 -45 21.5 -38 C21.5 -34 22 -31 25 -27 L22.4 -24.6 L23.4 -21.6 L21.8 -19.4 L22.4 -16.6 C21 -9 16 -4 11.5 -4 C7 -4.6 6 -4 5 0 L6 12Z';
/** 관. 진 힐라의 뾰족한 관을 그림자로도 알아보게 뾰족하게 세운다 */
const CROWN = 'M-22 -44 L-31 -61 L-18 -54 L-19 -73 L-8 -58 L-2 -86 L5 -59 L15 -74 L16 -55 L28 -64 L23 -45 C12 -52 -10 -53 -22 -44Z';
/** 머리카락 [뿌리 x, 뿌리 y, 방향(도, 180이 뒤쪽), 길이, 굽이, 폭]. 굵은 가닥 사이로 가는 가닥이 섞인다 */
const HAIR = [
  [-8, -50, 240, 92, 24, 12], [-12, -48, 226, 140, -30, 16], [-16, -44, 211, 176, 34, 20], [-18, -36, 196, 204, -34, 21],
  [-18, -28, 181, 190, 34, 19], [-14, -18, 165, 142, -28, 14],
  [-14, -46, 237, 132, -30, 6], [-18, -40, 203, 232, 40, 7], [-18, -30, 188, 224, -40, 7], [-15, -22, 172, 184, 36, 6],
];

/** 앞머리 [시작, 두 조절점, 끝]. 목이 원점 */
const FRINGE = [
  [18, -48, 32, -40, 22, -24, 38, -12], [14, -26, 26, -14, 14, -2, 32, 14], [6, -20, 18, -4, 4, 10, 18, 30],
  [-2, -30, 6, -6, -8, 10, 2, 38], [-10, -34, -8, -8, -20, 8, -12, 34],
];

const turn = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const bez = ([x0, y0, ax, ay, bx, by, x1, y1], u) => {
  const v = 1 - u;
  const [p, q, s, w] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
  return [p * x0 + q * ax + s * bx + w * x1, p * y0 + q * ay + s * by + w * y1];
};

/** 가닥에 돋은 가시 */
function thorn(path, curve, u, size, side) {
  const [x, y] = bez(curve, u);
  const [xa, ya] = bez(curve, u + 0.08);
  const l = Math.hypot(xa - x, ya - y) || 1;
  const [dx, dy] = [(xa - x) / l, (ya - y) / l];
  path.moveTo(x - dx * size * 0.5, y - dy * size * 0.5);
  path.lineTo(x + (dx * 1.1 - dy * side) * size, y + (dy * 1.1 + dx * side) * size);
  path.lineTo(x + dx * size * 0.6, y + dy * size * 0.6);
}

/** t에서의 몸. 가슴을 원점으로 하는 좌표에 윤곽과 안쪽 선을 만든다. */
function shape(t) {
  const lean = rad(track(DIVE, t));
  const sweep = track(SWEEP, t);
  const wild = smooth(clamp((t + 46) / 22));
  const nod = lean * 0.42; // 얼굴은 앞을 본다
  const neck = turn(3, -24, lean);
  const all = new Path2D();
  const flip = new Path2D(); // 도는 방향이 반대인 조각. 한 경로에 넣으면 겹친 곳에 구멍이 난다
  const inner = new Path2D(); // 안쪽의 어두운 붉은 선
  const tips = [];
  const sway = (k, amp) => Math.sin(t * 0.11 + k * 1.7) * amp;

  // 머리카락: 떠오를 때는 등으로 늘어졌다가 사방으로 뻗친다
  HAIR.forEach(([hx, hy, deg, len, bend, w], i) => {
    const [rx, ry] = turn(hx, hy, nod);
    const [x, y] = [neck[0] + rx, neck[1] + ry];
    const spread = mix(1, 0.6, clamp(sweep - 0.3));
    const a = rad(mix(104 + i * 1.6, 190 + (deg - 190) * spread, wild)) + sway(i, 0.07);
    const l = len * mix(0.4, 0.9 + sweep * 0.16, wild);
    const b = bend * mix(0.3, 1, wild) + sway(i + 2, 6);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (u, off) => [x + c * l * u - s * off, y + s * l * u + c * off];
    // 물결치다 끝에서 갈고리처럼 말린다
    const curve = [x, y, ...at(0.36, b * 1.1), ...at(0.88, -b * 1.6), ...at(0.97, b * 0.7)];
    ribbon(all, curve, w * 1.2, w);
    if (w > 9) {
      thorn(i % 2 ? all : flip, curve, 0.4, w * 0.6, i % 2 ? 1 : -1);
      thorn(i % 2 ? flip : all, curve, 0.64, w * 0.5, i % 2 ? -1 : 1);
    }
    tips.push(bez(curve, 0.55 + hash(i) * 0.4));
  });
  // 얼굴을 가리는 앞머리. 눈이 있는 틈만 남긴다
  for (const [k, lock] of FRINGE.entries()) {
    const q = lock.map((v, i) => (i > 3 ? v + sway(k + 5 + i, 1.6) : v));
    const pts = [];
    for (let i = 0; i < 8; i += 2) {
      const [px, py] = turn(q[i], q[i + 1], nod);
      pts.push(neck[0] + px, neck[1] + py);
    }
    ribbon(all, pts, k ? 11 : 7, k ? 8 : 5);
  }

  // 몸통과 머리
  const m = new DOMMatrix([Math.cos(lean), Math.sin(lean), -Math.sin(lean), Math.cos(lean), 0, 0]);
  const h = new DOMMatrix([Math.cos(nod), Math.sin(nod), -Math.sin(nod), Math.cos(nod), ...neck]);
  flip.addPath(new Path2D(TORSO), m);
  flip.addPath(new Path2D(HEAD), h);
  flip.addPath(new Path2D(CROWN), h);

  // 치마: 허리에서 부풀고 밑단은 찢겨 뒤로 끌린다. 아래로 갈수록 뒤로 휜다
  const long = mix(0.5, 1, wild); // 떠오르기 전에는 짧아 땅에 닿지 않는다
  const cloth = (x, y0) => {
    const y = 30 + (y0 - 30) * long;
    const v = clamp((y - 30) / 130, 0, 1.6);
    return turn(x - v * v * (10 + sweep * 34) + sway(y * 0.02, 5) * v, y, lean * (1 - 0.1 * v));
  };
  const line = (path, pts) => pts.forEach(([x, y]) => path.lineTo(...cloth(x, y)));
  all.moveTo(...cloth(-9, 30));
  line(all, [[-19, 44], [-32, 64], [-43, 90], [-53, 116], [-62, 138]]);
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const x = mix(-66, 56, i / n);
    const rag = i % 2 ? 0 : 20 + hash(i + 5) * 58;
    line(all, i % 2 ? [[x, 108 + hash(i) * 24]] : [[x - 4, 142], [x - 6, 146 + rag], [x + 5, 138]]);
    if (rag) tips.push(cloth(x, 130 + rag));
  }
  line(all, [[52, 116], [43, 90], [33, 64], [20, 44], [9, 30]]);
  all.closePath();
  // 양옆으로 갈라진 보랏빛 겉자락
  const panel = new Path2D();
  for (const [a, b] of [[[[-8, 32], [-30, 64], [-41, 92], [-55, 126]], [[-30, 118], [-18, 88], [-8, 58], [-2, 34]]], [[[8, 32], [31, 64], [40, 92], [48, 122]], [[28, 116], [19, 86], [9, 58], [3, 34]]]]) {
    panel.moveTo(...cloth(...a[0]));
    line(panel, a);
    line(panel, b);
    panel.closePath();
  }
  for (const [x0, x1] of [[-1, -12], [4, 16]]) {
    inner.moveTo(...cloth(x0, 34));
    line(inner, [[mix(x0, x1, 0.5), 62], [mix(x0, x1, 0.8), 92], [x1, 126]]);
  }

  // 옷자락 사이로 풀려 나가는 촉수
  for (let i = 0; i < 6; i++) {
    const [x, y] = cloth(mix(-52, 42, i / 5), 118);
    const a = rad(mix(96, 158, wild * clamp(0.5 + sweep * 0.4))) + (hash(i + 30) - 0.5) * 0.7 + sway(i + 4, 0.1);
    const l = (74 + hash(i + 12) * 62) * long;
    const b = (i % 2 ? 1 : -1) * 22 + sway(i, 6);
    const at = (u, off) => [x + Math.cos(a) * l * u - Math.sin(a) * off, y + Math.sin(a) * l * u + Math.cos(a) * off];
    const curve = [x, y, ...at(0.35, b), ...at(0.75, -b), ...at(1, b * 0.8)];
    ribbon(all, curve, 15, 9);
    thorn(i % 2 ? all : flip, curve, 0.5, 6, i % 2 ? 1 : -1);
    tips.push(bez(curve, 0.8));
  }

  // 등에서 돋은 찢어진 날개깃
  const back = [turn(-14, -8, lean), turn(-12, 24, lean)];
  for (let i = 0; i < 3; i++) {
    const [x, y] = [mix(back[0][0], back[1][0], i / 2), mix(back[0][1], back[1][1], i / 2)];
    const a = rad(mix(112 + i * 4, [188, 170, 150][i], wild)) + sway(i + 9, 0.05);
    const l = [118, 132, 96][i] * mix(0.7, 1, wild);
    const at = (u, off) => [x + Math.cos(a) * l * u - Math.sin(a) * off, y + Math.sin(a) * l * u + Math.cos(a) * off];
    const curve = [x, y, ...at(0.3, 14), ...at(0.7, 16), ...at(1, -10)];
    ribbon(all, curve, 20, 15);
    thorn(flip, curve, 0.5, 11, -1);
    thorn(flip, curve, 0.72, 8, -1);
    tips.push(bez(curve, 0.9));
  }
  // 목덜미와 어깨 사이에 뚫리는 잔 틈을 메운다
  const nape = new Path2D();
  for (const [x, y, q] of [[-10, -24, 22], [-16, -8, 17], [-2, -30, 15]]) {
    const [px, py] = turn(x, y, lean);
    nape.moveTo(px + q, py);
    nape.arc(px, py, q, 0, TAU);
  }
  return { all, flip, nape, inner, panel, tips, head: h, sweep };
}

/** 검게 채우고 윤곽에만 붉은빛을 남긴다. 옅은 선을 여러 번 겹쳐 바깥으로 갈수록 흐려지게 한다. */
function burn(ctx, path, k = 1) {
  const base = ctx.globalAlpha;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.strokeStyle = '#c01a2e';
  for (let w = 20; w >= 5; w -= 3) {
    ctx.lineWidth = w * k;
    ctx.globalAlpha = base * 0.11;
    ctx.stroke(path);
  }
  ctx.strokeStyle = RIM[2][0];
  ctx.lineWidth = RIM[2][1] * k;
  ctx.globalAlpha = base * RIM[2][2];
  ctx.stroke(path);
  ctx.globalAlpha = base;
  ctx.fillStyle = BLACK;
  ctx.fill(path);
}

// 번지는 빛은 작은 그림에 그린 뒤 늘려 얹는다. 더 부드럽고, 화면 크기로 그릴 때보다 훨씬 싸다
const HAZE = [-360, -250, 500, 470];
const HAZE_K = 0.34;

function haze(r, ctx, a, paint) {
  const [x, y, w, h] = HAZE;
  r.haze ??= makeCanvas(w * HAZE_K, h * HAZE_K);
  const c = r.haze.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, r.haze.width, r.haze.height);
  c.setTransform(HAZE_K, 0, 0, HAZE_K, -x * HAZE_K, -y * HAZE_K);
  paint(c);
  c.globalAlpha = 1;
  ctx.globalAlpha = a;
  ctx.drawImage(r.haze, x, y, w, h);
  ctx.globalAlpha = 1;
}

/** 가슴의 자리. 팔을 길게 뻗도록 손보다 뒤쪽 위에 둔다. */
function chest({ dir, x, y, body, lean }) {
  return [x + dir * body * (150 * Math.sin(lean) - 16), y - body * (150 * Math.cos(lean) + 14)];
}

function inBody(r, pose, size, paint) {
  const { ctx } = r;
  ctx.save();
  ctx.translate(...chest(pose));
  ctx.scale(pose.dir * size, size);
  paint(ctx);
  ctx.restore();
  ctx.globalAlpha = 1;
}

export function drawShade(r, t, pose) {
  const { all, flip, nape, inner, panel, tips, head, sweep } = shape(t);
  const size = pose.body * track(PUNCH, t);
  const calm = clamp((t - 8) / 14); // 벤 뒤에는 붉은 실이 묻히지 않게 윤곽의 빛을 낮춘다
  inBody(r, pose, size, (ctx) => {
    haze(r, ctx, 1 - calm * 0.6, (c) => {
      flames(c, tips, t, sweep);
      c.lineJoin = 'round';
      for (const [color, w, a] of RIM.slice(0, 2)) {
        c.strokeStyle = color;
        c.lineWidth = w;
        c.globalAlpha = a;
        c.stroke(all);
        c.stroke(flip);
      }
    });
    ctx.lineJoin = 'round';
    ctx.strokeStyle = RIM[2][0];
    ctx.lineWidth = RIM[2][1];
    ctx.fillStyle = BLACK;
    ctx.globalAlpha = 1 - calm * 0.4;
    ctx.stroke(all);
    ctx.stroke(flip);
    ctx.globalAlpha = 1;
    for (const part of [all, flip, nape]) ctx.fill(part);
    ctx.fillStyle = '#170a20';
    ctx.fill(panel);
    ctx.strokeStyle = '#5a0e1e';
    ctx.lineWidth = 1.1;
    ctx.stroke(inner);
    ctx.transform(head.a, head.b, head.c, head.d, head.e, head.f);
    face(ctx, t);
  });
  // 끝자락은 연기로 풀린다
  const [cx, cy] = chest(pose);
  for (let k = 0; k < tips.length; k += 3) {
    const p = (hash(k + 2) + (t + 60) * 0.022) % 1;
    const [x, y] = tips[k];
    r.drawGlow('smoke', cx + pose.dir * size * (x - p * 30), cy + size * (y - p * 14), size * (13 + p * 17), 0.9 * Math.sin(p * Math.PI));
  }
}

/** 관에 스친 금빛과 어둠 속의 가는 외눈 */
function face(ctx, t) {
  const edge = ctx.createLinearGradient(-30, -60, 28, -60);
  edge.addColorStop(0, 'rgba(150,90,44,.15)');
  edge.addColorStop(1, 'rgba(226,158,84,.95)');
  ctx.lineJoin = 'miter';
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  ctx.stroke(new Path2D(CROWN));
  ctx.fillStyle = '#d8242f';
  ctx.fill(new Path2D('M-2 -68 L0.6 -61 L-2 -54 L-4.6 -61Z'));
  ctx.save();
  ctx.translate(11, -30);
  const hit = 1 - clamp(Math.abs(t - 1) / 7); // 베는 순간 가장 밝다
  const open = 0.75 + 0.25 * clamp((t + 26) / 10) + 0.35 * hit + 0.06 * Math.sin(t * 0.3);
  ctx.save();
  ctx.rotate(0.2);
  ctx.scale(1, 0.42);
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 24 + 8 * hit);
  light.addColorStop(0, 'rgba(255,40,50,.75)');
  light.addColorStop(0.4, 'rgba(200,16,36,.32)');
  light.addColorStop(1, 'rgba(150,0,24,0)');
  ctx.fillStyle = light;
  ctx.fillRect(-34, -34, 68, 68);
  ctx.restore();
  ctx.scale(1.15, open);
  ctx.fillStyle = '#ff2433';
  ctx.fill(new Path2D('M-13 -5.5 C-5 -4.4 4 -2 10 2.2 C1 2.4 -8 0.6 -13 -5.5Z'));
  ctx.fillStyle = '#ffd9c8';
  ctx.fill(new Path2D('M-5 -2.8 C-1 -2.4 3 -0.8 6 1.2 C1 1 -3 0 -5 -2.8Z'));
  ctx.restore();
}

/** 윤곽에서 뒤로 타오르는 불길 */
function flames(ctx, tips, t, sweep) {
  for (const [color, w, long, alpha] of [['#7c0a1c', 11, 1, 0.6], ['#e8202e', 5, 0.66, 0.8]]) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    tips.forEach(([x, y], k) => {
      const p = (hash(k + 71) + (t + 60) * 0.045) % 1;
      const a = Math.sin(p * Math.PI);
      const l = (24 + 34 * p) * long * (0.8 + sweep * 0.35);
      const [x0, y0] = [x - p * 12, y - p * 7];
      const s = Math.sin(t * 0.2 + k) * 7;
      ribbon(ctx, [x0 + 8, y0 + 3, x0 - l * 0.3, y0 + s, x0 - l * 0.6, y0 - l * 0.2 - s, x0 - l, y0 - l * 0.45], w * a, w * a);
    });
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** 자루를 쥔 팔. 낫 위에 온다. hands는 월드의 두 손 자리 */
export function drawArms(r, t, pose, hands) {
  const lean = rad(track(DIVE, t));
  const [cx, cy] = chest(pose);
  const size = pose.body * track(PUNCH, t);
  inBody(r, pose, size, (ctx) => {
    const path = new Path2D();
    const claws = new Path2D();
    const roots = [];
    hands.forEach(([wx, wy], i) => {
      const [x0, y0] = turn(i ? 15 : -12, -4, lean);
      roots.push([x0, y0]);
      const [x1, y1] = [((wx - cx) * pose.dir) / size, (wy - cy) / size];
      const l = Math.hypot(x1 - x0, y1 - y0) || 1;
      const [ux, uy] = [(x1 - x0) / l, (y1 - y0) / l];
      const [ex, ey] = [x1 - ux * 7, y1 - uy * 7];
      const [mx, my] = [(x0 + ex) / 2 - uy * 8, (y0 + ey) / 2 + Math.abs(ux) * 8];
      // 소매는 손목에서 넓게 찢어진다
      path.moveTo(x0 + uy * 8, y0 - ux * 8);
      path.quadraticCurveTo(mx + uy * 9, my - ux * 9, ex + uy * 6, ey - ux * 6);
      path.lineTo(ex - uy * 6, ey + ux * 6);
      path.lineTo(ex - uy * 9 - 9, ey + 30);
      path.lineTo(ex - uy * 6 - 11, ey + 14);
      path.lineTo(ex - 23, ey + 25);
      path.quadraticCurveTo(mx - uy * 10, my + ux * 10, x0 - uy * 8, y0 + ux * 8);
      path.closePath();
      // 자루를 움켜쥔 긴 손톱
      for (let k = -1; k <= 1; k++) {
        const [px, py] = [ex - uy * k * 4, ey + ux * k * 4];
        ribbon(claws, [px, py, px + ux * 5, py + uy * 5, px + ux * 11, py + uy * 11, px + ux * 13 - 3, py + uy * 13 + 7], 5, 4);
      }
    });
    burn(ctx, claws, 0.6);
    burn(ctx, path, 0.6);
    ctx.fill(claws);
    // 어깨의 윤곽은 몸에 녹인다
    for (const [x, y] of roots) {
      const g = ctx.createRadialGradient(x, y, 8, x, y, 24);
      g.addColorStop(0, BLACK);
      g.addColorStop(1, 'rgba(6,2,7,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 24, y - 24, 48, 48);
    }
  });
}

/** 가시가 돋고 눈이 박힌 큰 낫. 손이 원점이고 자루는 +x로 뻗으며 날은 +y로 휜다. */
export function dreadScythe(r, heat) {
  const { ctx } = r;
  still(r, 'dread', [-146, -96, 464, 318], () => paintDread(r.ctx));
  // 날이 선 쪽의 핏빛만 때마다 다르다
  const base = ctx.globalAlpha;
  ctx.lineCap = 'round';
  for (const [color, w, a] of [['#ff2a35', 5 + heat * 6, 0.45], ['#ffb39a', 1.6 + heat * 2.6, 0.95]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.globalAlpha = clamp(base * a * (0.65 + heat * 0.35));
    ctx.beginPath();
    ctx.moveTo(92, 212);
    ctx.bezierCurveTo(168, 160, 210, 108, 210, 44);
    ctx.stroke();
  }
  ctx.globalAlpha = base;
}

/** 낫에 박힌 눈 [x, y, 반지름]. 첫 눈이 넋을 빨아들인다 */
const EYES = [[232, 0, 19], [246, 39, 11], [240, 71, 7.5], [230, -34, 8], [226, 97, 5]];

function paintDread(ctx) {
  const pole = new Path2D();
  ribbon(pole, [214, -2, 120, 13, 10, -12, -100, 10], 13, 11);
  for (const [x, s] of [[-52, 1], [-4, -1], [58, 1], [104, -1], [150, 1], [178, -1]]) {
    pole.moveTo(x - 7, 0);
    pole.lineTo(x - 13, s * 15);
    pole.lineTo(x + 8, 0);
  }
  // 뒤쪽 끝은 굵은 창날
  pole.addPath(new Path2D('M-76 -1 L-96 -9 L-92 1 L-144 15 L-90 19 L-94 28 L-74 13Z'));
  // 머리: 날과 가시, 반대쪽으로 굽은 작은 날
  const head = new Path2D('M196 10 L182 28 L188 6 L180 -16 L198 -10 C202 -30 196 -54 164 -84 C210 -74 240 -52 250 -24 L280 -46 C278 -24 274 -10 266 0 C276 14 279 28 279 42 L308 34 C300 52 290 62 277 68 C272 90 264 106 252 122 L276 128 C258 138 246 141 234 142 C200 176 156 198 92 212 C168 160 210 108 210 44 C203 34 198 24 196 10Z');
  burn(ctx, pole, 0.8);
  burn(ctx, head, 1.1);
  // 날은 안쪽으로 갈수록 달아오른 빛이 돈다
  const glow = ctx.createLinearGradient(250, 80, 196, 60);
  glow.addColorStop(0, 'rgba(120,14,26,0)');
  glow.addColorStop(0.55, 'rgba(160,26,28,.55)');
  glow.addColorStop(1, 'rgba(255,120,70,.95)');
  ctx.fillStyle = glow;
  ctx.fill(new Path2D('M244 60 C240 108 196 164 92 212 C168 160 210 108 210 44Z'));
  ctx.strokeStyle = '#7a1424';
  ctx.lineWidth = 2;
  ctx.stroke(new Path2D('M264 18 C272 70 246 124 190 164 M238 -30 C228 -52 212 -66 190 -74 M262 -22 L272 -34 M282 48 L296 42'));
  for (const [x, y, e] of EYES) {
    const dot = (dx, dy, w, h, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x + dx, y + dy, w, h, 0, 0, TAU);
      ctx.fill();
    };
    dot(0, 0, e * 1.3, e * 1.3, 'rgba(255,40,50,.35)');
    dot(0, 0, e, e, '#4a0610');
    dot(0, 0, e * 0.86, e * 0.86, '#f0182c');
    dot(e * 0.1, e * 0.2, e * 0.55, e * 0.5, '#ff5a48');
    dot(-e * 0.3, -e * 0.36, e * 0.24, e * 0.18, '#fff0e4');
  }
}

const MOON = 262;
/** 달은 몸보다 조금 늦게 앞으로 나와, 베는 순간에도 얼굴과 앞팔을 받친다 */
const AHEAD = [[-12, -20], [0, 78], [10, 70], [30, 10]];

/** 등 뒤의 붉은 달. 아래는 검은 구름에 잠기고 초록 넋이 떠오른다. */
export function drawMoon(r, t, { x, y, body, dir }, a) {
  if (a <= 0) return;
  const { ctx } = r;
  const k = clamp(body / 2, 0.5, 1.04);
  const cx = x + dir * track(AHEAD, t) * k;
  const cy = y - 148 * body;
  const grow = k * (0.55 + 0.45 * a);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(cx, cy);
  ctx.scale(dir * grow, grow);
  still(r, 'moon', [-HALO, -HALO, HALO * 2, HALO + 236], () => paintMoon(r.ctx));
  ctx.restore();
  for (const [side, dx, dy, s] of [[-1, -190, 200, 1.2], [1, 170, 212, 1.15]]) {
    ctx.save();
    ctx.translate(cx + dx * k + t * 0.35 * side, cy + dy * k + (1 - a) * 60);
    ctx.scale(side * s * k, s * k);
    ctx.globalAlpha = a;
    still(r, 'cloud', [-230, -120, 460, 230], () => paintCloud(r.ctx));
    ctx.restore();
  }
  for (let i = 0; i < 9; i++) {
    const p = (hash(i + 70) + (t + 46) / 190) % 1;
    const px = cx + (hash(i + 80) - 0.5) * 620 * k + Math.sin(t * 0.05 + i) * 10;
    r.drawGlow('green', px, cy + (210 - p * 380) * k, 9, 0.8 * a * Math.sin(p * Math.PI));
  }
}

/** 달무리까지의 반지름 */
const HALO = 330;

// 달 위를 지나는 초록 실이 묻히지 않게, 밝은 곳은 머리 둘레로 좁히고 나머지는 붉고 어둡게 둔다
function paintMoon(ctx) {
  const halo = ctx.createRadialGradient(0, 0, MOON * 0.9, 0, 0, HALO);
  halo.addColorStop(0, 'rgba(150,16,38,.6)');
  halo.addColorStop(0.5, 'rgba(110,10,32,.24)');
  halo.addColorStop(1, 'rgba(70,4,24,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(-HALO, -HALO, HALO * 2, HALO * 2);
  const g = ctx.createRadialGradient(40, -50, 0, 0, 0, MOON);
  for (const [o, c] of [[0, '#b06a62'], [0.26, '#964c4d'], [0.6, '#82343f'], [0.86, '#761b31'], [0.965, '#8e1830'], [0.985, '#cc3a4e'], [1, 'rgba(200,30,60,0)']]) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, MOON, 0, TAU);
  ctx.fill();
  // 구름 아래로 달의 테두리가 비치지 않게 한다
  ctx.globalCompositeOperation = 'destination-in';
  const low = ctx.createLinearGradient(0, 120, 0, 235);
  low.addColorStop(0, '#000');
  low.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = low;
  ctx.fillRect(-HALO, -HALO, HALO * 2, HALO * 2);
  ctx.globalCompositeOperation = 'source-over';
}

/** 납작하게 겹친 검은 구름. 아래로 갈수록 흐려진다. */
function paintCloud(ctx) {
  for (const [color, dy, shrink] of [['#0b070d', 0, 1], ['#150e15', 20, 0.86], ['#0e090f', 44, 0.8]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const [x, y, q] of [[-150, 20, 52], [-92, -8, 66], [-24, -34, 76], [50, -14, 68], [112, 12, 56], [164, 34, 40], [-196, 44, 30]]) {
      ctx.moveTo(x * shrink + q * shrink, y + dy);
      ctx.arc(x * shrink, y + dy, q * shrink, 0, TAU);
    }
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'destination-in';
  const g = ctx.createLinearGradient(0, -10, 0, 105);
  g.addColorStop(0, '#000');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-240, -130, 480, 250);
  ctx.globalCompositeOperation = 'source-over';
}
