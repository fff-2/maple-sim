// 스킬 칸의 설명. 싸우는 동안에는 옆 칸들 자리에 두 줄로, 멈춘 동안에는 칸 위에 자세히 보여준다.
// 마우스를 올리거나, 멈춘 동안 Tab으로 고르거나 손가락으로 누르면 나온다. 닫혀 있을 때는 아무 일도 하지 않는다.

import { keyLabel } from './input.js';
import { t, tn } from '../i18n/lang.js';
import { cooldownOf, factsOf } from '../guide/skill-facts.js';
import { SKILL_TEXT, textOf } from '../guide/skill-text.js';

const FIGHT_DELAY_MS = 350;
const PAUSED_DELAY_MS = 120;
/** 칸과 칸 사이를 지나는 동안 남겨 두는 시간 */
const GAP_MS = 100;
/** 멈춘 동안 칸에서 설명으로 옮겨 갈 수 있게 남겨 두는 시간 */
const PAUSED_LEAVE_MS = 300;
const CARD_FACTS = 3;
const EDGE = 16;
const ABOVE = 8;
/** 칸이 한 묶음뿐일 때 그 오른쪽에 놓는 설명의 폭 */
const BESIDE_MIN = 300;
const BESIDE_MAX = 340;

const NAMES = { jump: t('점프'), interact: t('제단 해제') };

export class SkillTip {
  /**
   * @param root #skill-tip
   * @param slots 칸들이 들어 있는 요소
   * @param battle () => {phase, classDef, keys, touch, canPress, full}  phase는 'fight' | 'paused' | null, full은 스킬별 전체 쿨타임
   */
  constructor(root, slots, battle) {
    Object.assign(this, { root, slots, battle });
    this.text = root.querySelector('#skill-tip-text');
    this.link = root.querySelector('a');
    this.phase = null;
    /** 마우스가 올라가 있는 칸 */
    this.over = null;
    /** 설명이 떠 있는 칸 */
    this.slot = null;
    this.byFocus = false;
    this.timer = null;

    // 멈춘 커서 밑에 칸이 나타났을 때는 뜨지 않게 움직임만 본다
    slots.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && this.#hover(e.target.closest('.slot')));
    slots.addEventListener('pointerleave', () => this.#leave());
    root.addEventListener('pointerenter', () => clearTimeout(this.timer));
    root.addEventListener('pointerleave', () => this.#leave());
    slots.addEventListener('focusin', (e) => {
      if (this.phase === 'paused' && e.target.matches('.slot:focus-visible')) this.#open(e.target, true);
    });
    for (const el of [slots, root]) {
      el.addEventListener('focusout', (e) => {
        if (this.byFocus && !root.contains(e.relatedTarget) && e.relatedTarget !== this.slot) this.close();
      });
    }
    // Enter로 도감 링크로 옮겨 간다
    slots.addEventListener('click', (e) => {
      if (e.detail === 0 && this.byFocus && !this.link.hidden) this.link.focus();
    });
    document.addEventListener('pointerdown', (e) => this.#press(e), true);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || !this.slot) return;
      e.preventDefault(); // 설정까지 열리지 않게 한다 (main.js)
      if (root.contains(document.activeElement)) this.slot.focus();
      this.close();
    });
    window.addEventListener('resize', () => this.close());
  }

  /** 전투가 멈추거나 이어지거나, 칸을 새로 만들었을 때 부른다. */
  sync() {
    const { phase, touch } = this.battle();
    if (phase !== this.phase) this.close();
    this.phase = phase;
    const focusable = phase === 'paused' && !touch;
    for (const el of this.slots.querySelectorAll('.slot')) el.tabIndex = focusable ? 0 : -1;
    // 칸에 포커스가 남으면 Space와 Enter가 게임에 가지 않는다
    const focused = document.activeElement;
    if (!focusable && (this.slots.contains(focused) || this.root.contains(focused))) focused.blur();
  }

  close() {
    clearTimeout(this.timer);
    this.over = null;
    if (!this.slot) return;
    this.slot.removeAttribute('aria-describedby');
    this.slot = null;
    this.byFocus = false;
    this.root.hidden = true;
  }

  #hover(el) {
    if (el === this.over || !this.phase || this.battle().touch) return;
    this.over = el;
    clearTimeout(this.timer);
    if (!el) {
      if (this.slot) this.timer = setTimeout(() => this.close(), this.phase === 'paused' ? PAUSED_LEAVE_MS : GAP_MS);
    } else if (el !== this.slot) {
      const fight = this.phase === 'fight';
      // 멈춘 동안에는 다른 칸을 지나 설명으로 갈 수 있게 조금 기다린다
      if (fight && this.slot) this.#open(el);
      else this.timer = setTimeout(() => this.#open(el), fight ? FIGHT_DELAY_MS : PAUSED_DELAY_MS);
    }
  }

  #leave() {
    clearTimeout(this.timer);
    this.over = null;
    if (!this.slot || this.byFocus || this.battle().touch) return;
    if (this.phase === 'paused') this.timer = setTimeout(() => this.close(), PAUSED_LEAVE_MS);
    else this.close();
  }

