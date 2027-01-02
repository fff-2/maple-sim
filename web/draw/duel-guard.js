// 대전의 막기: 누르고 있는 고리, 공격을 막아 낸 순간, 강공격에 뚫린 순간.
// 방패를 그리지 않고 몸으로 보인다. 막으면 버티는 몸에 청록 윤곽이 뜨며 칼이 튕겨 나가고, 뚫리면 고리가 끊겨 흩어진다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, ribbon, smooth, TAU } from './kit.js';
import { bodyPose, playerFigure, swingPose } from './player.js';

const INK = '#0a0709';
const TEAL = '#57e6d2';
const GOLD = '#ffd23e';
/** 막아 낸 순간과 뚫린 순간의 그림이 남는 프레임. 큰 그림은 10프레임 안에 걷히고 바닥의 자국과 조각만 남는다 */
export const BLOCK_LIFE = 26;
export const BREAK_LIFE = 17;
/** 고리의 반지름과 가운데의 높이 */
const RING = 46;
const CHEST = 36;
/** 윤곽을 뜨는 종이의 반지름 */
const SHEET = 100;

const ahead = (dir) => (dir > 0 ? 0 : Math.PI);

/** 지금 경로를 굵은 먹선을 두르고 칠한다. */
function inked({ ctx }, fill, alpha, line = 5) {
  ctx.globalAlpha = clamp(alpha);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = line;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** 누르고 있는 동안: 몸을 두르는 얇은 고리. 뒤의 공격을 가리지 않는다. age는 들기 시작한 뒤의 프레임 */
export function drawHeld(r, x, y, age) {
  const { ctx } = r;
  const open = easeOut(clamp(age / 6));
  const size = RING * (1.3 - 0.3 * open);
  ctx.beginPath();
  ctx.arc(x, y, size, 0, TAU);
  ctx.fillStyle = `rgba(87,230,210,${0.12 * open})`;
  ctx.fill();
  r.ellipse(x, y, size, size, INK, 7, 0.55 * open);
  r.ellipse(x, y, size, size, TEAL, 3, open);
}

// ── 몸의 반응 ──

/** 칼을 세워 받아 낸다 */
const BRACE = { legs: [[-13, -12, -21, -4], [11, -14, 15, -4]], hand: [21, -33, 0.1], free: [13, -29], sx: 1.07, sy: 0.9, lean: -0.13 };
/** 칼이 튕겨 팔이 뒤로 젖혀진다 */
const RECOIL = { legs: [[-9, -13, -15, -4], [8, -14, 9, -4]], hand: [-7, -58, -0.75], free: [15, -37], sx: 0.98, sy: 1.02, lean: -0.2 };
/** 막던 팔이 벌어지고 몸이 젖혀진다 */
const OPENED = { legs: [[-9, -13, -12, -4], [11, -16, 19, -8]], hand: [-14, -60, -1.15], free: [20, -52], sx: 0.97, sy: 1.04, lean: -0.34 };

const blend = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => blend(v, b[i], t)) : mix(a, b, t));

/** 지금 하던 자세에서 pose 쪽으로 k만큼 옮긴 사람 */
function posed(r, p, pose, k) {
  const now = bodyPose(r, p);
  const swing = p.act && swingPose(r, p.act, now);
  const from = { ...now, ...swing, lean: now.lean + (swing?.lean ?? 0) };
  const next = Object.fromEntries(Object.keys(pose).map((key) => [key, blend(from[key], pose[key], k)]));
  return { ...p, act: null, pose: next };
}

