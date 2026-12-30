// 전투 화면의 배경: 핏빛 월식 아래 무너진 성당. 피해야 할 것보다 어둡고 흐리게 그린다.
import { clamp, FLOOR, hash, makeCanvas, mix, TAU, VIEW_H } from './draw-kit.js';

const MOON = { u: 0.39, y: 205, r: 40 }; // 맨 뒤 그림 안의 자리
const RIM = '150,156,214'; // 달빛이 닿는 가장자리
const FOG = '92,112,168';
/** 바닥 그림 맨 아래의 색 */
export const GROUND = '#090711';
const DEEP = VIEW_H + 60; // 먼 층의 아래 끝. 높이 뛰어 앞 층이 내려가도 잘린 곳이 보이지 않게 한다

// ── 함께 쓰는 붓 ──

function linear(ctx, x0, y0, x1, y1, ...stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  return g;
}

/** 가장자리가 흐린 타원 */
function puff(ctx, x, y, rx, ry, rgb, a) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, `rgba(${rgb},${a})`);
  g.addColorStop(0.45, `rgba(${rgb},${a * 0.5})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function poly(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
}

/** 뾰족아치 창의 윤곽을 현재 경로에 더한다. y는 아래 끝. */
function lancet(ctx, x, y, half, h) {
  const spring = y - h + half * 1.7;
  ctx.moveTo(x - half, y);
  ctx.lineTo(x - half, spring);
  ctx.quadraticCurveTo(x - half, spring - half, x, y - h);
  ctx.quadraticCurveTo(x + half, spring - half, x + half, spring);
  ctx.lineTo(x + half, y);
  ctx.closePath();
}

/** 갈라진 금. 아래로 꺾이며 내려간다. */
function crack(ctx, x, y, len, seed, lean = 0) {
  ctx.moveTo(x, y);
  for (let i = 1; i <= 5; i++) ctx.lineTo(x + lean * i + (hash(seed + i) - 0.5) * Math.min(12, len * 0.3), y + (len * i) / 5);
}

// ── 맨 뒤: 하늘, 월식, 먼 성당 ──

function paintSky(ctx, w) {
  ctx.fillStyle = linear(ctx, 0, 0, 0, FLOOR, [0, '#0b0816'], [0.3, '#151028'], [0.58, '#2a2044'], [0.85, '#2a2645'], [1, '#262a47']);
  ctx.fillRect(0, 0, w, VIEW_H);
  for (let i = 0; i < w / 11; i++) {
    const y = hash(i + 400) ** 1.4 * 400;
    const s = hash(i + 500) > 0.9 ? 2 : 1.2;
    ctx.fillStyle = `rgba(186,190,232,${(0.1 + hash(i + 600) * 0.26) * (1 - y / 460)})`;
    ctx.fillRect(hash(i + 300) * w, y, s, s);
  }
  const mx = MOON.u * w;
  puff(ctx, mx, MOON.y, 360, 250, '104,34,72', 0.36);
  puff(ctx, mx, MOON.y, 130, 120, '150,40,66', 0.4);
  // 달을 가로지르는 구름 띠. 달 뒤와 앞에 나누어 깐다.
  const clouds = (from, to, rgb, a) => {
    for (let i = from; i < to; i++) {
      const x = hash(i + 40) * w;
      const y = 90 + hash(i + 41) * 300;
      for (let k = 0; k < 5; k++) {
        puff(ctx, x + (k - 2) * 78 + hash(i * 9 + k) * 40, y + (hash(i * 7 + k) - 0.5) * 22, 130, 11 + hash(i * 5 + k) * 13, rgb, a);
      }
    }
  };
  const n = Math.round(w / 110);
  clouds(0, n, '74,56,110', 0.24);
  ctx.fillStyle = linear(ctx, mx - 40, MOON.y - 40, mx + 40, MOON.y + 40, [0, '#2a1026'], [0.5, '#130a1a'], [1, '#0d0816']);
  ctx.beginPath();
  ctx.arc(mx, MOON.y, MOON.r, 0, TAU);
  ctx.fill();
  // 월식의 테두리: 한쪽이 두꺼운 고리
  for (const [lw, a] of [[9, 0.12], [5, 0.25], [2, 0.85]]) {
    ctx.strokeStyle = linear(ctx, mx - 36, MOON.y - 30, mx + 34, MOON.y + 34, [0, `rgba(226,84,92,${a})`], [0.55, `rgba(180,46,72,${a * 0.6})`], [1, `rgba(120,30,60,${a * 0.25})`]);
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(mx, MOON.y, MOON.r, 0, TAU);
    ctx.stroke();
  }
  clouds(n, n + Math.round(n / 2), '40,28,66', 0.3);
  for (let k = 0; k < 4; k++) puff(ctx, mx - 70 + k * 46, MOON.y + 17 + (k % 2) * 6, 74, 6, '36,22,56', 0.75);
}

/** 첨탑 하나: 네모난 탑, 모서리 작은 탑, 뾰족지붕 */
function spire(ctx, x, half, top, roof, broken) {
  ctx.beginPath();
  ctx.rect(x - half, top, half * 2, DEEP - top);
  if (broken) {
    ctx.moveTo(x - half, top + 1);
    ctx.lineTo(x - half * 0.7, top - roof * 0.34);
    ctx.lineTo(x - half * 0.35, top - roof * 0.2);
    ctx.lineTo(x - half * 0.1, top - roof * 0.42);
    ctx.lineTo(x + half * 0.3, top - roof * 0.1);
    ctx.lineTo(x + half, top + 1);
  } else {
    ctx.moveTo(x - half * 0.86, top + 1);
    ctx.quadraticCurveTo(x - half * 0.3, top - roof * 0.4, x, top - roof);
    ctx.quadraticCurveTo(x + half * 0.3, top - roof * 0.4, x + half * 0.86, top + 1);
    ctx.rect(x - 1, top - roof - 13, 2, 16);
    ctx.rect(x - 5, top - roof - 8, 10, 2);
  }
  for (const s of [-1, 1]) {
    const px = x + s * half;
    ctx.rect(px - 4, top - 14, 8, DEEP - top);
    ctx.moveTo(px - 5, top - 13);
    ctx.lineTo(px, top - 44);
    ctx.lineTo(px + 5, top - 13);
  }
  ctx.fill();
}

/** 성당 정면: 박공, 부서진 장미창, 양쪽 탑과 버팀벽 */
function paintCathedral(ctx, x, size, color, hole) {
  ctx.save();
  ctx.translate(x, FLOOR);
  ctx.scale(size, size);
  ctx.translate(0, -FLOOR);
  ctx.fillStyle = color;
  spire(ctx, -122, 34, 372, 172, false);
  spire(ctx, 122, 34, 392, 150, true);
  ctx.beginPath();
  ctx.moveTo(-92, DEEP);
  ctx.lineTo(-92, 420);
  ctx.lineTo(0, 318);
  ctx.lineTo(34, 356);
  ctx.lineTo(46, 350);
  ctx.lineTo(92, 420);
  ctx.lineTo(92, DEEP);
  ctx.fill();
  // 공중 버팀벽
  ctx.strokeStyle = color;
  for (const s of [-1, 1]) {
    for (const [y, lw] of [[436, 11], [500, 14]]) {
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(s * 150, y);
      ctx.quadraticCurveTo(s * 206, y + 8, s * 236, y + 78);
      ctx.stroke();
    }
    ctx.fillRect(s * 238 - 12, 500, 24, DEEP - 500);
    ctx.beginPath();
    ctx.moveTo(s * 238 - 13, 501);
    ctx.lineTo(s * 238, 456);
    ctx.lineTo(s * 238 + 13, 501);
    ctx.fill();
  }
  // 장미창: 꽃잎 열둘 가운데 몇 개는 살이 부러져 뚫려 있다
  ctx.fillStyle = hole;
  ctx.beginPath();
  ctx.arc(0, 440, 46, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const far = [2, 3].includes(i) ? 22 : 47;
    if (i === 9) continue;
    ctx.moveTo(Math.cos(a) * 10, 440 + Math.sin(a) * 10);
    ctx.lineTo(Math.cos(a) * far, 440 + Math.sin(a) * far);
    if ([1, 2, 3, 8, 9].includes(i)) continue;
    const m = a + TAU / 24;
    ctx.moveTo(Math.cos(m) * 36 + 9, 440 + Math.sin(m) * 36);
    ctx.arc(Math.cos(m) * 36, 440 + Math.sin(m) * 36, 9, 0, TAU);
  }
  ctx.moveTo(10, 440);
  ctx.arc(0, 440, 10, 0, TAU);
  ctx.moveTo(26, 440);
  ctx.arc(0, 440, 26, 0.9, TAU - 0.2);
  ctx.stroke();
  ctx.fillStyle = hole;
  ctx.beginPath();
  for (const [lx, ly, half, h] of [[-122, 470, 8, 66], [122, 480, 8, 60], [-122, 580, 9, 74], [122, 580, 9, 74], [-52, 590, 9, 66], [0, 596, 12, 84], [52, 590, 9, 66]]) lancet(ctx, lx, ly, half, h);
  ctx.fill();
  ctx.restore();
}

function paintFar(ctx, w) {
  paintSky(ctx, w);
  // 가장 먼 지붕들. 하늘과 거의 같은 색
  ctx.fillStyle = '#221a3a';
  for (let i = 0, x = 30; x < w; i++, x += 74 + hash(i + 700) * 90) {
    spire(ctx, x, 13 + hash(i + 710) * 14, 440 + hash(i + 720) * 90, 60 + hash(i + 730) * 80, hash(i + 740) > 0.7);
  }
  ctx.fillStyle = linear(ctx, 0, 400, 0, FLOOR, [0, 'rgba(58,54,98,0)'], [1, 'rgba(52,56,96,.4)']);
  ctx.fillRect(0, 400, w, FLOOR - 400);
  paintCathedral(ctx, w * 0.72, 1.12, '#181229', '#2c2546');
  paintCathedral(ctx, w * 0.1, 0.84, '#1b1530', '#2a2344');
  ctx.fillStyle = linear(ctx, 0, 440, 0, FLOOR, [0, `rgba(${FOG},0)`], [1, `rgba(${FOG},.2)`]);
  ctx.fillRect(0, 440, w, VIEW_H - 440);
}

// ── 중간: 무너진 회랑 ──

/** 다발 기둥. top은 기둥머리의 윗면이고, broken이면 그 높이에서 부러져 있다. */
function paintPier(ctx, x, top, half, seed, broken) {
  const body = linear(ctx, x - half, 0, x + half, 0, [0, '#1d1831'], [0.18, '#282240'], [0.5, '#1a152b'], [1, '#0e0b1a']);
  const shaftTop = broken ? top : top + 40;
  const jag = Array.from({ length: 8 }, (_, i) => [x - half + (i / 7) * half * 2, shaftTop + (hash(seed + i) - 0.35) * 34 + i * 3]);
  if (!broken) jag.forEach((p) => { p[1] = shaftTop; });
  ctx.fillStyle = body;
  poly(ctx, [[x - half, FLOOR], ...jag, [x + half, FLOOR]]);
  ctx.fill();
  // 세로 홈: 어두운 골과 그 옆의 옅은 빛
  for (const u of [-0.62, -0.24, 0.16, 0.56]) {
    const y0 = shaftTop + (broken ? 30 : 6);
    ctx.fillStyle = 'rgba(6,4,14,.5)';
    ctx.fillRect(x + u * half, y0, half * 0.13, FLOOR - 58 - y0);
    ctx.fillStyle = `rgba(${RIM},${0.09 - u * 0.05})`;
    ctx.fillRect(x + u * half + half * 0.13, y0, 1.5, FLOOR - 58 - y0);
  }
  // 돌을 쌓은 이음매
  ctx.fillStyle = 'rgba(5,3,12,.42)';
  for (let y = FLOOR - 118; y > shaftTop + 30; y -= 66) ctx.fillRect(x - half, y, half * 2, 2);
  ctx.strokeStyle = 'rgba(5,3,12,.7)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  crack(ctx, x + half * 0.1, shaftTop + 20, 90 + hash(seed + 20) * 80, seed + 21, 2);
  crack(ctx, x - half * 0.4, FLOOR - 190, 70, seed + 31, -1);
  ctx.stroke();
  if (broken) {
    // 깨진 단면: 안쪽 돌이 조금 밝다
    ctx.fillStyle = '#302a49';
    poly(ctx, [...jag, ...jag.map(([px, py], i) => [px, py + 7 + hash(seed + 50 + i) * 9]).reverse()]);
    ctx.fill();
  } else {
    // 기둥머리: 잎 장식이 벌어지며 판을 받친다
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(x - half, top + 46);
    ctx.bezierCurveTo(x - half, top + 26, x - half - 12, top + 22, x - half - 14, top + 10);
    ctx.lineTo(x + half + 14, top + 10);
    ctx.bezierCurveTo(x + half + 12, top + 22, x + half, top + 26, x + half, top + 46);
    ctx.fill();
    ctx.strokeStyle = `rgba(${RIM},.2)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const lx = x + ((i - 2) / 2) * (half + 4);
      ctx.moveTo(lx - 7, top + 42);
      ctx.quadraticCurveTo(lx - 7, top + 18, lx, top + 15);
      ctx.quadraticCurveTo(lx + 7, top + 18, lx + 7, top + 42);
    }
    ctx.stroke();
    ctx.fillStyle = '#231d39';
    ctx.fillRect(x - half - 18, top, half * 2 + 36, 11);
    ctx.fillRect(x - half - 4, top + 45, half * 2 + 8, 6);
    ctx.fillStyle = `rgba(${RIM},.34)`;
    ctx.fillRect(x - half - 18, top, half * 2 + 36, 1.6);
  }
  // 받침: 둥근 테와 네모난 대
  for (const [y, h, out, r] of [[FLOOR - 60, 12, 5, 6], [FLOOR - 48, 16, 12, 8], [FLOOR - 32, DEEP - FLOOR + 32, 18, 0]]) {
    ctx.fillStyle = linear(ctx, x - half - out, 0, x + half + out, 0, [0, '#2a2543'], [0.5, '#1c172e'], [1, '#100d1d']);
    ctx.beginPath();
    ctx.roundRect(x - half - out, y, (half + out) * 2, h, r);
    ctx.fill();
    ctx.fillStyle = `rgba(${RIM},.13)`;
    ctx.fillRect(x - half - out + r, y, (half + out - r) * 2, 1.5);
  }
  // 달빛이 닿는 왼쪽 모서리
  ctx.fillStyle = linear(ctx, 0, shaftTop, 0, FLOOR - 60, [0, `rgba(${RIM},.55)`], [0.6, `rgba(${RIM},.22)`], [1, `rgba(${RIM},.1)`]);
  ctx.fillRect(x - half, jag[0][1], 2, FLOOR - 60 - jag[0][1]);
}

