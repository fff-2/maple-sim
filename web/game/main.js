// 실행 루프와 화면 전환. 게임 규칙은 모두 WASM(sim_core)에 있다.
import { steady } from './clock.js';
import { PORTRAITS, isClosed } from './classes.js';
import { Hud, KeyEditor } from './hud.js';
import { Input, keyLabel } from './input.js';
import { ENDING, Lesson, STEPS } from './tutorial.js';
import { COMMA, t, tn } from '../i18n/lang.js';
import { watchMore } from './more.js';
import { Placement } from './placement.js';
import { SkillTip } from './skill-tip.js';
import { Buttons, Pad } from './touch.js';
import { WinChance } from './win-chance.js';

const TICK = 1 / 60;
const MAX_TICKS_PER_DRAW = 5;
const RESTART_CONFIRM_MS = 2000;
const DOUBLE_CLICK_MS = 400;
const DUEL_CONFIRM_MS = 4000; // 읽을 글이 길다
const NOTICE_MS = 2500;
const PLACE_TOLD_MS = 4500;
const MULT_KEY = 'damage-mult';
const MULT_PRESETS = [1, 1.1, 1.2, 1.5, 2, 3];
/** 처음 온 사람의 데미지 배율 */
const DEFAULT_MULT = 1.5;
/** AI가 잘 싸우는 가장 낮은 데미지 배율. 이보다 낮아도 그대로 싸우고, 자주 진다고 알려 주기만 한다. */
const AI_MIN_MULT = { easy: 1.1, hard: 1.2, extreme: 1.2 };
const LEVEL_KEY = 'level';
/** 난이도가 둘일 때 쓰던 저장값 */
const OLD_EXTREME_KEY = 'extreme';
const LEVELS = [['easy', t('이지')], ['hard', t('하드')], ['extreme', t('익스트림')]];
/** 처음 온 사람의 난이도 */
const DEFAULT_LEVEL = 'easy';
const LEVEL_NAMES = Object.fromEntries(LEVELS);
const LEVEL_HELP = {
  easy: t('독 안개가 없고, 쓰러진 잔영에 닿아도 아프지 않습니다. 무적기를 10초마다 쓸 수 있습니다.'),
  hard: t('붉은 실이 정해진 순서로 내려옵니다.'),
  extreme: t('붉은 실이 무작위로 내려옵니다. 독 안개의 피해가 3배, 쓰러진 잔영의 피해가 2배, 나머지 공격의 피해가 1.5배입니다.'),
};
const CLASS_KEY = 'class';
const CUT_KEY = 'cooldown-cut';
/** 쿨타임 감소 [퍼센트, 초] */
const CUT_PRESETS = [[0, 0], [5, 2], [6, 5]];
const DEFAULT_CUT = [6, 5];
const FACING_KEY = 'facing';
const PLACE_TOLD_KEY = 'place-told';
const TUTORIAL_KEY = 'tutorial-told';
/** 휴대전화를 눕히고 작은 칸이 없을 때 바닥선 아래에 두는 높이(px). AI에게 맡기는 버튼이나 HP가 놓인다. */
const UNDER = 52;
/** 버튼이 가리지 않게 비워 두는 캐릭터의 키(px) */
const HERO_TALL = 56;
const MODE_NAMES = { manual: t('직접 플레이'), ai: t('학습된 AI'), bot: t('규칙 기반 봇') };
/** 학습된 AI의 신경망 가중치 */
const AI_FILE = './ai/basic.bin';
/** 예상 승률을 계산하는 신경망 가중치 */
const WIN_FILE = './ai/basic_win.bin';
const SPEEDS = [0.25, 0.5, 1, 2];

/** 주로 손가락으로 쓰는 기기 (휴대전화, 태블릿) */
const coarse = matchMedia('(pointer: coarse)');

/** 홈 화면의 아이콘으로 열어 주소창이 없는 상태 */
const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)');

const $ = (id) => document.getElementById(id);

