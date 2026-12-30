// 진 힐라의 몸과 낫. 발이 원점이고 오른쪽을 보며, 키는 관까지 약 230이다.
import { clamp, elbow, mix, rad, ribbon, smooth, still, taper, TAU } from './draw-kit.js';
import { cloak, greatScythe, hood } from './draw-reaper.js';

/** 평소에 드는 낫의 크기. 영혼베기 때는 같은 낫이 커진다 */
const SCYTHE_SCALE = 0.55;
const GOLD = '#d9ab55';

export function bossGradients(lin) {
  return {
    hairBack: lin(10, -200, -100, -10, '#8f1230', '#5a0a22', '#26040f'),
    hair: lin(20, -204, -92, -10, '#ff6a72', '#cf1c38', '#7a0c26', '#3a0614'),
    gown: lin(-58, -20, 46, -70, '#1a0a24', '#3b1846', '#5d2c62', '#2c1238'),
    lining: lin(0, -110, 0, 4, '#8e1734', '#4d0b20', '#22040f'),
    corset: lin(-20, -140, 24, -136, '#1e0b26', '#54265a', '#6d3468', '#2a1032'),
    flesh: lin(-10, -176, 24, -188, '#b98488', '#e6c4bd', '#fbe9e0'),
    sleeve: lin(0, -160, 0, -60, '#8a4688', '#5a2a62', '#351442'),
    bone: lin(0, -236, 0, -200, '#fff8e2', '#d9c9a0', '#8a6c4c'),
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
const BUST = [-60, -200, 120, 140];
const HEAD = [-44, -246, 100, 130];
const CALM = { sway: () => 0, flow: 0, rim: '#ff606e', flinch: 0 };
const stillCollar = (r) => still(r, 'collar', BUST, () => collar(r, CALM));
const stillTorso = (r) => still(r, 'torso', BUST, () => torso(r));
/** 얼굴과 관. 예고 중에는 눈빛이 다르다. */
const stillHead = (r, charging) =>
  still(r, charging ? 'head-charging' : 'head', HEAD, () => {
    head(r, CALM, charging);
    crown(r);
  });

/** 머리카락과 치마가 한 번 흔들리는 동안을 나눈 수. 되풀이되는 움직임이라 이만큼만 그려 두고 돌려 쓴다. */
const SWAYS = 32;
const BODY = [-140, -250, 215, 262];

function swayingBody(r, time, flinch, charging) {
  const step = Math.floor(((time * 0.05) / TAU) * SWAYS) % SWAYS;
  const q = (step / SWAYS) * TAU;
  const body = (rim, lit) => {
    const look = { sway: (k, amp) => Math.sin(q + k) * amp, flow: 0, rim, flinch: lit };
    r.ctx.lineJoin = 'round';
    backHair(r, look);
    stillCollar(r);
    gown(r, look);
    torso(r);
    arm(r, -13, -151, -30, -98, null, true);
  };
  still(r, `body-${step}`, BODY, () => body(CALM.rim, 0));
  if (flinch > 0) {
    // 맞은 순간에는 테두리가 밝은 그림을 겹친다
    const { ctx } = r;
    const base = ctx.globalAlpha;
    ctx.globalAlpha = base * clamp(flinch);
    still(r, `body-lit-${step}`, BODY, () => body('#ffecc8', 1));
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
  gown(r, look);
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
  if (!pose.grow && !flow && !bound) {
    swayingBody(r, time, flinch, charging);
    scythe(r, pose, charging);
    arm(r, 16, -150, pose.hx, pose.hy, pose.a, false);
    return;
  }
  if (pose.grow > 0) cloak(ctx, pose.grow, time, pose.flow);
  backHair(r, look);
  if (!(pose.grow > 0.4)) stillCollar(r); // 두건을 쓰면 가려진다
  gown(r, look);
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

// 뒷머리 가닥: [끝 x, 끝 y, 굽이, 폭]. 등을 따라 떨어지다가 끝에서 바깥으로 흐른다
const LOCKS = [
  [-124, -34, -10, 21], [-109, -10, 5, 25], [-90, -24, -5, 24], [-79, 1, 8, 25],
  [-60, -17, -4, 24], [-45, -3, 5, 22], [-27, -26, 0, 19],
];

/** 등 뒤로 길게 흐르는 머리카락. 어두운 안쪽, 붉은 겉, 빛나는 결의 순서로 쌓는다. */
function backHair({ ctx, grad }, { sway, flow, rim, flinch }) {
  const lock = (i, dx, dy, w, root) => {
    const [x, y, bend] = LOCKS[i];
    const u = i / (LOCKS.length - 1); // 0 가장 바깥, 1 몸 쪽
    const wave = sway(i * 0.9, 5);
    const ex = x + dx + sway(i * 0.9 - 0.8, 9) + flow * 40;
    const ey = y + dy + sway(i * 1.3, 4) - Math.abs(flow) * 10;
    ribbon(ctx, [
      mix(-10, 2, u) + dx * 0.25, -196 + dx * 0.1, mix(-54, -20, u) + bend + dx, -170,
      mix(-40, -14, u) - bend + wave + dx + flow * 16, -74 + dy, ex, ey,
    ], root, w);
  };
  ctx.beginPath();
  LOCKS.forEach((l, i) => lock(i, 0, 0, l[3] * 1.35, 20));
  ctx.strokeStyle = rim;
  ctx.lineWidth = 3 + flinch * 4;
  ctx.stroke();
  ctx.fillStyle = grad.hairBack;
  ctx.fill();
  // 겉 가닥은 두 겹으로 나눠, 앞 가닥이 뒤 가닥에 그늘을 드리운다
  for (const odd of [1, 0]) {
    ctx.beginPath();
    LOCKS.forEach((l, i) => i % 2 === odd && lock(i, 1, -3, l[3], 12));
    ctx.strokeStyle = 'rgba(44,3,16,.75)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.fillStyle = grad.hair;
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(66,4,22,.5)';
  ctx.beginPath();
  LOCKS.forEach((l, i) => lock(i, 6, -10, 3.4, 0.5));
  ctx.fill();
  ctx.fillStyle = 'rgba(255,168,152,.6)';
  ctx.beginPath();
  LOCKS.forEach((l, i) => i % 3 !== 2 && lock(i, i ? -4 : 5, i ? -22 : -4, 2.3, 0.5));
  ctx.fill();
}

/** 목 뒤로 세운 깃 */
function collar({ ctx, grad }, { rim }) {
  ctx.fillStyle = grad.lining;
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-16, -152);
  ctx.quadraticCurveTo(-30, -172, -31, -194);
  ctx.quadraticCurveTo(-14, -180, 2, -164);
  ctx.quadraticCurveTo(20, -170, 37, -187);
  ctx.quadraticCurveTo(35, -166, 23, -151);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = rim;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (const [x, y] of [[-24, -184], [-16, -178], [29, -180], [23, -174]]) {
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x * 0.6 + 2, y + 14, 3, -154);
  }
  ctx.globalAlpha *= 0.5;
  ctx.stroke();
  ctx.globalAlpha *= 2;
}

/** 드레스: 갈라진 겉치마 사이로 붉은 안치마가 보이고, 밑단은 해져 있다. */
function gown({ ctx, grad }, { sway, rim, flinch }) {
  const hem = [];
  for (let i = 0; i <= 7; i++) hem.push([-68 + i * 18.6 + sway(i * 0.9 + 1, 4), (i % 2 ? -5 : 2) + Math.sin(i * 2.4) * 2]);
  const skirt = (drop, grow) => {
    ctx.beginPath();
    ctx.moveTo(-13, -123);
    ctx.bezierCurveTo(-30, -96, -50 - grow, -52, hem[0][0] - grow, hem[0][1] + drop);
    for (let i = 1; i < hem.length; i++) {
      const [[x0, y0], [x1, y1]] = [hem[i - 1], hem[i]];
      // 찢긴 자락: 안쪽으로 파였다가 뾰족하게 떨어진다
      ctx.quadraticCurveTo(x0 + 6, y0 - 13 + drop, mix(x0, x1, 0.6), mix(y0, y1, 0.5) - 15 + drop);
      ctx.quadraticCurveTo(x1 - 4, y1 - 9 + drop, x1, y1 + drop);
    }
    ctx.bezierCurveTo(48 + grow, -52, 28, -96, 18, -123);
    ctx.closePath();
  };
  ctx.fillStyle = grad.lining;
  skirt(3, 2);
  ctx.fill();
  skirt(-2, 0);
  ctx.strokeStyle = flinch > 0 ? rim : '#c0608f';
  ctx.lineWidth = 2.4 + flinch * 3;
  ctx.stroke();
  ctx.fillStyle = grad.gown;
  ctx.fill();

  // 주름: 허리에서 퍼지는 어두운 골과 밝은 결
  const fold = (x, w) => ribbon(ctx, [x * 0.2, -116, x * 0.36, -90, x * 0.74, -52, x + sway(x, 3), -13], 1, w);
  ctx.fillStyle = 'rgba(9,2,15,.6)';
  ctx.beginPath();
  for (const x of [-54, -40, -25, 40]) fold(x, 9);
  ctx.fill();
  ctx.fillStyle = 'rgba(224,150,214,.3)';
  ctx.beginPath();
  for (const x of [-47, -32, -17, 34, 48]) fold(x, 4);
  ctx.fill();

  // 앞트임: 붉은 안감과 금빛 단
  const [l, m] = [sway(2, 3) - 9, sway(2.4, 3) + 25];
  ctx.fillStyle = grad.lining;
  ctx.beginPath();
  ctx.moveTo(2, -116);
  ctx.quadraticCurveTo(-1, -62, l, -14);
  ctx.quadraticCurveTo(l + 9, -22, (l + m) / 2, -9);
  ctx.quadraticCurveTo(m - 8, -22, m, -13);
  ctx.quadraticCurveTo(13, -62, 4, -116);
  ctx.fill();
  ctx.fillStyle = 'rgba(20,2,10,.55)';
  ctx.beginPath();
  ribbon(ctx, [3, -112, 4, -80, 5, -50, (l + m) / 2 + 2, -12], 1, 7);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.moveTo(2, -116);
  ctx.quadraticCurveTo(-1, -62, l, -14);
  ctx.moveTo(4, -116);
  ctx.quadraticCurveTo(13, -62, m, -13);
  ctx.stroke();
  // 단을 따라 놓은 자수
  ctx.fillStyle = 'rgba(232,194,122,.75)';
  ctx.beginPath();
  for (let k = 1; k < 6; k++) {
    const u = k / 6;
    const y = mix(-112, -18, u);
    for (const x of [mix(1, l, u * u) - 4.5, mix(5, m, u * u) + 4.5]) {
      ctx.moveTo(x, y - 3);
      ctx.lineTo(x + 1.6, y);
      ctx.lineTo(x, y + 3);
      ctx.lineTo(x - 1.6, y);
    }
  }
  ctx.fill();

  // 허리에 늘어뜨린 사슬
  ctx.strokeStyle = '#b98a45';
  ctx.lineWidth = 1.3;
  ctx.setLineDash([2.6, 1.5]);
  ctx.beginPath();
  ctx.moveTo(-13, -119);
  ctx.quadraticCurveTo(-20, -94 + sway(0, 1.5), 3, -114);
  ctx.moveTo(4, -114);
  ctx.quadraticCurveTo(20, -98 + sway(1, 1.5), 17, -119);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** 코르셋과 목, 어깨 */
function torso({ ctx, grad }) {
  // 목과 가슴 위
  ctx.fillStyle = grad.flesh;
  ctx.beginPath();
  ctx.moveTo(-1, -176);
  ctx.quadraticCurveTo(-1, -163, -17, -156);
  ctx.quadraticCurveTo(-19, -146, -12, -140);
  ctx.lineTo(17, -140);
  ctx.quadraticCurveTo(25, -148, 23, -156);
  ctx.quadraticCurveTo(12, -161, 11, -174);
  ctx.fill();
  ctx.fillStyle = 'rgba(96,30,52,.45)'; // 턱 밑 그늘
  ctx.beginPath();
  ctx.moveTo(-1, -175);
  ctx.quadraticCurveTo(8, -162, 11, -169);
  ctx.lineTo(11, -175);
  ctx.fill();
  ctx.strokeStyle = 'rgba(130,60,76,.5)'; // 쇄골
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-11, -154);
  ctx.quadraticCurveTo(-3, -153, 2, -150);
  ctx.moveTo(19, -154);
  ctx.quadraticCurveTo(11, -154, 7, -150);
  ctx.stroke();

  ctx.fillStyle = grad.corset;
  ctx.beginPath();
  ctx.moveTo(-14, -117);
  ctx.quadraticCurveTo(-13, -132, -18, -148);
  ctx.quadraticCurveTo(-7, -153, 3, -143);
  ctx.quadraticCurveTo(13, -154, 23, -148);
  ctx.quadraticCurveTo(24, -132, 18, -117);
  ctx.quadraticCurveTo(2, -111, -14, -117);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-18, -148);
  ctx.quadraticCurveTo(-7, -153, 3, -143);
  ctx.quadraticCurveTo(13, -154, 23, -148);
  ctx.stroke();
  // 코르셋의 뼈대와 끈
  ctx.strokeStyle = 'rgba(12,3,18,.5)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (const x of [-11, -5, 12, 18]) {
    ctx.moveTo(x, -146);
    ctx.quadraticCurveTo(x * 0.75, -130, x * 0.86, -116);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(240,206,130,.85)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 0; k < 5; k++) {
    ctx.moveTo(-0.5, -139 + k * 4);
    ctx.lineTo(7, -136 + k * 4);
    ctx.moveTo(7, -139 + k * 4);
    ctx.lineTo(-0.5, -136 + k * 4);
  }
  ctx.stroke();

  // 허리띠와 보석
  ctx.strokeStyle = '#6b4622';
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.moveTo(-14, -119);
  ctx.quadraticCurveTo(2, -112.5, 18, -119);
  ctx.stroke();
  ctx.strokeStyle = '#ecc674';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-14, -120.5);
  ctx.quadraticCurveTo(2, -114, 18, -120.5);
  ctx.stroke();
  gem(ctx, 3, -115.5, 4.2);
  // 목걸이
  ctx.fillStyle = '#1c0816';
  ctx.beginPath();
  ctx.moveTo(-2, -168);
  ctx.quadraticCurveTo(5, -164, 11, -167);
  ctx.lineTo(11.5, -163.5);
  ctx.quadraticCurveTo(4, -160, -3, -164);
  ctx.fill();
  gem(ctx, 5.5, -158.5, 2.9);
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

function head({ ctx, grad }, { sway, flow }, charging) {
  // 앞쪽으로 비스듬히 본 얼굴. 이마는 넓고 턱은 뾰족하다
  const outline = new Path2D('M-9 -199 C-4 -209 15 -210 21 -200 C22.8 -194 22.4 -187 20.4 -181.5 C18.6 -176 15.4 -171 11.4 -167.4 Q9.4 -165.8 7.2 -167.2 C2 -170.4 -3.4 -175.6 -6.4 -182 C-9 -187.4 -10 -193.6 -9 -199Z');
  ctx.strokeStyle = '#3a0c22';
  ctx.lineWidth = 1.8;
  ctx.stroke(outline);
  ctx.fillStyle = grad.flesh;
  ctx.fill(outline);
  ctx.save();
  ctx.clip(outline);
  // 머리카락이 드리운 그늘과 뒤쪽 볼, 턱 밑
  ctx.fillStyle = 'rgba(112,34,74,.42)';
  ctx.fill(new Path2D('M-14 -212 L26 -212 L24 -196 C17 -200 10 -200 4 -196 C-1 -192 -3 -186 -1 -178 C1 -173 4 -170 7 -166 L-14 -166Z'));
  // 눈가의 짙은 화장
  ctx.fillStyle = 'rgba(96,10,46,.55)';
  ctx.fill(new Path2D('M-3.4 -190 C0 -194 7 -193.4 10.4 -187 C6.4 -183 0 -183 -3.4 -190Z M13 -187 C14.4 -192.6 19 -193.4 22 -190.4 C21 -184.6 16 -183 13 -187Z'));
  ctx.restore();
  // 두 눈. 예고 중에는 노랗게 빛난다
  const [white, iris, spark] = charging ? ['#fff3a8', '#ffb400', '#fffbe0'] : ['#ffe2da', '#f01434', '#ffd0c8'];
  for (const [eye, x, y, rx] of [
    ['M-1.6 -187.6 C1.4 -191.6 6.6 -191 9.4 -186.4 C6 -183.8 1.4 -184.2 -1.6 -187.6Z', 4.6, -187.4, 2.1],
    ['M13.8 -186.6 C15.4 -190.8 18.8 -191.2 21 -188.8 C20 -184.8 16.6 -184 13.8 -186.6Z', 17.2, -187.6, 1.7],
  ]) {
    const shape = new Path2D(eye);
    ctx.fillStyle = white;
    ctx.fill(shape);
    ctx.save();
    ctx.clip(shape);
    ctx.fillStyle = iris;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, 2.9, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#2a0310';
    ctx.beginPath();
    ctx.ellipse(x, y, rx * 0.36, 2.3, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = spark;
    ctx.fillRect(x - 1.3, y - 1.9, 1, 1);
  }
  // 위로 치켜 올라간 속눈썹과 눈썹
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#25040f';
  ctx.lineWidth = 1.7;
  ctx.stroke(new Path2D('M-4.4 -190.6 C0 -192.6 6.4 -191.8 9.8 -186.2 M13.4 -186.4 C15.2 -191.4 19 -192 22 -190.6'));
  ctx.strokeStyle = '#7c0f2a';
  ctx.lineWidth = 1.5;
  ctx.stroke(new Path2D('M-3.6 -196.4 C0.4 -198.4 6 -197 10 -192.8 M13.6 -192.8 C16 -196.4 19 -197.2 21.4 -196.2'));
  // 코와 입
  ctx.strokeStyle = 'rgba(122,40,66,.75)';
  ctx.lineWidth = 1;
  ctx.stroke(new Path2D('M12.6 -186 C13.2 -183 14.6 -181 14.2 -179.4 L11.6 -178.8'));
  ctx.fillStyle = '#a30f30';
  ctx.fill(new Path2D('M6.4 -174.2 C8.6 -176 10.4 -176 11.4 -175.2 C12.6 -176 14.4 -175.8 15.8 -174.6 C13.8 -171.8 9.2 -171.2 6.4 -174.2Z'));
  ctx.strokeStyle = '#4a0618';
  ctx.lineWidth = 0.9;
  ctx.stroke(new Path2D('M5.6 -174.4 C9 -173.4 13 -173.4 16.4 -175'));
  ctx.lineCap = 'butt';

  // 앞머리: 이마에서 갈라져 뺨과 어깨 앞으로 흐른다
  const s = sway(2, 3) + flow * 8;
  ctx.fillStyle = grad.hairBack;
  ctx.beginPath();
  ribbon(ctx, [-6, -200, -20, -186, -18, -160, -14 + s, -126], 16, 16);
  ctx.fill();
  ctx.fillStyle = grad.hair;
  ctx.beginPath();
  ctx.moveTo(12, -205);
  ctx.quadraticCurveTo(6, -213, -4, -211);
  ctx.quadraticCurveTo(-21, -207, -21, -184);
  ctx.quadraticCurveTo(-21, -168, -13, -154);
  ctx.quadraticCurveTo(-12, -170, -7, -180);
  ctx.quadraticCurveTo(-5, -193, 3, -197);
  ctx.quadraticCurveTo(9, -200, 12, -205);
  ctx.moveTo(10, -206);
  ctx.quadraticCurveTo(16, -212, 22, -205);
  ctx.quadraticCurveTo(26.5, -198, 24.6, -188);
  ctx.quadraticCurveTo(21.6, -198, 10, -206);
  ctx.fill();
  ctx.beginPath();
  ribbon(ctx, [-9, -192, -14, -172, -7, -152, -10 + s, -131], 9, 9);
  ribbon(ctx, [21, -202, 28, -190, 23, -174, 24 + s * 0.4, -156], 6, 5);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,190,174,.7)';
  ctx.beginPath();
  ribbon(ctx, [8, -207, -8, -207, -15, -192, -14, -172], 1, 3.6);
  ribbon(ctx, [2, -203, -7, -198, -9, -186, -10, -174], 1, 2);
  ribbon(ctx, [-6, -184, -11, -170, -6, -154, -9 + s, -138], 1, 2);
  ctx.fill();
}

/** 뼈로 만든 관 */
function crown({ ctx, grad }) {
  for (const [x, h, w, bend] of [[-12, 17, 4.2, -5], [-3, 23, 4.6, -3], [6, 30, 5, 1], [14, 20, 4.2, 4], [20, 12, 3, 5]]) {
    const y = -203 - Math.cos(x * 0.09) * 3;
    ctx.fillStyle = grad.bone;
    ctx.strokeStyle = '#4c3024';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - w, y + 1);
    ctx.quadraticCurveTo(x - w * 0.6, y - h * 0.5, x + bend, y - h);
    ctx.quadraticCurveTo(x + w * 0.9, y - h * 0.45, x + w, y + 1);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(92,52,44,.5)'; // 그늘진 면
    ctx.beginPath();
    ctx.moveTo(x - w, y + 1);
    ctx.quadraticCurveTo(x - w * 0.6, y - h * 0.5, x + bend, y - h);
    ctx.quadraticCurveTo(x - w * 0.1, y - h * 0.4, x - w * 0.1, y + 1);
    ctx.fill();
  }
  ctx.strokeStyle = '#5a3a20';
  ctx.lineWidth = 5;
  const band = () => {
    ctx.beginPath();
    ctx.moveTo(-17, -200);
    ctx.quadraticCurveTo(4, -210, 22.5, -201);
    ctx.stroke();
  };
  band();
  ctx.strokeStyle = '#f0cd80';
  ctx.lineWidth = 2.4;
  band();
  gem(ctx, 6, -205.5, 2.8);
  gem(ctx, -7, -204.5, 1.9);
  gem(ctx, 17, -203.6, 1.9);
}

