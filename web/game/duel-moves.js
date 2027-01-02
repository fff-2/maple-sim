// 기술과 조작 화면: 기술마다 쓰는 법과 키를 늘어놓고, 고른 기술의 시범을 옆에서 되풀이한다.
import { t } from '../i18n/lang.js';
import { iconOf } from './classes.js';
import { Demo } from './duel-demo.js';
import { bind, PAIR, resetKeys } from './duel-input.js';
import { Picker } from './duel-menu.js';
import { keyLabel } from './input.js';

const $ = (id) => document.getElementById(id);
export const NAMES = { left: t('왼쪽 이동'), right: t('오른쪽 이동'), up: t('위'), down: t('엎드리기'), jump: t('점프'), attack: t('기본공격'), heavy: t('강공격'), guard: t('막기'), dash: t('대시') };

/** [아이콘과 시범, 이름, 키, 설명]. 기술이 늘면 여기에 한 줄을, duel-demo.js에 시범을 더한다. */
const movesOf = (rules) => [
  ['attack', NAMES.attack, ['attack'], t('맞으면 한 번 더 눌러 쓰러뜨립니다. 막혔을 때 이어 치면 반격당합니다.')],
  ['heavy', NAMES.heavy, ['heavy'], t('느리지만 아프고, 막기를 뚫고 쓰러뜨립니다. 헛치면 빈틈이 큽니다.')],
  ['guard', NAMES.guard, ['guard'], t('누르는 동안 {0}번까지 막고, {1}초마다 한 번씩 돌아옵니다. 두 번 막고 떼면 반격할 수 있습니다.', rules.guard_pips, rules.guard_regen / 60)],
  ['dash', NAMES.dash, ['dash'], t('빠르게 움직입니다. 가까운 상대는 지나쳐서 등 뒤로 갑니다.')],
  ['jump', NAMES.jump, ['jump'], t('땅에서 하는 공격을 뛰어넘습니다. 내려오면서 공격해야 맞고, 막히면 반격당합니다.')],
  ['wake', t('일어날 때'), ['dash'], t('쓰러졌다 일어날 때 누르면 뒤로 구르며 공격을 피합니다. 막거나 바로 공격해도 됩니다.')],
  ['walk', t('이동'), ['left', 'right'], t('물러나서 상대가 헛치게 하고, 빈틈에 다가가서 공격합니다.')],
  ['crouch', NAMES.down, ['down'], t('뛰어서 하는 공격을 피합니다. 땅에서 하는 공격에는 맞습니다.')],
];

const keysOf = (keys, ids, who = '') => `<span>${who && `<b>${who}</b>`}${ids.map((id) => `<kbd data-key="${id}" data-who="${Number(who[0] ?? 1) - 1}">${keyLabel(keys[id])}</kbd>`).join('')}</span>`;

