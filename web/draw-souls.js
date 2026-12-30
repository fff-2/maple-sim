// 영혼베기에 베일 빨간 해골: 위쪽 표시에서 빠져나와 낫이 지나갈 자리로 내려오고, 베이면 재가 되고 빛줄기가 낫의 눈으로 빨려 든다.
// 실과 헷갈리는 붉은 끈, 투사체와 헷갈리는 해골 모양의 넋, 영혼 조각과 헷갈리는 떨어지는 파편은 쓰지 않는다.
import { clamp, easeOut, hash, makeCanvas, mix, smooth, sy, TAU } from './draw-kit.js';
import { END, GATHER, poseAt, put } from './draw-reaper.js';
import { shards } from './draw-skills.js';

const W = 160;
const H = 190;
let art = null;

/** 금이 간 핏빛 해골. 윗머리와 턱을 따로 그려 턱을 벌릴 수 있다. */
function skullArt() {
  if (art) return art;
  const make = (paint) => {
    const c = makeCanvas(W * 2, H * 2);
    const x = c.getContext('2d');
    x.scale(2, 2);
    x.translate(W / 2, H / 2);
    x.lineJoin = x.lineCap = 'round';
    paint(x);
    return c;
  };
  const rim = (x, shape) => {
    for (const [c, w] of [['#2a020c', 13], ['#ff4a52', 8]]) {
      x.strokeStyle = c;
      x.lineWidth = w;
      x.stroke(shape);
    }
  };
  const bone = (x) => {
    const g = x.createRadialGradient(-18, -40, 6, 0, -8, 82);
    for (const [o, c] of [[0, '#fff3ec'], [0.4, '#f0c4bc'], [0.75, '#c0606a'], [1, '#5a1024']]) g.addColorStop(o, c);
    return g;
  };
  const head = make((x) => {
    const shape = new Path2D('M0 -74 C40 -74 62 -46 60 -14 C59 4 50 12 46 24 C44 34 34 38 26 36 L22 48 L-22 48 L-26 36 C-34 38 -44 34 -46 24 C-50 12 -59 4 -60 -14 C-62 -46 -40 -74 0 -74Z');
    rim(x, shape);
    x.fillStyle = bone(x);
    x.fill(shape);
    x.save();
    x.clip(shape);
    x.fillStyle = 'rgba(40,0,14,.5)'; // 관자놀이와 볼의 그늘
    x.fill(new Path2D('M62 -30 C46 -20 44 4 50 26 L70 30Z M-62 -30 C-50 -18 -48 6 -50 26 L-70 30Z M-26 30 C-14 22 14 22 26 30 L24 40 L-24 40Z'));
    x.restore();
    x.fillStyle = '#3a0508';
    x.fill(new Path2D('M-44 -14 C-40 -30 -14 -28 -10 -12 C-10 6 -22 12 -34 8 C-42 4 -46 -4 -44 -14Z M44 -14 C40 -30 14 -28 10 -12 C10 6 22 12 34 8 C42 4 46 -4 44 -14Z M0 8 L9 26 L2 23 L0 27 L-2 23 L-9 26Z'));
    // 금
    x.strokeStyle = '#2a0210';
    x.lineWidth = 2.6;
    x.stroke(new Path2D('M10 -73 L4 -56 L14 -46 L6 -34 M14 -46 L26 -42 M-34 -58 L-28 -46 L-36 -38 M52 6 L42 10 L44 20'));
    x.strokeStyle = 'rgba(255,240,226,.9)'; // 왼쪽 위의 빛
    x.lineWidth = 3;
    x.stroke(new Path2D('M-54 -24 C-52 -48 -34 -66 -8 -69'));
    x.fillStyle = '#ffe3d6'; // 윗니
    for (let k = -2; k <= 2; k++) x.fillRect(k * 8.6 - 3.4, 37, 6.8, 11 - Math.abs(k));
  });
  const jaw = make((x) => {
    const shape = new Path2D('M-36 30 C-34 60 -24 78 0 80 C24 78 34 60 36 30 L27 33 C24 50 18 56 0 57 C-18 56 -24 50 -27 33Z');
    rim(x, shape);
    x.fillStyle = bone(x);
    x.fill(shape);
    x.fillStyle = '#ffd2c4';
    for (let k = -2; k <= 2; k++) x.fillRect(k * 8.4 - 3.2, 47 + Math.abs(k) * -1.5, 6.4, 10);
  });
  return (art = { head, jaw });
}

const SLOT_X = 210; // 낫날 가운데 (낫을 그리는 단위)
const SLOT_Y = 125;
const EYE_X = 232; // 자루와 날의 이음새에 박힌 눈
const ASH = '#6b5a66';
const WISP = '#b98cff';
const SOUL = '#e9dcff';