  #press(e) {
    if (!this.phase) return;
    const el = e.target.closest?.('.slot');
    const { touch, canPress } = this.battle();
    if (touch) {
      if (this.root.contains(e.target)) return;
      const again = el === this.slot;
      this.close();
      if (el && !again && !canPress) this.#open(el);
    } else if (el && this.phase === 'fight') {
      // 누른 칸에서는 벗어났다가 다시 올릴 때까지 뜨지 않는다
      this.close();
      this.over = el;
    } else if (!el && !this.root.contains(e.target)) {
      this.close();
    }
  }

  #open(el, byFocus = false) {
    clearTimeout(this.timer);
    if (!el.isConnected || !this.phase) return;
    this.slot?.removeAttribute('aria-describedby');
    this.slot = el;
    this.byFocus = byFocus;
    el.setAttribute('aria-describedby', 'skill-tip-text');
    const battle = this.battle();
    this.#fill(el.dataset.id, battle);
    this.root.hidden = false;
    this.root.scrollTop = 0;
    if (battle.touch) this.root.style.cssText = '';
    else this.#place(el);
  }

  #fill(id, { classDef, keys, touch, full }) {
    const paused = this.phase === 'paused';
    const index = classDef.skills.findIndex((s) => s.id === id);
    const def = classDef.skills[index];
    const { line, more } = textOf(classDef.id, id);
    const set = (name, value) => {
      const part = this.root.querySelector(`.${name}`);
      part.textContent = value;
      part.hidden = !value;
    };
    const cooldown = def ? cooldownOf(def, full[index]) : '';
    this.root.className = paused ? 'card-tip' : 'strip';
    set('tip-name', def ? tn(def.name) : NAMES[id]);
    set('tip-key', touch ? '' : keyLabel(keys[id]));
    set('tip-cooldown', cooldown && !def.charges ? t('쿨타임 {0}', cooldown) : cooldown);
    set('tip-line', t(line));
    set('tip-more', paused ? t(more) : '');
    const facts = paused && def ? factsOf(def, classDef).slice(0, CARD_FACTS) : [];
    const list = this.root.querySelector('dl');
    list.hidden = !facts.length;
    list.replaceChildren(...facts.flatMap(([name, value]) => [['dt', name], ['dd', value]].map(([tag, text]) => {
      const part = document.createElement(tag);
      part.textContent = text;
      return part;
    })));
    // 설명이 있는 스킬은 모두 도감에 있다
    this.link.hidden = !paused || !SKILL_TEXT[classDef.id]?.[id];
    this.link.href = `jobs.html#${classDef.id}/${id}`;
  }

  /** 싸우는 동안에는 바닥의 예고와 실을 가리지 않게 옆 묶음을 덮는다. */
  #place(el) {
    const { style } = this.root;
    style.cssText = '';
    const row = el.closest('.slot-row').getBoundingClientRect();
    if (this.phase === 'fight') {
      const other = [...this.slots.children].find((r) => !r.contains(el))?.getBoundingClientRect();
      const left = row.right + EDGE;
      const room = innerWidth - EDGE - left;
      const at = other ?? (room >= BESIDE_MIN && { left, top: row.top, width: Math.min(room, BESIDE_MAX), height: row.height });
      if (at) {
        for (const k of ['left', 'top', 'width', 'height']) style[k] = `${at[k]}px`;
        return;
      }
    }
    // 보조 스킬의 아랫줄에서도 윗줄을 가리지 않게 묶음 전체의 위에 놓는다
    const slot = el.getBoundingClientRect();
    const width = this.root.offsetWidth;
    const left = Math.min(Math.max(slot.left + slot.width / 2 - width / 2, EDGE), innerWidth - EDGE - width);
    style.left = `${left}px`;
    style.bottom = `${innerHeight - row.top + ABOVE}px`;
  }
}
