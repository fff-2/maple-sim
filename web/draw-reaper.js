// 영혼베기 연출: 보스가 어둠을 두르고 떠올라 큰 낫으로 맵을 벤다.
// 모든 그림을 낫까지 남은 프레임으로만 계산해, 배속과 일시정지, 되감기에서도 같은 모습이 나온다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, rad, smooth, still, sy, TAU, track, VIEW_H } from './draw-kit.js';

/** 준비를 시작하는 때, 떠오르는 때, 흩어지기 시작하는 때, 끝나는 때. 0이 해골이 사라지는 프레임이다. */
const GATHER = -90;
const RISE = -46;
const FADE = 46;
const END = 86;
/** 돌아올 때 연기가 모이는 프레임 */
const RETURN = 26;

// 시간표 [프레임, 값]. 몸이 먼저 돌고 손과 낫이 뒤따른다.
/** 낫 자루의 각도(도). 90이면 화면 앞쪽을 향한다. 벤 뒤에는 조금 지나쳤다가 돌아온다 */
const ANGLE = [[RISE, -80], [-24, -160], [-11, -173], [-7, -150], [-4, -82], [-2, 5], [0, 90], [2, 150], [4, 184], [9, 214], [18, 204], [END, 208]];
/** 낫이 지나는 면을 눕힌 정도. 1이면 정면에서 본 것, 작을수록 바닥처럼 누웠다 */
const FLAT = [[-8, 1], [-2, 0.66], [0, 0.5], [8, 0.42]];
const TILT = [[-8, 0], [0, -9], [8, -11]];
const SIZE = [[RISE, 0.55], [-22, 1.3], [-9, 1.38], [-2, 1.95], [0, 2.2], [4, 2.25], [11, 1.9], [END, 1.8]];
const BODY = [[RISE, 1], [-22, 1.8], [-9, 1.86], [0, 2.08], [9, 2], [END, 2.1]];
const LIFT = [[RISE, 5], [-22, 108], [-10, 122], [0, 88], [10, 96], [END, 150]];
const LEAN = [[RISE, 0], [-22, -12], [-10, -16], [-3, 9], [1, 20], [9, 21], [20, 13], [END, 11]];
const HAND_X = [[RISE, 40], [-22, 4], [-10, -6], [-3, 30], [0, 46], [6, -2], [END, -4]];
const HAND_Y = [[RISE, -104], [-22, -152], [-10, -157], [0, -126], [6, -118], [END, -116]];
/** 망토와 머리카락이 쏠리는 정도. 몸보다 늦게 따라온다 */
const FLOW = [[-14, 0], [-6, 0.5], [3, -1.3], [9, -1], [18, 0.6], [30, -0.15], [40, 0]];

/** 낫 자루의 길이 (낫을 그리는 단위) */
const REACH = 236;

/** 영혼베기까지의 프레임. 베기 전은 음수, 벤 프레임이 0. 연출 밖이면 `null`. */
export function reaperTime({ boss, gimmick }, def) {
  if (!def?.scythe_away || !(gimmick?.scythe_left >= 0)) return null;
  if (boss.away > 0) return def.scythe_away - boss.away <= END ? def.scythe_away - boss.away : null;
  return -gimmick.scythe_left >= GATHER ? -gimmick.scythe_left : null;
}

/** 떠올라 있는 동안인지 */
export const rising = (t) => t !== null && t >= RISE;

/** 어둠을 두른 정도 0..1 */
export const shroud = (t) => (t === null ? 0 : smooth(clamp((t - GATHER) / (RISE - GATHER))));

/** 배경만 어둡게 덮는다. 이 위에 그리는 예고선과 실은 오히려 더 잘 보인다. */
export function drawVeil(r, t) {
  if (t === null) return;
  const a = t < 0 ? shroud(t) : 1 - smooth(clamp((t - 30) / (END - 30)));
  const { ctx } = r;
  ctx.globalAlpha = 0.72 * a;
  ctx.fillStyle = '#07030c';
  ctx.fillRect(r.left, -r.cam.y, r.viewW, VIEW_H);
  ctx.globalAlpha = 1;
}

/**
 * 떠오른 동안에도 판정은 제자리에 있다. 그 자리를 알리는 고리와 어두운 기둥.
 * 사신은 맞는 대상이 아니므로 고리를 두지 않는다.
 */
