// 그리기 파일들이 함께 쓰는 화면 상수와 계산.

export const VIEW_H = 768;
export const FLOOR = 690; // 월드 y = 0의 화면 높이
export const TAU = Math.PI * 2;

export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const easeOut = (t) => 1 - (1 - t) * (1 - t);
/** 0..1을 양 끝에서 느리게 */
export const smooth = (t) => t * t * (3 - 2 * t);
export const rad = (deg) => (deg * Math.PI) / 180;
export const sy = (y) => FLOOR - y;
/** 0..1 유사 난수. 같은 입력이면 항상 같은 값이라 화면이 깜빡이지 않는다. */
export const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export function makeCanvas(w, h) {
  const c = globalThis.document ? document.createElement('canvas') : new OffscreenCanvas(1, 1); // Worker에는 document가 없다
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** 시간표 [[프레임, 값], ...]를 부드럽게 잇는다. 양 끝 밖은 끝 값 그대로. */
export function track(keys, t) {
  const last = keys.length - 1;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[last][0]) return keys[last][1];
  let i = 0;
  while (t > keys[i + 1][0]) i++;
  const [[t0, v0], [t1, v1]] = [keys[i], keys[i + 1]];
  // 방향이 바뀌는 점에서는 멈추게 해 값이 튀어 넘지 않게 한다
  const slope = (k) => {
    if (k <= 0 || k >= last) return 0;
    const a = (keys[k][1] - keys[k - 1][1]) / (keys[k][0] - keys[k - 1][0]);
    const b = (keys[k + 1][1] - keys[k][1]) / (keys[k + 1][0] - keys[k][0]);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const d = t1 - t0;
  const u = (t - t0) / d;
  const [u2, u3] = [u * u, u * u * u];
  return (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * d * slope(i) + (3 * u2 - 2 * u3) * v1 + (u3 - u2) * d * slope(i + 1);
}

/** 두 마디 팔의 팔꿈치 */
export const elbow = (x0, y0, x1, y1) => [(x0 + x1) / 2 - (y1 - y0) * 0.16, (y0 + y1) / 2 + Math.abs(x1 - x0) * 0.16 + 5];

/** 양 끝의 굵기가 다른 둥근 막대를 지금 경로에 더한다. */
export function taper(ctx, x0, y0, w0, x1, y1, w1) {
  const a = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2;
  ctx.moveTo(x0 + Math.cos(a) * w0 * 0.5, y0 + Math.sin(a) * w0 * 0.5);
  ctx.arc(x0, y0, w0 / 2, a, a + Math.PI);
  ctx.arc(x1, y1, w1 / 2, a + Math.PI, a + TAU);
  ctx.closePath();
}

/** 휘어진 가닥을 지금 경로에 더한다. w0로 시작해 가운데 폭이 w이고 끝은 뾰족하다. */
export function ribbon(ctx, [x0, y0, ax, ay, bx, by, x1, y1], w0, w) {
  const l = 2 * (Math.hypot(x1 - x0, y1 - y0) || 1);
  const [nx, ny] = [(y0 - y1) / l, (x1 - x0) / l];
  ctx.moveTo(x0 + nx * w0, y0 + ny * w0);
  ctx.bezierCurveTo(ax + nx * w, ay + ny * w, bx + nx * w, by + ny * w, x1, y1);
  ctx.bezierCurveTo(bx - nx * w, by - ny * w, ax - nx * w, ay - ny * w, x0 - nx * w0, y0 - ny * w0);
  ctx.closePath();
}

const parts = new WeakMap();

/** 화면 크기가 바뀌면 예전 크기의 그림을 버린다. */
export const dropStills = (r) => parts.delete(r);

/**
 * 움직이지 않는 부분을 처음 한 번만 그려 두고 그다음부터는 그림으로 찍는다.
 * 지금 화면에 나오는 크기에 맞춰 만들므로, 크게 그릴 때는 큰 그림을 따로 둔다.
 */
export function still(r, key, [x0, y0, w, h], paint) {
  const { ctx } = r;
  const m = ctx.getTransform();
  const scale = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
  const density = clamp(Math.ceil(scale * 2) / 2, 0.5, 4);
  let own = parts.get(r);
  if (!own) parts.set(r, (own = new Map()));
  const id = `${key}@${density}`;
  let img = own.get(id);
  if (!img) {
    img = makeCanvas(w * density, h * density);
    const x = img.getContext('2d');
    x.scale(density, density);
    x.translate(-x0, -y0);
    const { f } = r;
    r.ctx = x;
    r.f = 0; // 언제 처음 그려도 같은 그림이 되게 한다
    try {
      paint();
    } finally {
      r.ctx = ctx;
      r.f = f;
    }
    own.set(id, img);
  }
  ctx.drawImage(img, x0, y0, img.width / density, img.height / density);
}
