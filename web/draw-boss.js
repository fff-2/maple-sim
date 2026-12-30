// 진 힐라의 몸과 낫. 발이 원점이고 오른쪽을 보며, 키는 관까지 약 230이다.
import { clamp, elbow, mix, rad, ribbon, smooth, still, taper, TAU } from './draw-kit.js';
import { cloak, greatScythe, hood } from './draw-reaper.js';

/** 평소에 드는 낫의 크기. 영혼베기 때는 같은 낫이 커진다 */
const SCYTHE_SCALE = 0.55;
const GOLD = '#dcb466';
const INK = '#3f1036'; // 윤곽선. 검정 대신 짙은 자주색

export function bossGradients(lin) {
  return {
    hairBack: lin(0, -210, -60, -20, '#3d0820', '#6d0f2c', '#a01c38'),
    hair: lin(6, -216, -52, -24, '#8a1230', '#c01e3c', '#d42c40', '#f05c50'),
    gown: lin(-70, -30, 62, -60, '#26103a', '#4a2168', '#6c388c', '#321548'),
    lining: lin(0, -120, 0, 4, '#5c0f34', '#94204a', '#5a0e30'),
    corset: lin(-18, -140, 22, -136, '#26103a', '#4a2168', '#6c388c', '#321548'),
    flesh: lin(-12, -178, 24, -190, '#f3cfca', '#fdeae3', '#fffaf5'),
    sleeve: lin(0, -160, 0, -60, '#6e3c90', '#4c246c', '#30164a'),
    bone: lin(0, -234, 0, -202, '#fffbe6', '#f4d791', '#b57f42'),
  };
}

/** 돌기 시작하는 때와 다 멈추는 때 (판정의 앞뒤 프레임), 도는 빠르기 (프레임마다 도) */
export const SPIN_UP = 24;
const SPIN_SPEED = 30;

/**
 * 회전 베기: 예고 끝에서 점점 빨라져 판정 동안 몸과 낫이 함께 돌고, 후딜에 서서히 멈춘다.
 * t는 판정 시작 기준 프레임. 도는 동안이 아니면 null.
 */
export function spinTurn(t, active) {
  if (t < -SPIN_UP || t >= active + SPIN_UP) return null;
  const lap = (SPIN_SPEED * SPIN_UP) / 2;
  const slow = clamp((t - active) / SPIN_UP);
  const up = clamp((t + SPIN_UP) / SPIN_UP);
  const turn = lap * up * up + SPIN_SPEED * clamp(t, 0, active) + lap * (1 - (1 - slow) ** 2);
  // 빠를수록 낫은 바닥처럼 눕고 크게 돈다
  const speed = smooth(t < 0 ? up : 1 - slow);
  return { turn: rad(turn), a: rad(turn - 200 + 120 * smooth(slow)), speed };
}

// 몸에서 움직이지 않는 부분 [왼쪽, 위, 폭, 높이]
const BUST = [-60, -234, 120, 174];
const HEAD = [-44, -246, 100, 150];
const CALM = { sway: () => 0, flow: 0, rim: '#ff606e', flinch: 0 };
/** 회전과 영혼베기 때의 치마. 머리카락과 달리 쏠리지 않아 흔들림만 나눠 그려 둔다. */
const stillGown = (r, time) => {
  const step = Math.floor(((time * 0.05) / TAU) * SWAYS * 0.5) % (SWAYS / 2);
  const q = (step / SWAYS) * 2 * TAU;
  still(r, `gown-${step}`, [-90, -126, 176, 142], () => gown(r, { ...CALM, sway: (k, amp) => Math.sin(q + k) * amp }));
};
const stillCollar = (r) => still(r, 'collar', BUST, () => collar(r));
const stillTorso = (r) => still(r, 'torso', BUST, () => torso(r));
/** 얼굴과 관. 예고 중에는 눈빛이 다르다. */
const stillHead = (r, charging) =>
  still(r, charging ? 'head-charging' : 'head', HEAD, () => {
    head(r, CALM, charging);
    crown(r);
  });

/** 머리카락과 치마가 한 번 흔들리는 동안을 나눈 수. 되풀이되는 움직임이라 이만큼만 그려 두고 돌려 쓴다. */
const SWAYS = 32;
const BODY = [-150, -250, 244, 266];

function swayingBody(r, time, flinch, charging, bound) {
  const step = Math.floor(((time * 0.05) / TAU) * SWAYS) % SWAYS;
  const q = (step / SWAYS) * TAU;
  const body = (rim, lit) => {
    const look = { sway: (k, amp) => Math.sin(q + k) * amp, flow: 0, rim, flinch: lit };
    r.ctx.lineJoin = 'round';
    backHair(r, look);
    stillCollar(r);
    gown(r, look);
    torso(r);
    if (bound) arm(r, -13, -151, -38, -96, null, true);
    else arm(r, -13, -151, -30, -98, null, true);
  };
  const key = bound ? 'body-bound' : 'body';
  still(r, `${key}-${step}`, BODY, () => body(CALM.rim, 0));
  if (flinch > 0) {
    // 맞은 순간에는 테두리가 밝은 그림을 겹친다
    const { ctx } = r;
    const base = ctx.globalAlpha;
    ctx.globalAlpha = base * clamp(flinch);
    still(r, `${key}-lit-${step}`, BODY, () => body('#ffecc8', 1));
    ctx.globalAlpha = base;
  }
  stillHead(r, charging);
}