function drawMark(r, x, a) {
  const { ctx } = r;
  const { width, height } = r.boss.body;
  // 빛을 세로로 늘여 가장자리가 흐린 기둥으로 만든다
  ctx.globalAlpha = 0.75 * a;
  ctx.drawImage(r.glow.red, 0, 0, 128, 64, x - width * 0.6, sy(height * 1.05), width * 1.2, height * 1.05);
  r.ellipse(x, FLOOR + 3, width / 2, 14, '#ff8a86', 4, 0.9 * a);
  for (let k = 0; k < 5; k++) {
    const p = (hash(k) + r.f * 0.02) % 1;
    r.drawGlow('smoke', x + (hash(k + 3) - 0.5) * width * 0.8, sy(20 + p * height), 44, 0.7 * a * Math.sin(p * Math.PI));
  }
}

/** 떠오를 때는 자리만 남기고, 끝나면 연기 속에서 돌아온다. 보스를 그릴 불투명도를 돌려준다. */
export function drawReturn(r, boss, grow) {
  if (r.reaper !== null) {
    const up = clamp((r.reaper - RISE) / 10);
    if (up > 0) drawMark(r, boss.actor.x, up);
    return 1 - up;
  }
  const guard = r.boss.gimmick?.scythe_guard ?? 0;
  const age = guard - boss.guard;
  if (!(boss.guard > 0) || age >= RETURN || grow > 0) return 1;
  const p = clamp(age / RETURN);
  for (let k = 0; k < 12; k++) {
    const q = hash(k) * TAU + p * 2;
    const d = (1 - p) * (70 + hash(k + 9) * 90);
    const [x, y] = [boss.actor.x + Math.cos(q) * d, sy(30 + hash(k + 4) * 170) + Math.sin(q) * d * 0.4];
    r.drawGlow('smoke', x, y, 62, 0.85 * (1 - p));
    if (k % 3 === 0) r.drawGlow('red', x, y, 26, 0.6 * (1 - p));
  }
  return smooth(p);
}

/** t에서의 자세. `map`은 낫의 좌표를 월드로 옮기는 행렬 [a, b, c, d, e, f]다. */
function poseAt(r, t, actor) {
  const dir = actor.facing < 0 ? -1 : 1;
  const go = smooth(clamp((t - RISE) / 26));
  const x = mix(actor.x, r.left + r.viewW / 2 - dir * 30, go);
  const y = FLOOR - track(LIFT, t) - Math.sin(t * 0.05) * 3;
  const body = track(BODY, t);
  const lean = rad(track(LEAN, t));
  const [hx, hy] = [track(HAND_X, t), track(HAND_Y, t)];
  const [c, s] = [Math.cos(lean), Math.sin(lean)];
  const hand = [x + dir * body * (hx * c - hy * s), y + body * (hx * s + hy * c)];
  // 좌우 뒤집기 · 면의 기울기 · 눕히기 · 자루의 각도 순서로 곱한다
  // 보이는 폭이 좁으면 낫도 줄여 화면 안에서 휘두른다
  const size = track(SIZE, t) * mix(1, clamp(r.viewW / 1366, 0.72, 1.25), go);
  const flat = track(FLAT, t);
  const [ta, a] = [rad(track(TILT, t)), rad(track(ANGLE, t))];
  const spin = (ux, uy) => [dir * size * (ux * Math.cos(ta) - uy * flat * Math.sin(ta)), size * (ux * Math.sin(ta) + uy * flat * Math.cos(ta))];
  const map = [...spin(Math.cos(a), Math.sin(a)), ...spin(-Math.sin(a), Math.cos(a)), ...hand];
  return { dir, x, y, body, lean, hx, hy, map };
}

const mix2 = (p, q, k) => [mix(p[0], q[0], k), mix(p[1], q[1], k)];
const put = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

