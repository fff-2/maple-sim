// 전투 위의 표시: 체력바, 시계, 막기 칸, 이긴 라운드, 라운드와 K.O. 글자. 스냅샷을 읽어 보여 주기만 한다.
import { Figure } from '../draw/duel-figure.js';
import { t } from '../i18n/lang.js';
import { Calls } from './duel-calls.js';

const $ = (id) => document.getElementById(id);
const clamp = (v) => Math.max(0, Math.min(1, v));
const dots = (n) => Array.from({ length: n }, () => document.createElement('i'));
const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

/** 맞은 만큼을 붉게 남겨 두는 시간과, 줄어드는 데 걸리는 시간 (ms) */
const LAG_HOLD = 400;
const LAG_FALL = 300;
/** 체력이 이 비율 아래면 위험, 남은 시간이 이보다 적으면 서두르라고 알린다 */
const DANGER = 0.25;
const HURRY = 10;
/** 준비 시간(ready_frames) 안의 차례: 첫 라운드는 VS의 두 면이 갈라질 때(opening), 나머지는 바로 라운드를 알린다 */
export const VERSUS_FRAMES = 96;
const ROUND_TEXT = { later: 16, stay: 66, end: 168 };
const START_FRAMES = 42;
/** 라운드가 끝난 뒤: 결정타(무대를 두 색으로), 그 위에 K.O., 그다음에 이긴 쪽 */
const DUO_FRAMES = 26;
const KO_AT = 9;
const KO_FRAMES = 84;
/** 맞은 뒤 아픈 얼굴로 있는 시간과, 알림이 떠 있는 프레임 */
/** 라운드 사이에 가림막이 덮는 프레임. 걷히는 데도 같은 시간이 걸린다 */
export const SHUT = 9;
const WINCE = 420;
const CALL_LIFE = 42;

/** 무대의 가림막. at은 -1(덮기 시작)에서 0(다 덮음), 1(다 걷힘)까지. calm이면 제자리에서 어두워진다. */
export function curtain(at, calm) {
  const el = $('curtain');
  el.hidden = !(Math.abs(at) < 1);
  if (el.hidden) return;
  el.style.transform = calm ? '' : `translateX(${at * 100}%)`;
  el.style.opacity = calm ? 1 - Math.abs(at) : 1;
}

class Side {
  constructor(el, rules) {
    this.el = el;
    const find = (name) => el.querySelector(`.${name}`);
    Object.assign(this, { name: find('name'), hp: find('hp'), lag: find('lag'), wins: find('wins'), pips: find('pips'), face: find('portrait'), calls: find('calls') });
    this.rules = rules;
    this.wins.append(...dots(rules.wins));
    this.pips.append(...dots(rules.guard_pips));
    this.reset();
  }

  reset() {
    this.shown = this.from = this.was = 1; // 남은 붉은 부분, 줄기 시작한 값, 직전의 체력
    this.hitAt = -1e9;
    this.mood = '';
    this.calls.replaceChildren();
  }

  /** 새 경기의 이름과 얼굴 */
  dress(name, figure, facing) {
    this.name.textContent = name;
    Object.assign(this, { figure, facing });
    const k = Math.min(3, window.devicePixelRatio || 1) * 1.6; // 큰 화면에서 늘려도 흐리지 않게
    [this.face.width, this.face.height] = [84 * k, 70 * k];
  }

  look(mood) {
    if (mood === this.mood) return;
    this.mood = mood;
    this.el.dataset.mood = mood;
    this.figure.portrait(this.face, this.facing, mood);
  }

  /** 짧은 알림을 띄운다. */
  call(text, frame) {
    const el = document.createElement('b');
    el.textContent = text;
    el.until = frame + CALL_LIFE;
    this.calls.append(el);
  }

  draw({ hp, down, wins, pips, regen, lost, frame }, now) {
    const ratio = clamp(hp / this.rules.hp);
    if (ratio < this.was) {
      // 이어서 맞으면 처음부터 다시 기다린다
      this.hitAt = now;
      this.from = this.shown;
      this.el.classList.remove('hurt');
      void this.el.offsetWidth; // 번쩍임을 처음부터 다시 한다
      this.el.classList.add('hurt');
    } else if (ratio > this.was) {
      this.shown = this.from = ratio; // 새 라운드, 또는 되감기
    }
    this.was = ratio;
    const fall = clamp((now - this.hitAt - LAG_HOLD) / LAG_FALL);
    this.shown = Math.max(ratio, this.from + (ratio - this.from) * fall);
    this.hp.style.setProperty('--gone', `${(1 - ratio) * 100}%`);
    this.lag.style.transform = `scaleX(${this.shown})`;
    this.el.classList.toggle('danger', ratio > 0 && ratio <= DANGER);
    this.el.classList.toggle('open', pips === 0);
    this.look(lost ? 'lost' : down || now - this.hitAt < WINCE ? 'hurt' : 'calm');
    for (const el of [...this.calls.children]) if (frame >= el.until) el.remove();
    [...this.wins.children].forEach((dot, k) => dot.classList.toggle('on', k < wins));
    [...this.pips.children].forEach((dot, k) => {
      dot.classList.toggle('on', k < pips);
      dot.classList.toggle('filling', k === pips);
      dot.style.setProperty('--fill', k < pips ? 1 : k === pips ? regen / this.rules.guard_regen : 0);
    });
  }
}