/** 몸은 세로축으로 돌고, 낫은 등 뒤와 앞을 번갈아 지난다. */
function spinFigure(r, pose, time, look, charging) {
  const { ctx } = r;
  const { turn, a, speed } = pose.spin;
  const c = Math.cos(turn);
  const wide = (c < 0 ? -1 : 1) * mix(1, 0.52 + 0.48 * Math.abs(c), speed);
  const size = mix(SCYTHE_SCALE, 1.28, speed);
  const flat = mix(1, 0.3, speed);
  const [hx, hy] = [Math.cos(a) * mix(32, 44, speed), -104 + Math.sin(a) * mix(-6, 12, speed)];
  const blade = () => {
    ctx.save();
    ctx.translate(hx, hy);
    ctx.transform(Math.cos(a) * size, Math.sin(a) * flat * size, -Math.sin(a) * size, Math.cos(a) * flat * size, 0, 0);
    greatScythe(r, 1.4, charging ? '#ffe45e' : undefined);
    ctx.restore();
  };
  const behind = Math.sin(a) < 0;
  if (behind) blade();
  ctx.save();
  ctx.scale(wide, 1);
  // 치마와 머리카락은 돌아가는 힘에 바깥으로 뜬다
  look.flow = -1.5 * speed;
  const grip = (Math.atan2(Math.sin(a) * flat, Math.cos(a) / wide) * 180) / Math.PI;
  const near = () => arm(r, 16, -150, hx / wide, hy, grip, false);
  if (behind) near(); // 낫이 등 뒤를 지날 때는 쥔 팔도 뒤에 있다
  backHair(r, look);
  stillCollar(r);
  ctx.save();
  ctx.translate(0, -118);
  ctx.scale(1 + 0.3 * speed, 1 - 0.07 * speed);
  ctx.translate(0, 118);
  stillGown(r, time);
  ctx.restore();
  stillTorso(r);
  stillHead(r, charging);
  arm(r, -13, -151, (hx / wide) * 0.55, hy + 5, null, true);
  if (!behind) near();
  ctx.restore();
  if (!behind) blade();
}

/**
 * pose: 낫을 쥔 손(hx, hy)과 자루 각도(a), 맞아서 번쩍이는 정도(flinch),
 * 영혼베기 때 두건과 망토를 두른 정도(grow)와 머리카락이 쏠리는 정도(flow)
 */
export function bossFigure(r, pose, time, charging, bound) {
  const { ctx } = r;
  const flow = pose.flow ?? 0;
  const flinch = pose.flinch ?? 0;
  const look = {
    sway: (k, amp) => Math.sin(time * 0.05 + k) * amp,
    flow,
    // 뒤에서 드는 붉은빛. 맞으면 밝아진다
    rim: flinch > 0 ? `rgb(255,${Math.round(mix(96, 236, flinch))},${Math.round(mix(110, 200, flinch))})` : '#ff606e',
    flinch,
  };
  ctx.lineJoin = 'round';
  if (pose.spin && !(pose.grow > 0)) {
    spinFigure(r, pose, time, look, charging);
    return;
  }
  if (!pose.grow && !flow) {
    swayingBody(r, time, flinch, charging, bound);
    scythe(r, pose, charging);
    arm(r, 16, -150, pose.hx, pose.hy, pose.a, false);
    return;
  }
  if (pose.grow > 0) cloak(ctx, pose.grow, time, pose.flow);
  backHair(r, look);
  if (!(pose.grow > 0.4)) stillCollar(r); // 두건을 쓰면 가려진다
  stillGown(r, time);
  if (bound) {
    stillTorso(r);
    arm(r, -13, -151, -38, -96, null, true);
  } else {
    stillTorso(r);
    arm(r, -13, -151, -30, -98, null, true);
  }
  stillHead(r, charging);
  if (pose.grow > 0) hood(r, pose.grow, time, pose.flow);
  if (pose.bare) return; // 낫과 앞쪽 팔은 부르는 쪽에서 그린다
  scythe(r, pose, charging);
  arm(r, 16, -150, pose.hx, pose.hy, pose.a, false);
}

// 뒷머리 갈래: [뿌리 x, 끝 x, 끝 y, 굽이, 폭]. 등을 따라 떨어지다가 허리 아래에서 바깥으로 흩어진다
const LOCKS = [
  [-13, -118, -62, -8, 21], [-9, -92, -26, 1, 20], [-8, -106, -44, -4, 23],
  [-4, -62, -14, 6, 19], [-3, -78, -30, 1, 24], [2, -44, -26, 9, 20],
];
// 큰 갈래 사이로 빠져나온 가는 가닥: [뿌리 x, 끝 x, 끝 y, 굽이, 폭]
const WISPS = [[-15, -126, -84, -13, 5], [-9, -114, -30, -1, 6], [-3, -80, -8, 5, 6], [-14, -104, -84, -9, 7], [-1, -52, -6, 9, 5], [-7, -122, -50, -4, 6]];

