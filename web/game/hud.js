// 스냅샷을 읽어 DOM에 표시한다. 값이 바뀐 부분만 고친다.
import { iconOf } from './classes.js';
import { ActionHistory } from './history.js';
import { keyLabel } from './input.js';
import { LANG, t, tn } from '../i18n/lang.js';

const TICK_HZ = 60;
const RECENT_FRAMES = 5 * TICK_HZ;
const SCYTHE_WARN_FRAMES = 15 * TICK_HZ;
/** 이보다 적게 남은 효과는 밝게 적는다 */
const BUFF_SOON_FRAMES = 10 * TICK_HZ;
/** 이보다 낮으면 화면 가장자리로도 알린다 */
const LOW_HP = 0.3;
/** 쿨타임이 끝난 칸이 밝게 남는 틱 수 */
const READY_FRAMES = 12;
/** 잔여 막대가 틱마다 줄어드는 양: 남은 차이에 대한 비율과 최소값 */
const LAG_EASE = 0.1;
const LAG_MIN_STEP = 0.0005;
const SKILL_PHASES = { startup: t('선딜'), active: t('판정'), recovery: t('후딜') };
const BOSS_PHASES = { idle: t('대기'), telegraph: t('예고'), active: t('판정'), recovery: t('후딜') };
const RESULTS = {
  clear: [t('클리어'), t('보스를 쓰러뜨렸습니다.')],
  dead: [t('패배'), t('HP가 0이 되었습니다.')],
  deca_out: [t('패배'), t('초록 해골이 모두 사라졌습니다.')],
  timeout: [t('시간 초과'), t('제한시간 안에 쓰러뜨리지 못했습니다.')],
};

/** 휴대전화의 칸에서 이보다 긴 이름은 작게 적는다. 로마자는 폭이 좁다 */
const LONG_NAME = LANG === 'en' ? 7 : 4;
/** 스킬이 아닌 칸의 이름 */
const MOVE_NAMES = { jump: t('점프'), interact: t('제단') };

const $ = (id) => document.getElementById(id);
const present = (list) => list.filter(Boolean);
const seconds = (frames) => (frames / TICK_HZ).toFixed(1);
const cooldownText = (frames) =>
  frames >= 10 * TICK_HZ ? String(Math.ceil(frames / TICK_HZ)) : seconds(frames);

