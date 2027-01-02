// 화면이 그려지는 간격을 틱에 맞춘다
const NEAR = [[1 / 60, 0.0015], [1 / 120, 0.0007]]; // 144Hz(6.9ms)를 120Hz로 보지 않을 만큼만

/** 60Hz와 120Hz 화면의 작은 시간 오차를 없앤다. 그대로 두면 0틱과 2틱이 번갈아 나와 떨려 보인다 (초) */
export function steady(dt) {
  return NEAR.find(([exact, far]) => Math.abs(dt - exact) < far)?.[0] ?? dt;
}