/** 갈래가 지나는 곡선 [x0, y0, 조절점 둘, x1, y1] */
function lockCurve([x0, x1, y1, bend], i, { sway, flow }) {
  const wave = sway(i * 0.8, 4);
  return [
    x0, -202, x0 - 47 + bend, -176,
    mix(x0, x1, 0.12) + bend * 0.6 + wave + flow * 16, mix(-202, y1, 0.8), x1 + sway(i * 0.8 - 0.9, 8) + flow * 40, y1 + sway(i * 1.3, 3.5) - Math.abs(flow) * 10,
  ];
}

/** 곡선의 t0..t1 부분만 잘라 낸다. 윤기를 갈래의 가운데에만 놓을 때 쓴다. */
function part([x0, y0, ax, ay, bx, by, x1, y1], t0, t1) {
  const at = (p0, p1, p2, p3, u, v, w) => {
    const [q0, q1, q2] = [mix(p0, p1, u), mix(p1, p2, u), mix(p2, p3, u)];
    return mix(mix(q0, q1, v), mix(q1, q2, v), w);
  };
  const cut = (...p) => [at(...p, t0, t0, t0), at(...p, t0, t0, t1), at(...p, t0, t1, t1), at(...p, t1, t1, t1)];
  const [xs, ys] = [cut(x0, ax, bx, x1), cut(y0, ay, by, y1)];
  return [xs[0], ys[0], xs[1], ys[1], xs[2], ys[2], xs[3], ys[3]];
}

/** 바깥 윤곽. 평소에는 짙은 자주색이고 맞은 순간에는 밝게 번진다. */
function outer(ctx, { rim, flinch }, w = 2.4) {
  ctx.strokeStyle = flinch > 0 ? rim : INK;
  ctx.lineWidth = w + flinch * 4;
  ctx.stroke();
}

/** 등 뒤로 흐르는 머리카락. 어두운 안쪽 덩어리 위에 갈래를 얹고 윤기를 띠처럼 놓는다. */
function backHair({ ctx, grad }, look) {
  const curves = LOCKS.map((l, i) => lockCurve(l, i, look));
  const wisps = WISPS.map((l, i) => lockCurve(l, i + 2.5, look));
  ctx.beginPath();
  curves.forEach((c, i) => ribbon(ctx, c, 22, LOCKS[i][4] * 1.25));
  wisps.forEach((c, i) => ribbon(ctx, c, 6, WISPS[i][4]));
  outer(ctx, look);
  ctx.fillStyle = grad.hairBack;
  ctx.fill();
  ctx.fillStyle = grad.hair;
  ctx.beginPath();
  wisps.forEach((c, i) => ribbon(ctx, c, 4, WISPS[i][4] - 0.8));
  ctx.fill();
  curves.forEach((c, i) => {
    ctx.beginPath();
    ribbon(ctx, c, 14, LOCKS[i][4]);
    ctx.strokeStyle = 'rgba(70,6,34,.6)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = grad.hair;
    ctx.fill();
  });
  // 갈래 안쪽의 그늘. 굵기와 길이를 서로 다르게 둔다
  ctx.fillStyle = 'rgba(84,4,38,.4)';
  ctx.beginPath();
  curves.forEach((c, i) => {
    const q = part(c, 0.06, 0.9 - (i % 3) * 0.12);
    ribbon(ctx, q.map((v, k) => (k % 2 ? v + 2 : v + 6)), 1, 4 + (i % 3) * 3);
  });
  ctx.fill();
  // 윤기는 어깨 높이에서 한 줄의 띠로 이어지고, 갈래 끝에는 옅은 빛만 남긴다
  const shine = (color, w, t0, t1, dx, pick) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    curves.forEach((c, i) => pick(i) && ribbon(ctx, part(c, t0 + (i % 2) * 0.03, t1 - (i % 3) * 0.04).map((v, k) => (k % 2 ? v : v + dx)), 0.3, w * (i % 2 ? 0.7 : 1)));
    ctx.fill();
  };
  shine('rgba(255,96,92,.42)', 6, 0.14, 0.58, -4, () => true);
  shine('rgba(255,200,184,.6)', 2.2, 0.22, 0.42, -5, (i) => i % 2 === 0);
  shine('rgba(255,150,120,.45)', 3, 0.66, 0.94, -1, (i) => i % 3 !== 1);
}