function clock(frames) {
  const s = Math.ceil(frames / TICK_HZ);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 요소마다 마지막 값을 기억해 두고 달라졌을 때만 DOM을 건드린다. */
const lastValues = new WeakMap();
function changed(el, prop, value) {
  let last = lastValues.get(el);
  if (!last) lastValues.set(el, (last = {}));
  if (last[prop] === value) return false;
  last[prop] = value;
  return true;
}
const setText = (el, v) => changed(el, 'text', v) && (el.textContent = v);
const setClass = (el, v) => changed(el, 'class', v) && (el.className = v);
const setHidden = (el, v) => changed(el, 'hidden', v) && (el.hidden = v);
const unit = (ratio) => Math.min(1, Math.max(0, ratio)).toFixed(3);
function setFill(el, ratio) {
  const v = unit(ratio);
  if (changed(el, 'fill', v)) el.style.transform = `scaleX(${v})`;
}

/** 방금 깎인 만큼을 잠깐 남겼다가 줄이는 막대. 전투의 틱으로만 움직여 배속과 일시정지에도 맞는다. */
class Lag {
  /** @param delay 줄어들기 전에 남아 있는 틱 수 */
  constructor(delay) {
    this.past = new Float64Array(delay);
    this.sync(1, 0);
  }

  sync(value, frame) {
    this.past.fill(value);
    this.value = this.last = value;
    this.frame = frame;
  }

  /** 틱마다 부른다. */
  tick(value, frame) {
    if (frame === this.frame) return;
    // 새 전투이거나 틱을 건너뛰었거나 회복했으면 바로 맞춘다
    if (frame !== this.frame + 1 || value > this.last) {
      this.sync(value, frame);
      return;
    }
    const i = frame % this.past.length;
    const target = Math.max(value, this.past[i]);
    this.past[i] = this.last = value;
    this.frame = frame;
    if (target < this.value) this.value = Math.max(target, this.value - LAG_MIN_STEP - (this.value - target) * LAG_EASE);
  }
}

/** 보스 HP. 0.04%가 남았을 때 0.0%로 보이지 않게 올림한다 */
const bossPercent = ({ boss, boss_max_hp: max }) => `${(Math.ceil((boss.hp / max) * 1000) / 10).toFixed(1)}%`;

/** 코어는 죽는 순간 HP를 채워 두므로 일어날 때까지는 0으로 본다 */
const shownHp = (p) => (p.respawn > 0 ? 0 : p.hp);

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function definitions(list, rows) {
  list.replaceChildren(...rows.map(([k, v]) => {
    const row = element('div');
    row.append(element('dt', '', k), element('dd', '', v));
    return row;
  }));
}

/** 직업마다 새로 만든다. */
export class Hud {
  /**
   * @param data {classDef, bossDef, sources, actions}  actions는 sim.actions_json()
   * @param canPress () => 지금 칸을 누르면 입력으로 보낼지
   */
  constructor(data, input, touch, canPress) {
    Object.assign(this, data);
    this.input = input;
    this.touch = touch;
    this.canPress = canPress;
    this.hpHistory = new Float64Array(RECENT_FRAMES + 1);
    this.bossLag = new Lag(45);
    this.hpLag = new Lag(24);
    this.history = new ActionHistory($('history'), this.actions, this.classDef.skills);
    setText($('boss-name'), tn(this.bossDef.name));
    const { resource } = this.classDef;
    setHidden($('resource-bar'), resource.max === 0);
    setText($('resource-name'), tn(resource.name));
    $('phase-marks').replaceChildren(...this.bossDef.phase_thresholds.map((at) => {
      const mark = element('div', 'phase-mark');
      mark.style.left = `${at * 100}%`;
      return mark;
    }));
    this.#buildSlots();
    this.showKeys();
  }

  /** @param fullCooldowns 스킬별 전체 쿨타임 (쿨감 설정에 따라 다르다) */
  reset(snap, fullCooldowns) {
    this.#setCooldowns(fullCooldowns);
    this.hpHistory.fill(snap.boss.hp);
    this.#syncLag(snap);
    // 앞 전투에서 돌던 쿨타임이 끝난 것으로 보지 않는다
    for (const slot of this.slots) Object.assign(slot, { cooling: false, readyAt: -READY_FRAMES });
    this.history.clear();
    setHidden($('result'), true);
  }

  /** 손가락 조작과 키보드 조작을 바꾼다. 칸의 자리와 조작 안내가 다르다. */
  setTouch(touch, fullCooldowns) {
    if (touch === this.touch) return;
    this.touch = touch;
    this.#buildSlots();
    this.#setCooldowns(fullCooldowns);
    this.showKeys();
  }

  #syncLag(snap) {
    this.bossLag.sync(snap.boss.hp / snap.boss_max_hp, snap.frame);
    this.hpLag.sync(shownHp(snap.player), snap.frame);
  }

  #setCooldowns(full) {
    for (const slot of this.slots) slot.max = Math.max(1, ...slot.needs.map((i) => full[i]));
  }

  /** DPS와 잔여 막대 계산용. 틱마다 부른다. */
  record(snap) {
    this.hpHistory[snap.frame % this.hpHistory.length] = snap.boss.hp;
    this.bossLag.tick(snap.boss.hp / snap.boss_max_hp, snap.frame);
    this.hpLag.tick(shownHp(snap.player), snap.frame);
  }

  /** 스킬 칸과 조작 안내에 지금의 키를 적는다. */
  showKeys() {
    const { keys, layout } = this.input;
    for (const slot of this.slots) {
      const key = keyLabel(keys[slot.id]);
      const name = layout.bindings.find((b) => b.id === slot.id).label;
      slot.key.textContent = key;
      slot.el.setAttribute('aria-label', this.touch ? name : `${name}, ${key}`);
    }
    if (this.touch) {
      const rows = [t('왼쪽 패드로 이동, 아래로 엎드리기'), t('공중에서 점프를 한 번 더 누르면 앞으로 뜁니다')];
      if (layout.upJump) rows.push(t('공중에서 위 + 점프: 위로 뜁니다'));
      $('help').replaceChildren(...rows.map((text) => element('span', '', text)));
      return;
    }
    $('help').replaceChildren(...layout.help.map(([ids, text]) => {
      const item = element('span');
      item.append(...ids.map((id) => element('kbd', '', keyLabel(keys[id]))), text);
      return item;
    }));
  }

  /** taken: 베이려고 표시에서 빠져나간 빨간 해골 수. 그 칸은 비워 보인다. */
  update(snap, state, taken = 0) {
    this.#updateBoss(snap);
    this.#updateGimmick(snap, taken);
    this.#updatePlayer(snap);
    this.#updateCast(snap.player.act);
    this.#updateSlots(state, snap);
    this.history.draw();
  }

  updateDebug(snap, state) {
    setHidden($('debug-panel'), !state.debug);
    if (!state.debug) return;
    const { player: p, boss: b } = snap;
    const skill = (i) => tn(this.classDef.skills[i].name);
    const act = p.act
      ? `${skill(p.act.skill)} ${SKILL_PHASES[p.act.phase]} ${p.act.left}f`
        + (p.act.step === null ? '' : t(' ({0} {1}단계)', skill(p.act.root), p.act.step + 1))
      : t('없음');
    const pattern = b.actor.phase === 'idle' ? '' : `${tn(this.bossDef.patterns[b.actor.pattern].name)} `;
    setText($('debug-panel'), [
      t('프레임\t{0}  시드 {1}', snap.frame, state.seed),
      t('동작\t{0}', act),
      t('예약\t{0}', p.buffered === null ? t('없음') : skill(p.buffered)),
      t('경직 {0}f  무적 {1}f  돌진 {2}f', p.stun, p.iframe, p.dash_left),
      t('위치\t{0}, {1}', p.x.toFixed(1), p.y.toFixed(1)),
      t('속도\t{0}, {1}{2}', p.vx.toFixed(0), p.vy.toFixed(0), p.grounded ? t(' 지상') : t(' 공중')),
      t('보스\t{0}{1} {2}f', pattern, BOSS_PHASES[b.actor.phase], b.actor.left),
      t('바인드\t{0}f  저항 {1}f', b.bound, b.bind_resist),
      this.#speedLine(snap),
    ].join('\n'));
  }

  /** 최근 5초와 전체의 초당 피해, 이대로일 때의 클리어 시간 */
  #speedLine({ frame, boss, boss_max_hp: max }) {
    const span = Math.min(frame, RECENT_FRAMES);
    const before = this.hpHistory[(frame - span) % this.hpHistory.length];
    const recent = span ? ((before - boss.hp) * TICK_HZ) / span : 0;
    const average = frame ? ((max - boss.hp) * TICK_HZ) / frame : 0;
    const clear = average > 0 ? clock((max / average) * TICK_HZ) : '-';
    return t('DPS\t{0}  평균 {1}  예상 클리어 {2}', recent.toFixed(1), average.toFixed(1), clear);
  }

  showResult(snap, playedBy, damageMult) {
    // 끝난 뒤에는 틱이 없어 더 줄지 않으므로 바로 맞춘다
    this.#syncLag(snap);
    const [title, reason] = RESULTS[snap.outcome];
    $('result').dataset.outcome = snap.outcome;
    $('result-title').textContent = title;
    $('result-reason').textContent = reason;
    definitions($('result-stats'), [
      [snap.outcome === 'clear' ? t('클리어 시간') : t('버틴 시간'), clock(snap.frame)],
      [t('남은 보스 HP'), bossPercent(snap)],
      [t('조건'), t('{0}, 데미지 {1}배', playedBy, damageMult)],
    ]);
    const total = snap.damage_by_source.reduce((a, b) => a + b, 0);
    const top = snap.damage_by_source
      .map((damage, i) => [this.sources[i], damage])
      .filter(([, damage]) => damage > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    // 스킬이 하나뿐이면 비중을 보여줄 것이 없다
    setHidden($('result-sources'), top.length < 2);
    $('result-sources').replaceChildren(...top.map(([name, damage]) => {
      const row = element('li');
      const bar = element('i');
      bar.style.width = `${(damage / top[0][1]) * 100}%`;
      row.append(element('span', '', tn(name)), element('b', '', `${((damage / total) * 100).toFixed(1)}%`), bar);
      return row;
    }));
    setHidden($('result'), false);
  }

  #buildSlots() {
    const { skills } = this.classDef;
    const { slots, touch: main, touchSlots, names, short } = this.input.layout;
    const make = (id, inPad) => {
      const skill = skills.findIndex((s) => s.id === id);
      const def = skills[skill];
      const required = def ? def.requires.map((r) => skills.findIndex((s) => s.id === r)) : [];
      const el = element('button', 'slot');
      el.dataset.id = id;
      const slot = {
        id, el, skill,
        action: this.actions.find((a) => a.key === id)?.id,
        charges: def?.charges?.max ?? 0,
        max: 1,
        needs: def ? [skill, ...required] : [],
        shade: element('div', 'shade'),
        key: element('kbd'),
        left: element('span', 'left'),
        /** 쿨타임이 끝난 프레임 */
        readyAt: -READY_FRAMES,
      };
      const face = element('span', 'face');
      face.innerHTML = iconOf(id);
      face.append(slot.shade, slot.key, slot.left);
      const label = short[id] ?? names[id] ?? (def ? tn(def.name).replace(/ VI$|Ⅵ$/, '') : MOVE_NAMES[id]);
      const name = element('span', label.replace(' ', '').length > LONG_NAME ? 'name long' : 'name', label);
      slot.name = name;
      el.append(face, name);
      if (def?.cancels_all) el.dataset.firm = '';
      if (inPad !== true) this.#makePressable(el, id);
      return slot;
    };
    // 제단 칸은 제단이 있을 때만 보인다
    const rows = this.touch
      ? [touchSlots].filter((row) => row.length)
      : slots.map((row, i) => (i === 0 ? [...row, 'interact'] : row));
    const made = rows.map((row) => row.map((id) => make(id)));
    const pad = this.touch ? [main[0], 'jump', ...main.slice(1), 'interact'].map((id) => make(id, true)) : [];
    this.slots = [...made.flat(), ...pad];
    $('actions-pad').replaceChildren(...pad.map((slot) => slot.el));
    $('slots').replaceChildren(...made.map((row) => {
      const el = element('div', 'slot-row');
      if (this.touch) el.append(this.#pager(row));
      el.append(...row.map((slot) => slot.el));
      return el;
    }));
  }

  /** 손가락 조작의 작은 칸을 `ids`의 순서로 다시 놓는다. */
  arrangeSlots(ids) {
    if (!this.touch || !ids.length) return;
    this.row.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    document.querySelector('.slot-row').append(...this.row.map((slot) => slot.el));
    this.turnPage(this.page);
  }

  /** 작은 칸을 한 쪽씩 넘기는 버튼 */
  #pager(slots) {
    const el = element('button', 'more', t('다음'));
    const at = element('b');
    el.prepend(at);
    const show = (page) => {
      const size = document.body.classList.contains('side') ? 7 : 11;
      const pages = Math.ceil(slots.length / size);
      this.page = page < pages ? page : 0;
      slots.forEach((slot, i) => { slot.el.hidden = Math.floor(i / size) !== this.page; });
      at.textContent = Array.from({ length: pages }, (_, i) => (i === this.page ? '●' : '○')).join('');
    };
    el.setAttribute('aria-label', t('다음 스킬 보기'));
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); show(this.page + 1); });
    this.turnPage = show;
    this.row = slots;
    show(0);
    return el;
  }

  /** 칸을 마우스나 손가락으로 누르면 그 키를 누른 것과 같다. 멈춰 있을 때는 설명만 본다 (skill-tip.js). */
  #makePressable(el, id) {
    el.tabIndex = -1;
    const release = () => this.input.release(id);
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!this.canPress()) return;
      el.setPointerCapture(e.pointerId);
      this.input.press(id);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(type, release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** 시퀀스가 조작을 막고 있는 동안 몇 번째 스킬인지 알린다. */
  #updateCast(act) {
    const running = act !== null && act.step !== null;
    setHidden($('cast'), !running);
    if (!running) return;
    const { skills } = this.classDef;
    const root = skills[act.root];
    setText($('cast'), `${tn(root.name)} ${act.step + 1}/${root.sequence.length} · ${tn(skills[act.skill].name)}`);
  }

  #updateSlots({ mask, skillMask, cooldowns }, { frame, player: { act, grounded, charges_used: used }, gimmick }) {
    for (const slot of this.slots) {
      const left = slot.skill < 0 ? 0 : cooldowns[slot.skill];
      const usable = slot.skill < 0 ? mask[slot.action] : skillMask[slot.skill];
      const stock = slot.charges ? `x${slot.charges - used[slot.skill]}` : '';
      setText(slot.left, left > 0 ? cooldownText(left) : stock);
      const shade = unit(left / slot.max);
      if (changed(slot.shade, 'left', shade)) slot.shade.style.setProperty('--left', shade);
      if (slot.cooling && left === 0) slot.readyAt = frame;
      slot.cooling = left > 0;
      const since = frame - slot.readyAt;
      const ready = usable && since >= 0 && since < READY_FRAMES;
      const casting = act !== null && (act.skill === slot.skill || act.root === slot.skill);
      if (slot.id === 'jump') {
        const { upJump, names } = this.input.layout;
        setText(slot.name, upJump && !grounded && this.input.held.has('up') ? names.up_jump ?? t('윗점프') : MOVE_NAMES.jump);
      }
      setClass(slot.el, `slot${slot.id === 'interact' && !gimmick.altar ? ' away' : ''}${left > 0 ? ' cooling' : ''}${usable ? ' usable' : ''}${casting ? ' casting' : ''}${ready ? ' ready' : ''}${this.input.held.has(slot.id) ? ' held' : ''}`);
    }
  }

  #updateBoss(snap) {
    const { boss, frame } = snap;
    setFill($('boss-fill'), boss.hp / snap.boss_max_hp);
    setFill($('boss-lag'), this.bossLag.value);
    setText($('boss-hp'), bossPercent(snap));
    const states = [];
    if (boss.bound > 0) states.push(t('바인드 {0}', seconds(boss.bound)));
    else if (boss.bind_resist > 0) states.push(t('바인드 저항 {0}', cooldownText(boss.bind_resist)));
    if (boss.mark_left > 0) states.push(t('표식 {0}', cooldownText(boss.mark_left)));
    setText($('boss-state'), states.join(' · '));
    setText($('time-left'), clock(this.bossDef.time_limit_frames - frame));
  }

  #updateGimmick({ gimmick: g, frame }, taken) {
    const isHilla = g.type === 'verus_hilla';
    for (const id of ['skulls', 'scythe', 'candles']) setHidden($(id), !isHilla);
    if (!isHilla) {
      setHidden($('altar'), true);
      return;
    }
    const def = this.bossDef.gimmick;

    const skulls = $('skulls');
    if (changed(skulls, 'skulls', `${g.green},${g.red},${taken}`)) {
      const icon = (i) => {
        const kind = i < g.green ? 'green' : i >= g.green + g.red ? 'lost' : i < g.green + taken ? 'away' : 'red';
        return `<svg class="${kind}"><use href="#skull${kind === 'red' ? '-red' : ''}"/></svg>`;
      };
      skulls.innerHTML = Array.from({ length: def.skulls }, (_, i) => icon(i)).join('');
      skulls.setAttribute('aria-label', t('초록 해골 {0}개, 빨간 해골 {1}개', g.green, g.red));
    }
    setText($('scythe-left'), clock(g.scythe_left));
    const warn = g.scythe_left < SCYTHE_WARN_FRAMES;
    setClass($('scythe'), `scythe${warn ? ' warn' : ''}${warn && frame % TICK_HZ < TICK_HZ / 2 ? ' beat' : ''}`);
    const candles = $('candles');
    if (changed(candles, 'candles', `${g.candles}/${g.candles_needed}`)) {
      candles.innerHTML = Array.from({ length: Math.max(g.candles, g.candles_needed) }, (_, i) => `<svg${i < g.candles ? ' class="lit"' : ''}><use href="#flame"/></svg>`).join('');
      candles.title = t('촛불 {0}/{1}', g.candles, g.candles_needed);
      candles.setAttribute('aria-label', candles.title);
    }
    // 제단이 나오면 촛불 자리에 제단을 적는다
    setHidden(candles, !!g.altar);
    setHidden($('altar'), !g.altar);
    if (g.altar) {
      setText($('altar'), t('제단 {0}/{1} · {2}초', g.altar.taps, def.altar.taps, cooldownText(g.altar.life)));
    }
  }

  #updatePlayer({ player: p, outcome, frame }) {
    const dead = p.respawn > 0;
    const hp = shownHp(p);
    setFill($('hp-fill'), hp);
    setFill($('hp-lag'), this.hpLag.value);
    setText($('hp-text'), dead && outcome === 'running' ? t('부활 {0}', seconds(p.respawn)) : `${Math.ceil(hp * 100)}%`);
    const low = !dead && hp <= LOW_HP && outcome === 'running';
    setClass($('hp-bar'), `bar hp${dead ? ' dead' : p.hp_lock > 0 ? ' locked' : low ? ' low' : ''}`);
    const danger = low ? (0.75 + 0.25 * Math.sin((frame / TICK_HZ) * Math.PI * 2)).toFixed(2) : '0';
    if (changed($('danger'), 'opacity', danger)) $('danger').style.opacity = danger;
    const { max } = this.classDef.resource;
    setFill($('resource-fill'), p.resource / max);
    setText($('resource-text'), `${Math.floor(p.resource)} / ${max}`);

    const buffs = present(p.buffs).map((b) => {
      // 스킬이 아닌 키는 기믹(제단 정화)이 준 버프
      const def = this.classDef.skills[b.key];
      const name = def ? this.input.layout.names[def.id]?.replace(LANG === 'ko' ? ' ' : '', '') ?? tn(def.name) : t('정화');
      return [name, cooldownText(b.left), b.left];
    });
    if (p.stance_left > 0) buffs.push([t('바오스'), cooldownText(p.stance_left), p.stance_left]);
    if (p.float_left > 0) buffs.push([t('체공'), seconds(p.float_left), p.float_left]);
    if (p.cleanse_left > 0) buffs.push([t('면역'), seconds(p.cleanse_left), p.cleanse_left]);
    if (p.barrier_left > 0) buffs.push([(p.shield > 0 ? t('보호막 {0}%', Math.round(p.shield * 100)) : t('노빌리티')), cooldownText(p.barrier_left), p.barrier_left]);
    if (p.hp_lock > 0) buffs.push([t('HP 고정'), seconds(p.hp_lock), p.hp_lock]);
    if (p.iframe > 0) buffs.push([t('무적'), seconds(p.iframe), p.iframe]);
    if (changed($('buffs'), 'buffs', buffs.join('|'))) {
      $('buffs').replaceChildren(...buffs.map(([name, left, frames]) => {
        const row = element('span', frames <= BUFF_SOON_FRAMES ? 'soon' : '', `${name} `);
        row.append(element('b', '', left));
        return row;
      }));
    }
  }
}

