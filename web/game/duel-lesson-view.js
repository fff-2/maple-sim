// 튜토리얼의 화면: 단계 고르기, 안내 띠, 멈췄을 때의 큰 키, 단계 제목. 단계의 내용과 판정은 duel-tutorial.js에 있다.
import { DuelSim } from '../pkg/wasm_viewer.js';
import { t } from '../i18n/lang.js';
import { iconOf } from './classes.js';
import { curtain, SHUT } from './duel-hud.js';
import { BUTTON } from './duel-input.js';
import { Picker } from './duel-menu.js';
import { NAMES } from './duel-moves.js';
import { Lesson, LESSONS, MORE } from './duel-tutorial.js';
import { keyLabel } from './input.js';

const $ = (id) => document.getElementById(id);
const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

/** 단계의 제목이 떠 있는 시간, 어두워지는 데 걸리는 시간 (ms) */
const CARD = 1400;
const DIM = 120;
/** 누르고 있어야 하는 버튼 */
const HELD = BUTTON.guard | BUTTON.down;

/** 아이콘이 없는 버튼은 가리키는 쪽으로 돌린 화살표로 */
const ARROWS = { left: 180, right: 0, up: -90, down: 90 };
const pictureOf = (id) => iconOf(id in ARROWS ? 'walk' : id).replace('<svg', `<svg style="rotate:${ARROWS[id] ?? 0}deg"`);
const idOf = (bit) => Object.keys(BUTTON).find((id) => BUTTON[id] === bit);
const groupOf = (lesson) => (LESSONS.includes(lesson) ? LESSONS : MORE);

export class Course {
  /**
   * keys: 혼자 할 때의 키, store: {get, set} 기록,
   * on: {begin(단계) 경기 화면을 연다, scene() 장면이 바뀌었다, list(먼저 고를 단계) 단계 고르기로, end() 끝 화면으로}
   */
  constructor({ rules, keys, view, store, on }) {
    Object.assign(this, { rules, keys, view, store, on, lesson: null, now: null });
    try { this.done = new Set(JSON.parse(store.get('tutorial'))); } catch { this.done = new Set(); }
    this.picker = new Picker($('lessons'));
    for (const [list, root] of [[LESSONS, $('basics')], [MORE, $('extras')]]) root.append(...list.map((lesson, i) => this.#row(lesson, i)));
    $('skip').addEventListener('click', () => {
      document.activeElement?.blur(); // Space(점프)가 이 버튼을 다시 누르지 않게
      this.#next();
    });
  }

  /** 한 단계라도 해냈는지, 필수 단계를 모두 해냈는지 */
  get started() { return this.done.size > 0; }
  get learned() { return LESSONS.every(({ id }) => this.done.has(id)); }

  // ── 단계 고르기 ──

  #row(lesson, i) {
    const row = document.createElement('button');
    row.dataset.lesson = lesson.id;
    row.innerHTML = `<i>${i + 1}</i><b></b><span class="passed"><span class="tick"></span>${t('해냄')}</span>`;
    row.querySelector('b').textContent = lesson.name;
    row.addEventListener('click', () => this.start(lesson));
    return row;
  }

  /** 해낸 표시를 새로 하고, 먼저 고를 줄을 돌려준다: 아직 해내지 못한 첫 단계 */
  list(from = [...LESSONS, ...MORE]) {
    for (const row of this.picker.items) row.querySelector('.passed').hidden = !this.done.has(row.dataset.lesson);
    const { id } = from.find((lesson) => !this.done.has(lesson.id)) ?? from[0];
    return this.picker.items.find((row) => row.dataset.lesson === id);
  }

  // ── 진행 ──

  start(now) {
    this.close();
    this.now = now;
    this.lesson = new Lesson(DuelSim, this.rules, now, Math.floor(Math.random() * 2 ** 31));
    this.number = `${groupOf(now).indexOf(now) + 1}/${groupOf(now).length}`;
    this.card = CARD;
    this.#title();
    this.on.begin(now);
    this.#scene();
  }

  close() {
    this.lesson?.free();
    this.lesson = null;
    this.view.dim = 0;
    this.view.rises = false;
    this.#hint([]);
    for (const id of ['lesson', 'skip', 'press', 'card']) $(id).hidden = true;
    curtain(1);
    document.body.classList.remove('lesson');
  }

  /** 지금 장면을 처음부터 */
  again() {
    this.lesson.restart();
    this.#scene();
  }

  /** 앞 단계. 첫 단계면 없다 */
  get previous() { return this.now && groupOf(this.now)[groupOf(this.now).indexOf(this.now) - 1]; }

  #next() {
    const group = groupOf(this.now);
    const next = group[group.indexOf(this.now) + 1];
    if (next) this.start(next);
    else if (group === LESSONS) this.on.end();
    else this.on.list();
  }