/** 목 뒤의 머리 덩어리와 높이 세운 깃 */
function collar({ ctx, grad }) {
  const nape = new Path2D('M26 -196 C28 -225 -26 -228 -26 -192 C-27 -174 -22 -160 -14 -150 L22 -154 C27 -164 29 -180 26 -196Z');
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.6;
  ctx.stroke(nape);
  ctx.fillStyle = '#5c0c28';
  ctx.fill(nape);
  ctx.fillStyle = grad.lining;
  ctx.beginPath();
  ctx.moveTo(-12, -150);
  ctx.bezierCurveTo(-22, -158, -25, -170, -31, -181);
  ctx.bezierCurveTo(-18, -178, -6, -170, 3, -160);
  ctx.bezierCurveTo(14, -170, 27, -178, 40, -180);
  ctx.bezierCurveTo(33, -170, 31, -158, 20, -150);
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** 드레스: 와인색 속치마 위로 얇은 보라색 겉자락 두 폭이 커튼처럼 갈라진다. */
function gown({ ctx, grad }, look) {
  const { sway } = look;
  // 밑단은 뾰족한 톱니 대신 천이 접히며 생기는 물결이다
  const hem = (x0, x1, y0, y1, n, amp, k, belly = 5) => {
    let [px, py] = [x0, y0];
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const x = mix(x0, x1, u) + (i < n ? sway(i * 0.9 + k, 2.6) : 0);
      const y = mix(y0, y1, u) + Math.sin(u * Math.PI) ** 0.7 * belly + (i % 2 ? amp : -amp * 0.7);
      ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
      [px, py] = [x, y];
    }
    ctx.quadraticCurveTo(px, py, x1, y1);
  };
  const [L, R] = [-78 + sway(1, 3), 72 + sway(7, 3)];
  // 옆선: 허리에서 둥글게 부풀었다가 바닥에서 다시 퍼진다
  const side = (x, y, s) => {
    ctx.bezierCurveTo(x - s * 14, y - 12, s * 46 + 2, -44, s * 38 + 2, -74);
    ctx.bezierCurveTo(s * 31 + 2, -97, s * 14 + 2, -106, s * 13 + 2, -122);
  };
  const under = (inset, drop, k) => {
    ctx.beginPath();
    ctx.moveTo(2, -122);
    ctx.lineTo(L + inset, -6);
    hem(L + inset, R - inset, -6, -6, 11, 3, k, drop);
    side(R - inset, -6, 0.94);
    ctx.closePath();
  };
  // 겉자락 두 폭: [안쪽 끝, 바깥 끝, 방향, 물결 수]
  const drapes = [[sway(2, 2.6) - 18, L, -1, 5], [sway(2.4, 2.6) + 30, R, 1, 3]];
  const edge = ([end, far, s, n]) => {
    ctx.moveTo(3 + s, -119);
    ctx.bezierCurveTo(3 + s * 3, -92, 3 + s * 4, -52, end, -15);
    hem(end, far, -15, -4, n, 4.4, s * 2, 7);
  };
  const overskirt = () => {
    ctx.beginPath();
    for (const d of drapes) {
      edge(d);
      side(d[1], -3, d[2]);
      ctx.closePath();
    }
  };
  // 속치마 밑으로 비치는 얇은 천
  const base = ctx.globalAlpha;
  ctx.fillStyle = '#b8487a';
  for (const [inset, drop, k, a] of [[14, 11, 4, 0.35], [17, 8, 5.5, 0.5]]) {
    ctx.globalAlpha = base * a;
    under(inset, drop, k);
    ctx.fill();
  }
  ctx.globalAlpha = base;
  overskirt();
  outer(ctx, look, 2.6);
  under(12, 5, 2);
  outer(ctx, look);
  ctx.fillStyle = grad.lining;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(38,2,22,.5)';
  ctx.beginPath();
  for (const [x, w] of [[-9, 8], [6, 3], [18, 8]]) ribbon(ctx, [4 + x + sway(x, 2), 6, 3 + x * 0.8, -40, 3 + x * 0.3, -76, 3, -108], w * 0.8, w * 0.6);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,130,150,.3)';
  ctx.beginPath();
  for (const [x, w] of [[-1, 4], [12, 3]]) ribbon(ctx, [3, -100, 3 + x * 0.2, -76, 3 + x * 0.7, -46, 4 + x + sway(x, 2), -8], 0.4, w);
  ctx.fill();
  ctx.restore();

  overskirt();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = grad.gown;
  ctx.fill();
  // 주름: 허리에서 가늘게 나와 밑단에서 넓어진다. 굵은 것과 가는 것을 섞는다
  ctx.save();
  ctx.clip();
  const fold = (x, y, w0, w, top) => ribbon(ctx, [x + sway(x, 2.4), y, x * 0.8, -40, x * 0.56 + 1, -84, x * 0.16 + 2, top], w0, w);
  ctx.fillStyle = 'rgba(18,3,36,.5)';
  ctx.beginPath();
  for (const [x, w] of [[-68, 6], [-49, 12], [-30, 5], [42, 11], [62, 5]]) fold(x, 6, w * 1.3, w * 0.6, -116);
  ctx.fill();
  ctx.fillStyle = 'rgba(226,166,250,.3)';
  ctx.beginPath();
  for (const [x, w] of [[-59, 8], [-39, 4], [-24, 2.6], [35, 3], [53, 6]]) fold(x, -4, 1, w, -100);
  ctx.fill();
  ctx.restore();
  // 자락의 금실 단
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  drapes.forEach(edge);
  ctx.stroke();
}