/** 키 목록과 재설정. `root` 안의 .keys-* 요소를 채운다. */
export class KeyEditor {
  /** @param onChange 키가 바뀐 뒤 부른다 */
  constructor(root, input, onChange) {
    this.input = input;
    this.onChange = onChange;
    this.list = root.querySelector('.keys-list');
    this.message = root.querySelector('.keys-message');
    root.querySelector('.keys-reset').addEventListener('click', () => {
      input.resetKeys();
      this.show(t('처음 키로 되돌렸습니다.'));
    });
  }

  show(message = '') {
    this.input.captureNext(null);
    this.message.textContent = message;
    this.onChange();
    this.list.replaceChildren(...this.input.layout.bindings.map((b) => {
      const name = b.label;
      const button = element('button', '', keyLabel(this.input.keys[b.id]));
      button.setAttribute('aria-label', `${name}: ${button.textContent}`);
      button.addEventListener('click', (e) => this.#rebind(b.id, name, e.detail > 0));
      const row = element('div', 'key-row');
      row.append(element('span', '', name), button);
      return row;
    }));
  }

  #button(id) {
    return this.list.children[this.input.layout.bindings.findIndex((b) => b.id === id)].querySelector('button');
  }

  #rebind(id, name, byMouse) {
    this.show(t('\'{0}\'에 쓸 키를 누르세요. (Esc: 취소)', name));
    const waiting = this.#button(id);
    waiting.className = 'waiting';
    waiting.textContent = t('키 입력');
    waiting.focus();
    const onKey = (code) => {
      const swapped = Object.keys(this.input.keys).find((k) => k !== id && this.input.keys[k] === code);
      const ok = code === null || this.input.bind(id, code);
      const other = swapped && this.input.layout.bindings.find((b) => b.id === swapped).label;
      this.show(!ok ? t('그 키는 쓸 수 없습니다.') : other ? t('\'{0}\'와 키를 서로 바꿨습니다.', other) : '');
      // 마우스로 골랐다면 포커스를 남기지 않아 Enter로 바로 시작할 수 있다
      if (!byMouse) this.#button(id).focus();
    };
    this.input.captureNext(onKey);
    // 다른 곳을 누르면 취소한다
    waiting.addEventListener('blur', () => {
      if (this.input.capture === onKey) this.show();
    });
  }
}
