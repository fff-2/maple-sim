// 전투 화면의 배경. 피해야 할 것보다 어둡고 흐리게 그린다.
import { FLOOR, hash, TAU, VIEW_H } from './draw-kit.js';

// ── 배경: 폭이 넓은 그림 세 장을 미리 그려 두고, 멀수록 천천히 움직인다 ──

/** 맨 뒤: 동굴 벽과 새어 드는 빛. 불투명. */
function paintFar(ctx, w) {
  const sky = ctx.createLinearGradient(0, 0, 0, FLOOR);
  sky.addColorStop(0, '#0d1f16');
  sky.addColorStop(0.5, '#173224');
  sky.addColorStop(1, '#1f3f2c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, VIEW_H);
  for (const [u, y, r, a] of [[0.5, 430, 480, 0.42], [0.14, 470, 300, 0.24], [0.86, 460, 320, 0.26]]) {
    const x = u * w;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(120,170,96,${a})`);
    g.addColorStop(0.5, `rgba(62,104,66,${a * 0.45})`);
    g.addColorStop(1, 'rgba(24,50,36,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, FLOOR);
  }
  // 먼 바위 기둥
  ctx.fillStyle = '#152d20';
  ctx.beginPath();
  const n = Math.round(w / 95);
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * w + (hash(3 + i) - 0.5) * 80;
    const up = 210 * (0.5 + hash(3 + i * 3.1) * 1.1);
    const down = 190 * (0.45 + hash(3 + i * 5.3));
    const half = 60 * (0.6 + hash(3 + i * 7.7) * 0.8);
    ctx.moveTo(x - half, FLOOR);
    ctx.quadraticCurveTo(x - half * 0.25, FLOOR - up * 0.4, x, FLOOR - up);
    ctx.quadraticCurveTo(x + half * 0.3, FLOOR - up * 0.35, x + half, FLOOR);
    ctx.moveTo(x + 45 - half, 0);
    ctx.quadraticCurveTo(x + 45 - half * 0.25, down * 0.4, x + 45, down);
    ctx.quadraticCurveTo(x + 45 + half * 0.3, down * 0.4, x + 45 + half, 0);
  }
  ctx.fill();
}

/** 돌덩이를 벽돌처럼 쌓는다. 층마다 좁아진다. */
function paintBlocks(ctx, cx, base, widths, bh, colors, seed) {
  widths.forEach((w, row) => {
    const n = Math.max(1, Math.round(w / 74));
    const bw = w / n;
    const y = base - (row + 1) * bh;
    for (let i = 0; i < n; i++) {
      const x = cx - w / 2 + i * bw;
      const r = hash(seed + row * 17 + i);
      const drop = r > 0.86 ? 7 : 0; // 이가 빠진 돌
      ctx.fillStyle = colors[Math.floor(r * 97) % colors.length];
      ctx.fillRect(x, y + drop, bw - 2, bh - drop - 2);
      ctx.fillStyle = 'rgba(176,206,130,.10)';
      ctx.fillRect(x, y + drop, bw - 2, 3);
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      ctx.fillRect(x + bw - 9, y + drop, 7, bh - drop - 2);
    }
  });
}

/** 중간: 무너진 돌무더기와 갈비뼈. */
function paintMid(ctx, w) {
  const colors = ['#11231a', '#0f2018', '#13271d'];
  for (let i = 0, x = 60; x < w; i++, x += 250 + hash(i + 70) * 150) {
    const rows = 3 + Math.floor(hash(i + 31) * 4);
    const top = 70 + hash(i + 12) * 60;
    paintBlocks(ctx, x, FLOOR, Array.from({ length: rows }, (_, k) => top + (rows - 1 - k) * 46), 52, colors, i * 100);
  }
  ctx.strokeStyle = 'rgba(134,156,112,.2)';
  ctx.lineCap = 'round';
  for (const at of [0.24, 0.7]) {
    for (let i = 0; i < 6; i++) {
      const x = at * w + i * 56;
      ctx.lineWidth = 11 - i * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, FLOOR);
      ctx.bezierCurveTo(x - 34, FLOOR - 90, x - 10, FLOOR - 190 + i * 14, x + 60, FLOOR - 205 + i * 18);
      ctx.stroke();
    }
  }
  ctx.lineCap = 'butt';
  ctx.fillStyle = '#0b1811';
  ctx.beginPath();
  const n = Math.round(w / 150);
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * w + (hash(90 + i) - 0.5) * 80;
    const down = 120 * (0.45 + hash(90 + i * 5.3));
    ctx.moveTo(x - 80, 0);
    ctx.quadraticCurveTo(x - 20, down * 0.4, x, down);
    ctx.quadraticCurveTo(x + 24, down * 0.4, x + 80, 0);
  }
  ctx.fill();
  const fog = ctx.createLinearGradient(0, FLOOR - 200, 0, FLOOR);
  fog.addColorStop(0, 'rgba(96,136,84,0)');
  fog.addColorStop(1, 'rgba(96,136,84,.2)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, FLOOR - 200, w, 200);
}

/** 맵 한가운데의 모래시계. 좌우 위치를 가늠하는 표지다. */
function paintHourglass(ctx, x, base) {
  ctx.save();
  ctx.translate(x, base);
  ctx.fillStyle = 'rgba(150,190,120,.16)';
  ctx.strokeStyle = '#4b5a35';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-40, -176);
  ctx.bezierCurveTo(-42, -116, -8, -104, -6, -92);
  ctx.bezierCurveTo(-8, -80, -42, -66, -40, -12);
  ctx.lineTo(40, -12);
  ctx.bezierCurveTo(42, -66, 8, -80, 6, -92);
  ctx.bezierCurveTo(8, -104, 42, -116, 40, -176);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#6f7f35';
  ctx.beginPath();
  ctx.moveTo(-34, -146);
  ctx.quadraticCurveTo(-22, -110, 0, -94);
  ctx.quadraticCurveTo(22, -110, 34, -146);
  ctx.moveTo(-37, -13);
  ctx.quadraticCurveTo(-16, -46, 0, -50);
  ctx.quadraticCurveTo(16, -46, 37, -13);
  ctx.fill();
  ctx.fillRect(-1.5, -94, 3, 50);
  ctx.fillStyle = '#2c3421';
  ctx.strokeStyle = '#59663c';
  ctx.lineWidth = 2;
  for (const y of [-190, -14]) {
    ctx.fillRect(-56, y, 112, 14);
    ctx.strokeRect(-56, y, 112, 14);
  }
  for (const px of [-50, 44]) ctx.fillRect(px, -176, 6, 162);
  ctx.restore();
}

/** 앞: 가운데 피라미드와 바닥. 월드와 똑같이 움직인다. */
function paintNear(ctx, w) {
  const colors = ['#14221a', '#112018', '#17271d'];
  const bh = 46;
  const widths = [820, 640, 460, 280];
  paintBlocks(ctx, w / 2, FLOOR, widths, bh, colors, 7);
  paintHourglass(ctx, w / 2, FLOOR - widths.length * bh);
  for (const [x, dir] of [[0, 1], [w, -1]]) {
    paintBlocks(ctx, x, FLOOR, [360, 250, 170, 120], 58, colors, 40 + dir);
  }
  const shade = ctx.createLinearGradient(0, FLOOR - 210, 0, FLOOR);
  shade.addColorStop(0, 'rgba(8,16,11,0)');
  shade.addColorStop(1, 'rgba(8,16,11,.42)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, FLOOR - 210, w, 210);

  const ground = ctx.createLinearGradient(0, FLOOR, 0, VIEW_H);
  ground.addColorStop(0, '#3a4528');
  ground.addColorStop(0.2, '#1b2516');
  ground.addColorStop(1, '#060a06');
  ctx.fillStyle = ground;
  ctx.fillRect(0, FLOOR, w, VIEW_H - FLOOR + 400);
  ctx.strokeStyle = 'rgba(0,0,0,.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i * 66 < w; i++) {
    const x = i * 66 + hash(i) * 40;
    const y = FLOOR + 8 + hash(i + 9) * 14;
    ctx.moveTo(x, FLOOR + 2);
    ctx.lineTo(x + (hash(i + 2) - 0.5) * 26, y + 8);
    ctx.lineTo(x + (hash(i + 5) - 0.5) * 60, VIEW_H);
  }
  ctx.stroke();
  ctx.fillStyle = '#8a9c58';
  ctx.fillRect(0, FLOOR, w, 2);
}

export function paintVignette(ctx, w) {
  const v = ctx.createRadialGradient(w / 2, 410, 420, w / 2, 410, 880);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,.6)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, VIEW_H);
}

/** 배경 층: 카메라가 움직인 거리의 몇 배로 움직이는지 */
export const LAYERS = [
  { paint: paintFar, speed: 0.25, vertical: 0 },
  { paint: paintMid, speed: 0.55, vertical: 0.5 },
  { paint: paintNear, speed: 1, vertical: 1 },
];

/** 배경 앞에 떠다니는 것. 매 프레임 그린다. */
export function drawAir(r) {
  const { ctx, f } = r;
  ctx.fillStyle = '#a7e8c4';
  for (let i = 0; i < 34; i++) {
    const y = (hash(i) * 600 + f * (0.12 + hash(i + 5) * 0.2)) % 600;
    const x = hash(i + 20) * r.arenaW + Math.sin(f * 0.01 + i) * 24;
    ctx.globalAlpha = 0.12 + 0.2 * (0.5 + 0.5 * Math.sin(f * 0.04 + i * 2));
    ctx.fillRect(x, FLOOR - y, 2.5, 2.5);
  }
  ctx.globalAlpha = 1;
}