/** 목까지 올라오는 몸판과 가는 허리 */
function torso({ ctx, grad }) {
  const body = new Path2D('M-1 -170 C-2 -162 -4 -157 -11 -154.5 C-17 -152 -19 -148 -17 -141 C-15 -134 -11 -129 -11 -119 Q3 -111 15 -119 C15 -128 20 -133 21.5 -140 C23.5 -148 23 -152 18 -154.5 C13 -157 12 -162 12 -170Z');
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke(body);
  ctx.fillStyle = grad.corset;
  ctx.fill(body);
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = 'rgba(16,3,30,.42)'; // 턱 밑과 옆구리의 그늘
  ctx.fill(new Path2D('M-4 -172 L16 -172 L14 -160 Q4 -154 -4 -161Z M-22 -156 C-10 -146 -11 -130 -7 -114 L-20 -114Z'));
  ctx.fillStyle = 'rgba(226,166,244,.3)';
  ctx.fill(new Path2D('M11 -150 C17 -147 19 -141 16 -134 C13 -128 12 -124 12 -117 C8 -126 9 -134 11 -139 C12 -143 12 -147 11 -150Z'));
  ctx.restore();
  // 가슴에서 허리로 모이는 금실 자수
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D('M-9 -153 C-3 -146 0 -134 2 -117 M17 -153 C11 -146 7 -134 4 -117'));
  ctx.strokeStyle = 'rgba(242,208,140,.7)';
  ctx.lineWidth = 0.7;
  ctx.stroke(new Path2D('M4 -146 C1 -142 1 -139 4 -136 C7 -139 7 -142 4 -146 M3.6 -136 C2 -132 2 -129 3.4 -126 C5.2 -129 5.2 -132 3.6 -136'));
  // 깃의 단
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.1;
  ctx.stroke(new Path2D('M-1.6 -164.5 Q6 -160 12.6 -164.5 M-6 -156.6 Q5 -150.5 15.5 -156.6'));
  // 허리띠는 가운데가 뾰족하게 내려온다
  ctx.strokeStyle = '#7a4c28';
  ctx.lineWidth = 3.6;
  ctx.stroke(new Path2D('M-11 -120 Q-2 -117 3 -113 Q8 -117 15 -120'));
  ctx.strokeStyle = '#f0cf8a';
  ctx.lineWidth = 1.4;
  ctx.stroke(new Path2D('M-11 -121 Q-2 -118 3 -114 Q8 -118 15 -121'));
  ctx.lineCap = 'butt';
  gem(ctx, 3, -114.5, 3);
  gem(ctx, 5, -154, 2.7);
}

