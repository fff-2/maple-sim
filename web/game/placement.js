// 손가락 조작의 버튼 배치. 방향 패드와 큰 버튼은 끌어서 옮기고 크기를 바꾸고, 작은 칸은 두 칸을 서로 바꾼다.
// 직업마다, 눕힌 화면과 세운 화면마다 따로 기억한다. 옮기지 않은 버튼은 style.css의 자리에 그대로 있다.

import { t } from '../i18n/lang.js';

const STEP = 0.1;
const [MIN_SIZE, MAX_SIZE] = [0.7, 1.5];
/** 이만큼(px) 움직여야 끄는 것으로 본다. 크기를 바꾸려고 누르기만 해도 자리가 밀리지 않게 한다. */
const DRAG = 5;
/** 이보다 많이(px) 겹치면 알린다 */
const CLASH = 3;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export class Placement {
  /**
   * @param bar #placing
   * @param top () => 버튼을 이보다 위로 옮길 수 없는 높이. 위쪽 표시와 일시정지 버튼을 가리지 않는다
   * @param onPlace 버튼을 옮긴 뒤에 부른다
   * @param onOrder (ids) => 작은 칸의 순서가 바뀐 뒤에 부른다
   * @param store {load(key), save(key, text)}
   */
  constructor(bar, { top, onPlace, onOrder, store }) {
    Object.assign(this, { bar, top, onPlace, onOrder, store });
    this.editing = false;
    this.data = { side: {}, tall: {}, order: null };
    /** 지금 화면의 버튼 [{name, el, x, y, r, home}] */
    this.controls = [];
    /** 고른 버튼의 이름과 고른 작은 칸의 id */
    this.picked = null;
    this.slot = null;
    this.drag = null;
    /** '기본값으로'를 누르기 전의 배치 */
    this.before = null;
    const part = (name) => bar.querySelector(`.${name}`);
    this.parts = { text: part('text'), size: part('size'), smaller: part('smaller'), larger: part('larger'), reset: part('reset') };
    this.parts.smaller.addEventListener('click', () => this.#resize(-STEP));
    this.parts.larger.addEventListener('click', () => this.#resize(STEP));
    this.parts.reset.addEventListener('click', () => this.#reset());
    // 배치를 바꾸는 동안에는 버튼이 게임 입력으로 가지 않게 먼저 받는다
    document.body.addEventListener('pointerdown', (e) => this.#down(e), true);
    document.body.addEventListener('pointermove', (e) => this.#move(e), true);
    for (const type of ['pointerup', 'pointercancel']) document.body.addEventListener(type, (e) => this.#up(e), true);
  }

  /** 직업을 바꾼다. 작은 칸의 순서를 돌려준다. */
  setClass(id, slots) {
    this.key = `boss-sim.places.${id}`;
    this.homeOrder = slots;
    let kept = null;
    try { kept = JSON.parse(this.store.load(this.key)); } catch { /* 값이 깨짐 */ }
    const places = (all) => Object.fromEntries(Object.entries(all ?? {}).filter(([, p]) => (
      ['x', 'y', 'size'].every((k) => Number.isFinite(p?.[k])) && p.size >= MIN_SIZE && p.size <= MAX_SIZE)));
    this.data = { side: places(kept?.side), tall: places(kept?.tall), order: Array.isArray(kept?.order) ? kept.order : null };
    this.#forget();
    return this.order;
  }

  /** 작은 칸의 순서. 스킬이 바뀌었어도 빠지거나 겹치는 칸이 없다. */
  get order() {
    const kept = [...new Set(this.data.order ?? [])].filter((id) => this.homeOrder.includes(id));
    return [...kept, ...this.homeOrder.filter((id) => !kept.includes(id))];
  }

  get #places() {
    return this.data[document.body.classList.contains('side') ? 'side' : 'tall'];
  }

  /** 지금 화면에 옮긴 버튼이 있는지 */
  get moved() {
    return Object.keys(this.#places).length > 0;
  }

  edit(on) {
    this.editing = on;
    this.#forget();
    this.bar.hidden = !on;
    document.body.classList.toggle('placing', on);
  }

  /** 화면의 크기나 방향이 바뀌면 기억한 자리에 다시 놓는다. */
  apply() {
    const { body } = document;
    body.classList.toggle('placed', this.editing || this.moved);
    const pad = document.querySelector('.pad');
    const box = document.querySelector('.actions-pad');
    const css = getComputedStyle(body);
    const [left, right, bottom] = ['Left', 'Right', 'Bottom'].map((s) => parseFloat(css[`padding${s}`]));
    // 전체 화면에서 버튼을 안쪽으로 들이는 폭 (style.css). 옮긴 버튼도 똑같이 들인다
    this.inset = [getComputedStyle(pad).left, getComputedStyle(box).right].map((v) => parseFloat(v) || 0);
    this.area = { left, right: body.clientWidth - right, top: this.top(), bottom: body.clientHeight - bottom };
    // offsetLeft는 옮기기 전의 자리다. 큰 버튼은 translate -50% 때문에 이 값이 가운데다
    const shown = [
      { name: 'pad', el: pad, x: pad.offsetLeft + pad.offsetWidth / 2, y: pad.offsetTop + pad.offsetHeight / 2 },
      ...[...box.children].map((el, i) => ({ name: String(i), el, x: box.offsetLeft + el.offsetLeft, y: box.offsetTop + el.offsetTop })),
    ].filter(({ el }) => el.offsetWidth);
    this.controls = shown.map(({ name, el, x, y }) => {
      const home = { x, y, r: el.offsetWidth / 2 };
      const control = { name, el, home, ...home };
      const place = this.#places[name];
      if (place) {
        // 가까운 쪽 옆과 아래에서 잰 거리로 기억한다. 주소창이 접히거나 펴져도 엄지에서 같은 자리다
        const at = place.x < 0 ? body.clientWidth + place.x - this.inset[1] : place.x + this.inset[0];
        this.#put(control, at, body.clientHeight - place.y, home.r * place.size);
      } else {
        el.style.transform = '';
      }
      return control;
    });
    if (this.editing) this.#show();
  }

  /**
   * 바닥에 선 캐릭터를 가리지 않게 비울 폭 [왼쪽, 오른쪽]
   * @param ground 바닥선의 높이(px)
   * @param tall 캐릭터의 키(px)
   */
  sides(ground, tall) {
    const { clientWidth: width } = document.body;
    let [left, right] = [0, 0];
    for (const { x, y, r } of this.controls) {
      const off = Math.max(0, ground - tall - y, y - ground);
      if (off >= r) continue;
      const half = Math.sqrt(r * r - off * off);
      if (x < width / 2) left = Math.max(left, x + half + 12);
      else right = Math.max(right, width - (x - half) + 12);
    }
    // 버튼을 가운데로 모아도 캐릭터가 설 자리는 남긴다
    const over = Math.max(0, left + right - width * 0.75) / 2;
    return [left - over, right - over].map((v) => clamp(v, 0, width / 2));
  }

  #put(control, x, y, r) {
    const { left, right, top, bottom } = this.area;
    const { el, home } = control;
    Object.assign(control, { r, x: clamp(x, left + r, right - r), y: clamp(y, Math.min(top, home.y - home.r) + r, bottom - r) });
    el.style.transform = `translate(${control.x - home.x}px, ${control.y - home.y}px) scale(${r / home.r})`;
  }

  #keep({ name, x, y, r, home }) {
    const { clientWidth: width, clientHeight: height } = document.body;
    const side = x < width / 2 ? Math.max(0, x - this.inset[0]) : Math.min(-1, x - width + this.inset[1]);
    this.#places[name] = { x: Math.round(side), y: Math.round(height - y), size: Math.round((r / home.r) * 100) / 100 };
    this.#changed();
    this.onPlace();
  }

  #changed(before = null) {
    this.before = before;
    this.store.save(this.key, JSON.stringify(this.data));
  }

  #forget() {
    this.picked = this.slot = this.drag = this.before = null;
    for (const el of document.querySelectorAll('[data-picked], [data-clash]')) {
      delete el.dataset.picked;
      delete el.dataset.clash;
    }
  }

  /** 화면의 방향이 바뀌면 고른 버튼을 놓는다. */
  drop() {
    this.#forget();
  }

  #down(e) {
    if (!this.editing) return;
    const el = e.target.closest?.('.pad, .actions-pad .slot, .slots .slot');
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    if (this.drag) return;
    if (el.closest('.slots')) {
      this.#pickSlot(el.dataset.id);
      return;
    }
    const control = this.controls.find((c) => c.el === el);
    this.picked = control.name;
    this.slot = null;
    this.drag = { pointer: e.pointerId, name: control.name, from: [e.clientX, e.clientY], x: control.x, y: control.y, moved: false };
    this.#show();
  }

  #move(e) {
    const { drag } = this;
    if (e.pointerId !== drag?.pointer) return;
    let [dx, dy] = [e.clientX - drag.from[0], e.clientY - drag.from[1]];
    // 손가락 좌표는 기기 기준이다. 페이지를 돌려 놓았으면 되돌려서 읽는다
    if (document.body.classList.contains('turned')) [dx, dy] = [dy, -dx];
    drag.moved ||= Math.hypot(dx, dy) >= DRAG;
    if (!drag.moved) return;
    const control = this.controls.find((c) => c.name === drag.name);
    this.#put(control, drag.x + dx, drag.y + dy, control.r);
    this.#show();
  }

  #up(e) {
    const { drag } = this;
    if (e.pointerId !== drag?.pointer) return;
    this.drag = null;
    if (drag.moved) this.#keep(this.controls.find((c) => c.name === drag.name));
  }

  #resize(by) {
    const control = this.controls.find((c) => c.name === this.picked);
    if (!control) return;
    const size = clamp(Math.round((control.r / control.home.r + by) * 10) / 10, MIN_SIZE, MAX_SIZE);
    this.#put(control, control.x, control.y, control.home.r * size);
    this.#keep(control);
  }

  /** 두 칸을 차례로 누르면 자리가 바뀐다. 사이에 쪽을 넘겨도 된다. */
  #pickSlot(id) {
    this.picked = null;
    if (this.slot === null || this.slot === id) {
      this.slot = this.slot === id ? null : id;
      this.#show();
      return;
    }
    const other = this.slot;
    this.slot = null;
    this.data.order = this.order.map((v) => ({ [id]: other, [other]: id })[v] ?? v);
    this.#changed();
    this.onOrder(this.order);
    this.#show();
  }

  /** 지금 방향의 자리와 작은 칸의 순서를 되돌린다. 한 번 더 누르면 바꿔 둔 배치로 돌아온다. */
  #reset() {
    const before = this.before ? null : structuredClone(this.data);
    if (this.before) this.data = this.before;
    else {
      this.data.order = null;
      this.data[document.body.classList.contains('side') ? 'side' : 'tall'] = {};
    }
    [this.picked, this.slot] = [null, null];
    this.#changed(before);
    this.onOrder(this.order);
    this.onPlace();
  }

  /** 고른 버튼, 겹친 버튼, 크기를 화면에 보여준다. */
  #show() {
    const mark = (el, key, on) => { if (on) el.dataset[key] = ''; else delete el.dataset[key]; };
    const { controls, picked, slot, parts } = this;
    const slots = [...document.querySelectorAll('.slots .slot')];
    for (const el of slots) mark(el, 'picked', el.dataset.id === slot);
    // 작은 칸, 위쪽 버튼, 맡기기 버튼은 네모다
    const boxes = [...slots, ...document.querySelectorAll('.slots .more, .commands button'), document.getElementById('handover')].filter((el) => el?.offsetWidth).map((el) => {
      const [x, y] = [el.offsetParent, el].reduce(([a, b], p) => (p === document.body ? [a, b] : [a + p.offsetLeft, b + p.offsetTop]), [0, 0]);
      const centered = el.id === 'handover' && getComputedStyle(el).translate.startsWith('50%') ? el.offsetWidth / 2 : 0;
      return { x: x + centered, y, w: el.offsetWidth, h: el.offsetHeight };
    });
    for (const a of controls) {
      const onButton = controls.some((b) => a !== b && Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r - CLASH);
      const onBox = boxes.some(({ x, y, w, h }) => Math.hypot(a.x - clamp(a.x, x, x + w), a.y - clamp(a.y, y, y + h)) < a.r - CLASH);
      mark(a.el, 'picked', a.name === picked);
      mark(a.el, 'clash', onButton || onBox);
    }
    const clash = controls.some((c) => 'clash' in c.el.dataset);
    const chosen = controls.find((c) => c.name === picked);
    const size = chosen ? Math.round((chosen.r / chosen.home.r) * 10) / 10 : null;
    parts.text.textContent = clash ? t('빨간 버튼이 다른 버튼과 겹칩니다.')
      : slot !== null ? t('바꿀 칸을 누르세요.')
        : t('끌어서 옮기고, 누른 뒤 −, +로 크기를 바꿉니다.{0}', this.homeOrder.length ? t(' 작은 칸은 두 칸을 차례로 누르면 자리가 바뀝니다.') : '');
    parts.size.textContent = size === null ? t('크기') : `${Math.round(size * 100)}%`;
    parts.smaller.disabled = size === null || size <= MIN_SIZE;
    parts.larger.disabled = size === null || size >= MAX_SIZE;
    parts.reset.textContent = this.before ? t('되돌리기') : t('기본값으로');
    parts.reset.disabled = !this.before && !this.moved && this.data.order === null;
  }
}
