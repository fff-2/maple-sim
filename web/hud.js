// 스냅샷을 읽어 DOM에 표시한다. 값이 바뀐 부분만 고친다.
import { BINDINGS, keyLabel } from './input.js';

const TICK_HZ = 60;
const RECENT_FRAMES = 5 * TICK_HZ;
const SCYTHE_WARN_FRAMES = 15 * TICK_HZ;
/** 한 줄에 14칸씩 놓인다. `auto`는 코어가 알아서 쓰는 스킬이라 누를 수 없다. */
const SLOT_ORDER = [
  'jump', 'up_jump', 'maestro', 'einheit', 'ruefe', 'divide', 'tread', 'marker', 'infinite', 'bloom', 'storm', 'gathering', 'ruin', 'restore',
  'glint', 'order', 'territory', 'feather', 'dike', 'grave', 'squall', 'burst', 'semi_burst', 'interact',
  'styx', 'erda_nova', 'aura_weapon', 'overdrive', 'blessing', 'race_of_god', 'nobility', 'body_of_steel', 'will_of_erda', 'lef_will',
  'blink', { auto: 'hecate' }, { auto: 'shard' },
];
/** 칸에 다 들어가지 않는 이름 */
const SHORT_NAMES = {
  jump: '점프 볼트', up_jump: '윗볼트', interact: '제단', maestro: '마에 스트로', einheit: '아인 하이트', ruefe: '뤼페',
  burst: '극딜', semi_burst: '준극딜',
  erda_nova: '노바', aura_weapon: '오라 웨폰', overdrive: '풀드 라이브',
  blessing: '여신 축복', race_of_god: '레이스 오브갓', nobility: '노빌 리티', body_of_steel: '바오스',
  will_of_erda: '에르다 의지', lef_will: '레프 의지', hecate: '헤카테', restore: '리스 토어', infinite: '인피 니트',
};
const SKILL_PHASES = { startup: '선딜', active: '판정', recovery: '후딜' };
const BOSS_PHASES = { idle: '대기', telegraph: '예고', active: '판정', recovery: '후딜' };
const RESULTS = {
  clear: ['클리어', '진 힐라를 쓰러뜨렸습니다.'],
  dead: ['패배', 'HP가 0이 되었습니다.'],
  deca_out: ['패배', '초록 해골이 모두 사라졌습니다.'],
  timeout: ['시간 초과', '제한시간 안에 쓰러뜨리지 못했습니다.'],
};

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
function setScale(el, axis, ratio) {
  const v = Math.min(1, Math.max(0, ratio)).toFixed(3);
  if (changed(el, 'scale', v)) el.style.transform = `scale${axis}(${v})`;
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function definitions(list, rows) {
  list.replaceChildren(...rows.flatMap(([k, v]) => [element('dt', '', k), element('dd', '', v)]));
}

export class Hud {
  /** @param data {classDef, bossDef, sources, actions}  actions는 Sim.actions_json() */
  constructor(data, input) {
    Object.assign(this, data);
    this.input = input;
    this.hpHistory = new Float64Array(RECENT_FRAMES + 1);
    $('boss-name').textContent = this.bossDef.name;
    $('resource-name').textContent = this.classDef.resource.name;
    for (const at of this.bossDef.phase_thresholds) {
      const mark = element('div', 'phase-mark');
      mark.style.left = `${at * 100}%`;
      $('phase-marks').append(mark);
    }
    this.#buildSlots();
    this.showKeys(input.keys);
  }

  /** 키 설정에 보이는 이름 */
  bindingName(binding) {
    return binding.label ?? this.classDef.skills.find((s) => s.id === binding.id).name;
  }

  /** @param fullCooldowns 스킬별 전체 쿨타임 (쿨감 설정에 따라 다르다) */
  reset(snap, fullCooldowns) {
    for (const slot of this.slots) slot.max = Math.max(1, ...slot.needs.map((i) => fullCooldowns[i]));
    this.hpHistory.fill(snap.boss.hp);
    setHidden($('result'), true);
  }

  /** DPS 계산용. 틱마다 부른다. */
  record(snap) {
    this.hpHistory[snap.frame % this.hpHistory.length] = snap.boss.hp;
  }

  showKeys(keys) {
    for (const slot of this.slots) {
      if (slot.auto) slot.key.textContent = '자동';
      else if (slot.id === 'up_jump') slot.key.textContent = `${keyLabel(keys.up)}+${keyLabel(keys.jump)}`;
      else slot.key.textContent = keyLabel(keys[slot.id]);
      slot.key.className = slot.key.textContent.length > 6 ? 'long' : '';
    }
  }

  update(snap, state) {
    this.#updateBoss(snap);
    this.#updateGimmick(snap.gimmick);
    this.#updatePlayer(snap);
    this.#updateCast(snap.player.act);
    this.#updateSlots(state, snap.player);
    this.#updateStats(snap);
  }

  updateDebug(snap, state) {
    setHidden($('debug-panel'), !state.debug);
    if (!state.debug) return;
    const { player: p, boss: b } = snap;
    const skill = (i) => this.classDef.skills[i].name;
    const act = p.act
      ? `${skill(p.act.skill)} ${SKILL_PHASES[p.act.phase]} ${p.act.left}f`
        + (p.act.step === null ? '' : ` (${skill(p.act.root)} ${p.act.step + 1}단계)`)
      : '없음';
    const pattern = b.actor.phase === 'idle' ? '' : `${this.bossDef.patterns[b.actor.pattern].name} `;
    setText($('debug-panel'), [
      `프레임\t${snap.frame}  시드 ${state.seed}`,
      `동작\t${act}`,
      `예약\t${p.buffered === null ? '없음' : skill(p.buffered)}`,
      `경직 ${p.stun}f  무적 ${p.iframe}f  돌진 ${p.dash_left}f`,
      `위치\t${p.x.toFixed(1)}, ${p.y.toFixed(1)}`,
      `속도\t${p.vx.toFixed(0)}, ${p.vy.toFixed(0)}${p.grounded ? ' 지상' : ' 공중'}`,
      `보스\t${pattern}${BOSS_PHASES[b.actor.phase]} ${b.actor.left}f`,
      `바인드\t${b.bound}f  저항 ${b.bind_resist}f`,
    ].join('\n'));
  }

  showResult(snap, playedBy, damageMult) {
    const [title, reason] = RESULTS[snap.outcome];
    $('result-title').textContent = title;
    $('result-reason').textContent = reason;
    const dealt = snap.boss_max_hp - snap.boss.hp;
    definitions($('result-stats'), [
      [snap.outcome === 'clear' ? '클리어 시간' : '버틴 시간', clock(snap.frame)],
      ['남은 보스 HP', `${((snap.boss.hp / snap.boss_max_hp) * 100).toFixed(1)}%`],
      ['평균 DPS', (dealt / (snap.frame / TICK_HZ)).toFixed(2)],
      ['데미지 배율', `${damageMult}배`],
      ['조작', playedBy],
    ]);
    const total = snap.damage_by_source.reduce((a, b) => a + b, 0);
    const top = snap.damage_by_source
      .map((damage, i) => [this.sources[i], damage])
      .filter(([, damage]) => damage > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    $('result-sources').replaceChildren(...top.map(([name, damage]) => {
      const row = element('li');
      row.append(element('span', '', name), element('b', '', `${((damage / total) * 100).toFixed(1)}%`));
      return row;
    }));
    setHidden($('result'), false);
  }

  #buildSlots() {
    const { skills } = this.classDef;
    this.slots = SLOT_ORDER.map((entry) => {
      const auto = typeof entry === 'object';
      const id = auto ? entry.auto : entry;
      const skill = skills.findIndex((s) => s.id === id);
      const def = skills[skill];
      const required = def ? def.requires.map((r) => skills.find((s) => s.id === r)) : [];
      const el = element(auto ? 'div' : 'button', 'slot');
      const slot = {
        id, el, auto, skill,
        action: this.actions.find((a) => a.key === id)?.id,
        charges: def?.charges?.max ?? 0,
        max: 1,
        needs: def ? [skill, ...required.map((s) => skills.indexOf(s))] : [],
        shade: element('div', 'shade'),
        key: element('kbd'),
        left: element('span', 'left'),
      };
      const name = element('span', 'name', SHORT_NAMES[id] ?? def.name.replace(/ VI$/, ''));
      if (def) el.title = def.name;
      el.append(slot.shade, slot.key, slot.left, name);
      if (!auto) this.#makePressable(el, id);
      $('slots').append(el);
      return slot;
    });
  }

  /** 칸을 마우스나 손가락으로 누르면 그 키를 누른 것과 같다. */
  #makePressable(el, id) {
    el.tabIndex = -1;
    const ids = id === 'up_jump' ? ['up', 'jump'] : [id];
    const release = () => ids.forEach((k) => this.input.release(k));
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      ids.forEach((k) => this.input.press(k));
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
    setText($('cast'), `${root.name} ${act.step + 1}/${root.sequence.length} · ${skills[act.skill].name}`);
  }

  #updateSlots({ mask, skillMask, cooldowns }, { act, charges_used: used }) {
    for (const slot of this.slots) {
      const left = slot.skill < 0 ? 0 : cooldowns[slot.skill];
      const usable = slot.skill < 0 ? mask[slot.action] : skillMask[slot.skill];
      const stock = slot.charges ? `x${slot.charges - used[slot.skill]}` : '';
      setText(slot.left, left > 0 ? cooldownText(left) : stock);
      setScale(slot.shade, 'Y', left / slot.max);
      const casting = act !== null && (act.skill === slot.skill || act.root === slot.skill);
      setClass(slot.el, `slot${slot.auto ? ' auto' : ''}${left > 0 ? ' cooling' : ''}${usable ? ' usable' : ''}${casting ? ' casting' : ''}`);
    }
  }

  #updateBoss({ boss, boss_max_hp: max, frame }) {
    const ratio = boss.hp / max;
    setScale($('boss-fill'), 'X', ratio);
    // 0.04%가 남았을 때 0.0%로 보이지 않게 올림한다
    setText($('boss-hp'), `${(Math.ceil(ratio * 1000) / 10).toFixed(1)}%`);
    const states = [];
    if (boss.bound > 0) states.push(`바인드 ${seconds(boss.bound)}`);
    else if (boss.bind_resist > 0) states.push(`바인드 저항 ${cooldownText(boss.bind_resist)}`);
    if (boss.mark_left > 0) states.push(`표식 ${cooldownText(boss.mark_left)}`);
    setText($('boss-state'), states.join(' · '));
    setText($('time-left'), clock(this.bossDef.time_limit_frames - frame));
  }

  #updateGimmick(g) {
    const isHilla = g.type === 'verus_hilla';
    for (const id of ['skulls', 'scythe', 'candles']) setHidden($(id), !isHilla);
    if (!isHilla) return;
    const def = this.bossDef.gimmick;

    const skulls = $('skulls');
    if (changed(skulls, 'skulls', `${g.green},${g.red}`)) {
      const icon = (i) => {
        const kind = i < g.green ? 'green' : i < g.green + g.red ? 'red' : 'lost';
        return `<svg class="${kind}"><use href="#skull${kind === 'red' ? '-red' : ''}"/></svg>`;
      };
      skulls.innerHTML = Array.from({ length: def.skulls }, (_, i) => icon(i)).join('');
      skulls.setAttribute('aria-label', `초록 해골 ${g.green}개, 빨간 해골 ${g.red}개`);
    }
    setText($('scythe-left'), clock(g.scythe_left));
    setClass($('scythe'), g.scythe_left < SCYTHE_WARN_FRAMES ? 'scythe warn' : 'scythe');
    setText($('candles'), `촛불 ${g.candles}/${g.candles_needed}`);
    setHidden($('altar'), !g.altar);
    if (g.altar) {
      setText($('altar'), `제단 ${g.altar.taps}/${def.altar.taps} · ${cooldownText(g.altar.life)}초`);
    }
  }

  #updatePlayer({ player: p, outcome }) {
    // 코어는 죽는 순간 HP를 채워 두므로 일어날 때까지는 빈 막대로 보여준다
    const dead = p.respawn > 0;
    const hp = dead ? 0 : p.hp;
    setScale($('hp-fill'), 'X', hp);
    setText($('hp-text'), dead && outcome === 'running' ? `부활 ${seconds(p.respawn)}` : `${Math.ceil(hp * 100)}%`);
    setClass($('hp-bar'), dead ? 'bar hp dead' : 'bar hp');
    const { max } = this.classDef.resource;
    setScale($('resource-fill'), 'X', p.resource / max);
    setText($('resource-text'), `${Math.floor(p.resource)} / ${max}`);

    const buffs = present(p.buffs).map((b) => {
      // 스킬이 아닌 키는 기믹(제단 정화)이 준 버프
      const def = this.classDef.skills[b.key];
      const name = def ? SHORT_NAMES[def.id]?.replace(' ', '') ?? def.name : '정화';
      return `${name} ${cooldownText(b.left)}`;
    });
    if (p.stance_left > 0) buffs.push(`바오스 ${cooldownText(p.stance_left)}`);
    if (p.float_left > 0) buffs.push(`체공 ${seconds(p.float_left)}`);
    if (p.cleanse_left > 0) buffs.push(`면역 ${seconds(p.cleanse_left)}`);
    if (p.barrier_left > 0) buffs.push(`보호막 ${Math.round(p.shield * 100)}% ${cooldownText(p.barrier_left)}`);
    if (p.iframe > 0) buffs.push(`무적 ${seconds(p.iframe)}`);
    if (changed($('buffs'), 'buffs', buffs.join('|'))) {
      $('buffs').replaceChildren(...buffs.map((b) => element('span', '', b)));
    }
  }

  #updateStats({ frame, boss, boss_max_hp: max }) {
    const n = this.hpHistory.length;
    const span = Math.min(frame, RECENT_FRAMES);
    const before = this.hpHistory[(frame - span) % n];
    const average = frame ? ((max - boss.hp) * TICK_HZ) / frame : 0;
    // 글자가 매 프레임 떨리면 읽기 어려우므로 0.25초마다 바꾼다
    const stamp = Math.floor(frame / 15);
    if (changed($('dps-recent'), 'stamp', stamp)) {
      setText($('dps-recent'), (span ? ((before - boss.hp) * TICK_HZ) / span : 0).toFixed(2));
      setText($('dps-average'), average.toFixed(2));
      setText($('projected'), average > 0 ? clock((max / average) * TICK_HZ) : '-');
    }
    setText($('elapsed'), clock(frame));
  }
}

