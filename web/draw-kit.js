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
  const c = document.createElement('canvas');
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
