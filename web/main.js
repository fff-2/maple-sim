// 실행 루프와 화면 전환. 게임 규칙은 모두 WASM(sim_core)에 있다.
import { Hud, KeyEditor, KeysDialog } from './hud.js';
import { Input } from './input.js';

const TICK = 1 / 60;
const MAX_TICKS_PER_DRAW = 5;
const RESTART_CONFIRM_MS = 2000;
const MULT_KEY = 'damage-mult';
const MULT_PRESETS = [1, 1.1, 1.2, 1.5, 2, 3];
const CUT_KEY = 'cooldown-cut';
/** 쿨타임 감소 [퍼센트, 초] */
const CUT_PRESETS = [['없음', 0, 0], ['영상 플레이어', 5, 2], ['메애기 기본', 6, 5]];
const DEFAULT_CUT = [6, 5];
const AUTO_ORDER_KEY = 'auto-order';
const SPEEDS = [0.25, 0.5, 1, 2];

const $ = (id) => document.getElementById(id);

function fatal(message, error) {
  console.error(error);
  window.showFatal(`${message}\n\n${error?.message ?? error}`);
}

async function load() {
  // 빌드 결과가 없을 때도 화면에 이유를 보여주려고 동적으로 불러온다.
  let wasm;
  try {
    wasm = await import('./pkg/wasm_viewer.js');
    await wasm.default();
  } catch (e) {
    fatal('시뮬레이터(WASM)를 불러오지 못했습니다. scripts/build_web.sh를 실행했는지 확인하세요.', e);
    return;
  }
  try {
    const { Renderer } = await import('./renderer.js');
    start(wasm.Sim, Renderer);
  } catch (e) {
    fatal('화면을 준비하지 못했습니다.', e);
  }
}

