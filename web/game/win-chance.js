// 예상 승률: 지금부터 학습된 AI가 이어서 싸우면 이길 확률. 값은 시뮬레이터가 계산하고 여기서는 보여 주기만 한다.

import { t } from '../i18n/lang.js';

/** 새로 계산하는 간격(틱). 매 틱 부르면 무겁고 숫자가 떨린다 */
const EVERY = 20;
/** 틱마다 새 값으로 다가가는 비율 */
const EASE = 0.06;
/** 적힌 숫자에서 이만큼 벗어나야 고쳐 적는다. 두 숫자를 오가며 깜박이지 않게 한다 */
const KEEP = 0.008;
/** 터치로 띄운 설명이 떠 있는 시간(ms) */
const TIP = 4000;

/** 확실하다고 적지 않는다. */
function percent(p) {
  if (p < 0.01) return t('1% 미만');
  if (p > 0.99) return t('99% 초과');
  return `${Math.round(p * 100)}%`;
}

export class WinChance {
  /** @param read () => 0~1, 보여 줄 수 없으면 음수 */
  constructor(box, read) {
    this.box = box;
    this.text = box.querySelector('b');
    this.read = read;
    // 터치 화면의 :hover는 믿을 수 없어 직접 켜고 끈다
    box.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') this.#tip(true); });
    box.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') this.#tip(false); });
    box.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.#tip(true);
      this.timer = setTimeout(() => this.#tip(false), TIP);
    });
  }

  #tip(on) {
    clearTimeout(this.timer);
    this.box.classList.toggle('tip', on);
  }

  /** 새 전투이거나 방금 불러왔으면 바로 지금 값으로 맞춘다. */
  sync(running) {
    this.target = this.now = this.read();
    this.shown = null;
    this.#write(running);
  }

  /** 틱마다 부른다. 전투의 틱으로만 움직여 배속과 일시정지에도 맞는다. */
  tick({ frame, outcome }) {
    if (this.now < 0) return;
    if (frame % EVERY === 0) this.target = this.read();
    this.now += (this.target - this.now) * EASE;
    this.#write(outcome === 'running');
  }

  #write(running) {
    this.box.hidden = !running || this.now < 0;
    if (this.box.hidden || (this.shown !== null && Math.abs(this.now - this.shown) < KEEP)) return;
    this.shown = this.now;
    this.text.textContent = percent(this.now);
  }
}