function gem(ctx, x, y, size) {
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(x, y, size, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#d0142c';
  ctx.beginPath();
  ctx.arc(x, y, size * 0.7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffc4bd';
  ctx.beginPath();
  ctx.arc(x + size * 0.2, y - size * 0.25, size * 0.24, 0, TAU);
  ctx.fill();
}

/** 눈 하나. dir은 눈꼬리가 있는 쪽(-1 왼쪽, 1 오른쪽)이다. 눈꼬리가 치켜 올라가고 윗눈꺼풀이 눈동자를 덮는다. */
function eye(ctx, x, y, w, h, dir, charging) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1); // 이제 눈꼬리는 늘 +x에 있다
  ctx.rotate(-0.17);
  const shape = new Path2D(`M${-w * 0.48} ${h * 0.1} C${-w * 0.28} ${-h * 0.26} ${w * 0.2} ${-h * 0.36} ${w * 0.56} ${-h * 0.12} C${w * 0.4} ${h * 0.34} ${-w * 0.16} ${h * 0.5} ${-w * 0.48} ${h * 0.1}Z`);
  ctx.fillStyle = charging ? '#fff6cf' : '#fff4f2';
  ctx.fill(shape);
  ctx.save();
  ctx.clip(shape);
  const g = ctx.createLinearGradient(0, -h * 0.5, 0, h * 0.5);
  (charging ? ['#a85a00', '#ffb71c', '#fff29a'] : ['#7a0424', '#e01a40', '#ffab98']).forEach((c, i) => g.addColorStop([0.1, 0.55, 1][i], c));
  const ix = -w * 0.03 * dir;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(ix, 0, w * 0.27, h * 0.44, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = charging ? '#5a2a00' : '#2c0212';
  ctx.beginPath();
  ctx.ellipse(ix, 0, w * 0.07, h * 0.26, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(70,10,50,.32)'; // 눈꺼풀이 드리운 그늘
  ctx.fillRect(-w, -h * 0.6, w * 2, h * 0.42);
  ctx.restore();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(ix + 1.1 * dir, -h * 0.1, w * 0.075, 0, TAU);
  ctx.fill();
  // 위 속눈썹은 눈꼬리로 갈수록 굵고 살짝 올라간다
  ctx.fillStyle = '#3a0a22';
  ctx.fill(new Path2D(`M${-w * 0.56} ${h * 0.2} C${-w * 0.3} ${-h * 0.36} ${w * 0.18} ${-h * 0.62} ${w * 0.58} ${-h * 0.32} L${w * 0.9} ${-h * 0.46} Q${w * 0.76} ${-h * 0.06} ${w * 0.5} ${h * 0.02} C${w * 0.22} ${-h * 0.28} ${-w * 0.24} ${-h * 0.2} ${-w * 0.56} ${h * 0.2}Z`));
  ctx.strokeStyle = 'rgba(170,70,92,.55)';
  ctx.lineWidth = 0.6;
  ctx.stroke(new Path2D(`M${-w * 0.1} ${h * 0.47} Q${w * 0.3} ${h * 0.4} ${w * 0.5} ${-h * 0.08}`));
  ctx.restore();
}

/** 비스듬히 앞을 보는 얼굴과 앞머리 */
function head({ ctx, grad }, look, charging) {
  const face = new Path2D('M-12 -200 C-10 -214 22 -214 23.4 -198 C23.8 -192 24.2 -188 23.2 -183.5 C21.6 -175.6 16.6 -168.6 12 -165.2 Q9.6 -163.6 7 -165 C0 -168.8 -7 -174.6 -10 -182 C-12 -188 -12.6 -194 -12 -200Z');
  ctx.strokeStyle = 'rgba(120,34,64,.9)';
  ctx.lineWidth = 1.1;
  ctx.stroke(face);
  ctx.fillStyle = grad.flesh;
  ctx.fill(face);
  ctx.save();
  ctx.clip(face);
  // 앞머리 그늘, 뒤쪽 볼의 그늘, 볼의 붉은 기
  ctx.fillStyle = 'rgba(206,110,134,.36)';
  ctx.fill(new Path2D('M-14 -214 L26 -214 L25 -194 Q18 -200 11 -202 Q0 -199 -5 -190 Q-8 -180 -3 -171 L-14 -168Z'));
  for (const [x, y, w] of [[-1.5, -177.6, 5.4], [18.4, -177.8, 3.8]]) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, w);
    g.addColorStop(0, 'rgba(244,96,120,.14)');
    g.addColorStop(1, 'rgba(244,96,120,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - w, y - w, w * 2, w * 2);
  }
  ctx.restore();
  eye(ctx, 0.2, -183.6, 12, 9.2, -1, charging);
  eye(ctx, 17.2, -183.9, 8.8, 8.8, 1, charging);
  ctx.lineCap = 'round';
  ctx.fillStyle = 'rgba(112,18,44,.95)'; // 눈썹: 미간으로 내려오며 굵어진다
  ctx.fill(new Path2D('M6 -189.9 Q-1.4 -193.2 -8.6 -194 Q-1.8 -195.2 5.8 -191.4Z M13.4 -189.9 Q17.8 -193.2 22.8 -194 Q18.2 -195.4 13.5 -191.4Z'));
  // 코는 그늘 한 점, 입은 양 끝이 나란히 살짝 올라간 짙은 입술
  ctx.strokeStyle = 'rgba(190,90,104,.8)';
  ctx.lineWidth = 0.9;
  ctx.stroke(new Path2D('M12.2 -176.6 L13.4 -176.2'));
  ctx.fillStyle = '#b3203f';
  ctx.fill(new Path2D('M7.8 -171.8 Q9.8 -172.9 11.2 -172.2 Q12.6 -172.9 14.6 -171.8 Q11.2 -168.5 7.8 -171.8Z'));
  ctx.strokeStyle = '#6e1029';
  ctx.lineWidth = 0.7;
  ctx.stroke(new Path2D('M7.1 -172.2 Q11.2 -170.5 15.3 -172.2'));
  ctx.lineCap = 'butt';

  // 앞머리: 가르마에서 양옆으로 갈라져 볼을 감싼다
  const cap = new Path2D('M12 -210 C4 -207 -5 -200 -8 -188 C-10 -178 -8 -170 -12 -158 C-20 -168 -27 -184 -24 -199 C-19 -219 4 -222 12 -210Z M11 -210 C18 -207 22.6 -200 23 -189 C23.4 -180 21.6 -174 24 -163 C28.6 -173 30.6 -188 28 -200 C25 -214 16 -218 11 -210Z');
  const strands = () => {
    ctx.beginPath();
    ribbon(ctx, [8, -210, 0, -206, -3, -199, -5.6, -189], 8, 6);
    ribbon(ctx, [11, -210, 6, -205, 6, -199, 3.6, -192.5], 5, 3.6);
    ribbon(ctx, [12, -210, 17, -206, 19.6, -200, 21.4, -192], 6, 4);
    // 어깨 앞으로 내려오는 옆머리
    ribbon(ctx, [-18, -184, -25, -158, -9, -142, -20, -106], 10, 10);
    ribbon(ctx, [-13, -178, -16, -156, -4, -144, -9, -122], 5, 4);
    ribbon(ctx, [26, -188, 32, -164, 21, -150, 28, -122], 4, 6);
  };
  ctx.strokeStyle = 'rgba(82,8,38,.75)';
  ctx.lineWidth = 1.5;
  strands();
  ctx.stroke();
  ctx.stroke(cap);
  ctx.fillStyle = grad.hair;
  ctx.fill();
  ctx.fill(cap);
  // 결의 그늘, 머리를 두르는 윤기 띠
  ctx.fillStyle = 'rgba(88,6,34,.42)';
  ctx.beginPath();
  ribbon(ctx, [-21, -194, -26, -174, -15, -158, -14, -140], 1, 4.4);
  ribbon(ctx, [-12, -190, -16, -176, -11, -160, -17, -128], 0.5, 2.6);
  ribbon(ctx, [27, -192, 31, -174, 23, -160, 25, -140], 0.6, 3);
  ribbon(ctx, [8, -211, -4, -208, -10, -200, -11, -184], 0.6, 2);
  ribbon(ctx, [6, -211, -12, -208, -18, -192, -13, -166], 1, 4);
  ribbon(ctx, [-14, -170, -17, -154, -8, -140, -16, -116], 1, 3);
  ribbon(ctx, [16, -210, 27, -204, 28, -188, 25, -170], 0.6, 2.2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,150,130,.6)';
  ctx.beginPath();
  ribbon(ctx, [-6, -206, -14, -201, -17, -194, -17, -184], 0.4, 6);
  ribbon(ctx, [-19, -200, -22, -194, -22, -188, -20, -180], 0.4, 3);
  ribbon(ctx, [20, -205, 25, -200, 26, -194, 26, -186], 0.4, 3);
  ribbon(ctx, [-17, -172, -20, -156, -13, -146, -15, -128], 0.4, 3.4);
  ribbon(ctx, [27, -176, 30, -162, 24, -152, 26, -138], 0.3, 2.4);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,228,214,.85)';
  ctx.beginPath();
  ribbon(ctx, [-9, -203, -14, -199, -16, -194, -16, -188], 0.3, 2.2);
  ribbon(ctx, [22, -202, 25, -198, 26, -194, 26, -190], 0.3, 1.3);
  ribbon(ctx, [0, -205, -2, -202, -3, -199, -4, -195], 0.3, 1.4);
  ctx.fill();
}