/** 두 기둥을 잇는 뾰족아치. from~to(0..1)만 남아 있고, 온전하면 위에 벽이 붙는다. */
function paintArch(ctx, x0, x1, y, h, from, to, seed) {
  const N = 26;
  const thick = 30;
  const at = (t) => {
    const s = t < 0.5 ? t * 2 : 2 - t * 2; // 왼쪽과 오른쪽이 꼭대기에서 만난다
    const cx = (x0 + x1) / 2;
    const side = t < 0.5 ? x0 : x1;
    const u = (1 - s) * (1 - s);
    return [u * side + 2 * (1 - s) * s * side + s * s * cx, y - 2 * (1 - s) * s * h * 0.72 - s * s * h];
  };
  const inner = [];
  const outer = [];
  const a = Math.round(from * N);
  const b = Math.round(to * N);
  for (let i = a; i <= b; i++) {
    const [px, py] = at(i / N);
    // 바깥쪽 법선. 꼭대기에서는 곧장 위
    const [qx, qy] = at(clamp(i / N + (i < N / 2 ? 0.01 : -0.01)));
    const d = Math.hypot(qx - px, qy - py) || 1;
    const s = i < N / 2 ? 1 : -1;
    const n = i === N / 2 ? [0, -1.25] : [((qy - py) / d) * s, (-(qx - px) / d) * s];
    const left = Math.min(from > 0 ? i - a : 9, to < 1 ? b - i : 9);
    const chip = [0.3, 0.55, 0.92][left] ?? 1;
    inner.push([px, py]);
    outer.push([px + n[0] * thick * chip, py + n[1] * thick * chip]);
  }
  if (from === 0 && to === 1) {
    // 아치 위에 남은 벽. 윗선은 허물어져 들쭉날쭉하다.
    const top = y - h - 74;
    const edge = [];
    const parts = 22;
    for (let i = 0; i <= parts; i++) {
      const u = i / parts;
      const fall = Math.abs(u * 2 - 0.92) ** 3 * 250;
      const ey = Math.min(y - 4, top + Math.round((fall + hash(seed + i) * 26) / 13) * 13);
      const ex = mix(x0 - 24, x1 + 24, u);
      // 돌이 빠진 자리는 곧게, 깨진 자리는 비스듬하게
      if (i && hash(seed + i * 3) > 0.45) edge.push([ex - 2, edge.at(-1)[1] + 3]);
      edge.push([ex, ey]);
    }
    ctx.save();
    ctx.beginPath();
    edge.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.lineTo(x1 + 26, y);
    ctx.lineTo(x1, y);
    [...inner].reverse().forEach(([px, py]) => ctx.lineTo(px, py));
    ctx.lineTo(x0 - 26, y);
    ctx.closePath();
    ctx.fillStyle = linear(ctx, 0, top, 0, y, [0, '#211b36'], [1, '#17122a']);
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = 'rgba(6,4,14,.45)';
    for (let row = 0, ry = top + 20; ry < y; row++, ry += 26) {
      ctx.fillRect(x0 - 26, ry, x1 - x0 + 52, 1.6);
      for (let bx = x0 - 26 + (row % 2) * 26; bx < x1 + 26; bx += 52) ctx.fillRect(bx + hash(row * 31 + bx) * 8, ry, 1.6, 26);
    }
    ctx.restore();
    ctx.strokeStyle = `rgba(${RIM},.3)`;
    ctx.lineWidth = 1.5;
    poly(ctx, edge);
    ctx.stroke();
  }
  ctx.fillStyle = '#221c38';
  poly(ctx, [...inner, ...outer.reverse()]);
  ctx.fill();
  outer.reverse();
  // 쐐기돌의 이음매
  ctx.strokeStyle = 'rgba(6,4,14,.6)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 2; i < inner.length - 1; i += 2) {
    ctx.moveTo(...inner[i]);
    ctx.lineTo(...outer[i]);
  }
  ctx.stroke();
  const line = (k, color, lw) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    poly(ctx, inner.map(([px, py], i) => [mix(px, outer[i][0], k), mix(py, outer[i][1], k)]));
    ctx.stroke();
  };
  line(0.3, 'rgba(6,4,14,.55)', 3);
  line(0.42, `rgba(${RIM},.1)`, 1.4);
  line(0, `rgba(${RIM},.36)`, 1.6);
  line(1, `rgba(${RIM},.2)`, 1.4);
}