/**
 * 해골 하나. turn은 기운 정도, open은 턱이 벌어진 정도, eye는 눈빛.
 * side가 있으면 cut 방향으로 잘린 한쪽만 남긴다.
 */
export function soulSkull(r, x, y, size, alpha, { open = 0, eye = 0, turn = 0, side = 0, cut = 0 } = {}) {
  if (alpha <= 0) return;
  const { ctx } = r;
  const { head, jaw } = skullArt();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(size / 155, size / 155);
  ctx.globalAlpha = clamp(alpha);
  if (side) {
    ctx.rotate(cut);
    ctx.beginPath();
    ctx.rect(-200, side > 0 ? 0 : -200, 400, 200);
    ctx.clip();
    ctx.rotate(-cut);
  }
  ctx.drawImage(jaw, -W / 2, -H / 2 + open * 24, W, H);
  ctx.drawImage(head, -W / 2, -H / 2 - open * 6, W, H);
  if (eye > 0) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha * eye);
    for (const s of [-1, 1]) {
      ctx.fillStyle = '#ff5a48';
      ctx.beginPath();
      ctx.arc(s * 26, -7, 11, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff2d8';
      ctx.beginPath();
      ctx.arc(s * 26, -7, 5, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** 맨 위 해골이 매달리는 시각. 좁은 화면에서는 위쪽 표시에 가리지 않게 더 아래에서 시작한다. */
function slotStart(r, actor) {
  const s = badge(r, 0);
  if (r.skullSpot?.first) return r.skullSpot.first;
  let T = -3.2;
  while (T < -2.7 && put(poseAt(r, T, actor).map, SLOT_X, SLOT_Y)[1] < s.y + s.size * 0.5 + 72) T += 0.1;
  if (r.skullSpot) r.skullSpot.first = T;
  return T;
}

/** 해골이 매달리는 자리. 낫날이 위에서 아래로 차례로 지난다. */
function slotAt(r, actor, i, n) {
  const T = slotStart(r, actor) + (n === 1 ? 0.6 : n === 2 ? 0.3 + 0.6 * i : (0.9 * i) / (n - 1));
  const at = (t) => put(poseAt(r, t, actor).map, SLOT_X, SLOT_Y);
  const [x, y] = at(T);
  const [a, b] = [at(T - 0.1), at(T + 0.1)];
  return { x: clamp(x, r.left + 44, r.right - 44), y, cut: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}

/** 스냅샷마다 부른다: 베일 해골이 언제 나왔는지, 몇 개가 베였는지를 적어 둔다. */
export function trackSouls(r, t, { red = 0, green = 0 }, lost) {
  if (t === null) {
    r.souls = [];
    r.skullSpot = null;
    r.severed = 0;
    r.freed = null;
    r.greens = null;
    r.shift = null;
    return;
  }
  if (lost !== null) r.severed = lost;
  if (t >= 0) return;
  r.severed = 0;
  if (red < r.souls.length) {
    // 베이기 전에 제단으로 되돌렸다. 자리는 되돌리기 전의 칸으로 센다
    r.freed = { born: r.souls, at: t, greens: r.greens };
    r.souls = [];
  }
  if (r.greens !== null && r.greens !== green) r.shift = { from: r.greens, at: t };
  r.greens = green;
  while (r.souls.length < red) r.souls.push(Math.max(t, GATHER + 10 + r.souls.length * 8));
}

/** 지금 위쪽 표시에서 빠져나와 있는 빨간 해골 수. 화면은 그 칸을 비워 보여 준다. */
export const takenSouls = (r) => (r.reaper !== null && r.reaper < 0 ? r.souls.filter((born) => r.reaper >= born).length : 0);

/** 해골 표시 줄(row)의 칸 자리를 캔버스 왼쪽 위 기준 CSS px로 잰다. 화면을 돌려도 맞게 배치 값으로만 계산한다. */
function measureSkulls(row, canvas) {
  const n = row.children.length;
  if (!n || !row.offsetWidth) return null;
  const at = (el) => {
    let [x, y] = [0, 0];
    for (let e = el; e; e = e.offsetParent) [x, y] = [x + e.offsetLeft, y + e.offsetTop];
    return [x, y];
  };
  const [[x, y], [cx, cy]] = [at(row), at(canvas)];
  const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
  const pitch = (row.offsetWidth + gap) / n;
  return { x: x - cx + (pitch - gap) / 2, y: y - cy + row.offsetHeight / 2, pitch, size: pitch - gap, ratio: canvas.width / canvas.clientWidth };
}

/** 위쪽 표시에서 k번째 해골이 있는 월드의 자리 */
function badge(r, k) {
  // 표시가 아직 지금 해골 수로 바뀌지 않았으면 다음 프레임에 잰다
  if (!r.skullSpot && r.skullRow?.children.length >= r.greens + r.souls.length) r.skullSpot = measureSkulls(r.skullRow, r.canvas);
  const s = r.skullSpot;
  if (!s) return { x: r.left + r.viewW / 2 + (k - 2) * 34, y: 68 - r.cam.y, size: 30 };
  const px = s.ratio / r.k;
  return { x: r.left + (s.x + k * s.pitch) * px - r.ox / r.k, y: s.y * px - r.oy / r.k - r.cam.y, size: s.size * px };
}

/** 베이기 전의 자리와 크기 */
function hanging(r, t, p, actor, births, i, greens = r.greens) {
  const n = births.length;
  const born = births[i];
  const scale = clamp(r.viewW / 1366, 0.73, 1);
  // 자리에서 덜컥거리다가 빠져나와 아래로 내려온다
  const loose = clamp((t - born) / 5);
  const out = smooth(clamp((t - born - 4) / 18));
  // 새로 늘어나면 있던 것들이 자리를 비켜 준다
  const add = smooth(clamp((t - births[n - 1]) / 12));
  const late = born > -50;
  const from = late ? born : -46 + i * 2;
  const go = smooth(clamp((t - from) / (late ? Math.max(2, Math.min(12, -3 - from)) : 24)));
  const now = slotAt(r, actor, i, n);
  const was = i < n - 1 ? slotAt(r, actor, i, n - 1) : now;
  const [sx, sy1] = [mix(was.x, now.x, add), mix(was.y, now.y, add)];
  const home = badge(r, greens + i);
  // 초록 해골 수가 바뀌어도 이미 나온 해골은 앞 칸에서 새 칸으로 이어서 옮긴다
  const moved = greens === r.greens && r.shift && born < r.shift.at ? r.shift : null;
  if (moved) home.x = mix(badge(r, moved.from + i).x, home.x, smooth(clamp((t - moved.at) / 12)));
  const middle = i < n - 1 ? mix((n - 2) / 2, (n - 1) / 2, add) : (n - 1) / 2;
  const hx = home.x + (i - middle) * 16 * out + Math.sin(t * 2.6) * 2 * loose * (1 - out);
  const hy = home.y + 178 * out + Math.sin(r.f * 0.09 + i) * 3 * out;
  const shake = clamp((t + 26) / 6) * clamp((-9 - t) / 3);
  return {
    x: mix(hx, sx, go) + Math.sin(t * 2.3 + i * 2) * 2 * shake,
    y: mix(hy, sy1, go) + Math.sin(go * Math.PI) * 44 + Math.cos(t * 1.9 + i) * 2 * shake,
    size: mix(mix(home.size, 42, out), (n > 3 ? 57 : 64) * scale * (n === 1 ? 1.25 : 1), go),
    show: 1,
    spark: 1 - clamp((t - born) / 10),
    go,
    cut: now.cut,
  };
}

/** 뒤로 끌리는 옅은 보랏빛 꼬리 */
function wisps(r, { x, y, size, go }, i, alpha) {
  for (let k = 0; k < 4; k++) {
    const u = (hash(k + i * 5) + r.f * 0.03) % 1;
    const px = x + (hash(k + i * 3 + 9) - 0.5) * size * 0.8;
    const py = y + size * 0.3 + u * mix(30, 44, go);
    r.streak(px, py, px + Math.sin(r.f * 0.1 + k) * 4, py + 13, 2.6, alpha * 0.5 * Math.sin(u * Math.PI), WISP);
  }
}

/** 낫의 눈으로 빨려 드는 프레임 */
const drinkAt = (i) => 22 + i * 4;

export function drawSouls(r, t, p, actor) {
  if (t === null) return;
  const { ctx } = r;
  if (t < 0) {
    const births = r.souls;
    births.forEach((born, i) => {
      if (t < born) return;
      const s = hanging(r, t, p, actor, births, i);
      if (s.spark > 0) r.drawGlow('red', s.x, s.y, s.size * 1.7, s.spark);
      wisps(r, s, i, s.go > 0 ? 1 : clamp((t - born - 4) / 6));
      // 베이기 직전에 눈빛이 하나씩 꺼지고 떨림이 멈춘다
      const eye = clamp((-10 + i * 1.5 - t) / 3 + 1) * (0.7 + 0.3 * Math.sin(r.f * 0.3 + i));
      soulSkull(r, s.x, s.y, s.size, s.show, { open: smooth(clamp((t + 22) / 12)), eye, turn: Math.sin(r.f * 0.08 + i * 1.7) * 0.09 * (1 - s.go) });
      if (t >= -3) slash(r, s, t);
    });
    if (r.freed && t - r.freed.at < 14) {
      // 되돌린 해골은 초록빛으로 흩어진다
      const u = (t - r.freed.at) / 14;
      const { born, at, greens } = r.freed;
      for (let i = 0; i < born.length; i++) {
        if (born[i] > at) continue;
        const s = hanging(r, at, p, actor, born, i, greens);
        r.drawGlow('green', s.x, s.y, s.size * (0.8 + u), 0.9 * (1 - u));
        soulSkull(r, s.x, s.y - u * 16, s.size * (1 + u * 0.2), (1 - u) * 0.7 * s.show);
        shards(r, 8, s.x, s.y, 0, TAU, s.size, easeOut(u), 1 - u, '#a8ffc8', i * 7);
      }
    }
    return;
  }
  const n = r.severed;
  if (!n || t > END) return;
  const births = Array(n).fill(GATHER);
  const pose = poseAt(r, t, actor);
  const eye = put(pose.map, EYE_X, 0);
  for (let i = 0; i < n; i++) {
    const s = hanging(r, -1, p, actor, births, i);
    const open = easeOut(clamp((t + 3 - i * 2) / 11));
    const burn = clamp((t - 8 - i * 2) / 20);
    const [nx, ny] = [-Math.sin(s.cut), Math.cos(s.cut)];
    for (const side of [-1, 1]) {
      const d = side * 20 * open;
      soulSkull(r, s.x + nx * d, s.y + ny * d - burn * 22, s.size, (1 - burn) ** 1.4, { open: 1, side, cut: s.cut, turn: 0 });
    }
    slash(r, s, t);
    if (t < 14) shards(r, 6, s.x, s.y, s.cut - 0.5, s.cut + 0.5, s.size * 1.6, easeOut(clamp((t + 3) / 12)), 1 - t / 14, '#fff1e8', i * 9);
    // 재는 위로만 날린다
    if (burn > 0 && burn < 1) {
      for (let k = 0; k < 9; k++) {
        const u = clamp(burn * 1.5 - hash(k + i * 11) * 0.5);
        const x = s.x + (hash(k + i * 7) - 0.5) * s.size * 1.2 + Math.sin(u * 5 + k) * 6;
        const y = s.y + (hash(k + 4) - 0.5) * s.size * 0.7 - u * 74;
        r.streak(x, y + 5, x + 3, y - 5, 3.4, Math.sin(u * Math.PI) * 0.9, k % 3 ? ASH : '#ff9a86');
      }
    }
    // 남은 넋은 빛줄기 하나로 낫의 눈에 빨려 든다
    const q = (t - (drinkAt(i) - 14)) / 14;
    if (q > 0 && q < 1.35) {
      const at = (u) => {
        const v = clamp(u) ** 1.8;
        return [mix(s.x, eye[0], v), mix(s.y, eye[1], v) - Math.sin(v * Math.PI) * 60];
      };
      for (let k = 0; k < 7; k++) {
        const [a, b] = [at(q - k * 0.05), at(q - (k + 1) * 0.05)];
        r.streak(a[0], a[1], b[0], b[1], 7 - k * 0.8, 1 - k / 7, SOUL);
      }
      if (q < 1) r.drawGlow('purple', ...at(q), 26, 0.9);
    }
  }
  // 넋이 들어올 때마다 낫의 눈이 한 번씩 커진다
  for (let i = 0; i < n; i++) {
    const u = (t - drinkAt(i)) / 9;
    if (u < 0 || u >= 1) continue;
    r.drawGlow('purple', ...eye, 40 + 40 * easeOut(u), 1 - u);
    r.ellipse(...eye, 14 + 34 * easeOut(u), 14 + 34 * easeOut(u), SOUL, 4 * (1 - u) + 0.5, 1 - u);
  }
  if (t < 14 && p.respawn === 0) {
    const g = easeOut(t / 14);
    r.ellipse(p.x, sy(p.y + 36), 34 + 30 * g, 44 + 30 * g, WISP, 3 * (1 - g) + 0.5, 0.7 * (1 - g));
  }
  ctx.globalAlpha = 1;
}

/** 낫날이 지난 선 */
function slash(r, { x, y, size, cut }, t) {
  const a = t <= 3 ? 1 : 1 - (t - 3) / 5;
  if (a <= 0) return;
  const l = size * 0.95 * easeOut(clamp((t + 4) / 3));
  const [c, s] = [Math.cos(cut) * l, Math.sin(cut) * l];
  r.streak(x - c, y - s, x + c, y + s, 5, a, '#fff1e8');
}