/** 떠올라서 베고 흩어지는 보스 */
export function drawReaper(r, t, actor) {
  if (t === null || t < RISE) return;
  const pose = poseAt(r, t, actor);
  const gone = smooth(clamp((t - FADE) / (END - FADE)));
  const show = clamp((t - RISE) / 10) * (1 - smooth(clamp(gone * 2.6 - 1.6)));
  drawEclipse(r, [pose.x, pose.y - 120 * pose.body], clamp((t - RISE) / 26) * (1 - smooth(clamp(gone * 1.5))));
  drawEmbers(r, t, pose);
  if (t < 0) drawSlash(r, t, actor);
  const figure = () => {
    onBody(r, pose, () => r.bossFigure({ hx: 0, hy: 0, a: 0, grow: 1, bare: true, flow: track(FLOW, t) }, r.f, false, false));
    if (t >= 0) drawSlash(r, t, actor);
    r.ctx.save();
    r.ctx.transform(...pose.map);
    greatScythe(r, clamp((t + 30) / 16) * (1 - clamp((t - 14) / 30)));
    r.ctx.restore();
    // 소매와 손은 자루 위에 온다
    onBody(r, pose, () => {
      sleeve(r.ctx, -12, -152, ...toBody(pose, put(pose.map, -62 / (1 + 0.6 * clamp((t + 8) / 8)), 3)));
      sleeve(r.ctx, 15, -152, pose.hx, pose.hy);
    });
  };
  if (show < 1 || gone > 0) asOne(r, figure, show, () => erode(r, pose, gone));
  else figure();

  if (t < RISE + 18 || gone > 0) drawSmoke(r, t, pose, gone);
  drawGlint(r, t, pose);
}

/** 몸의 좌표(발이 원점, 오른쪽을 본다)에서 그린다. */
function onBody(r, pose, paint) {
  const { ctx } = r;
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.scale(pose.dir * pose.body, pose.body);
  ctx.rotate(pose.lean);
  ctx.globalAlpha = 1;
  paint();
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** 월드의 점을 몸의 좌표로 옮긴다. */
function toBody(pose, [wx, wy]) {
  const [dx, dy] = [((wx - pose.x) * pose.dir) / pose.body, (wy - pose.y) / pose.body];
  const [c, s] = [Math.cos(pose.lean), Math.sin(pose.lean)];
  return [dx * c + dy * s, dy * c - dx * s];
}

/**
 * 여러 겹의 그림을 한 장으로 합친 뒤 투명하게 얹는다. 그냥 투명하게 그리면 겹친 안쪽이 비친다.
 * 흐려지는 동안에만 쓰므로 절반 크기로 그려 비용을 줄인다.
 */
function asOne(r, paint, alpha, after) {
  if (alpha <= 0) return;
  const { ctx } = r;
  const w = Math.ceil(r.canvas.width / 2);
  const h = Math.ceil(r.canvas.height / 2);
  if (r.spare?.width !== w || r.spare.height !== h) r.spare = makeCanvas(w, h);
  const layer = r.spare.getContext('2d');
  layer.setTransform(1, 0, 0, 1, 0, 0);
  layer.globalCompositeOperation = 'source-over';
  layer.globalAlpha = 1;
  layer.clearRect(0, 0, w, h);
  const m = ctx.getTransform();
  layer.setTransform(m.a / 2, m.b / 2, m.c / 2, m.d / 2, m.e / 2, m.f / 2);
  r.ctx = layer;
  try {
    paint();
    after();
  } finally {
    r.ctx = ctx;
  }
  ctx.save();
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.drawImage(r.spare, 0, 0);
  ctx.restore();
}

/** 아래쪽부터 연기 모양으로 파먹는다. */
function erode(r, { x, y, body }, gone) {
  if (gone <= 0) return;
  r.ctx.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 20; k++) {
    const up = hash(k + 60);
    const p = clamp(gone * 2.4 - up * 1.1);
    if (p <= 0) continue;
    // 낫이 있는 양옆까지 넓게
    const px = x + (hash(k + 21) - 0.5) * 560 * body * 0.6;
    r.drawGlow('smoke', px, y - up * 230 * body, 60 + 190 * p, 1);
  }
  r.ctx.globalCompositeOperation = 'source-over';
}

/** 등 뒤에 뜨는 월식 */
function drawEclipse(r, [x, y], a) {
  if (a <= 0) return;
  const { ctx } = r;
  const R = 168;
  const cy = y - 50;
  r.drawGlow('red', x, cy, R * 2, 0.75 * a);
  ctx.globalAlpha = a;
  ctx.fillStyle = '#0a0410';
  ctx.beginPath();
  ctx.arc(x, cy, R, 0, TAU);
  ctx.fill();
  r.ellipse(x, cy, R, R, '#7d1426', 9, 0.6 * a);
  r.ellipse(x, cy, R, R, '#ff6a5e', 2.5, 0.9 * a);
}