/** 가늘고 섬세한 금빛 관 */
export function crown({ ctx, grad }) {
  const band = new Path2D('M-22 -201 Q5 -214.5 28 -202');
  const spikes = new Path2D();
  for (const [x, h, lean] of [[-15, 9, -4], [-9, 13, -3], [-2, 17, -1.6], [6, 25, 0], [13.6, 17, 1.8], [20, 12, 3], [25, 8, 3.6]]) {
    const y = -207.6 + ((x - 5) / 24) ** 2 * 5.4;
    spikes.moveTo(x - 2, y + 1);
    spikes.quadraticCurveTo(x - 0.5, y - h * 0.35, x + lean, y - h);
    spikes.quadraticCurveTo(x + 0.7, y - h * 0.35, x + 2, y + 1);
    spikes.closePath();
  }
  ctx.strokeStyle = '#5a2430';
  ctx.lineWidth = 1.3;
  ctx.stroke(spikes);
  ctx.fillStyle = grad.bone;
  ctx.fill(spikes);
  // 가시 사이를 잇는 가는 금실
  ctx.strokeStyle = '#e9c57c';
  ctx.lineWidth = 0.8;
  ctx.stroke(new Path2D('M-15 -207 Q-11 -213 -8.6 -210 Q-4 -219 -1 -213 Q3 -223 6 -216 Q9 -223 13 -213 Q16 -219 20 -210 Q22.6 -212 25 -206'));
  ctx.strokeStyle = '#6a3626';
  ctx.lineWidth = 3.6;
  ctx.stroke(band);
  ctx.strokeStyle = '#f6d792';
  ctx.lineWidth = 1.9;
  ctx.stroke(band);
  gem(ctx, 6, -208.4, 3);
  for (const [x, y] of [[-7, -206.4], [18, -206.2]]) gem(ctx, x, y, 1.5);
}

