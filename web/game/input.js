// 키보드 → 한 프레임의 입력(이동 방향, 엎드리기, 점프·제단, 스킬).
//  - 점프: 지상에서 누르고 있으면 착지할 때마다 다시 뛴다. 공중에서 새로 누르면 볼트, 위를 누른 채면 윗볼트.
//  - 스킬: 쓸 수 없을 때 누른 키는 기억하지 않는다. 누르고 있으면 쓸 수 있게 되는 순간 나간다.
// 어떤 키가 있는지는 직업마다 다르다 (classes.js). 가능 여부는 sim의 mask()와 skill_mask()만 보고, 규칙은 여기서 계산하지 않는다.

import { SPARE_KEYS, layoutFor } from './classes.js';
import { t } from '../i18n/lang.js';

/** 제단 키를 누르고 있을 때 반복 간격 (RL의 판단 간격과 같다) */
const INTERACT_EVERY = 4;

// 브라우저·취소용 키
export const FORBIDDEN = /^(Meta|Escape|Tab|F\d+)/;

const CODE_LABELS = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  ShiftLeft: 'Shift', ShiftRight: t('오른쪽 Shift'), ControlLeft: 'Ctrl', ControlRight: t('오른쪽 Ctrl'),
  AltLeft: 'Alt', AltRight: t('오른쪽 Alt'), Lang1: t('한/영'), Lang2: t('한자'), Space: 'Space', Enter: 'Enter',
  Period: '.', Comma: ',', Slash: '/', Semicolon: ';', Quote: "'", Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`',
};

export function keyLabel(code) {
  return CODE_LABELS[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
}

const defaultKeys = (bindings) => Object.fromEntries(bindings.map((b) => [b.id, b.code]));

function loadKeys({ bindings, storage }) {
  const keys = defaultKeys(bindings);
  try {
    const saved = JSON.parse(localStorage.getItem(storage)) ?? {};
    const isSaved = (id) => typeof saved[id] === 'string' && !FORBIDDEN.test(saved[id]);
    for (const id of Object.keys(keys)) if (isSaved(id)) keys[id] = saved[id];
    // 저장한 뒤에 새로 생긴 동작이 이미 쓰는 키와 겹치면, 저장된 키를 지키고 새 동작을 빈 키로 옮긴다.
    for (const id of Object.keys(keys)) {
      const taken = () => Object.keys(keys).some((k) => k !== id && keys[k] === keys[id]);
      if (isSaved(id) || !taken()) continue;
      const used = new Set(Object.values(keys));
      const spare = [...bindings.map((b) => b.code), ...SPARE_KEYS];
      keys[id] = spare.find((code) => !used.has(code)) ?? keys[id];
    }
  } catch {
    return keys; // 저장소를 못 쓰면 기본 키
  }
  const unique = new Set(Object.values(keys)).size === bindings.length;
  return unique ? keys : defaultKeys(bindings);
}

export class Input {
  /** @param onCommand (id) => void */
  constructor(onCommand) {
    this.onCommand = onCommand;
    this.enabled = true;
    /** 전투가 진행 중인지. Ctrl·Alt 조합을 게임 키로 받을지 정한다. */
    this.fighting = false;
    this.ctrlDown = false;
    this.capture = null;
    this.clear();
    // event.code를 쓰므로 한글 입력 상태에서도 같은 키로 동작한다.
    window.addEventListener('keydown', (e) => this.#keydown(e), true);
    window.addEventListener('keyup', (e) => this.#keyup(e), true);
    window.addEventListener('blur', () => this.clear());
  }

  /** 직업에 맞는 키로 바꾼다. @param actionIds {jump: 3, ...} */
  setClass(classDef, actionIds) {
    this.actionIds = actionIds;
    this.layout = layoutFor(classDef);
    this.keys = loadKeys(this.layout);
    /** 스킬 id → {index, turns}. 시전 방향이 없는 스킬은 돌아서기를 기다리지 않는다. */
    this.skills = new Map(this.layout.bindings.filter((b) => b.type === 'skill').map(({ id }) => {
      const index = classDef.skills.findIndex((s) => s.id === id);
      const def = classDef.skills[index];
      return [id, { index, turns: !def.free_cast && !def.cancels_all && id !== 'order', floats: def.effects.some((e) => e.type === 'blink') }];
    }));
    this.clear();
  }

  clear() {
    /** 누르고 있는 동작 id → 누르고 있는 키(칸을 누르면 'slot')들. 누른 순서대로 들어 있다. */
    this.held = new Map();
    /** 아직 틱에 전달되지 않은 새 입력 */
    this.fresh = new Set();
    /** 틱에 전달되기 전에 뗀 입력. 한 틱은 누른 것으로 본다. */
    this.released = new Set();
    this.ctrlDown = false;
    this.sinceInteract = INTERACT_EVERY;
  }

  /** 다음 키 입력 하나를 게임 대신 callback(code | null)에 넘긴다. null은 취소. */
  captureNext(callback) {
    this.capture = callback;
  }

  /** 다른 동작이 쓰던 키면 서로 바꾼다. 쓸 수 없는 키면 false. */
  bind(id, code) {
    if (FORBIDDEN.test(code) || !code) return false;
    const other = this.#idOf(code);
    if (other) this.keys[other] = this.keys[id];
    this.keys[id] = code;
    this.#save();
    return true;
  }

  resetKeys() {
    this.keys = defaultKeys(this.layout.bindings);
    this.#save();
  }

  press(id, source = 'slot') {
    const sources = this.held.get(id) ?? new Set();
    this.held.delete(id); // 누른 순서를 새로 맞춘다
    this.held.set(id, sources.add(source));
    this.fresh.add(id);
    this.released.delete(id);
  }

  release(id, source = 'slot') {
    const sources = this.held.get(id);
    if (!sources?.delete(source) || sources.size) return;
    // 한 틱보다 짧게 눌렀다면 다음 틱까지는 누른 것으로 본다.
    if (this.fresh.has(id)) this.released.add(id);
    else this.held.delete(id);
  }

  /** 이번 틱의 입력. 틱마다 정확히 한 번 부른다. 없는 입력은 -1. */
  sample(mask, skillMask, { grounded, facing, act }) {
    const on = (id) => this.held.has(id);
    const move = on('right') - on('left');
    const crouch = on('down') && move === 0;
    // 코어는 시전 중이 아닌 틱에만 방향을 바꾼다. 돌아서려는 동안은 공격을 미뤄 그 틱을 만든다.
    const turning = move !== 0 && move !== facing;

    let trigger = this.#jump(mask, grounded);
    this.sinceInteract++;
    if (trigger < 0 && on('interact') && mask[this.actionIds.interact] && this.sinceInteract >= INTERACT_EVERY) {
      trigger = this.actionIds.interact;
      this.sinceInteract = 0;
    }
    const skill = this.#skill(skillMask, turning);
    // 다이크처럼 누르는 동안 이어지는 스킬은 키를 떼는 순간 끝난다
    const holding = act && [...this.held.keys()].some((id) => this.skills.get(id)?.index === act.skill);
    const hold = holding ? act.skill : -1;
    // 블링크는 떠 있는 동안 다른 스킬도 쓸 수 있어 따로 알린다
    const float = [...this.held.keys()].some((id) => this.skills.get(id)?.floats);

    for (const id of this.released) this.held.delete(id);
    this.released.clear();
    this.fresh.clear();
    return { move, crouch, trigger, skill, hold, float };
  }

  #jump(mask, grounded) {
    const { jump, up_jump: upJump } = this.actionIds;
    if (!this.held.has('jump')) return -1;
    if (grounded) return mask[jump] && !this.held.has('down') ? jump : -1;
    if (!this.fresh.has('jump')) return -1;
    const action = this.layout.upJump && this.held.has('up') ? upJump : jump;
    return mask[action] ? action : -1;
  }

  /** 나중에 누른 스킬부터 본다. 공격을 누른 채 다른 스킬을 누르면 그 스킬이 먼저 나간다. */
  #skill(skillMask, turning) {
    for (const id of [...this.held.keys()].reverse()) {
      const skill = this.skills.get(id);
      if (skill && skillMask[skill.index] && !(turning && skill.turns)) return skill.index;
    }
    return -1;
  }

  #keydown(e) {
    if (this.capture) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const callback = this.capture;
      this.capture = null;
      callback(e.code === 'Escape' ? null : e.code);
      return;
    }
    const id = this.#gameKey(e);
    const shortcut = (e.ctrlKey || e.altKey) && !/^(Control|Alt)/.test(e.code);
    if (!id || e.metaKey || (shortcut && !this.fighting)) return;
    e.preventDefault();
    this.ctrlDown = e.ctrlKey;
    if (e.repeat) return;
    if (this.layout.bindings.find((b) => b.id === id).type === 'command') this.onCommand(id);
    else this.press(id, e.code);
  }

  #keyup(e) {
    this.ctrlDown = e.ctrlKey;
    const id = this.#gameKey(e);
    if (!id) return;
    e.preventDefault();
    this.release(id, e.code);
  }

  #gameKey(e) {
    if (!this.enabled) return null;
    // Tab으로 고른 버튼은 Enter와 Space로, 링크는 Enter로 누를 수 있어야 한다.
    const onButton = e.target instanceof HTMLButtonElement;
    const onLink = e.target instanceof HTMLAnchorElement;
    if ((e.code === 'Enter' && (onButton || onLink)) || (e.code === 'Space' && onButton)) return null;
    return this.#idOf(e.code);
  }

  #idOf(code) {
    return Object.keys(this.keys).find((id) => this.keys[id] === code) ?? null;
  }

  #save() {
    try {
      localStorage.setItem(this.layout.storage, JSON.stringify(this.keys));
    } catch {
      // 저장하지 못해도 이번 접속 동안은 적용된다
    }
  }
}
