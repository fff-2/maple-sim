// 대전의 입력: 누르고 있는 버튼을 숫자 하나로 모은다. 점프나 시전으로 바꾸는 일은 코어(duel.rs)가 한다.
import { FORBIDDEN } from './input.js';

/** duel.rs의 button과 같은 값 */
export const BUTTON = { left: 1, right: 2, up: 4, down: 8, jump: 16, attack: 32, heavy: 64, dash: 128, guard: 256, again: 512 };

const MAIN = {
  left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown',
  jump: 'Space', attack: 'KeyA', heavy: 'KeyS', dash: 'ShiftLeft', guard: 'KeyD',
};
const PAIR_KEYS = [
  { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', jump: 'Space', attack: 'KeyF', heavy: 'KeyG', dash: 'KeyT', guard: 'KeyR' },
  { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', jump: 'KeyJ', attack: 'KeyK', heavy: 'KeyL', dash: 'KeyO', guard: 'KeyI' },
];
/** 브라우저에 남기는 이름: 혼자, 둘이 */
const STORE = ['duel.keys', 'duel.keys.pair'];

/** 저장한 키. 없거나 빠진 것, 겹친 것이 있으면 null */
function saved(name, defaults) {
  try {
    const all = JSON.parse(localStorage.getItem(name));
    const keys = defaults.map((d, who) => Object.fromEntries(Object.keys(d).map((id) => [id, all[who][id]])));
    const codes = keys.flatMap(Object.values);
    const fine = codes.every((c) => typeof c === 'string' && c && !FORBIDDEN.test(c)) && new Set(codes).size === codes.length;
    return fine ? keys : null;
  } catch { return null; }
}

/** 한 컴퓨터에서 둘이 할 때: 왼쪽 사람과 오른쪽 사람 */
export const PAIR = saved(STORE[1], PAIR_KEYS) ?? PAIR_KEYS.map((keys) => ({ ...keys }));

/** 혼자 쓸 때의 키. 대전에서 바꾼 적이 없으면 이동, 점프, 대시는 보스전에서 바꾼 키를 따른다. */
export function mainKeys() {
  const own = saved(STORE[0], [MAIN]);
  if (own) return own[0];
  const { attack, heavy, guard, ...moves } = MAIN;
  try {
    const boss = JSON.parse(localStorage.getItem('boss-sim.keys.basic')) ?? {};
    for (const id of Object.keys(moves)) if (typeof boss[id] === 'string') moves[id] = boss[id];
  } catch { /* 저장소를 못 쓰면 기본 키 */ }
  // A, S, D로 움직이는 사람은 오른손 자리에 둔다
  const used = Object.values(moves);
  const hand = [[attack, heavy, guard], ['KeyJ', 'KeyK', 'KeyL']].find((codes) => !codes.some((c) => used.includes(c)));
  return hand ? { ...moves, attack: hand[0], heavy: hand[1], guard: hand[2] } : { ...MAIN };
}

function save(hands) {
  try {
    localStorage.setItem(STORE[hands.length - 1], JSON.stringify(hands));
  } catch { /* 저장하지 못해도 이번에는 적용된다 */ }
}

/**
 * hands(혼자면 [키], 둘이면 PAIR)의 who가 쓰는 id의 키를 바꾼다. 이미 쓰는 키면 서로 바꾼다.
 * 쓸 수 없는 키면 false.
 */
export function bind(hands, who, id, code) {
  if (!code || FORBIDDEN.test(code)) return false;
  for (const keys of hands) for (const other of Object.keys(keys)) if (keys[other] === code) keys[other] = hands[who][id];
  hands[who][id] = code;
  save(hands);
  return true;
}

/** 처음 키로 되돌린다. */
export function resetKeys(hands) {
  for (const [who, keys] of hands.entries()) Object.assign(keys, hands.length > 1 ? PAIR_KEYS[who] : MAIN);
  save(hands);
}

/** 한 사람의 버튼. touch.js의 Pad와 Buttons가 그대로 쓸 수 있게 input.js와 같은 이름을 쓴다. */
export class Hands {
  constructor(keys) {
    this.keys = keys;
    this.clear();
  }

  clear() {
    this.held = new Map();
    /** 아직 틱에 전하지 못한 새 입력. 한 틱보다 짧게 눌러도 한 틱은 누른 것으로 본다 */
    this.fresh = 0;
  }

  press(id, source) {
    const sources = this.held.get(id) ?? new Set();
    this.held.set(id, sources.add(source));
    this.fresh |= BUTTON[id];
  }

  release(id, source) {
    const sources = this.held.get(id);
    if (sources?.delete(source) && !sources.size) this.held.delete(id);
  }

  get buttons() {
    let all = this.fresh;
    for (const id of this.held.keys()) all |= BUTTON[id];
    return all;
  }

  /** 읽은 버튼이 틱에 쓰였을 때 부른다. */
  used() {
    this.fresh = 0;
  }
}

/** 누르고 있는 동안 이어지는 버튼. 공격과 대시는 다시 눌러야 나간다 */
const STAYS = ['left', 'right', 'up', 'down', 'guard'];

/**
 * 키보드를 여러 사람의 버튼에 나눠 준다. @param active () => 지금 게임 키를 받을지
 * 돌려주는 함수는 메뉴를 닫을 때 부른다. 아직 누르고 있는 이동과 막기를 이어 간다.
 */
export function listen(hands, active) {
  const find = (code) => {
    for (const h of hands()) for (const [id, key] of Object.entries(h.keys)) if (key === code) return [h, id];
    return null;
  };
  /** 게임 키를 받지 않는 동안에도 기억하는, 눌려 있는 키 */
  const down = new Set();
  window.addEventListener('keydown', (e) => {
    down.add(e.code);
    const hit = active() && !e.metaKey && find(e.code);
    if (!hit || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    if (!e.repeat) hit[0].press(hit[1], e.code);
  });
  window.addEventListener('keyup', (e) => {
    down.delete(e.code);
    const hit = find(e.code);
    hit?.[0].release(hit[1], e.code);
  });
  window.addEventListener('blur', () => {
    down.clear();
    hands().forEach((h) => h.clear());
  });
  return () => {
    for (const h of hands()) for (const id of STAYS) if (down.has(h.keys[id])) h.press(id, h.keys[id]);
  };
}