/** 브라우저에 남기는 설정. 저장이 막혀 있으면 이번 접속 동안만 적용된다. */
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* 저장이 막힌 브라우저 */ }
}
function saved(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function fatal(message, error) {
  console.error(error);
  window.showFatal(`${message}\n\n${error?.message ?? error}`);
}

async function load() {
  // 빌드 결과가 없을 때도 화면에 이유를 보여주려고 동적으로 불러온다.
  let wasm;
  try {
    wasm = await import('../pkg/wasm_viewer.js');
    await wasm.default();
  } catch (e) {
    fatal(t('시뮬레이터(WASM)를 불러오지 못했습니다. scripts/build_web.sh를 실행했는지 확인하세요.'), e);
    return;
  }
  try {
    const { Renderer } = await import('../draw/renderer.js');
    start(wasm.Sim, Renderer);
  } catch (e) {
    fatal(t('화면을 준비하지 못했습니다.'), e);
  }
}

function start(Sim, Renderer) {
  const classes = JSON.parse(Sim.classes_json());
  const savedClass = saved(CLASS_KEY);
  /** 고른 직업 */
  let classId = classes.find((c) => c.id === savedClass && !isClosed(c.id))?.id ?? classes[0].id;

  // ?seed=7 로 같은 전투를 다시 볼 수 있다
  const seedParam = new URLSearchParams(location.search).get('seed');
  const firstSeed = seedParam === null ? Math.floor(Math.random() * 2 ** 31) : Number(seedParam) >>> 0;

  const sim = new Sim(firstSeed, classId);
  const state = {
    mode: 'manual', // 'manual' | 'ai' | 'bot'
    seed: firstSeed,
    speed: 1,
    started: false,
    paused: false,
    settingsOpen: false,
    /** 손가락으로 조작하는 화면인지 */
    touch: coarse.matches,
    /** 손가락 화면의 방향. 회전 버튼으로 바꾸기 전에는 휴대전화를 세워 들어도 가로다 */
    facing: saved(FACING_KEY) === 'portrait' ? 'portrait' : 'landscape',
    debug: false,
    usedModes: new Set(),
    snap: null,
    /** 액션별(점프, 제단) 사용 가능 여부 */
    mask: null,
    /** 스킬별 사용 가능 여부와 쿨타임 */
    skillMask: null,
    cooldowns: null,
  };
  const input = new Input(command);
  const tip = new SkillTip($('skill-tip'), $('slots'), () => ({
    phase: !canResume() || state.settingsOpen ? null : state.paused ? 'paused' : 'fight',
    classDef: view?.data.classDef,
    keys: input.keys,
    touch: state.touch,
    canPress: canPress(),
    full: sim.full_cooldowns(),
  }));
  const placement = new Placement($('placing'), {
    top: hudBottom,
    onPlace: makeRoom,
    onOrder: (ids) => { input.layout.touchSlots = ids; view.hud.arrangeSlots(ids); },
    store: { load: saved, save },
  });
  /** 직업마다 다시 만드는 것 */
  let view = null;
  /** 학습된 AI가 배운 조건 {class, damage_mult}. 처음 볼 때 불러온다. */
  let ai = null;
  const win = new WinChance($('win'), () => sim.win_chance?.() ?? -1);
  let winLoaded = false;

  let restartTimer = null;
  let duelTimer = null;
  let duelAskedAt = 0;
  let noticeTimer = null;
  let accumulator = 0;
  let chosenMult = DEFAULT_MULT;
  let chosenCut = DEFAULT_CUT;
  let level = 'hard';
  /** 하고 있는 튜토리얼 단계. 마지막 화면이면 'end' */
  let lesson = null;
  /** 튜토리얼을 열기 전의 직업과 시드, 단계의 바탕이 되는 보스 */
  let before = null;
  const presets = (list, onPick) => list.map(([value, text]) => {
    const button = document.createElement('button');
    button.value = value;
    button.textContent = text;
    button.addEventListener('click', () => onPick(value));
    return button;
  });
  const multButtons = presets(MULT_PRESETS.map((m) => [m, t('{0}배', m)]), setMult);
  const levelButtons = presets(LEVELS, setLevel);
  const cutButtons = presets(
    CUT_PRESETS.map(([percent, sec]) => [[percent, sec], percent ? t('-{0}%, -{1}초', percent, sec) : t('없음')]),
    (cut) => setCut(...cut),
  );
  const classButtons = classes.map(({ id, name, description }) => {
    const button = document.createElement('button');
    button.value = id;
    if (PORTRAITS[id]) {
      const image = new Image();
      image.src = PORTRAITS[id];
      image.alt = '';
      button.append(image);
    }
    const title = document.createElement('b');
    const text = document.createElement('span');
    title.textContent = tn(name);
    button.disabled = isClosed(id);
    text.textContent = button.disabled ? t('준비 중입니다.') : tn(description);
    button.append(title, text);
    button.addEventListener('click', () => setClass(id));
    return button;
  });
  let lastTime = null;
  let dirty = true;
  /** 마지막으로 그린 뒤 생긴 이벤트 */
  let events = [];

  /** 진행 중인 전투의 직업과 난이도에 맞춰 화면과 키를 바꾼다. */
  function syncView() {
    const classDef = JSON.parse(sim.class_json());
    const bossDef = JSON.parse(sim.boss_json());
    if (view) view.renderer.boss = bossDef;
    if (view?.id === classDef.id) return;
    const data = {
      classDef,
      bossDef,
      sources: JSON.parse(sim.sources_json()),
      actions: JSON.parse(sim.actions_json()),
    };
    input.setClass(classDef, Object.fromEntries(data.actions.map((a) => [a.key, a.id])));
    input.layout.touchSlots = placement.setClass(classDef.id, input.layout.touchSlots);
    view = { id: classDef.id, data, renderer: new Renderer($('game'), data), hud: new Hud(data, input, state.touch, canPress) };
    view.renderer.skullRow = $('skulls');
    makeRoom();
    keyEditor.show();
    $('cut-setting').hidden = !classDef.skills.some((s) => s.cooldown > 0 && !s.no_cooldown_cut);
  }

  /** 손가락 조작이면 버튼을 화면 밖에 따로 두고, 설정과 결과를 화면 전체에 띄운다. */
  function setTouch(on) {
    if (!on && placement.editing) placeButtons(false);
    state.touch = on;
    document.body.classList.toggle('touch', on);
    (on ? document.body : $('frame')).append($('result'), $('settings'));
    (on ? document.body : $('frame')).prepend($('game'), $('danger')); // 손가락 조작에서는 전투가 화면을 채우고 버튼이 그 위에 놓인다
    $('fullscreen').hidden = !on || !document.fullscreenEnabled || installed.matches;
    $('home-help').hidden = document.fullscreenEnabled || installed.matches || navigator.standalone || !/iPhone/.test(navigator.userAgent);
    input.clear();
    tip.close();
    view?.hud.setTouch(on, sim.full_cooldowns());
    tip.sync();
    layout();
  }

  /** 고른 방향이 기기의 방향과 다르면 페이지를 돌린다. 나중에 기기를 돌려 방향이 같아지면 저절로 풀린다. */
  function layout() {
    const device = innerWidth > innerHeight ? 'landscape' : 'portrait';
    const turned = state.touch && state.facing !== device;
    const [w, h] = turned ? [innerHeight, innerWidth] : [innerWidth, innerHeight];
    const { classList } = document.body;
    if (classList.contains('turned') !== turned) input.clear();
    classList.toggle('turned', turned);
    const side = state.touch && w / h >= 1.2;
    if (classList.contains('side') !== side) {
      classList.toggle('side', side);
      placement.drop();
      view?.hud.turnPage?.(0); // 한 쪽에 보이는 칸 수가 다르다
    }
    makeRoom();
    dirty = true;
  }

  /** 위쪽 표시의 아래 끝 */
  function hudBottom() {
    return $('frame').offsetTop + document.querySelector('.boss-hud').offsetTop + 78;
  }

  /** 전투 위에 얹힌 버튼의 자리를 재서, 캐릭터와 바닥이 버튼에 가리지 않게 그리도록 넘긴다. */
  function makeRoom() {
    if (!view) return;
    if (state.touch) placement.apply();
    const bossHud = document.querySelector('.boss-hud');
    $('lesson').style.setProperty('--under-hud', `${bossHud.offsetTop + bossHud.offsetHeight + 6}px`);
    const { body } = document;
    const box = (query) => {
      const el = document.querySelector(query);
      return el?.offsetWidth ? { left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth, top: el.offsetTop } : null;
    };
    const [pad, buttons, slots] = [box('.pad'), box('.actions-pad'), box('.slots')];
    const height = body.clientHeight;
    const hud = hudBottom();
    view.renderer.room = !state.touch ? null : body.classList.contains('side')
      ? { left: pad ? pad.right + 12 : 0, right: buttons ? body.clientWidth - buttons.left + 12 : 0, top: 0, bottom: slots ? height - slots.top + 4 : UNDER, hud }
      : { left: 0, right: 0, top: $('frame').offsetTop, bottom: height - box('.vitals').top + 8, hud };
    // 버튼을 옮겼으면 실제로 바닥에 걸치는 버튼만 피한다
    const { room } = view.renderer;
    if (room) room.wide = room.left > 0; // 버튼을 옮겨도 전투의 크기는 바뀌지 않는다
    if (room && placement.moved) [room.left, room.right] = placement.sides(height - room.bottom, HERO_TALL);
    dirty = true;
  }

  function turnScreen() {
    const wide = (innerWidth > innerHeight) !== document.body.classList.contains('turned');
    state.facing = wide ? 'portrait' : 'landscape';
    save(FACING_KEY, state.facing);
    layout();
    if (document.fullscreenElement) lockOrientation();
  }

  /** 전체 화면에서는 기기의 방향을 직접 정할 수 있다. 안 되는 기기에서는 `layout`이 페이지를 돌린다. */
  const lockOrientation = () => screen.orientation?.lock?.(state.facing).catch(() => {});

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        await lockOrientation();
      }
    } catch { /* 화면을 돌리거나 채울 수 없는 기기 */ }
  }

  function readState() {
    state.snap = JSON.parse(sim.snapshot());
    state.mask = sim.mask();
    state.skillMask = sim.skill_mask();
    state.cooldowns = sim.skill_cooldowns();
    dirty = true;
  }

  const isOver = () => state.snap.outcome !== 'running';

  function tick() {
    if (lesson === 'end') return;
    const { player } = state.snap;
    if (state.mode === 'bot') {
      sim.tick_policy();
    } else if (state.mode === 'ai') {
      sim.tick_ai();
    } else {
      const { move, crouch, trigger, skill, hold, float } = input.sample(state.mask, state.skillMask, player);
      sim.tick(move, crouch, trigger, skill, hold, float);
    }
    if (state.mode !== 'manual') view.hud.history.tick(sim.decided_action(), player);
    state.usedModes.add(state.mode);
    const happened = JSON.parse(sim.events());
    events.push(...happened);
    readState();
    view.hud.record(state.snap);
    win.tick(state.snap);
    if (lesson) {
      const turn = lesson.tick(state.snap, happened);
      if (turn === 'next') nextLesson();
      if (turn === 'again') openLesson(lesson.index, lesson.say);
      return;
    }
    if (isOver()) {
      syncInput();
      const playedBy = [...state.usedModes].map((m) => MODE_NAMES[m]).join(' + ');
      view.hud.showResult(state.snap, `${level === 'hard' ? '' : LEVEL_NAMES[level] + COMMA}${tn(view.data.classDef.name)}${COMMA}${playedBy}`, sim.damage_mult());
    }
  }

  function draw() {
    const boxes = state.debug ? JSON.parse(sim.debug_boxes()) : null;
    view.renderer.draw(state.snap, { debug: state.debug, boxes, events });
    events = [];
    view.hud.update(state.snap, state, view.renderer.takenSouls);
    view.hud.updateDebug(state.snap, state);
    if (lesson) showLesson();
    dirty = false;
  }

  function step(n = 1) {
    for (let i = 0; i < n && !isOver(); i++) tick();
    draw();
  }

  function frame(now) {
    try {
      const dt = lastTime === null ? 0 : steady((now - lastTime) / 1000);
      lastTime = now;

      if (state.started && !state.paused && !state.settingsOpen && !isOver() && lesson !== 'end') {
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
      fatal(t('실행 중 오류가 발생했습니다. 새로고침하면 다시 시작합니다.'), e);
      return;
    }
    requestAnimationFrame(frame);
  }

  function begin() {
    state.started = true;
    offerTutorial(false);
    closeSettings();
    tellPlacing();
    // 싸우다가 바로 맡길 수 있게 미리 불러온다. 실패하면 맡길 때 다시 시도한다
    loadAi().then(syncHandover, () => {});
    loadWin().catch(() => {}); // 없어도 전투에는 지장이 없다. 칸이 보이지 않을 뿐이다
  }

  /** 버튼을 옮길 수 있다고 처음 한 번만 알린다. */
  function tellPlacing() {
    if (!state.touch || state.mode !== 'manual' || saved(PLACE_TOLD_KEY)) return;
    save(PLACE_TOLD_KEY, 'true');
    notice(t('버튼의 위치와 크기는 설정에서 바꿀 수 있습니다'), PLACE_TOLD_MS);
  }

  /** 시작보다 튜토리얼을 눈에 띄게 한다. */
  function offerTutorial(on) {
    $('tutorial').classList.toggle('primary', on);
    $('start').classList.toggle('primary', !on);
  }

  /** 튜토리얼의 `index`번째 단계를 처음부터 연다. `say`는 다시 하는 까닭이다. */
  function openLesson(index, say) {
    if (lesson?.index === index) lesson.restart(say);
    else lesson = new Lesson(index);
    sim.set_boss(JSON.stringify(lesson.step.scene(before.boss)));
    reset(before.seed);
    setPaused(false);
    document.body.dataset.lesson = lesson.step.id;
    showLesson();
  }

  /** 이지의 기본 캐릭터로 튜토리얼을 시작한다. 고른 설정은 저장된 채로 두고 끝나면 되돌린다. */
  function startTutorial() {
    save(TUTORIAL_KEY, 'true');
    offerTutorial(false);
    $('notice').hidden = true;
    before = { classId, seed: state.seed };
    setMode('manual');
    if (classId !== 'basic') sim.set_class(classId = 'basic');
    sim.set_level('easy');
    sim.reset(state.seed);
    before.boss = JSON.parse(sim.boss_json());
    document.body.classList.add('lesson');
    state.started = true;
    openLesson(0);
    closeSettings();
  }

  function nextLesson() {
    if (lesson.index + 1 < STEPS.length) {
      openLesson(lesson.index + 1);
      return;
    }
    lesson = 'end';
    document.body.dataset.lesson = 'end';
    syncInput();
    showLesson();
  }

  /** 튜토리얼을 닫고 고른 설정의 새 전투를 준비한다. */
  function closeTutorial() {
    lesson = null;
    document.body.classList.remove('lesson');
    delete document.body.dataset.lesson;
    $('lesson').hidden = true;
    hint([]);
    sim.set_boss('');
    if (classId !== before.classId) sim.set_class(classId = before.classId);
    sim.set_level(level);
    state.seed = before.seed;
    settingChanged();
  }

  /** 지금 누를 칸에 테두리를 두른다. */
  function hint(ids) {
    for (const el of document.querySelectorAll('.slot, .pad')) {
      el.toggleAttribute('data-hint', el.id === 'pad' ? ids.includes('left') || ids.includes('up') : ids.includes(el.dataset.id));
    }
  }

  /** 단계의 글과 누를 키. 키를 바꾸거나 손가락 조작으로 바뀌어도 맞게 적는다. */
  function showLesson() {
    const end = lesson === 'end';
    const box = $('lesson');
    const keys = end ? [] : lesson.keys;
    const now = JSON.stringify([end || [lesson.index, lesson.say, lesson.end], keys.map((id) => input.keys[id]), state.touch]);
    if (!box.hidden && box.dataset.now === now) return;
    box.dataset.now = now;
    box.hidden = false;
    box.classList.toggle('good', lesson.end === 'pass');
    const [count, text] = box.querySelector('.lesson-head').children;
    count.textContent = end ? '' : `${lesson.index + 1}/${STEPS.length}`;
    text.textContent = end ? t('튜토리얼이 끝났습니다.') : lesson.say;
    box.querySelector('.help').replaceChildren(...(state.touch ? [] : keys).map((id) => {
      const item = document.createElement('span');
      const key = document.createElement('kbd');
      key.textContent = keyLabel(input.keys[id]);
      item.append(key, id === 'up' ? t('위') : input.layout.bindings.find((b) => b.id === id).label);
      return item;
    }));
    const list = box.querySelector('ul');
    list.hidden = !end;
    if (end) list.replaceChildren(...ENDING.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    $('lesson-next').textContent = end ? t('시작') : t('다음');
    $('lesson-next').classList.toggle('primary', end);
    $('lesson-quit').textContent = end ? t('처음 화면') : t('그만하기');
    hint(keys);
  }

  function openSettings() {
    if (state.settingsOpen) return;
    if (lesson) closeTutorial();
    state.settingsOpen = true;
    input.clear();
    showSettings();
    document.querySelector('.games').after($('modes')); // 조작 모드는 고른 게임의 아래 줄에 온다
    $('settings').hidden = false;
  }

  function closeSettings() {
    state.settingsOpen = false;
    askDuel(false);
    keyEditor.show();
    input.clear();
    document.querySelector('.toolbar').prepend($('modes'));
    $('settings').hidden = true;
    accumulator = 0;
    syncInput();
  }

  const canResume = () => state.started && !isOver() && lesson !== 'end';

  /** 멈춰 있을 때 누른 칸은 계속해도 나가지 않는다. 개발자 정보를 켰으면 한 프레임씩 진행하며 쓸 수 있다. */
  const canPress = () => !state.paused || state.debug;

  function showSettings() {
    syncInput();
    if (!canResume()) askDuel(false);
    $('resume').hidden = !canResume();
    $('lang-help').hidden = !canResume();
    $('start').textContent = canResume() ? t('새로 시작') : t('시작');
  }

  /** 싸우는 동안에만 Ctrl·Alt 조합까지 게임 키로 받는다. 그 밖에는 브라우저 단축키로 남긴다. */
  function syncInput() {
    input.fighting = canResume() && !state.paused && !state.settingsOpen;
    syncHandover();
    tip.sync();
  }

  const aiKnowsClass = () => ai !== null && classId === ai.class;

  /** 싸우는 중이면 지금 상황 그대로 AI와 조작을 주고받는 버튼을 보여준다. */
  function syncHandover() {
    $('handover').hidden = lesson !== null || !(placement.editing || (canResume() && !state.settingsOpen)) || !aiKnowsClass();
    if ($('handover').hidden) return;
    $('handover').lastElementChild.textContent = state.mode === 'ai' ? t('내가 이어서 하기') : t('AI에게 이어서 맡기기');
    $('handover').firstElementChild.textContent = keyLabel(input.keys.handover);
  }

  function handOver() {
    if ($('handover').hidden || placement.editing) return;
    if (state.mode === 'ai') {
      setMode('manual');
      notice(t('이제 직접 조작합니다'));
    } else {
      takeOver();
    }
    setPaused(false);
  }

  /** 지금 전투를 그대로 AI에게 넘긴다. */
  function takeOver() {
    setMode('ai');
    notice(hardForAi() ? t('AI가 이 상황에서 이어서 싸웁니다. {0}', hardForAi()) : t('AI가 이 상황에서 이어서 싸웁니다'));
  }

  /** AI가 자주 지는 배율이면 그 안내, 아니면 빈 글 */
  const hardForAi = () => (chosenMult < AI_MIN_MULT[level] ? t('데미지 {0}배에서는 AI가 자주 집니다', chosenMult) : '');

  function notice(text, ms = NOTICE_MS) {
    clearTimeout(noticeTimer);
    $('notice').textContent = text;
    $('notice').hidden = false;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, ms);
  }

  function setPaused(paused) {
    state.paused = paused;
    accumulator = 0;
    syncInput();
    $('pause').setAttribute('aria-pressed', paused);
    $('pause').textContent = paused ? t('계속') : t('일시정지');
    $('step').disabled = !paused;
    $('paused-badge').hidden = !paused;
  }

  function setMode(mode) {
    state.mode = mode;
    input.clear();
    syncWatching();
    syncTools();
    makeRoom();
    view?.hud.history.clear();
    for (const id of Object.keys(MODE_NAMES)) $(`mode-${id}`).setAttribute('aria-pressed', id === mode);
    syncHandover();
  }

  /** 관전할 때는 버튼을 치운다. 배치를 바꾸는 동안에는 다시 보여준다. */
  function syncWatching() {
    document.body.classList.toggle('watching', state.mode !== 'manual' && !placement.editing);
  }

  /** 설정을 연 채로 버튼 배치를 바꾸는 화면을 여닫는다. */
  function placeButtons(on) {
    input.clear();
    input.enabled = !on;
    placement.edit(on);
    $('settings').hidden = on;
    syncWatching();
    syncTools();
    syncHandover();
    makeRoom();
    if (on) loadAi().then(() => { syncHandover(); makeRoom(); }, () => {}); // 맡기기 버튼의 자리도 보여준다
  }

  async function loadAi() {
    if (ai) return;
    const response = await fetch(AI_FILE);
    if (!response.ok) throw new Error(`${AI_FILE}: ${response.status}`);
    ai = JSON.parse(sim.load_ai(new Uint8Array(await response.arrayBuffer())));
  }

  async function loadWin() {
    if (winLoaded || !sim.load_win) return;
    const response = await fetch(WIN_FILE);
    if (!response.ok) throw new Error(`${WIN_FILE}: ${response.status}`);
    sim.load_win(new Uint8Array(await response.arrayBuffer()));
    winLoaded = true;
    win.sync(!isOver());
  }

  /** 학습된 AI에게 맡긴다. 싸우던 전투는 이어받고, `fresh`이거나 배우지 않은 직업이면 배운 직업의 새 전투로 시작한다. 난이도와 배율은 고른 대로 둔다. */
  async function watchAi(fresh) {
    $('notice').hidden = true; // 앞 전투의 안내가 남지 않게
    const buttons = [$('mode-ai'), $('watch-ai')];
    buttons.forEach((b) => { b.disabled = true; });
    try {
      await loadAi();
    } catch (e) {
      console.error(e);
      $('watch-ai').textContent = t('AI를 불러오지 못했습니다. 다시 시도');
      if (!state.settingsOpen) openSettings();
      return;
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
    $('watch-ai').textContent = t('AI 플레이 보기');
    if (!fresh && canResume() && aiKnowsClass()) {
      takeOver();
      return;
    }
    if (!fresh && canResume()) notice(t('AI가 배우지 않은 직업이라 새 전투를 시작합니다'));
    const ready = classId === ai.class && String(chosenCut) === String(DEFAULT_CUT);
    if (!ready) {
      // 내가 고른 설정은 저장된 채로 두고 이번 전투에만 쓴다
      sim.set_class(classId = ai.class);
      sim.set_cooldown_cut(...(chosenCut = DEFAULT_CUT));
      settingChanged();
    }
    setMode('ai');
    if (fresh || !ready || isOver()) {
      if (ready) reset((state.seed + 1) >>> 0);
      setPaused(false);
      begin();
      if (hardForAi()) notice(hardForAi());
    }
  }

  function reset(seed) {
    state.seed = seed;
    tip.close();
    sim.reset(seed);
    syncView();
    state.usedModes.clear();
    events = [];
    readState();
    syncInput();
    view.hud.reset(state.snap, sim.full_cooldowns());
    win.sync(!isOver());
    $('level').textContent = LEVEL_NAMES[level];
    $('level').className = level;
    $('battle-mult').textContent = t('{0}배', Number(sim.damage_mult().toFixed(2)));
  }

  /** 설정을 바꾸면 전투를 처음부터 다시 준비한다. */
  function settingChanged() {
    for (const b of classButtons) b.setAttribute('aria-pressed', b.value === classId);
    for (const b of multButtons) b.setAttribute('aria-pressed', Number(b.value) === chosenMult);
    for (const b of levelButtons) b.setAttribute('aria-pressed', b.value === level);
    $('level-help').textContent = LEVEL_HELP[level];
    for (const b of cutButtons) b.setAttribute('aria-pressed', b.value === String(chosenCut));
    // 잘못된 입력은 되돌린다
    $('mult').value = chosenMult;
    [$('cut-percent').value, $('cut-seconds').value] = chosenCut;
    $('open-jobs').href = `jobs.html#${classId}`;
    state.started = false;
    setPaused(false);
    reset(state.seed);
    showSettings();
  }

  function setClass(id) {
    if (id === classId || isClosed(id) || !sim.set_class(id)) return;
    classId = id;
    save(CLASS_KEY, id);
    if (state.mode === 'ai' && id !== ai.class) setMode('manual');
    settingChanged();
  }

  function setCut(percent, sec) {
    const cut = [percent, sec].map((v) => Math.round(v * 10) / 10);
    const valid = cut[0] >= 0 && cut[0] <= 20 && cut[1] >= 0 && cut[1] <= 10;
    if (valid && sim.set_cooldown_cut(...cut)) {
      chosenCut = cut;
      save(CUT_KEY, JSON.stringify(cut));
    }
    settingChanged();
  }

  function setMult(value) {
    const mult = Math.round(Math.min(Math.max(value, 0.1), 10) * 100) / 100;
    if (value > 0 && sim.set_damage_mult(mult)) {
      chosenMult = mult;
      save(MULT_KEY, mult);
    }
    settingChanged();
  }

  function setLevel(id) {
    if (id === level || !sim.set_level(id)) return;
    level = id;
    save(LEVEL_KEY, id);
    settingChanged();
  }

  /** 진행 중인 전투는 잠깐 안에 한 번 더 눌러야 다시 시작한다. */
  function askRestart() {
    if (lesson) {
      if (lesson !== 'end') openLesson(lesson.index);
      return;
    }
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

  /** 대전 페이지로 간다. 싸우던 중이면 한 번 더 눌러야 한다. */
  function openDuel(e) {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // 새 탭은 전투를 끝내지 않는다
    e.preventDefault();
    if (canResume()) {
      if (duelTimer === null) {
        askDuel(true);
        duelAskedAt = e.timeStamp;
        return;
      }
      if (e.timeStamp - duelAskedAt < DOUBLE_CLICK_MS) return; // 실수로 두 번 누른 것
    }
    wipe.to($('open-duel').href);
  }

  function askDuel(on) {
    clearTimeout(duelTimer);
    duelTimer = on ? setTimeout(askDuel, DUEL_CONFIRM_MS, false) : null;
    $('open-duel').classList.toggle('asking', on);
    $('duel-note').textContent = on ? t('한 번 더 누르면 전투가 끝납니다') : t('봇이나 친구와 싸우기');
  }

  function restart() {
    cancelRestart();
    reset((state.seed + 1) >>> 0);
    setPaused(false);
    begin();
  }

  function setDebug(on) {
    state.debug = on;
    $('debug').checked = on;
    syncTools();
    dirty = true;
  }

  /** 배속은 관전할 때와 개발자 정보를 켰을 때만 쓴다. 버튼이 사라지면 원래 속도로 돌린다. */
  function syncTools() {
    const fast = state.debug || state.mode !== 'manual';
    $('speeds').hidden = !fast || (placement.editing && !state.debug); // 배치를 바꿀 때는 직접 플레이할 때와 같은 화면을 보여준다
    $('step').hidden = !state.debug;
    if (!fast) setSpeed(1);
  }

  function setSpeed(speed) {
    state.speed = speed;
    speedButtons.forEach((b, i) => b.setAttribute('aria-pressed', SPEEDS[i] === speed));
  }

  /** 설정 화면의 시작 버튼 */
  function startFight() {
    if (state.started) restart();
    else begin();
  }

  function command(id) {
    if (id === 'restart') {
      if (!state.settingsOpen) askRestart();
      else if (canResume()) closeSettings();
      else startFight();
    }
    if (id === 'pause' && canResume() && !state.settingsOpen) setPaused(!state.paused);
    if (id === 'step' && state.paused) step(1);
    if (id === 'debug') setDebug(!state.debug);
    if (id === 'handover') handOver();
  }

  const speedButtons = SPEEDS.map((speed) => {
    const button = document.createElement('button');
    button.textContent = `${speed}x`;
    button.addEventListener('click', () => setSpeed(speed));
    return button;
  });
  $('speeds').append(...speedButtons);
  setSpeed(state.speed);

  const keyEditor = new KeyEditor($('keys'), input, () => { view.hud.showKeys(); syncHandover(); showCommandKeys(); });

  /** 오른쪽 위 버튼의 단축키. 설정은 바꿀 수 없는 Esc로 여닫는다. */
  function showCommandKeys() {
    for (const id of ['pause', 'restart']) $(id).dataset.key = keyLabel(input.keys[id]);
    $('open-settings').dataset.key = 'Esc';
  }

  $('handover').addEventListener('click', handOver);
  $('mode-manual').addEventListener('click', () => setMode('manual'));
  $('mode-bot').addEventListener('click', () => setMode('bot'));
  $('mode-ai').addEventListener('click', () => watchAi(!state.started));
  $('watch-ai').addEventListener('click', () => watchAi(true));
  for (const id of ['pause', 'step', 'restart']) $(id).addEventListener('click', () => command(id));
  $('open-settings').addEventListener('click', openSettings);
  $('open-duel').addEventListener('click', openDuel);
  $('open-duel').addEventListener('keydown', (e) => {
    if (e.repeat && e.key === 'Enter') e.preventDefault(); // 누르고 있는 것은 두 번 누른 것이 아니다
  });
  window.addEventListener('pageshow', () => askDuel(false)); // 뒤로 가기로 돌아왔을 때
  $('place').addEventListener('click', () => placeButtons(true));
  $('place-done').addEventListener('click', () => placeButtons(false));
  $('resume').addEventListener('click', closeSettings);
  $('start').addEventListener('click', startFight);
  $('result-restart').addEventListener('click', restart);
  $('tutorial').addEventListener('click', startTutorial);
  $('lesson-quit').addEventListener('click', openSettings);
  $('lesson-next').addEventListener('click', () => {
    if (lesson !== 'end') {
      nextLesson();
      return;
    }
    closeTutorial();
    startFight();
  });

  $('fullscreen').addEventListener('click', toggleFullscreen);
  for (const button of document.querySelectorAll('.turn')) button.addEventListener('click', turnScreen);
  window.addEventListener('resize', layout);
  document.addEventListener('fullscreenchange', () => {
    $('fullscreen').textContent = document.fullscreenElement ? t('창으로') : t('전체 화면');
    layout(); // 전체 화면에서는 버튼의 자리가 조금 다르다
  });

  // 터치와 키보드가 모두 있는 기기에서는 마지막에 쓴 쪽에 맞춘다
  document.addEventListener('click', (e) => {
    if (e.pointerType === 'touch' && !state.touch) setTouch(true);
  });
  window.addEventListener('keydown', (e) => {
    if (state.touch && e.code && input.enabled) setTouch(false);
  });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.repeat || e.defaultPrevented || !input.enabled) return;
    if (!state.settingsOpen) openSettings();
    else if (canResume()) closeSettings();
  });
  coarse.addEventListener('change', () => setTouch(coarse.matches));

  // 마우스로 누른 버튼에 포커스가 남으면 게임 키(Space, Enter)가 버튼을 다시 누른다
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('button');
    if (button && e.detail > 0 && !button.classList.contains('waiting')) button.blur();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && canResume() && !state.settingsOpen) setPaused(true);
  });
  // Ctrl+W는 페이지가 막을 수 없으므로, Ctrl을 게임 키로 누른 채 탭이 닫히려 하면 한 번 묻는다.
  window.addEventListener('beforeunload', (e) => {
    if (input.fighting && input.ctrlDown) e.preventDefault();
  });
  new ResizeObserver(() => { dirty = true; }).observe($('game'));
  const parts = new ResizeObserver(makeRoom); // 버튼 줄이 늘거나 글꼴이 바뀌어도 자리를 다시 잰다
  for (const el of document.querySelectorAll('.commands, .vitals, .slots, .pad, .actions-pad')) parts.observe(el);

  // 숫자를 입력하는 동안에는 게임 키로 받지 않는다
  const applyCut = () => setCut($('cut-percent').valueAsNumber, $('cut-seconds').valueAsNumber);
  for (const [id, apply] of [['mult', () => setMult($('mult').valueAsNumber)], ['cut-percent', applyCut], ['cut-seconds', applyCut]]) {
    const field = $(id);
    field.addEventListener('focus', () => { input.clear(); input.enabled = false; });
    field.addEventListener('blur', () => { input.enabled = true; });
    field.addEventListener('change', apply);
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') field.blur();
    });
  }
  $('debug').addEventListener('change', (e) => {
    setDebug(e.target.checked);
    e.target.blur();
  });
  $('jobs').append(...classButtons);
  $('levels').append(...levelButtons);
  $('mult-presets').append(...multButtons);
  $('cut-presets').append(...cutButtons);

  for (const el of document.querySelectorAll('.sheet, #result .card')) watchMore(el);
  new Pad($('pad'), input);
  new Buttons($('actions-pad'), input, canPress);
  setTouch(state.touch);

  // 처음 온 사람에게는 튜토리얼을 눈에 띄게 한다. 배율은 한 번이라도 열었으면 저장되어 있다
  const first = saved(MULT_KEY) === null && saved(TUTORIAL_KEY) === null;
  offerTutorial(first);
  let savedCut = null;
  try { savedCut = JSON.parse(saved(CUT_KEY)); } catch { /* 값이 깨짐 */ }
  setLevel(saved(LEVEL_KEY) ?? (saved(OLD_EXTREME_KEY) === 'true' ? 'extreme' : DEFAULT_LEVEL));
  setCut(...(Array.isArray(savedCut) ? savedCut : DEFAULT_CUT));
  setMult(Number(saved(MULT_KEY) ?? DEFAULT_MULT));

  window.__viewer = { sim, state, input, step, reset, get renderer() { return view.renderer; } };
  openSettings();
  requestAnimationFrame(frame);
  requestAnimationFrame(wipe.open);
}

load();