/** 팔. 낫을 쥔 쪽(grip은 자루의 각도)은 손가락이 자루를 감싼다. */
function arm(r, x0, y0, x1, y1, grip, far) {
  const { ctx, grad, f } = r;
  const [mx, my] = elbow(x0, y0, x1, y1);
  const [wx, wy] = [mix(mx, x1, 0.62), mix(my, y1, 0.62)]; // 소매 끝
  const skin = far ? '#b98a8c' : '#efd2c8';
  ctx.fillStyle = skin;
  ctx.beginPath();
  taper(ctx, mx, my, 8, x1, y1, 5);
  ctx.fill();
  // 늘어지는 소매의 안감
  const hang = 25 + Math.sin(f * 0.06) * 2;
  const low = Math.max(my, wy) + hang;
  ctx.fillStyle = grad.lining;
  ctx.beginPath();
  ctx.moveTo(wx, wy - 6);
  ctx.quadraticCurveTo(wx + 5, wy + 6, mix(mx, wx, 0.72), low + 2);
  ctx.quadraticCurveTo(mx, my + 12, mx, my);
  ctx.fill();
  // 겉소매
  ctx.fillStyle = far ? '#3b1a48' : grad.sleeve;
  ctx.strokeStyle = far ? 'rgba(150,70,130,.8)' : '#c26a9a';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  taper(ctx, x0, y0, 13, mx, my, 10);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(mx + (my - y0) * 0.02, my - 5);
  ctx.quadraticCurveTo(mix(mx, wx, 0.5), mix(my, wy, 0.5) - 7, wx, wy - 6);
  ctx.quadraticCurveTo(wx - 5, wy + 8, mix(mx, wx, 0.45) - 3, low);
  ctx.quadraticCurveTo(mx - 7, my + 14, mx - 5, my + 1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = far ? '#8a6434' : GOLD; // 소매 끝의 금빛 단
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(wx, wy - 6);
  ctx.quadraticCurveTo(wx - 5, wy + 8, mix(mx, wx, 0.45) - 3, low);
  ctx.stroke();

  ctx.save();
  ctx.translate(x1, y1);
  if (grip === null) {
    ctx.rotate(Math.atan2(y1 - my, x1 - mx));
    ctx.fillStyle = skin;
    ctx.beginPath();
    taper(ctx, -2, 0, 6.5, 4, 0.5, 5);
    for (const [y, l] of [[-2, 9], [0, 10.5], [2, 9]]) taper(ctx, 3, y, 2.4, l, y * 1.5, 1.4);
    ctx.fill();
  } else {
    ctx.rotate(rad(grip));
    ctx.fillStyle = skin;
    ctx.beginPath();
    taper(ctx, -4, 0, 9.5, 4, 0, 9);
    ctx.fill();
    // 자루를 감싼 손가락과 붉은 손톱
    for (let k = 0; k < 4; k++) {
      const x = -4.8 + k * 3.2;
      ctx.fillStyle = '#f7ded4';
      ctx.beginPath();
      taper(ctx, x, -4.6, 2.7, x + 0.4, 4.4, 2.3);
      ctx.fill();
      ctx.fillStyle = '#b01a34';
      ctx.beginPath();
      ctx.arc(x + 0.5, 5.2, 1.2, 0, TAU);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(120,50,66,.6)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      ctx.moveTo(-3.2 + k * 3.2, -5);
      ctx.lineTo(-2.9 + k * 3.2, 4.6);
    }
    ctx.stroke();
  }
  ctx.restore();
  if (!far) {
    ctx.save();
    ctx.translate(x0, y0);
    still(r, 'shoulder', [-20, -28, 44, 40], () => shoulder(r.ctx, grad, 0, 0));
    ctx.restore();
  }
}

/** 어깨를 덮는 뼈 장식 */
function shoulder(ctx, grad, x, y) {
  ctx.fillStyle = '#d8c79e';
  ctx.strokeStyle = '#4c3024';
  ctx.lineWidth = 1;
  for (const [dx, dy, tx, ty] of [[-5, -1, -12, -17], [1, -4, 1, -21], [6, -1, 14, -15]]) {
    ctx.beginPath();
    ctx.moveTo(x + dx - 3.6, y + dy);
    ctx.quadraticCurveTo(x + dx - 3 + tx * 0.1, y + ty * 0.6, x + tx, y + ty);
    ctx.quadraticCurveTo(x + dx + 3 + tx * 0.2, y + ty * 0.45, x + dx + 3.6, y + dy);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = grad.corset;
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x - 10, y + 5);
  ctx.quadraticCurveTo(x - 9, y - 8, x + 1, y - 8);
  ctx.quadraticCurveTo(x + 11, y - 7, x + 10, y + 6);
  ctx.quadraticCurveTo(x, y + 1, x - 10, y + 5);
  ctx.fill();
  ctx.stroke();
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