  #scene() {
    this.opened = 0;
    this.on.scene();
  }

  /** 제목이 떠 있는 동안은 시간이 가지 않는다 */
  get waiting() { return this.card > 0; }
  /** 아무 키나 누르면 제목을 치운다 */
  hurry() { this.card = 0; }

  /** 멈췄을 때 먼저 떼어야 하는 버튼을 누르고 있는지 */
  get holding() { return Boolean(this.lesson.stop?.not & this.buttons); }

  /** 지금 눌러야 하는(holding이면 떼어야 하는) 버튼 */
  get asked() { return this.holding ? [idOf(this.lesson.stop.not)] : this.lesson.keys; }

  tick(buttons) {
    const fresh = buttons & ~this.buttons;
    this.buttons = buttons;
    const { stop } = this.lesson;
    if (stop && fresh && (this.holding || !(fresh & stop.press))) {
      // 그 키가 아니라고 큰 키를 흔들어 알린다
      for (const move of $('press').querySelector('.cap')?.getAnimations() ?? []) if (move.id === 'no') move.cancel();
      $('press').querySelector('.cap')?.animate([{ rotate: '0deg' }, { rotate: '-9deg' }, { rotate: '9deg' }, { rotate: '-5deg' }, { rotate: '0deg' }], { id: 'no', duration: 260 });
    }
    const turn = this.lesson.tick(buttons);
    if (turn === 'scene') this.#scene();
    if (turn !== 'done') return;
    this.done.add(this.now.id);
    this.store.set('tutorial', JSON.stringify([...this.done]));
    this.#next();
  }

  // ── 그리기 ──

  /** @param ms 지난 화면 뒤의 시간. 일시정지면 0 */
  draw(snap, ms) {
    const { lesson, view } = this;
    this.card -= ms;
    this.opened += ms;
    $('card').hidden = !this.waiting;
    $('skip').hidden = false;
    $('skip').classList.toggle('urge', lesson.stuck);
    $('lesson').hidden = lesson.spar || this.waiting; // 한 라운드는 평소의 대전 화면으로 한다
    document.body.classList.toggle('lesson', !lesson.spar);
    view.rises = !lesson.spar;
    view.dim = Math.max(0, Math.min(1, view.dim + (lesson.frozen ? ms : -ms) / DIM));
    this.#curtain();
    if (lesson.spar) return;
    this.#band();
    this.#press(snap);
    this.#hint(lesson.end ? [] : this.asked);
  }

  #title() {
    const { now } = this;
    const line = document.createElement('p');
    line.innerHTML = '<i></i><b></b>';
    line.querySelector('i').textContent = this.number;
    line.querySelector('b').textContent = now.name;
    const say = document.createElement('small');
    say.textContent = now.spar ? now.say : ''; // 나머지는 안내 띠에 있다
    $('card').replaceChildren(line, say);
    put(document.querySelector('#lesson .step i'), this.number);
    put(document.querySelector('#lesson .step b'), now.name);
  }

  #band() {
    const { lesson } = this;
    const root = $('lesson');
    root.dataset.tone = lesson.tone;
    put(root.querySelector('.say'), lesson.say);
    const cells = root.querySelector('.cells');
    const count = `${lesson.count} / ${lesson.need}`;
    if (cells.getAttribute('aria-label') !== count) {
      cells.setAttribute('aria-label', count);
      cells.replaceChildren(...Array.from({ length: lesson.need }, (_, i) => {
        const cell = document.createElement('i');
        cell.classList.toggle('on', i < lesson.count);
        return cell;
      }));
    }
    const asked = `${this.asked} ${this.holding}`;
    const ask = root.querySelector('.ask');
    if (ask.dataset.keys === asked) return;
    ask.dataset.keys = asked;
    ask.innerHTML = this.#groups(this.asked).map(([ids, name]) => `<span>${ids.map((id) => this.#cap(id)).join(ids.includes('dash') ? '+' : '')}${name}</span>`).join('');
  }

  /** 왼쪽과 오른쪽은 이동 하나로 묶는다 */
  #groups(ids) {
    if (this.holding) return ids.map((id) => [[id], t('{0} 떼기', NAMES[id])]);
    if (ids.join() === 'attack,left,dash') return [[['attack'], NAMES.attack], [['left', 'dash'], t('뒤로 대시')]]; // 함께 누른다
    const both = ids.includes('left') && ids.includes('right');
    return [...(both ? [[['left', 'right'], t('이동')]] : []), ...ids.filter((id) => !both || !/left|right/.test(id)).map((id) => [[id], NAMES[id]])];
  }

  /** 키보드면 키를, 손가락이면 그림을 보인다 (duel.css) */
  #cap(id) { return `<kbd>${keyLabel(this.keys[id])}</kbd>${pictureOf(id)}`; }

  /** 멈췄을 때 누를 키를 내 캐릭터 옆에 크게 */
  #press(snap) {
    const el = $('press');
    const { stop } = this.lesson;
    el.hidden = !stop || this.waiting;
    if (el.hidden) return;
    const off = this.holding; // 뗄 것부터 떼게 한다
    const id = idOf(off ? stop.not : stop.press);
    if (el.dataset.asked !== `${id} ${off}`) {
      el.dataset.asked = `${id} ${off}`;
      el.classList.toggle('off', off);
      el.innerHTML = `<span class="cap">${this.#cap(id)}</span><b>${off ? t('{0} 떼기', NAMES[id]) : NAMES[id]}</b><small>${!off && BUTTON[id] & HELD ? t('누르고 있기') : ''}</small>`;
    }
    const { x, y } = this.view.spot(snap.players[0]);
    const box = this.view.canvas.getBoundingClientRect();
    // 쓰러졌거나 막고 있으면 고리와 보호막을 피해 더 떨어져 바닥에 놓고, 글을 키 위에 적는다
    const low = snap.down[0] > 0 || off;
    el.classList.toggle('low', low);
    const gap = (low ? 64 : 34) * this.view.k / this.view.dpr;
    el.style.left = `${Math.max(box.left + (this.view.sides[0] ? $('pad').getBoundingClientRect().right : 0) + 6, box.left + x - gap - el.offsetWidth)}px`;
    el.style.top = `${Math.min(box.top + y - el.offsetHeight * 0.6, box.bottom - this.view.under - el.offsetHeight - 4)}px`;
  }

  /** 누를 버튼의 칸과 방향 패드에 테두리를 두른다. */
  #hint(ids) {
    if (this.hinted === ids.join()) return;
    this.hinted = ids.join();
    for (const el of document.querySelectorAll('.slot[data-id]')) el.toggleAttribute('data-hint', ids.includes(el.dataset.id));
    for (const el of $('pad').children) el.toggleAttribute('data-hint', ids.includes(el.className.split(' ')[0]));
  }

  /** 장면이 바뀌기 직전에 덮고, 바뀐 뒤에 걷는다. */
  #curtain() {
    const { lesson, opened, view } = this;
    const closing = lesson.end ? -lesson.left / SHUT : -1;
    curtain(closing > -1 ? closing : (opened * 60) / 1000 / SHUT, view.calm);
  }
}