function start(Sim, Renderer) {
  const data = {
    classDef: JSON.parse(Sim.class_json()),
    bossDef: JSON.parse(Sim.boss_json()),
    sources: JSON.parse(Sim.sources_json()),
    actions: JSON.parse(Sim.actions_json()),
  };
  const actionIds = Object.fromEntries(data.actions.map((a) => [a.key, a.id]));

  // ?seed=7 로 같은 전투를 다시 볼 수 있다
  const seedParam = new URLSearchParams(location.search).get('seed');
  const firstSeed = seedParam === null ? Math.floor(Math.random() * 2 ** 31) : Number(seedParam) >>> 0;

  const sim = new Sim(firstSeed);
  const state = {
    mode: 'manual', // 'manual' | 'bot'
    seed: firstSeed,
    speed: 1,
    started: false,
    paused: false,
    dialogOpen: false,
    debug: false,
    usedModes: new Set(),
    snap: null,
    /** 액션별(점프, 제단) 사용 가능 여부 */
    mask: null,
    /** 스킬별 사용 가능 여부와 쿨타임 */
    skillMask: null,
    cooldowns: null,
  };
  const renderer = new Renderer($('game'), data);
  const input = new Input(actionIds, data.classDef.skills, command);
  const hud = new Hud(data, input);
  const readyKeys = new KeyEditor($('ready'), input, hud);
  const keysDialog = new KeysDialog(input, hud, {
    onOpen: () => {
      state.dialogOpen = true;
      input.clear();
      input.enabled = false;
    },
    onClose: () => {
      state.dialogOpen = false;
      readyKeys.show();
      input.enabled = true;
      // 창이 닫히면 브라우저가 포커스를 이 버튼으로 되돌린다 (아래 click 처리와 같은 이유)
      if (keysOpenedByMouse) $('open-keys').blur();
    },
  });

  let keysOpenedByMouse = false;
  let restartTimer = null;
  let accumulator = 0;
  /** 마지막으로 받아들인 배율 */
  let appliedMult = 1;
  const multFields = document.querySelectorAll('.mult-input');
  const multButtons = MULT_PRESETS.map((mult) => {
    const button = document.createElement('button');
    button.value = mult;
    button.textContent = `${mult}배`;
    button.addEventListener('click', () => setMult(mult));
    return button;
  });
  /** 고른 쿨감과, 진행 중인 전투의 쿨감 */
  let chosenCut = DEFAULT_CUT;
  let appliedCut = DEFAULT_CUT;
  const cutButtons = CUT_PRESETS.map(([name, percent, sec]) => {
    const button = document.createElement('button');
    button.value = `${percent},${sec}`;
    button.textContent = `${name} ${percent ? `-${percent}%, -${sec}초` : ''}`.trim();
    button.addEventListener('click', () => setCut(percent, sec));
    return button;
  });
  let lastTime = null;
  let dirty = true;
  /** 마지막으로 그린 뒤 생긴 이벤트 */
  let events = [];

  function readState() {
    state.snap = JSON.parse(sim.snapshot());
    state.mask = sim.mask();
    state.skillMask = sim.skill_mask();
    state.cooldowns = sim.skill_cooldowns();
    dirty = true;
  }

  const isOver = () => state.snap.outcome !== 'running';

  function tick() {
    if (state.mode === 'bot') {
      sim.tick_policy();
    } else {
      const { move, crouch, trigger, skill, hold, float } = input.sample(state.mask, state.skillMask, state.snap.player);
      sim.tick(move, crouch, trigger, skill, hold, float);
    }
    state.usedModes.add(state.mode);
    events.push(...JSON.parse(sim.events()));
    readState();
    hud.record(state.snap);
    if (isOver()) {
      syncInput();
      const names = { manual: '직접 플레이', bot: '규칙 기반 봇' };
      hud.showResult(state.snap, [...state.usedModes].map((m) => names[m]).join(' + '), sim.damage_mult());
    }
  }

  function draw() {
    const boxes = state.debug ? JSON.parse(sim.debug_boxes()) : null;
    renderer.draw(state.snap, { debug: state.debug, boxes, events });
    events = [];
    hud.update(state.snap, state);
    hud.updateDebug(state.snap, state);
    dirty = false;
  }

  function step(n = 1) {
    for (let i = 0; i < n && !isOver(); i++) tick();
    draw();
  }

  function frame(now) {
    try {
      let dt = lastTime === null ? 0 : (now - lastTime) / 1000;
      lastTime = now;
      // 60Hz 화면의 작은 시간 오차 때문에 0틱과 2틱이 번갈아 나오지 않게 한다
      if (Math.abs(dt - TICK) < 0.0015) dt = TICK;

      if (state.started && !state.paused && !state.dialogOpen && !isOver()) {
        accumulator += dt * state.speed;
        let ticks = 0;
        while (accumulator >= TICK - 1e-9 && ticks < MAX_TICKS_PER_DRAW && !isOver()) {
          tick();
          accumulator -= TICK;
          ticks++;
        }
        if (ticks === MAX_TICKS_PER_DRAW) accumulator = 0; // 밀린 시간은 버린다
      }
      if (dirty) draw();
    } catch (e) {
      fatal('실행 중 오류가 발생했습니다. 새로고침하면 다시 시작합니다.', e);
      return;
    }
    requestAnimationFrame(frame);
  }

  function begin() {
    state.started = true;
    syncInput();
    input.captureNext(null);
    $('ready').hidden = true;
    accumulator = 0;
  }

  /** 싸우는 동안에만 Ctrl·Alt 조합까지 게임 키로 받는다. 그 밖에는 브라우저 단축키로 남긴다. */
  function syncInput() {
    input.fighting = state.started && !state.paused && !isOver();
  }

  function setPaused(paused) {
    state.paused = paused;
    accumulator = 0;
    syncInput();
    $('pause').setAttribute('aria-pressed', paused);
    $('step').disabled = !paused;
    $('paused-badge').hidden = !paused;
  }

  function setMode(mode) {
    state.mode = mode;
    input.clear();
    $('mode-manual').setAttribute('aria-pressed', mode === 'manual');
    $('mode-bot').setAttribute('aria-pressed', mode === 'bot');
    $('mode-note').hidden = mode !== 'bot';
  }

  function reset(seed) {
    state.seed = seed;
    sim.reset(seed);
    state.usedModes.clear();
    events = [];
    readState();
    syncInput();
    hud.reset(state.snap, sim.full_cooldowns());
    appliedCut = chosenCut;
    showNextNotes();
  }

  /** 전투 도중에 바꾼 배율과 쿨감은 다음 전투부터 적용된다. */
  function showNextNotes() {
    const pending = appliedMult !== sim.damage_mult();
    $('mult-note').hidden = !pending;
    $('mult-note').textContent = pending ? `다음 전투부터 (지금 ${sim.damage_mult()}배)` : '';
    const cutPending = String(chosenCut) !== String(appliedCut);
    $('cut-note').hidden = !cutPending;
    $('cut-note').textContent = cutPending ? `다음 전투부터 (지금 -${appliedCut[0]}%, -${appliedCut[1]}초)` : '';
  }

  /** 새 설정을 반영한다. 아직 시작하지 않았으면 전투를 새로 만들고, 아니면 다음 전투로 미룬다. */
  function settingChanged() {
    if (state.snap && !state.started) reset(state.seed);
    else if (state.snap) showNextNotes();
  }

  function setCut(percent, sec) {
    const cut = [percent, sec].map((v) => Math.round(v * 10) / 10);
    const valid = cut[0] >= 0 && cut[0] <= 20 && cut[1] >= 0 && cut[1] <= 10;
    if (valid && sim.set_cooldown_cut(...cut)) {
      chosenCut = cut;
      try { localStorage.setItem(CUT_KEY, JSON.stringify(cut)); } catch { /* 저장이 막힌 브라우저 */ }
    }
    // 잘못된 입력은 되돌린다
    [$('cut-percent').value, $('cut-seconds').value] = chosenCut;
    for (const b of cutButtons) b.setAttribute('aria-pressed', b.value === String(chosenCut));
    settingChanged();
  }

  function setAutoOrder(on) {
    sim.set_auto_order(on);
    $('auto-order').checked = on;
    try { localStorage.setItem(AUTO_ORDER_KEY, on); } catch { /* 저장이 막힌 브라우저 */ }
  }

  /** 위쪽 칸과 시작 화면의 칸은 항상 같은 값을 보여준다. */
  function showMult() {
    for (const field of multFields) field.value = appliedMult;
    for (const b of multButtons) b.setAttribute('aria-pressed', Number(b.value) === appliedMult);
  }

  function setMult(value) {
    const mult = Math.round(Math.min(Math.max(value, 0.1), 10) * 100) / 100;
    if (!Number.isFinite(mult) || !(value > 0) || !sim.set_damage_mult(mult)) {
      showMult(); // 잘못된 입력은 되돌린다
      return;
    }
    appliedMult = mult;
    showMult();
    try { localStorage.setItem(MULT_KEY, mult); } catch { /* 저장이 막힌 브라우저 */ }
    settingChanged();
  }

  /** 진행 중인 전투는 잠깐 안에 한 번 더 눌러야 다시 시작한다. */
  function askRestart() {
    if (isOver() || restartTimer !== null) {
      restart();
      return;
    }
    $('restart-badge').hidden = false;
    restartTimer = setTimeout(cancelRestart, RESTART_CONFIRM_MS);
  }

  function cancelRestart() {
    clearTimeout(restartTimer);
    restartTimer = null;
    $('restart-badge').hidden = true;
  }

  function restart() {
    cancelRestart();
    reset((state.seed + 1) >>> 0);
    setPaused(false);
    begin();
  }

  function setDebug(on) {
    state.debug = on;
    $('debug').setAttribute('aria-pressed', on);
    dirty = true;
  }

  function command(id) {
    if (id === 'restart') {
      if (state.started) askRestart();
      else begin();
    }
    if (id === 'pause' && state.started && !isOver()) setPaused(!state.paused);
    if (id === 'step' && state.paused) step(1);
    if (id === 'debug') setDebug(!state.debug);
  }

  const speedButtons = SPEEDS.map((speed) => {
    const button = document.createElement('button');
    button.textContent = `${speed}x`;
    button.addEventListener('click', () => {
      state.speed = speed;
      speedButtons.forEach((b) => b.setAttribute('aria-pressed', b === button));
    });
    button.setAttribute('aria-pressed', speed === state.speed);
    return button;
  });
  $('speeds').append(...speedButtons);

  $('mode-manual').addEventListener('click', () => setMode('manual'));
  $('mode-bot').addEventListener('click', () => {
    setMode('bot');
    begin();
  });
  for (const id of ['pause', 'step', 'debug', 'restart']) $(id).addEventListener('click', () => command(id));
  $('open-keys').addEventListener('click', (e) => {
    keysOpenedByMouse = e.detail > 0;
    keysDialog.open();
  });
  $('start').addEventListener('click', begin);
  $('result-restart').addEventListener('click', restart);

  // 마우스로 누른 버튼에 포커스가 남으면 게임 키(Space, Enter)가 버튼을 다시 누른다
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('button');
    if (button && e.detail > 0 && !state.dialogOpen) button.blur();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.started && !state.paused && !isOver()) setPaused(true);
  });
  // Ctrl+W는 페이지가 막을 수 없으므로, 공격 키(Ctrl)를 누른 채 탭이 닫히려 하면 한 번 묻는다.
  window.addEventListener('beforeunload', (e) => {
    if (input.fighting && input.ctrlDown) e.preventDefault();
  });
  new ResizeObserver(() => { dirty = true; }).observe($('game'));

  // 숫자를 입력하는 동안에는 게임 키로 받지 않는다
  const numberFields = [
    ...[...multFields].map((f) => [f, () => setMult(f.valueAsNumber)]),
    ...[$('cut-percent'), $('cut-seconds')].map((f) => [f, () => setCut($('cut-percent').valueAsNumber, $('cut-seconds').valueAsNumber)]),
  ];
  for (const [field, apply] of numberFields) {
    field.addEventListener('focus', () => { input.clear(); input.enabled = false; });
    field.addEventListener('blur', () => { input.enabled = !state.dialogOpen; });
    field.addEventListener('change', apply);
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') field.blur();
    });
  }
  $('mult-presets').append(...multButtons);
  $('cut-presets').append(...cutButtons);
  $('auto-order').addEventListener('change', (e) => {
    setAutoOrder(e.target.checked);
    e.target.blur();
  });
  let savedCut = null;
  let savedAuto = false;
  try {
    savedCut = JSON.parse(localStorage.getItem(CUT_KEY));
    savedAuto = localStorage.getItem(AUTO_ORDER_KEY) === 'true';
  } catch { /* 저장이 막혔거나 값이 깨짐 */ }
  setCut(...(Array.isArray(savedCut) ? savedCut : DEFAULT_CUT));
  setAutoOrder(savedAuto);
  let saved = null;
  try { saved = localStorage.getItem(MULT_KEY); } catch { /* 저장이 막힌 브라우저 */ }
  setMult(saved === null ? 1 : Number(saved));

  window.__viewer = { sim, state, step, reset };
  reset(firstSeed);
  readyKeys.show();
  $('ready').hidden = false;
  requestAnimationFrame(frame);
}

load();