/** 고리를 번갈아 엮은 사슬 */
function paintChain(ctx, points) {
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    ctx.save();
    ctx.translate((x0 + x1) / 2, (y0 + y1) / 2);
    ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
    const l = Math.hypot(x1 - x0, y1 - y0) * 0.68;
    ctx.strokeStyle = '#0c0917';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, l, i % 2 ? 1.2 : 4.6, 0, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = `rgba(${RIM},.26)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(-0.6, -0.6, l, i % 2 ? 1.2 : 4.6, 0, Math.PI * 0.6, Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();
  }
}

function paintMid(ctx, w) {
  // 기둥 셋마다 하나는 부러져 하늘이 열린다. 칸이 홀수라야 모래시계 뒤에 기둥이 겹치지 않는다.
  const n = 2 * Math.max(1, Math.round((w / 330 - 1) / 2)) + 1;
  const gap = w / n;
  const spring = 300;
  const high = Math.min(170, gap * 0.52);
  const piers = Array.from({ length: n + 1 }, (_, i) => ({ x: i * gap, broken: i % 3 === 2, half: 27 }));
  piers.slice(0, -1).forEach((p, i) => {
    const q = piers[i + 1];
    const range = p.broken ? [0.7, 1] : q.broken ? [0, 0.42] : [0, 1];
    paintArch(ctx, p.x + 20, q.x - 20, spring, high, ...range, i * 40 + 5);
  });
  piers.forEach((p, i) => paintPier(ctx, p.x, p.broken ? 420 + hash(i + 8) * 60 : spring - 4, p.half, i * 60 + 11, p.broken));
  // 부러진 기둥 곁에 떨어진 돌
  piers.filter((p) => p.broken).forEach((p, i) => {
    for (let k = 0; k < 7; k++) {
      const s = 14 + hash(i * 9 + k) * 26;
      const x = p.x + (k - 3) * 36 + hash(i + k * 3) * 18;
      const y = FLOOR - s * 0.7;
      ctx.fillStyle = k % 2 ? '#1a1630' : '#201b37';
      poly(ctx, [[x - s, DEEP], [x - s, FLOOR], [x - s * 0.8, y + 4], [x - s * 0.1, y - s * 0.3], [x + s * 0.7, y], [x + s, FLOOR], [x + s, DEEP]]);
      ctx.fill();
      ctx.strokeStyle = `rgba(${RIM},.14)`;
      ctx.lineWidth = 1.4;
      poly(ctx, [[x - s * 0.8, y + 4], [x - s * 0.1, y - s * 0.3], [x + s * 0.7, y]]);
      ctx.stroke();
    }
  });
  // 곧게 늘어진 사슬과 두 기둥에 걸린 사슬
  for (let i = 0; i < n; i++) {
    const x = (i + 0.3 + hash(i + 60) * 0.4) * gap;
    const len = Math.round(12 + hash(i + 61) * 12);
    paintChain(ctx, Array.from({ length: len }, (_, k) => [x + Math.sin(k * 0.12 + i) * 4, -6 + k * 12]));
    const y = -6 + (len - 1) * 12;
    ctx.strokeStyle = '#0c0917';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(x + Math.sin((len - 1) * 0.12 + i) * 4, y + 10, 9, -Math.PI / 2, Math.PI * 0.9);
    ctx.stroke();
    if (i % 3 !== 0) continue;
    const m = Math.round(gap / 13);
    paintChain(ctx, Array.from({ length: m + 1 }, (_, k) => [x + (k / m) * gap * 0.8, -6 + Math.sin((k / m) * Math.PI) * 118]));
  }
  // 천장 쪽 끝은 어둠 속으로 흐려진다
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = linear(ctx, 0, 0, 0, 56, [0, '#000'], [1, 'rgba(0,0,0,0)']);
  ctx.fillRect(0, 0, w, 56);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = linear(ctx, 0, FLOOR - 260, 0, FLOOR, [0, `rgba(${FOG},0)`], [0.6, `rgba(${FOG},.08)`], [1, `rgba(${FOG},.2)`]);
  ctx.fillRect(0, FLOOR - 260, w, DEEP - FLOOR + 260);
}

// ── 앞: 제단과 모래시계, 양 끝 벽, 돌바닥 ──

/** 맵 한가운데의 모래시계. 좌우 위치를 가늠하는 표지다. */
function paintHourglass(ctx, x, base) {
  const metal = (x0, x1) => linear(ctx, x0, 0, x1, 0, [0, '#4d4660'], [0.22, '#5f5670'], [0.5, '#2b2439'], [1, '#191424']);
  const glass = () => {
    ctx.beginPath();
    ctx.moveTo(-40, -172);
    ctx.bezierCurveTo(-44, -122, -7, -108, -5, -93);
    ctx.bezierCurveTo(-7, -78, -44, -64, -40, -14);
    ctx.lineTo(40, -14);
    ctx.bezierCurveTo(44, -64, 7, -78, 5, -93);
    ctx.bezierCurveTo(7, -108, 44, -122, 40, -172);
    ctx.closePath();
  };
  ctx.save();
  ctx.translate(x, base);
  // 뒤쪽 기둥
  ctx.fillStyle = '#1d172b';
  ctx.fillRect(-20, -176, 5, 162);
  ctx.fillRect(15, -176, 5, 162);
  glass();
  ctx.fillStyle = linear(ctx, -42, 0, 42, 0, [0, 'rgba(120,136,190,.3)'], [0.3, 'rgba(70,78,124,.2)'], [1, 'rgba(26,24,50,.42)']);
  ctx.fill();
  ctx.save();
  ctx.clip();
  // 식은 모래
  const sand = linear(ctx, -36, 0, 36, 0, [0, '#5e2b3a'], [0.4, '#482031'], [1, '#2a1220']);
  ctx.fillStyle = sand;
  ctx.beginPath();
  ctx.moveTo(-46, -140);
  ctx.quadraticCurveTo(0, -130, 46, -142);
  ctx.lineTo(8, -92);
  ctx.lineTo(-8, -92);
  ctx.moveTo(-46, -12);
  ctx.quadraticCurveTo(-18, -32, 0, -52);
  ctx.quadraticCurveTo(18, -32, 46, -12);
  ctx.fill();
  ctx.fillRect(-1.2, -94, 2.4, 46);
  ctx.strokeStyle = 'rgba(168,104,118,.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-46, -140);
  ctx.quadraticCurveTo(0, -130, 46, -142);
  ctx.moveTo(-38, -18);
  ctx.quadraticCurveTo(-18, -32, 0, -52);
  ctx.stroke();
  ctx.restore();
  glass();
  ctx.strokeStyle = 'rgba(132,142,190,.5)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // 유리에 비친 빛
  ctx.strokeStyle = 'rgba(178,190,232,.42)';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-33, -160);
  ctx.quadraticCurveTo(-33, -136, -22, -122);
  ctx.moveTo(-25, -62);
  ctx.quadraticCurveTo(-34, -46, -33, -30);
  ctx.stroke();
  ctx.lineCap = 'butt';
  // 앞쪽 기둥: 가운데가 부푼 금속 막대
  for (const px of [-48, 48]) {
    ctx.fillStyle = metal(px - 6, px + 6);
    ctx.beginPath();
    ctx.moveTo(px - 3, -176);
    ctx.quadraticCurveTo(px - 4, -120, px - 3, -104);
    ctx.quadraticCurveTo(px - 9, -94, px - 3, -84);
    ctx.quadraticCurveTo(px - 4, -60, px - 3, -14);
    ctx.lineTo(px + 3, -14);
    ctx.quadraticCurveTo(px + 4, -60, px + 3, -84);
    ctx.quadraticCurveTo(px + 9, -94, px + 3, -104);
    ctx.quadraticCurveTo(px + 4, -120, px + 3, -176);
    ctx.fill();
  }
  // 위아래 판: 테를 두 겹으로 두른 원판
  for (const [y, flip] of [[-190, 1], [-14, -1]]) {
    const wide = flip > 0 ? y : y + 7;
    const thin = flip > 0 ? y + 8 : y;
    ctx.fillStyle = metal(-50, 50);
    ctx.beginPath();
    ctx.roundRect(-50, thin, 100, 7, 2);
    ctx.fill();
    ctx.fillStyle = metal(-58, 58);
    ctx.beginPath();
    ctx.roundRect(-58, wide, 116, 8, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(176,184,224,.4)';
    ctx.fillRect(-55, wide, 96, 1.4);
    ctx.fillStyle = 'rgba(10,6,18,.5)';
    for (let i = -4; i <= 4; i++) ctx.fillRect(i * 11 - 1, thin + 1, 2, 5);
  }
  // 꼭대기의 초승달 장식
  ctx.fillStyle = '#4b4460';
  ctx.beginPath();
  ctx.arc(0, -204, 12, Math.PI * 0.05, Math.PI * 0.95);
  ctx.quadraticCurveTo(0, -192, 12, -202);
  ctx.fill();
  ctx.fillRect(-2, -196, 4, 7);
  ctx.restore();
}

/** 계단식 제단의 한 층: 튀어나온 갓돌, 그늘, 벽에 새긴 뾰족아치 */
function paintTier(ctx, x, y, w, h, seed) {
  const l = x - w / 2;
  ctx.fillStyle = linear(ctx, 0, y, 0, y + h, [0, '#1c172e'], [1, '#161226']);
  ctx.fillRect(l + 8, y, w - 16, h);
  const n = Math.max(3, Math.round(w / 46));
  const step = (w - 28) / n;
  ctx.beginPath();
  for (let i = 0; i < n; i++) lancet(ctx, l + 14 + (i + 0.5) * step, y + h - 5, step * 0.32, h - 17);
  ctx.fillStyle = 'rgba(7,5,15,.5)';
  ctx.fill();
  ctx.strokeStyle = `rgba(${RIM},.08)`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(4,2,10,.5)';
  ctx.fillRect(l + 8, y + 9, w - 16, 5);
  // 갓돌. 군데군데 이가 빠졌다.
  const cap = [[l, y + 9], [l, y]];
  for (let i = 1; i < 12; i++) {
    const cx = l + (i / 12) * w;
    if (hash(seed + i) > 0.68) cap.push([cx - 9, y], [cx - 4, y + 5], [cx + 3, y + 4], [cx + 8, y]);
  }
  cap.push([l + w, y], [l + w, y + 9]);
  ctx.fillStyle = '#29233e';
  poly(ctx, cap);
  ctx.fill();
  ctx.strokeStyle = `rgba(${RIM},.36)`;
  ctx.lineWidth = 1.5;
  poly(ctx, cap.slice(1, -1));
  ctx.stroke();
}

function paintAltar(ctx, x) {
  const h = 46;
  const widths = [820, 640, 460, 280];
  widths.forEach((w, i) => paintTier(ctx, x, FLOOR - (i + 1) * h, w, h, 70 + i * 20));
  // 가운데로 난 좁은 계단
  const steps = 12;
  const rise = (h * widths.length) / steps;
  for (let i = steps - 1; i >= 0; i--) {
    const half = 88 - i * 3;
    const y = FLOOR - (i + 1) * rise;
    ctx.fillStyle = i % 2 ? '#19142a' : '#1c172f';
    ctx.fillRect(x - half, y, half * 2, rise);
    ctx.fillStyle = `rgba(${RIM},.13)`;
    ctx.fillRect(x - half, y, half * 2, 1.5);
    ctx.fillStyle = 'rgba(4,2,10,.35)';
    ctx.fillRect(x - half, y + rise - 4, half * 2, 4);
  }
  for (const s of [-1, 1]) {
    ctx.fillStyle = s < 0 ? '#282240' : '#1a152b';
    poly(ctx, [[x + s * 88, FLOOR], [x + s * 53, FLOOR - h * 4], [x + s * 63, FLOOR - h * 4], [x + s * 102, FLOOR]]);
    ctx.fill();
  }
}

/** 맵 끝의 허물어진 벽. dir은 벽에서 안쪽을 보는 방향 */
function paintEnd(ctx, x, dir) {
  ctx.save();
  ctx.translate(x, 0);
  ctx.scale(dir, 1);
  const edge = [[0, 210], [44, 218], [52, 262], [74, 268], [80, 330], [106, 338], [112, 420], [138, 428], [142, 520], [166, 526], [172, 600], [196, 606], [200, FLOOR]];
  poly(ctx, [...edge, [0, FLOOR]]);
  ctx.fillStyle = linear(ctx, 0, 0, 200, 0, [0, '#110d1e'], [1, '#231d39']);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(4,2,10,.55)';
  for (let row = 0, y = 216; y < FLOOR; row++, y += 38) {
    ctx.fillRect(0, y, 210, 2);
    for (let bx = (row % 2) * 34; bx < 210; bx += 68) ctx.fillRect(bx + hash(row * 7 + bx) * 10, y, 2, 38);
  }
  ctx.fillStyle = `rgba(${RIM},.06)`;
  for (let y = 218; y < FLOOR; y += 38) ctx.fillRect(0, y, 210, 1.4);
  ctx.fillStyle = '#080612';
  ctx.beginPath();
  lancet(ctx, 62, 610, 19, 150);
  ctx.fill();
  ctx.strokeStyle = '#2a2440';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = linear(ctx, 0, 210, 0, FLOOR, [0, `rgba(${RIM},.42)`], [1, `rgba(${RIM},.14)`]);
  ctx.lineWidth = 1.6;
  poly(ctx, edge);
  ctx.stroke();
  ctx.restore();
}

function paintGround(ctx, w) {
  ctx.fillStyle = linear(ctx, 0, FLOOR, 0, VIEW_H, [0, '#38385a'], [0.16, '#262440'], [0.5, '#17142a'], [1, GROUND]);
  ctx.fillRect(0, FLOOR, w, VIEW_H - FLOOR);
  // 앞으로 올수록 넓어지는 판석
  const rows = [FLOOR + 2, FLOOR + 17, FLOOR + 41, VIEW_H];
  for (let r = 0; r < 3; r++) {
    const [y0, y1] = [rows[r], rows[r + 1]];
    const size = 92 + r * 34;
    for (let i = -1; i * size < w; i++) {
      const x = (i + (r % 2) * 0.5) * size + hash(r * 50 + i) * 18;
      const tone = hash(r * 90 + i + 7);
      ctx.fillStyle = tone > 0.5 ? `rgba(${RIM},${(tone - 0.5) * 0.09})` : `rgba(4,2,10,${(0.5 - tone) * 0.5})`;
      ctx.fillRect(x, y0, size, y1 - y0);
      ctx.strokeStyle = 'rgba(4,2,10,.7)';
      ctx.lineWidth = 1.4 + r * 0.5;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x + (hash(i + r) - 0.5) * 10, y1);
      if (hash(r * 33 + i + 2) > 0.72) crack(ctx, x + size * 0.5, y0, y1 - y0, i * 11 + r, 5 * (hash(i) - 0.5));
      ctx.stroke();
    }
    if (!r) continue;
    ctx.fillStyle = 'rgba(4,2,10,.65)';
    ctx.fillRect(0, y0 - 2, w, 2);
    ctx.fillStyle = `rgba(${RIM},.12)`;
    ctx.fillRect(0, y0, w, 1.2);
  }
  // 바닥선은 또렷해야 한다
  ctx.fillStyle = '#8088b2';
  ctx.fillRect(0, FLOOR, w, 2);
}

/** 맵 밖: 버튼이 놓이는 어두운 벽. dir은 맵에서 바깥을 보는 방향 */
function paintOutside(ctx, x, size, dir) {
  if (!size) return;
  ctx.save();
  ctx.translate(x, 0);
  ctx.scale(dir, 1);
  ctx.fillStyle = '#110d1e';
  poly(ctx, [[0, 210], [60, 196], [68, 150], [130, 140], [138, 84], [210, 76], [218, 0], [size, 0], [size, FLOOR], [0, FLOOR]]);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(4,2,10,.55)';
  for (let row = 0, y = 26; y < FLOOR; row++, y += 38) {
    ctx.fillRect(0, y, size, 2);
    for (let bx = (row % 2) * 34; bx < size; bx += 68) ctx.fillRect(bx + hash(row * 7 + bx) * 10, y, 2, 38);
  }
  ctx.restore();
  ctx.restore();
}

/** w는 그림의 폭, before와 after는 그 가운데 맵 밖인 폭 */
function paintNear(ctx, w, before = 0, after = 0) {
  const [x0, x1] = [before, w - after];
  paintAltar(ctx, (x0 + x1) / 2);
  paintHourglass(ctx, (x0 + x1) / 2, FLOOR - 184);
  paintOutside(ctx, x0, before, -1);
  paintOutside(ctx, x1, after, 1);
  paintEnd(ctx, x0, 1);
  paintEnd(ctx, x1, -1);
  // 바닥 가까이는 푸른 안개로 밝혀 인물의 윤곽을 살린다
  ctx.fillStyle = linear(ctx, 0, FLOOR - 190, 0, FLOOR, [0, `rgba(${FOG},0)`], [1, `rgba(${FOG},.16)`]);
  ctx.fillRect(0, FLOOR - 190, w, 190);
  paintGround(ctx, w);
}

export function paintVignette(ctx, w) {
  ctx.fillStyle = linear(ctx, 0, 0, 0, 230, [0, 'rgba(6,4,13,.86)'], [0.4, 'rgba(6,4,13,.42)'], [1, 'rgba(6,4,13,0)']);
  ctx.fillRect(0, 0, w, 230);
  const v = ctx.createRadialGradient(w / 2, 430, 420, w / 2, 430, Math.max(880, w * 0.62));
  v.addColorStop(0, 'rgba(5,3,12,0)');
  v.addColorStop(1, 'rgba(5,3,12,.55)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, VIEW_H);
}

/** 배경 층: 카메라가 움직인 거리의 몇 배로 움직이는지 */
export const LAYERS = [
  { paint: paintFar, speed: 0.25, vertical: 0 },
  { paint: paintMid, speed: 0.55, vertical: 0.5 },
  { paint: paintNear, speed: 1, vertical: 1 },
];

// ── 매 프레임: 낮은 안개와 떠다니는 불티 ──

let fogs = null;

/** 안개 조각 세 장. 크게 늘여 쓰므로 작아도 된다. */
function fogSprites() {
  fogs ??= [0, 1, 2].map((s) => {
    const c = makeCanvas(192, 48);
    const g = c.getContext('2d');
    for (let i = 0; i < 9; i++) {
      const u = (i + 0.5) / 9;
      const wide = Math.sin(u * Math.PI);
      puff(g, 34 + u * 124, 29 + (hash(s * 20 + i) - 0.5) * 14 * wide, 32, 5 + wide * 10 * (0.5 + hash(s * 30 + i) * 0.5), '128,146,200', 0.4);
    }
    return c;
  });
  return fogs;
}

/** 배경 앞에 떠다니는 것. 매 프레임 그린다. */
export function drawAir(r) {
  const { ctx, f } = r;
  const sprites = fogSprites();
  const span = r.arenaW + 700;
  const n = Math.ceil(span / 330);
  for (let i = 0; i < n; i++) {
    const w = 440 + hash(i + 80) * 200;
    const speed = 0.12 + hash(i + 81) * 0.2;
    const x = ((i / n) * span + f * speed) % span - 700;
    if (x > r.right || x + w < r.left) continue;
    ctx.globalAlpha = 0.2 + 0.06 * Math.sin(f * 0.008 + i * 1.7);
    ctx.drawImage(sprites[i % 3], x, FLOOR - 58 - hash(i + 82) * 28, w, 64);
  }
  for (let i = 0; i < 44; i++) {
    const x = hash(i + 20) * r.arenaW + Math.sin(f * 0.01 + i) * 24;
    if (x < r.left || x > r.right) continue;
    const up = (hash(i) * 640 + f * (0.12 + hash(i + 5) * 0.24)) % 640;
    const ember = i % 3 === 0;
    // 불티는 바닥 가까이에서 보이지 않는다. 붉은 것은 위험 표시와 헷갈린다.
    const show = ember ? clamp((up - 260) / 60) : 1;
    if (show === 0) continue;
    ctx.globalAlpha = show * clamp((640 - up) / 80) * (0.12 + 0.24 * (0.5 + 0.5 * Math.sin(f * 0.04 + i * 2)));
    ctx.fillStyle = ember ? '#d08a5c' : '#9aa6d6';
    const s = ember ? 2.6 : 1.8;
    ctx.fillRect(x, FLOOR - up, s, s);
  }
  ctx.globalAlpha = 1;
}