/** 키 목록과 재설정. 시작 화면과 설정 창이 같이 쓴다. `root` 안의 .keys-* 요소를 채운다. */
export class KeyEditor {
  constructor(root, input, hud) {
    this.input = input;
    this.hud = hud;
    this.list = root.querySelector('.keys-list');
    this.message = root.querySelector('.keys-message');
    root.querySelector('.keys-reset').addEventListener('click', () => {
      input.resetKeys();
      this.show('기본 키로 되돌렸습니다.');
    });
  }

  show(message = '') {
    this.input.captureNext(null);
    this.message.textContent = message;
    this.hud.showKeys(this.input.keys);
    this.list.replaceChildren(...BINDINGS.map((b) => {
      const name = this.hud.bindingName(b);
      const button = element('button', '', keyLabel(this.input.keys[b.id]));
      button.setAttribute('aria-label', `${name}: ${button.textContent}`);
      button.addEventListener('click', (e) => this.#rebind(b.id, name, e.detail > 0));
      const row = element('div', 'key-row');
      row.append(element('span', '', name), button);
      return row;
    }));
  }

  #button(id) {
    return this.list.children[BINDINGS.findIndex((b) => b.id === id)].querySelector('button');
  }

  #rebind(id, name, byMouse) {
    this.show(`${name}: 새 키를 누르세요 (Esc 취소)`);
    const waiting = this.#button(id);
    waiting.className = 'waiting';
    waiting.textContent = '입력';
    waiting.focus();
    const onKey = (code) => {
      const swapped = Object.keys(this.input.keys).find((k) => k !== id && this.input.keys[k] === code);
      const ok = code === null || this.input.bind(id, code);
      const other = swapped && this.hud.bindingName(BINDINGS.find((b) => b.id === swapped));
      this.show(!ok ? '그 키는 쓸 수 없습니다.' : other ? `${other} 키와 서로 바꿨습니다.` : '');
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

/** 키 설정 창 */
export class KeysDialog {
  constructor(input, hud, { onOpen, onClose }) {
    this.dialog = $('keys-dialog');
    this.editor = new KeyEditor(this.dialog, input, hud);
    this.onOpen = onOpen;
    $('keys-close').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', () => {
      input.captureNext(null);
      onClose();
    });
  }

  open() {
    this.onOpen();
    this.editor.show();
    this.dialog.showModal();
  }
}