export class Moves {
  /** @param keys 혼자 할 때의 키, onkeys () => 키를 바꿨을 때 */
  constructor({ rules, keys, onkeys }) {
    Object.assign(this, { onkeys, asking: null, solo: [keys], hands: [keys], list: movesOf(rules) });
    this.demo = new Demo({ canvas: $('demo-view'), rules, names: [t('나'), t('상대')], onchange: () => this.#mark() });
    this.picker = new Picker($('moves'), (el) => {
      for (const item of this.picker.items) item.setAttribute('aria-pressed', item === el);
      this.demo.show(el.dataset.move, !matchMedia('(prefers-reduced-motion: reduce)').matches);
      this.#caption();
    });
    this.#fill();
    $('key-tabs').addEventListener('click', ({ target: { dataset } }) => {
      if (dataset.keys) this.use(dataset.keys === 'pair');
    });
    // 키를 누르면 그 키를, 줄에서 Enter를 누르면 그 줄의 키를 차례로 바꾼다
    $('move-list').addEventListener('click', (e) => {
      const row = e.target.closest('button');
      const key = e.target.closest('kbd');
      if (key) this.#ask([key.dataset]);
      else if (row && e.detail === 0) this.#ask([...row.querySelectorAll('kbd')].map((el) => el.dataset));
    });
    $('reset-keys').addEventListener('click', () => {
      resetKeys(this.hands);
      this.#changed();
    });
    window.addEventListener('keydown', (e) => this.#answer(e), true);
    // 새 키를 떼는 것이 초점이 있는 버튼을 누르지 않게 한다
    window.addEventListener('keyup', (e) => {
      if (e.code !== this.taken) return;
      this.taken = null;
      e.preventDefault();
    }, true);
    window.addEventListener('pointerdown', () => this.cancel(), true);
    window.addEventListener('blur', () => this.cancel());
    $('demo-play').addEventListener('click', () => this.demo.toggle());
  }

  /** 키를 묻는다. rest: 차례로 바꿀 [{key, who}] */
  #ask([first, ...rest], note = '') {
    this.cancel();
    const { key: id, who } = first;
    const el = document.querySelector(`#move-list .on kbd[data-key="${id}"][data-who="${who}"]`);
    if (!el) return;
    this.asking = { id, who: Number(who), rest };
    el.classList.add('asking');
    el.textContent = '?';
    el.closest('button').querySelector('small').textContent = `${note}${t('{0}에 쓸 키를 누르세요. Esc를 누르면 취소합니다.', NAMES[id])}`;
  }

  /** 묻던 것을 그만둔다. */
  cancel() {
    if (!this.asking) return;
    this.asking = null;
    this.#fill();
  }

  #answer(e) {
    if (!this.asking) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    this.taken = e.code;
    const { id, who, rest } = this.asking;
    if (e.code === 'Escape') return this.cancel();
    if (!bind(this.hands, who, id, e.code)) return this.#ask([{ key: id, who }, ...rest], `${t('쓸 수 없는 키입니다.')} `);
    this.asking = null;
    this.#changed();
    if (rest.length) this.#ask(rest);
  }

  #changed() {
    this.#fill();
    if (this.demo.scene) this.#caption();
    this.onkeys();
  }

  /** 혼자 할 때와 둘이 할 때 가운데 어느 키를 보일지 */
  use(pair) {
    this.asking = null;
    this.hands = pair ? PAIR : this.solo;
    this.#fill();
    if (this.demo.scene) this.#caption();
  }

  /** 줄을 만든다. 고른 줄은 그대로 둔다. */
  #fill() {
    const two = this.hands === PAIR;
    const kept = this.picker.current?.dataset.move;
    const focused = $('move-list').contains(document.activeElement);
    $('move-list').replaceChildren(...this.list.map(([id, name, ids, about], i) => {
      const row = document.createElement('button');
      row.dataset.move = id;
      row.classList.toggle('on', id === kept);
      row.style.setProperty('--i', i);
      row.setAttribute('aria-pressed', id === kept);
      row.innerHTML = `${iconOf(id === 'wake' ? 'up_jump' : id)}<span class="what"><b></b><span class="keys"></span></span><small></small>`;
      row.querySelector('b').textContent = name;
      row.querySelector('small').textContent = about;
      row.querySelector('.keys').innerHTML = this.hands.map((keys, who) => keysOf(keys, ids, two ? `${who + 1}P` : '')).join('');
      return row;
    }));
    if (focused) this.picker.current?.focus({ preventScroll: true });
    for (const el of $('key-tabs').querySelectorAll('button[data-keys]')) el.setAttribute('aria-pressed', (el.dataset.keys === 'pair') === two);
  }

  /** 시범 아래에 두 사람이 누르는 버튼을 적는다. */
  #caption() {
    $('demo-keys').replaceChildren(...[0, 1].filter((who) => this.demo.uses(who).length).map((who) => {
      const side = document.createElement('span');
      side.className = `p${who}`;
      side.append(this.demo.names[who], ...this.demo.uses(who).map((id) => {
        const key = document.createElement('i');
        Object.assign(key.dataset, { who, id });
        key.textContent = NAMES[id];
        if (this.hands[who]) key.insertAdjacentHTML('afterbegin', `<kbd>${keyLabel(this.hands[who][id])}</kbd>`);
        return key;
      }));
      return side;
    }));
    this.#mark();
  }

  /** 지금 누르고 있는 버튼을 켠다. */
  #mark() {
    for (const key of $('demo-keys').querySelectorAll('i')) key.classList.toggle('on', this.demo.holds(Number(key.dataset.who), key.dataset.id));
    const label = this.demo.playing ? t('멈춤') : t('재생');
    if ($('demo-play').textContent !== label) $('demo-play').textContent = label;
  }
}
