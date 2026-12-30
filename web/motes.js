// 도감 첫 화면의 그림 위로 천천히 떠오르는 불티.
import { hash, TAU } from './draw-kit.js';

const COUNT = 34;

/** @param colors [가운데, 둘레]  @returns 그리는 함수 (ctx, w, h, 초) */
export const motes = ([core, rim]) => (ctx, w, h, t) => {
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < COUNT; i++) {
    const life = 9 + hash(i) * 9; // 바닥에서 위까지 가는 시간
    const u = (t / life + hash(i + 40)) % 1;
    const x = w * (0.34 + 0.68 * hash(i + 80)) + Math.sin(t * (0.3 + hash(i + 7) * 0.4) + i) * 16 - u * 36;
    const y = h * (1.02 - u * 0.95);
    const size = 0.8 + hash(i + 120) * 1.7;
    const alpha = Math.sin(u * Math.PI) * (0.45 + 0.35 * Math.sin(t * 2.1 + i * 1.7));
    ctx.fillStyle = rim;
    ctx.globalAlpha = alpha * 0.22;
    ctx.beginPath();
    ctx.arc(x, y, size * 3.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = core;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.ellipse(x, y, size * 0.75, size * 1.5, 0.5, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
};