/** 팔. 낫을 쥔 쪽(grip은 자루의 각도)은 손가락이 자루를 감싼다. */
function arm(r, x0, y0, x1, y1, grip, far) {
  const { ctx, grad, f } = r;
  const [mx, my] = elbow(x0, y0, x1, y1);
  const [wx, wy] = [mix(mx, x1, 0.6), mix(my, y1, 0.6)]; // 소매 끝
  const skin = far ? '#d9aeb0' : '#f8dcd4';
  const line = far ? 'rgba(58,13,48,.8)' : INK;
  ctx.fillStyle = skin;
  ctx.strokeStyle = 'rgba(120,34,64,.8)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  taper(ctx, mx, my, 6.4, x1, y1, 3.6);
  ctx.stroke();
  ctx.fill();
  // 종 모양으로 늘어지는 소매의 안감
  const hang = 24 + Math.sin(f * 0.06) * 2;
  const low = Math.max(my, wy) + hang;
  // 팔을 곧게 들면 소매가 한 줄로 접히므로 뒤로 벌려 늘어뜨린다
  const spread = wy < my ? 11 * clamp(1 - Math.abs(wx - mx) / 16) : 0;
  const tip = mix(mx, wx, 0.35) - 3 - spread;
  ctx.fillStyle = grad.lining;
  ctx.beginPath();
  ctx.moveTo(wx, wy - 4.5);
  ctx.bezierCurveTo(wx + 5, wy + 4, wx + 1, low - 6, tip, low + 1);
  ctx.quadraticCurveTo(mx, my + 12, mx, my);
  ctx.fill();
  // 가는 윗소매와 겉소매를 한 덩어리로 잇는다
  ctx.fillStyle = far ? '#40205a' : grad.sleeve;
  ctx.strokeStyle = line;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  taper(ctx, x0, y0, 11, mx, my, 7.6);
  ctx.stroke();
  const bell = () => {
    ctx.beginPath();
    ctx.moveTo(mx + (my - y0) * 0.02, my - 3.8);
    ctx.quadraticCurveTo(mix(mx, wx, 0.5), mix(my, wy, 0.5) - 5, wx, wy - 4.5);
    ctx.bezierCurveTo(wx - 1, wy + 6, wx - 5, low - 8, tip, low);
    ctx.bezierCurveTo(mix(mx, tip, 0.8) - 4, low - 10, mx - 6, my + 9, mx - 3.8, my);
    ctx.closePath();
  };
  bell();
  ctx.stroke();
  ctx.fill();
  ctx.beginPath();
  taper(ctx, x0, y0, 11, mx, my, 7.6);
  ctx.fill();
  if (!far) {
    ctx.fillStyle = 'rgba(232,180,250,.32)'; // 소매에 닿는 빛
    ctx.beginPath();
    ribbon(ctx, [x0 + 2, y0 + 4, mix(x0, mx, 0.4) + 2, mix(y0, my, 0.4), mix(x0, mx, 0.7) + 2, mix(y0, my, 0.7), mx + 1, my], 0.6, 3);
    ribbon(ctx, [mx, my + 1, mix(mx, wx, 0.3), my + 6, mix(mx, tip, 0.8), low - 14, tip, low - 5], 0.6, 3);
    ctx.fill();
  }
  ctx.strokeStyle = far ? '#8a6434' : GOLD; // 소매 끝의 금실
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(wx, wy - 4.5);
  ctx.bezierCurveTo(wx - 1, wy + 6, wx - 5, low - 8, tip, low);
  ctx.stroke();

  ctx.save();
  ctx.translate(x1, y1);
  ctx.strokeStyle = 'rgba(140,46,72,.75)';
  ctx.fillStyle = skin;
  if (grip === null) {
    // 힘을 뺀 손. 손가락이 살짝 벌어져 내려온다
    ctx.rotate(Math.atan2(y1 - my, x1 - mx));
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    taper(ctx, -2, 0, 3.8, 3, 0.2, 4.6);
    for (const [y, l, end] of [[-1.7, 9.4, -1.6], [-0.5, 11.4, 0.2], [0.8, 11, 1.8], [1.8, 9, 3.2]]) taper(ctx, 3, y, 1.7, l, end, 0.9);
    taper(ctx, 0, -1.6, 1.8, 5, -4, 1);
    ctx.stroke();
    ctx.fill();
  } else {
    const a = rad(grip);
    ctx.rotate(a);
    // 손목이 오는 쪽에서 손가락이 자루를 넘어 감는다
    const side = (my - y1) * Math.cos(a) - (mx - x1) * Math.sin(a) < 0 ? -1 : 1;
    ctx.scale(1, side);
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.ellipse(0, 3.2, 5, 2.8, 0, 0, TAU);
    ctx.stroke();
    ctx.fill();
    for (let k = 0; k < 4; k++) {
      const x = -4 + k * 2.6;
      const long = k === 0 || k === 3 ? 3.4 : 4.2;
      ctx.beginPath();
      taper(ctx, x, 3.4, 2.4, x + 0.5, -long, 1.7);
      ctx.stroke();
      ctx.fill();
    }
    ctx.beginPath(); // 엄지
    taper(ctx, 4, 4, 2.4, 8.4, 0.4, 1.6);
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = '#c02440';
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.arc(-3.5 + k * 2.6, k === 0 || k === 3 ? -3.6 : -4.4, 0.75, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
  if (!far) {
    ctx.save();
    ctx.translate(x0, y0);
    still(r, 'shoulder', [-20, -28, 44, 40], () => shoulder(r.ctx, grad));
    ctx.restore();
  }
}

/** 어깨에 얹은 작은 장식. 잎처럼 휜 금빛 깃 하나와 둥근 천 */
function shoulder(ctx, grad) {
  const horn = new Path2D('M1 -6 C5 -8 9 -11 13 -16.5 C12.4 -11 10 -6 6.4 -2Z M5 -2.6 C9 -4 12 -6 15 -9 C14 -5 12 -1.4 8.4 1.4Z');
  const cap = new Path2D('M-8 4 C-9 -5 -3 -8 2 -7 C8 -6 10 0 8.4 6 Q0 1.6 -8 4Z');
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.stroke(horn);
  ctx.stroke(cap);
  ctx.fillStyle = '#e6c485';
  ctx.fill(horn);
  ctx.fillStyle = grad.corset;
  ctx.fill(cap);
  ctx.fillStyle = 'rgba(232,180,250,.35)';
  ctx.fill(new Path2D('M-3 -4 Q3 -6 6 0 Q2 -3 -3 -4Z'));
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1;
  ctx.stroke(new Path2D('M-8 4 Q0 1.6 8.4 6'));
}

/** 예고 중에는 날이 노랗게 달아오른다. */
function scythe(r, pose, charging) {
  const { ctx } = r;
  ctx.save();
  ctx.translate(pose.hx, pose.hy);
  ctx.rotate(rad(pose.a));
  ctx.scale(SCYTHE_SCALE, SCYTHE_SCALE);
  if (charging) greatScythe(r, 1.6, '#ffe45e');
  else greatScythe(r, 0.4);
  ctx.restore();
}