/** 벨 때까지는 낫으로 빨려 들고, 벤 뒤에는 흩날리는 불티 */
function drawEmbers(r, t, { map }) {
  const [x, y] = put(map, REACH, 60);
  for (let k = 0; k < 22; k++) {
    const q = hash(k + 40) * TAU;
    if (t < -7) {
      const p = ((t - RISE) / 28 + hash(k)) % 1;
      const d = (1 - p) * (150 + hash(k + 7) * 190);
      const len = 14 + 26 * p;
      const [c, s] = [Math.cos(q), Math.sin(q)];
      r.streak(x + c * d, y + s * d, x + c * (d + len), y + s * (d + len), 1.8, 0.8 * p, '#ff7a6a');
    } else if (t > 0) {
      const p = clamp(t / (34 + hash(k) * 40));
      if (p >= 1) continue;
      const cx = r.left + r.viewW * hash(k + 11);
      const cy = FLOOR - 60 - hash(k + 17) * 190 - p * 90;
      const drift = Math.sin(t * 0.09 + k) * 16;
      r.streak(cx + drift - 7, cy + 5, cx + drift + 7, cy - 5, 2, 0.85 * (1 - p), k % 3 ? '#ff5a4a' : '#ffd0b0');
    }
  }
}

/** 낫날이 지나간 자리. 날 쪽이 가장 굵고 꼬리로 갈수록 가늘어지며, 벤 뒤에는 꼬리부터 지워진다. */
function drawSlash(r, t, actor) {
  const from = -8;
  const to = Math.min(t, 8);
  const late = Math.max(0, t - 6);
  if (to <= from || late > 19) return;
  const { ctx } = r;
  const now = track(ANGLE, to);
  const rows = [];
  // 빠르게 도는 때일수록 촘촘히 나눠 둥글게 보이게 한다
  for (let q = to; q > from; ) {
    const angle = track(ANGLE, q);
    const w = 1 - (now - angle + late * 12) / 215;
    if (w <= 0) break;
    const { map } = poseAt(r, q, actor);
    rows.push({ w: w * w, out: put(map, REACH + 28, 62), tip: put(map, REACH - 112, 190) });
    const speed = Math.abs(angle - track(ANGLE, q - 0.1)) * 10;
    q -= clamp(5 / Math.max(speed, 1), 0.05, 0.6);
  }
  if (rows.length < 2) return;
  const glow = 1 - smooth(clamp(late / 19));
  for (const [color, width, alpha] of [['#8f0f24', 0.95, 0.6], ['#ff463f', 0.42, 0.85 * glow], ['#fff1e8', 0.15, glow]]) {
    ctx.globalAlpha = alpha * mix(0.35, 1, glow);
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const p of rows) ctx.lineTo(...p.out);
    for (const p of [...rows].reverse()) ctx.lineTo(...mix2(p.out, p.tip, width * p.w));
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** 큰 낫. 손이 원점이고 자루는 +x로 뻗으며 날은 +y로 휜다. */
export function greatScythe(r, heat, edge = '#ff3b3f') {
  const { ctx } = r;
  still(r, 'scythe', [-128, -42, REACH + 192, 240], () => paintScythe(r.ctx));
  // 날이 선 쪽의 핏빛만 때마다 다르다
  const base = ctx.globalAlpha;
  ctx.lineCap = 'round';
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2 + heat * 3;
  ctx.globalAlpha = base * (0.6 + heat * 0.4);
  ctx.beginPath();
  ctx.moveTo(REACH - 112, 190);
  ctx.bezierCurveTo(REACH - 46, 138, REACH - 8, 86, REACH - 12, 16);
  ctx.stroke();
  ctx.globalAlpha = base;
}

function paintScythe(ctx) {
  ctx.lineCap = ctx.lineJoin = 'round';
  const shaft = () => {
    ctx.beginPath();
    ctx.moveTo(-92, 8);
    ctx.bezierCurveTo(-20, -8, 90, 12, REACH, -2);
  };
  for (const [color, w] of [['#080308', 11], ['#3a1c22', 7], ['#a8757a', 1.6]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    shaft();
    ctx.stroke();
  }
  // 자루의 감개와 끝에 달린 쇠가시
  ctx.lineWidth = 9;
  for (const [x, color] of [[-60, '#8a6434'], [-22, '#6e1a2c'], [-12, '#6e1a2c'], [18, '#6e1a2c'], [28, '#6e1a2c'], [70, '#8a6434'], [REACH - 34, '#8a6434']]) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - 1.5, 2.4);
    ctx.lineTo(x + 1.5, 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#b9a9a0';
  ctx.beginPath();
  ctx.moveTo(-90, 2);
  ctx.quadraticCurveTo(-104, 4, -122, 15);
  ctx.quadraticCurveTo(-104, 14, -90, 14);
  ctx.fill();
  // 날: 등은 굵게 휘고 끝은 뾰족하다
  const blade = () => {
    ctx.beginPath();
    ctx.moveTo(REACH - 16, -20);
    ctx.quadraticCurveTo(REACH + 22, -30, REACH + 30, 14);
    ctx.bezierCurveTo(REACH + 34, 84, REACH - 20, 150, REACH - 112, 190);
    ctx.bezierCurveTo(REACH - 46, 138, REACH - 8, 86, REACH - 12, 16);
    ctx.closePath();
  };
  const steel = ctx.createLinearGradient(REACH + 34, 40, REACH - 40, 90);
  steel.addColorStop(0, '#2a1a26');
  steel.addColorStop(0.42, '#8d7f8e');
  steel.addColorStop(0.7, '#f2e9ec');
  steel.addColorStop(1, '#ffffff');
  ctx.fillStyle = steel;
  ctx.strokeStyle = '#0a0408';
  ctx.lineWidth = 5;
  blade();
  ctx.stroke();
  ctx.fill();
  // 날 가운데의 홈과 새긴 무늬
  ctx.strokeStyle = 'rgba(40,16,34,.55)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(REACH + 9, 12);
  ctx.bezierCurveTo(REACH + 13, 78, REACH - 26, 132, REACH - 86, 170);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.75)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(REACH + 5, 14);
  ctx.bezierCurveTo(REACH + 9, 78, REACH - 30, 130, REACH - 86, 168);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(190,24,48,.8)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (const [x, y, a] of [[18, 26, 0.1], [18, 46, 0.25], [13, 66, 0.45], [4, 86, 0.65], [-9, 104, 0.85]]) {
    const [c, s] = [Math.cos(a) * 6, Math.sin(a) * 6];
    ctx.moveTo(REACH + x - c, y - s);
    ctx.lineTo(REACH + x + s * 0.8, y - c * 0.8);
    ctx.lineTo(REACH + x + c, y + s);
  }
  ctx.stroke();
  // 등에 돋은 가시와 이음새의 눈
  ctx.fillStyle = '#2a1a26';
  ctx.beginPath();
  for (const [x, y, nx, ny] of [[REACH + 27, 36, 20, -8], [REACH + 20, 74, 18, 4], [REACH + 2, 108, 15, 12]]) {
    ctx.moveTo(x + 2, y - 11);
    ctx.lineTo(x + nx, y + ny);
    ctx.lineTo(x - 5, y + 10);
  }
  ctx.fill();
  ctx.fillStyle = '#d9cbb0';
  ctx.beginPath();
  ctx.arc(REACH - 4, -2, 14, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#d0142c';
  ctx.beginPath();
  ctx.arc(REACH - 4, -2, 7, 0, TAU);
  ctx.fill();
}

/** 넓게 퍼진 소매와 뼈만 남은 손 */
function sleeve(ctx, x0, y0, x1, y1) {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const [ux, uy] = [(x1 - x0) / l, (y1 - y0) / l];
  const [nx, ny] = [-uy, ux];
  const ex = x1 - ux * 9;
  const ey = y1 - uy * 9;
  ctx.lineJoin = ctx.lineCap = 'round';
  // 어깨에서 손목으로 갈수록 넓어지고, 소맷자락은 아래로 처진다
  const cloth = ctx.createLinearGradient(x0, y0, ex, ey);
  cloth.addColorStop(0, '#1c0d1a');
  cloth.addColorStop(1, '#43182f');
  ctx.fillStyle = cloth;
  ctx.strokeStyle = '#c23a52';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(x0 - nx * 8, y0 - ny * 8);
  ctx.quadraticCurveTo((x0 + ex) / 2 - nx * 12, (y0 + ey) / 2 - ny * 12, ex - nx * 8, ey - ny * 8);
  ctx.quadraticCurveTo(ex + ux * 4, ey + 6, ex - ux * 2, ey + 19);
  ctx.lineTo(ex - ux * 9, ey + 31);
  ctx.lineTo(ex - ux * 15, ey + 20);
  ctx.quadraticCurveTo((x0 + ex) / 2 + 2, (y0 + ey) / 2 + 17, x0 + nx * 8, y0 + ny * 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = '#e8dcc6';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (const k of [-1.5, -0.5, 0.5, 1.5]) {
    ctx.moveTo(x1 + ux * 1 + nx * k * 2.6, y1 + uy + ny * k * 2.6);
    ctx.lineTo(x1 + ux * 6 + nx * k * 3.2, y1 + uy * 6 + ny * k * 3.2);
  }
  ctx.stroke();
}

/** 등 뒤로 퍼지는 해진 망토. 보스 그림의 좌표를 쓴다. */
export function cloak(ctx, grow, time, flow = 0) {
  const sway = (k, amp) => Math.sin(time * 0.06 + k) * amp + flow * 34;
  const w = mix(30, 112, grow);
  ctx.save();
  ctx.globalAlpha *= clamp(grow * 1.6);
  const g = ctx.createLinearGradient(0, -200, 0, 40);
  g.addColorStop(0, '#34142a');
  g.addColorStop(0.55, '#170a1a');
  g.addColorStop(1, 'rgba(8,3,12,0)');
  ctx.fillStyle = g;
  ctx.strokeStyle = 'rgba(196,40,62,.65)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(6, -206);
  ctx.bezierCurveTo(-34, -186, -w * 0.8, -150, -w + sway(0, 5), -40);
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const x = mix(-w, w * 0.86, i / n);
    const long = 14 + hash(i + 3) * 26;
    ctx.lineTo(x + w * 0.05 + sway(i, 5), -Math.abs(flow) * 14 + long * grow + Math.sin(time * 0.06 + i * 1.7) * 4);
    if (i < n) ctx.lineTo(x + w * 0.15 + sway(i + 0.5, 4), -26 + hash(i) * 16);
  }
  ctx.lineTo(w * 0.86 + sway(4, 5), -44);
  ctx.bezierCurveTo(w * 0.66, -140, 42, -186, 6, -206);
  ctx.closePath();
  ctx.fill();
  // 뒤에서 드는 붉은빛은 양옆 가장자리에만 닿는다
  ctx.beginPath();
  ctx.moveTo(-w + sway(0, 5), -40);
  ctx.bezierCurveTo(-w * 0.8, -150, -34, -186, 6, -206);
  ctx.bezierCurveTo(42, -186, w * 0.66, -140, w * 0.86 + sway(4, 5), -44);
  ctx.stroke();
  ctx.restore();
}

/** 두건. 얼굴은 그늘에 잠기고 눈만 빛난다. */
export function hood(r, grow, time, flow = 0) {
  const { ctx } = r;
  const base = ctx.globalAlpha;
  const a = base * clamp((grow - 0.15) / 0.6);
  if (a <= 0) return;
  ctx.globalAlpha = a;
  ctx.lineJoin = 'round';
  // 그늘진 얼굴. 턱과 입만 창백하게 드러난다
  ctx.fillStyle = '#d8b7b2';
  ctx.beginPath();
  ctx.ellipse(9, -181, 14, 18, 0.08, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#08030a';
  ctx.beginPath();
  ctx.moveTo(-8, -204);
  ctx.lineTo(28, -204);
  ctx.lineTo(25, -181);
  ctx.quadraticCurveTo(16, -174, 10, -178);
  ctx.quadraticCurveTo(0, -174, -6, -168);
  ctx.fill();
  ctx.strokeStyle = '#7c1428';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(12, -170);
  ctx.quadraticCurveTo(17, -168, 21, -172);
  ctx.stroke();
  // 두건과 어깨 덮개
  ctx.fillStyle = '#170a15';
  ctx.strokeStyle = '#a32a42';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(27, -194);
  ctx.quadraticCurveTo(22, -216, -4, -226 + Math.sin(time * 0.05));
  ctx.quadraticCurveTo(-32, -208, -30, -172);
  ctx.quadraticCurveTo(-34, -146, -36, -122);
  ctx.lineTo(-24, -128);
  ctx.lineTo(-16, -104);
  ctx.lineTo(-7, -116);
  ctx.lineTo(4, -92);
  ctx.lineTo(13, -114);
  ctx.lineTo(22, -102);
  ctx.lineTo(27, -126);
  ctx.lineTo(38, -122);
  ctx.quadraticCurveTo(30, -154, 21, -160);
  ctx.quadraticCurveTo(3, -160, 0, -178);
  ctx.quadraticCurveTo(2, -200, 27, -194);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 두건 밖으로 흘러내린 붉은 머리
  ctx.strokeStyle = '#e0304a';
  ctx.lineCap = 'round';
  for (const [x, y, len, w, k] of [[23, -165, 62, 5, 0], [27, -170, 46, 3.6, 1], [-3, -168, 58, 5, 2], [1, -163, 44, 3.4, 3]]) {
    const swing = flow * 26 + Math.sin(time * 0.07 + k) * 4;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 3, y + len * 0.35, x - 5 + swing * 0.5, y + len * 0.7, x + swing, y + len);
    ctx.stroke();
  }
  // 두건 위의 뼈 관
  ctx.fillStyle = '#d9cdb0';
  ctx.strokeStyle = '#3a1c22';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (const [x, y, tx, ty, w] of [[-15, -217, -23, -238, 4.5], [-3, -223, -6, -252, 5.5], [10, -218, 14, -242, 4.5], [21, -207, 30, -224, 3.8]]) {
    ctx.moveTo(x - w, y + 3);
    ctx.quadraticCurveTo(x - w * 0.6, (y + ty) / 2, tx, ty);
    ctx.quadraticCurveTo(x + w * 0.9, (y + ty) / 2 + 4, x + w, y + 3);
  }
  ctx.fill();
  ctx.stroke();
  // 눈
  for (const [x, y, w] of [[9, -184, 5], [18, -185, 4]]) {
    r.drawGlow('red', x, y, 11, a);
    ctx.globalAlpha = a;
    ctx.fillStyle = '#ffd9cf';
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.7, 1.7, 0.25, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = base;
}

/** 떠오를 때와 흩어질 때의 검은 연기 */
function drawSmoke(r, t, { x, y, body }, gone) {
  const rising = 1 - clamp((t - RISE) / 18);
  const a = gone > 0 ? Math.sin(gone * Math.PI) : rising;
  for (let k = 0; k < 11; k++) {
    const p = gone > 0 ? gone : 1 - rising;
    const px = x + (hash(k) - 0.5) * 210 * body * (0.6 + p * 0.7);
    const py = y - hash(k + 5) * 210 * body - p * 70;
    r.drawGlow('smoke', px, py, (46 + hash(k + 8) * 40) * (0.7 + p * 0.8), 0.8 * a);
    if (k % 4 === 0) r.drawGlow('red', px, py, 30, 0.4 * a);
  }
}

/** 휘두르기 직전 날 끝에서 번쩍이는 빛 */
function drawGlint(r, t, { map }) {
  const p = clamp((t + 23) / 12);
  if (p <= 0 || t > -8) return;
  const [x, y] = put(map, REACH + 10, 60);
  const a = Math.sin(p * Math.PI * 0.8);
  const l = 90 * a;
  r.drawGlow('red', x, y, 70, 0.8 * a);
  r.streak(x - l, y, x + l, y, 4, a, '#fff1e6');
  r.streak(x, y - l * 0.7, x, y + l * 0.7, 3.4, a, '#fff1e6');
}

/** 잃은 해골이 플레이어의 머리 위에서 하나씩 두 동강 난다. */
export function drawSplitSkulls(r, age, { lost, x, y }) {
  const { ctx } = r;
  const gap = 46;
  const half = ((lost - 1) / 2) * gap + 30;
  const cx = clamp(x, r.left + half, r.right - half);
  for (let i = 0; i < lost; i++) {
    const t = clamp((age - 2 - (lost - 1 - i) * 2) / 44); // 날은 오른쪽에서 왼쪽으로 지나간다
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(cx + (i - (lost - 1) / 2) * gap + side * easeOut(t) * 15, sy(y + 185) + side * easeOut(t) * 9 + t * t * 26);
      ctx.rotate(side * t * 0.7);
      ctx.globalAlpha = 1 - t * t * t;
      // 비스듬한 선의 한쪽만 남긴다
      ctx.beginPath();
      ctx.moveTo(side * 40, -40);
      ctx.lineTo(7, -40);
      ctx.lineTo(-7, 40);
      ctx.lineTo(side * 40, 40);
      ctx.clip();
      r.skull(19, '#ff5a5a', '#3a0508');
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}