/** 막거나 막힌 사람의 자세와 밀린 거리. 그림만 움직인다. mine: 이 사람이 막은 쪽인지 */
export function react(r, p, { dir, broken, guardSkill: skill }, age, mine) {
  const still = { p, shift: 0, squash: 0 };
  if (p.fallen > 0 || p.crouching) return still;
  if (broken) {
    if (!mine || age >= 14) return still;
    const k = clamp((age + 1) / 2);
    return { p: { ...posed(r, p, OPENED, k), stun: 0, wince: true }, shift: -dir * 10 * easeOut(k), squash: 0 };
  }
  const k = clamp((age + 2) / 2) * (1 - smooth(clamp((age - 7) / 7)));
  if (k <= 0) return still;
  if (mine && p.act?.phase === 'startup' && p.act.skill !== skill) return still;
  if (mine) return { p: posed(r, p, BRACE, k), shift: -dir * 9 * k, squash: k };
  // 이미 다음 동작을 시작했으면 그것을 보여 준다
  if (p.act?.phase === 'startup' || !p.act) return still;
  return { p: posed(r, p, RECOIL, k), shift: dir * 5 * k, squash: 0 };
}

// ── 윤곽 ──

let sheet = null;

/** 사람을 종이 한 장에 뜬다. 발이 (0, 0)이다. */
function trace(r, p) {
  const size = Math.ceil(SHEET * 2 * r.k);
  sheet ??= makeCanvas(1, 1);
  if (sheet.width !== size) sheet.width = sheet.height = size;
  const own = sheet.getContext('2d');
  own.setTransform(1, 0, 0, 1, 0, 0);
  own.globalCompositeOperation = 'source-over';
  own.globalAlpha = 1;
  own.clearRect(0, 0, size, size);
  own.setTransform(r.k, 0, 0, r.k, size / 2, size / 2 + 40 * r.k);
  const { ctx } = r;
  r.ctx = own;
  try {
    playerFigure(r, p, 0, 0, 1);
  } finally {
    r.ctx = ctx;
  }
}

/** 종이의 사람을 한 가지 색으로 칠해 비스듬한 네 쪽으로 밀어 찍는다. 여덟 번 찍는 것보다 훨씬 가볍다 */
function around(ctx, color, x, y, far) {
  const own = sheet.getContext('2d');
  own.setTransform(1, 0, 0, 1, 0, 0);
  own.globalCompositeOperation = 'source-in';
  own.fillStyle = color;
  own.fillRect(0, 0, sheet.width, sheet.height);
  const d = far * 0.85;
  for (const [dx, dy] of [[-d, -d], [d, -d], [-d, d], [d, d]]) ctx.drawImage(sheet, x + dx - SHEET, y + dy - SHEET - 40, SHEET * 2, SHEET * 2);
}

/** 막아 낸 사람의 뒤에 깔리는 청록 윤곽 */
export function drawOutline(r, p, x, y, age) {
  const a = 1 - smooth(clamp((age - 2) / 6));
  if (a <= 0) return;
  const { ctx } = r;
  const w = 2 + 2 * (1 - easeOut(clamp(age / 6)));
  trace(r, p);
  ctx.globalAlpha = a * a;
  around(ctx, INK, x, y, w + 2);
  ctx.globalAlpha = a;
  around(ctx, TEAL, x, y, w);
  ctx.globalAlpha = 1;
}

// ── 바닥 ──