export class Hud {
  constructor(rules) {
    this.rules = rules;
    this.figures = {};
    this.calls = new Calls(rules);
    /** 결정타의 순간. 무대를 두 색으로 그릴지 (DuelView.duo) */
    this.duo = false;
    this.endedAt = null;
    this.sides = [...document.querySelectorAll('#hud .side')].map((el) => new Side(el, rules));
    this.time = $('time');
    this.second = null;
    this.banner = '';
    /** 첫 라운드를 알리는 프레임. VS를 넘기면 앞당긴다 */
    this.opening = VERSUS_FRAMES;
  }

  /** 새 경기. looks: 두 사람의 모습(LOOKS의 이름) */
  reset(names, looks) {
    for (const [i, side] of this.sides.entries()) side.dress(names[i], (this.figures[looks[i]] ??= new Figure(looks[i], this.rules.class)), i ? -1 : 1);
    this.scene();
    this.say('');
  }

  /** 새 장면. 프레임이 처음부터 다시 가므로 지난 일을 모두 잊는다 */
  scene() {
    for (const side of this.sides) side.reset();
    this.calls.reset();
    this.duo = false;
    this.endedAt = null;
    curtain(1);
  }

  /** 다음 라운드의 자리로 옮기는 것을 가린다. */
  veil({ phase, left, round, wins }, calm) {
    const next = phase === 'rest' && wins.every((w) => w < this.rules.wins);
    const gone = this.rules.ready_frames - left;
    curtain(next ? -left / SHUT : phase === 'ready' && round ? gone / SHUT : 1, calm);
  }

  draw(snap, verdict, stopped, now) {
    const { frame, phase } = snap;
    // 라운드의 승패가 되감기로 뒤집히지 않게 된 때부터 센다
    const over = phase === 'rest' || phase === 'done'; // 결과 화면이 준비될 때까지는 마지막 모습으로 둔다
    if (!over) this.endedAt = null;
    else if (phase === 'rest' && frame - (this.rules.rest_frames - snap.left) <= snap.settled) this.endedAt ??= frame;
    const since = this.endedAt === null ? -1 : frame - this.endedAt;
    const hp = snap.players.map((p) => p.hp);
    this.duo = since >= 0 && since < DUO_FRAMES && Math.min(...hp) <= 0 && !stopped;
    for (const { who, text } of this.calls.read(snap)) this.sides[who].call(text, frame);
    this.sides.forEach((side, i) => side.draw({
      hp: hp[i], down: snap.down[i], wins: snap.wins[i], pips: snap.pips[i], regen: snap.regen[i], frame, lost: since >= 0 && hp[i] < hp[1 - i],
    }, now));
    if (phase === 'fight') this.leftAtEnd = snap.left;
    else if (over && Math.min(...hp) > 0) this.leftAtEnd = 0; // 시간이 다 되어 끝났다
    const left = Math.ceil((phase === 'ready' ? this.rules.round_frames : this.leftAtEnd ?? 0) / 60);
    if (left !== this.second) {
      this.second = left;
      put(this.time, String(left));
      const hurry = snap.phase === 'fight' && left <= HURRY;
      this.time.classList.toggle('hurry', hurry);
      this.time.classList.toggle('odd', hurry && left % 2 === 1);
    }
    this.say(...(stopped ? [''] : this.#line(snap, verdict, since)));
    document.body.classList.toggle('ended', since >= 0 && !stopped);
    document.body.classList.toggle('duo', this.duo);
  }

  /** 지금 띄울 [글, 모양] */
  #line(snap, verdict, since) {
    const { rules } = this;
    const { phase, left, round, wins } = snap;
    if (phase === 'ready') {
      const gone = rules.ready_frames - left;
      const from = round ? ROUND_TEXT.later : this.opening;
      if (gone < from || gone > ROUND_TEXT.end) return [''];
      if (gone > from + ROUND_TEXT.stay && from + ROUND_TEXT.stay * 1.5 < ROUND_TEXT.end) return [t('준비'), 'round'];
      const last = wins.every((w) => w === rules.wins - 1);
      return [last ? t('마지막 라운드') : t('{0}라운드', round + 1), 'round'];
    }
    if (phase === 'fight') return left > rules.round_frames - START_FRAMES ? [t('시작!'), 'start'] : [''];
    if (since < KO_AT) return [''];
    const hp = snap.players.map((p) => p.hp);
    if (phase === 'rest' && rules.rest_frames - left < KO_FRAMES) return Math.min(...hp) <= 0 ? ['K.O.', 'ko'] : [t('시간 종료'), 'over'];
    const winner = hp[0] === hp[1] ? 2 : Number(hp[1] > hp[0]);
    return [verdict(winner)[0], `won w${winner}`];
  }

  /** 글자를 바꾼다. 바뀔 때마다 새로 만들어 등장하는 움직임이 처음부터 나온다. */
  say(text, kind = '') {
    const key = `${kind} ${text}`;
    if (key === this.banner) return;
    this.banner = key;
    const box = $('banner');
    box.hidden = !text;
    box.className = kind;
    const line = document.createElement('b');
    line.textContent = text;
    box.replaceChildren(line);
  }
}
