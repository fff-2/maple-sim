// 관전: 재생 속도와 두 쪽이 최근에 쓴 기술
import { iconOf } from './classes.js';
import { NAMES } from './duel-moves.js';

const $ = (id) => document.getElementById(id);
/** 쪽마다 남기는 기술의 수 */
const KEEP = 5;
/** 같은 버튼으로 나가는 기술 */
const SAME = { follow: 'attack', roll: 'dash' };

export class Watch {
  /** store: 브라우저에 남기는 값(get, set) */
  constructor(rules, store) {
    this.skills = rules.class.skills;
    this.speed = Number(store.get('speed')) || 1;
    for (const el of $('speeds').children) {
      el.addEventListener('click', () => {
        this.speed = Number(el.dataset.speed);
        store.set('speed', this.speed);
        this.#mark();
      });
    }
    this.#mark();
  }

  #mark() {
    for (const el of $('speeds').children) el.setAttribute('aria-pressed', Number(el.dataset.speed) === this.speed);
  }

  reset() {
    this.done = -1;
    this.flying = [false, false];
    for (const el of document.querySelectorAll('#watch ol')) el.replaceChildren();
  }

  /** 틱마다 부른다. 빨리 돌려도 빠뜨리지 않는다. */
  read(snap) {
    for (const [frame, e] of snap.events) {
      if (frame > this.done && e.kind === 'cast') this.#add(e.who, SAME[this.skills[e.skill].id] ?? this.skills[e.skill].id);
    }
    this.done = snap.frame;
    for (const [i, p] of snap.players.entries()) {
      const flying = !p.grounded && !p.stun && snap.phase === 'fight';
      if (flying && !this.flying[i]) this.#add(i, 'jump');
      this.flying[i] = !p.grounded;
    }
  }

  #add(who, id) {
    const list = document.querySelector(`#watch .p${who}`);
    const row = document.createElement('li');
    row.innerHTML = `${iconOf(id)}<span></span>`;
    row.lastChild.textContent = NAMES[id];
    list.prepend(row);
    while (list.children.length > KEEP) list.lastChild.remove();
  }
}