/** 버티며 밀려난 자국 */
export function drawSkid({ ctx }, { x, dir, ground, end }, age) {
  if (!ground) return;
  const back = -dir;
  const a = clamp((BLOCK_LIFE - age) / 12);
  ctx.lineCap = 'round';
  for (const [dx, dy, w] of [[20, 3, 4], [-12, 8, 3.2]]) {
    const from = x + back * (dx - 12);
    const to = end + back * (dx + 6);
    ctx.globalAlpha = 0.8 * a;
    ctx.beginPath();
    ctx.moveTo(from, FLOOR + dy);
    ctx.lineTo(to, FLOOR + dy);
    ctx.strokeStyle = INK;
    ctx.lineWidth = w + 2;
    ctx.stroke();
    ctx.strokeStyle = '#b9a9c4';
    ctx.lineWidth = w * 0.4;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ── 칼이 닿은 자리 ──

/** 칼이 닿은 곳: 세운 칼의 가운데 */
const touch = ({ x, y, dir }) => [x + dir * 17, y - 16];

/** 막힌 칼의 궤적: 칼 궤적과 같은 붓자국이 내려오다가 닿은 자리에서 꺾여 위로 튕긴다. */
function bounced({ ctx }, g, age) {
  const [x, y] = touch(g);
  const { dir } = g;
  const reach = clamp(Math.abs(g.from.x - x), 50, 190);
  const high = 62 + reach * 0.16;
  const gone = smooth(clamp((age - 1) / 7)); // 온 길은 뒤에서부터 지워진다
  const a = 1 - smooth(clamp((age - 3) / 5));
  if (a <= 0) return;
  const up = easeOut(clamp((age + 2) / 6));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 9; k++) {
    const o = k / 8; // 0은 바깥쪽의 굵고 밝은 결
    const w = k ? 3 + 4 * hash(k + 1) : 9;
    const far = reach * (1.35 - 0.6 * hash(k + 4) * o) * (1 - 0.8 * gone);
    const top = high * (1 - 0.45 * o) * (1 - 0.5 * gone);
    const [px, py] = [x + dir * 3 * o, y + 4 * o];
    const l = up * (100 - 40 * o * hash(k + 7));
    const [qx, qy] = [px + dir * l * (0.04 + 0.5 * o), py - l * (1 - 0.4 * o)];
    ctx.beginPath();
    ribbon(ctx, [px, py, px + dir * far * 0.2, py - top * 0.62, px + dir * far * 0.6, py - top, px + dir * far, py - top * 0.95], w * 0.7, w);
    ribbon(ctx, [px, py, mix(px, qx, 0.35), mix(py, qy, 0.35), mix(px, qx, 0.6), mix(py, qy, 0.6), qx, qy], w, w * 0.8);
    ctx.globalAlpha = a * mix(0.9, 0.35, o);
    ctx.fillStyle = k ? '#b9bff0' : '#fff';
    ctx.fill();
  }
  ctx.restore();
}

/** 부딪힌 자리의 뾰족한 불꽃. [각도, 길이]이고 때린 쪽(+x)으로 길다 */
const SPIKES = [[-1.62, 1.2], [-0.95, 0.75], [-0.3, 1], [0.35, 0.7], [0.95, 0.95], [1.62, 1.05], [2.5, 0.5], [3.7, 0.55]];

function spark({ ctx }, x, y, dir, size) {
  ctx.beginPath();
  for (const [i, [q, l]] of SPIKES.entries()) {
    const turn = (SPIKES[(i + 1) % SPIKES.length][0] - q + TAU) % TAU;
    for (const [at, d] of [[q, l], [q + turn / 2, 0.3]]) ctx.lineTo(x + dir * Math.cos(at) * d * size, y + Math.sin(at) * d * size);
  }
  ctx.closePath();
}

/** 막아 냈다: 칼이 닿은 한 점에서 작은 별이 튀고, 칼과 불꽃은 때린 쪽으로 되돌아간다. */
export function drawBlocked(r, g, age, calm) {
  const { ctx } = r;
  const [x, y] = touch(g);
  bounced(r, g, age);
  const s = calm ? 28 : [30, 36, 31, 25, 18, 12][age] ?? 0;
  const fade = calm ? clamp(1 - age / 9) : 1;
  if (s && fade > 0) {
    spark(r, x, y, g.dir, s);
    inked(r, TEAL, fade, Math.min(6, s / 4));
    spark(r, x, y, g.dir, s * 0.6);
    ctx.globalAlpha = fade;
    ctx.fillStyle = '#fff';
    ctx.fill();
  }
  const t = (age + 1) / 11;
  if (t < 0.8) {
    for (let k = 0; k < 3; k++) {
      const q = ahead(g.dir) + g.dir * ([-1.15, 0.5, 0.95][k]);
      const d = 20 + (24 + 20 * hash(k + 2)) * easeOut(t);
      const l = (20 + 8 * hash(k + 6)) * (1 - t);
      const [c, n] = [Math.cos(q), Math.sin(q)];
      ctx.beginPath();
      ribbon(ctx, [x + c * d, y + n * d, x + c * d, y + n * d, x + c * (d + l), y + n * (d + l), x + c * (d + l), y + n * (d + l)], 6 * (1 - t) + 1, 5 * (1 - t));
      inked(r, k % 2 ? '#fff' : TEAL, 1, 3.5);
    }
  }
  ctx.globalAlpha = 1;
}

/** 막기가 뚫렸다: 고리가 굵은 호로 끊겨 흩어진다. 얼굴을 가리지 않게 바깥으로만 날아간다. */
function shatter(r, { x, y, dir }, age) {
  const { ctx } = r;
  const back = ahead(-dir);
  const go = easeOut(clamp((age + 1) / 16));
  const fade = clamp((BREAK_LIFE - age) / 7);
  for (let k = 0; k < 6; k++) {
    const mid = (k / 6) * TAU + 0.5;
    const wide = 0.3 + 0.12 * hash(k + 3);
    const near = Math.cos(mid - back); // 1이면 등 쪽의 조각
    const fly = (16 + 24 * hash(k + 9) + 30 * Math.max(0, near)) * go;
    const cx = x + Math.cos(mid) * (RING + fly) - dir * (fly * 0.5 + 46 * go * clamp(0.6 - near)); // 모두 등 뒤로 간다
    const cy = y + Math.sin(mid) * (RING + fly) + 0.12 * age * age;
    if (cy > FLOOR + 4) continue;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((hash(k + 14) - 0.5) * 1.8 * go);
    ctx.translate(-Math.cos(mid) * RING, -Math.sin(mid) * RING);
    ctx.globalAlpha = fade;
    ctx.lineCap = 'butt';
    for (const [w, color, more] of [[14, INK, 0.06], [8, TEAL, 0]]) {
      ctx.beginPath();
      ctx.arc(0, 0, RING, mid - wide - more, mid + wide + more);
      ctx.strokeStyle = color;
      ctx.lineWidth = w * (1 - 0.35 * go);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/** 막기가 뚫렸다: 사람 앞에 그리는 끊긴 고리 */
export const drawBroken = shatter;

/** 강공격이 막던 몸을 비스듬히 끝까지 지나간다. 얼굴을 가리지 않게 사람 뒤에 그린다. */
export function drawPierce(r, { x, y, dir }, age, calm) {
  const { ctx } = r;
  const cut = calm ? clamp(1 - age / 10) : clamp(1 - (age - 2) / 7);
  if (cut > 0) {
    const long = easeOut(clamp((age + 2) / 4));
    const [x0, y0] = [x + dir * 70, y - 26];
    const [x1, y1] = [mix(x0, x - dir * 120, long), mix(y0, y + 40, long)];
    ctx.beginPath();
    const w = calm ? 18 : 24 * cut;
    ribbon(ctx, [x0, y0, mix(x0, x1, 0.3), mix(y0, y1, 0.3), mix(x0, x1, 0.7), mix(y0, y1, 0.7), x1, y1], 0, w);
    inked(r, GOLD, calm ? cut : 1, 6);
    ctx.beginPath();
    ribbon(ctx, [x0, y0, mix(x0, x1, 0.3), mix(y0, y1, 0.3), mix(x0, x1, 0.7), mix(y0, y1, 0.7), x1, y1], 0, w * 0.45);
    ctx.globalAlpha = calm ? cut : 1;
    ctx.fillStyle = '#fff';
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** 뚫린 순간 화면이 옆으로 밀렸다 돌아오는 거리 */
export const jolt = ({ dir }, age) => -dir * ([4, -3, 2, -1][age] ?? 0);
/** 뚫린 순간 무대가 어두워지는 정도. 멈춘 동안 두 사람만 보인다 */
export const hush = (age) => 0.55 * (1 - smooth(clamp((age - 5) / 6)));
