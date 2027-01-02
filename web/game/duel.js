// 1대1 대전의 화면과 진행. 규칙과 롤백은 WASM(duel.rs, duel_net.rs)에 있고, 여기서는 버튼을 넘기고 그리기만 한다.
import init, { DuelSim } from '../pkg/wasm_viewer.js';
import { t } from '../i18n/lang.js';
import { PART, Poster } from '../draw/duel-poster.js';
import { DuelView } from '../draw/duel-view.js';
import { iconOf } from './classes.js';
import { steady } from './clock.js';
import { Hud, VERSUS_FRAMES } from './duel-hud.js';
import { BUTTON, Hands, listen, mainKeys, PAIR } from './duel-input.js';
import { Picker } from './duel-menu.js';
import { Moves, NAMES } from './duel-moves.js';
import { Online } from './duel-online.js';
import { Pause } from './duel-pause.js';
import { Spar } from './duel-spar.js';
import { Watch } from './duel-watch.js';
import { Course } from './duel-lesson-view.js';
import { LESSONS, MORE } from './duel-tutorial.js';
import { keyLabel } from './input.js';
import { Buttons, Pad } from './touch.js';

const TICK = 1 / 60;
/** 한 번에 따라잡는 틱. 더 밀리면 버린다 */
const MAX_TICKS = 5;
/** 상대의 소식이 이만큼 없으면 기다린다고 알리고, 이만큼 더 없으면 끝낸다 (ms) */
const QUIET_MS = 500;
const LOST_MS = 10_000;
/** 결과가 나온 직후에는 연타하던 키와 손가락을 받지 않는다 (ms) */
const HOLD_MS = 300;
/** 보통 봇이 상대를 보고 움직이기까지의 프레임 (약 0.3초) */
const BOT_LATE = 20;
/** 난이도마다 AI가 상대를 늦게 보는 프레임 [최소, 판단마다 더해지는 폭] (0.27~0.33초, 0.18~0.25초). 관전은 expert다 */
const AI_LATE = { hard: [16, 4], expert: [11, 4] };
/** VS의 두 면이 부딪쳐 멈춘 뒤. 이때 뒤의 전투를 미리 그려 둔다 */
const STAGE_AT = 18;
/** set_pilot의 종류 */
const BOT = 1;
const AI = 2;

const $ = (id) => document.getElementById(id);
const SKILLS = ['attack', 'heavy', 'guard', 'dash'];

/** 브라우저에 남기는 값. 저장이 막혀 있으면 이번에만 쓴다 */
const kept = {
  get(key) { try { return localStorage.getItem(`duel.${key}`); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(`duel.${key}`, value); } catch { /* 저장이 막힌 브라우저 */ } },
};

/** 학습한 AI. 메뉴는 기다리지 않고 먼저 연다. 받지 못하면 null로 남고, AI가 나오는 줄을 감춘다 */
let brain = null;
const coming = fetch('./ai/duel.bin').then(async (r) => { if (r.ok) brain = new Uint8Array(await r.arrayBuffer()); }).catch(() => {});
/** 예상 승률 파일. 받지 못하면 승률을 보이지 않는다 */
let odds = null;
fetch('./ai/duel_win.bin').then(async (r) => { if (r.ok) odds = new Uint8Array(await r.arrayBuffer()); }).catch(() => {});

try {
  await init();
} catch {
  $('fatal').textContent = t('시뮬레이터(WASM)를 불러오지 못했습니다. scripts/build_web.sh를 실행했는지 확인하세요.');
  $('fatal').hidden = false;
  throw new Error('WASM');
}

const rules = JSON.parse(new DuelSim(0).rules_json());
const skillIndex = Object.fromEntries(rules.class.skills.map((s, i) => [s.id, i]));
const view = new DuelView($('game'), rules);
const poster = new Poster($('poster'), $('game'));
const hud = new Hud(rules);
const mine = new Hands(mainKeys());
const pair = PAIR.map((keys) => new Hands(keys));
const watch = new Watch(rules, kept);

/** 지금 하는 경기. mode: 'online' | 'bot' | 'pair' | 'lesson' | 'watch', me: 내 자리, spar: 쉬움일 때의 상대, part: VS의 두 면이 갈라지기 시작하는 프레임 */
let game = null;
let snap = null;
/** snap을 읽은 글과, 마지막으로 그린 전투의 모습 */
let read = '';
let drawn = '';

/** 튜토리얼의 sim은 장면마다 새로 만들어지므로 course가 비운다 */
function free() {
  if (game?.mode === 'lesson') course.close();
  else game?.sim.free();
}

function play(mode, me = 0, link = null) {
  if (!brain && (mode === 'watch' || (mode === 'bot' && level in AI_LATE))) return wait(mode);
  free();
  const seed = Math.floor(Math.random() * 2 ** 31);
  const spar = mode === 'bot' && level === 'easy' ? new Spar(rules, 1 - me, seed) : null;
  game = { mode, me, link, sim: new DuelSim(me), heard: performance.now(), over: null, spar, part: VERSUS_FRAMES - PART, seed };
  if (link) {
    for (const data of link.early ?? []) game.sim.receive(data);
    link.onpacket = (data) => {
      if (game?.link === link && game.sim.receive(data)) game.heard = performance.now();
    };
  }
  // 자리마다 누가 맡는지. 사람이면 비운다
  const pilots = { bot: [0, level in AI_LATE ? AI : BOT], watch: [AI, foe === 'ai' ? AI : BOT] }[mode];
  if (pilots?.includes(AI)) game.sim.load_ai(brain);
  for (const [seat, kind] of pilots?.entries() ?? []) game.sim.set_pilot(seat, kind, ...(kind === AI ? AI_LATE[mode === 'bot' ? level : 'expert'] : [BOT_LATE, 0]), seed + seat);
  loadOdds();
  const names = {
    online: [t('나'), t('상대')], bot: [t('나'), level in AI_LATE ? 'AI' : t('봇')], pair: ['1P', '2P'], watch: foe === 'ai' ? ['1P', '2P'] : ['AI', t('봇')],
  }[mode];
  if (me === 1) names.reverse();
  watch.reset();
  enter(names, mode === 'watch' ? ['ai', 'bot'] : ['basic', mode === 'bot' ? 'bot' : 'rival']);
}

function loadOdds() {
  try {
    if (odds) game.sim.load_win(odds);
  } catch { odds = null; } // 규칙이 바뀐 옛 파일
}

/** AI를 다 받으면 시작한다. 그사이에 다른 것을 골랐으면 그만둔다 */
async function wait(mode) {
  const { scene } = poster;
  await coming;
  if (brain && !game && poster.scene === scene) play(mode);
}

/** 튜토리얼의 단계 하나를 연다. 첫 라운드지만 VS가 없으므로 라운드는 바로 알린다 */
function learn() {
  game = { mode: 'lesson', me: 0, over: null, part: 0, get sim() { return course.lesson.sim; } };
  enter([t('나'), t('연습 상대')], ['basic', 'dummy']);
}

/** 전투 화면을 연다. */
function enter(names, looks) {
  const { me, mode } = game;
  Object.assign(view, { names, empty: false, front: mode === 'pair' ? 1 : me });
  view.dress(looks);
  view.reset();
  poster.dress(looks);
  hud.reset(names, looks);
  pause.close();
  document.body.dataset.me = me; // 스킬 칸은 내 편의 색으로 켜진다
  for (const i of [0, 1]) {
    document.querySelector(`#versus .p${i} span`).textContent = names[i];
    document.querySelector(`#score .p${i}`).textContent = names[i];
  }
  $('versus').classList.toggle('plain', names[0] === '1P'); // 이름이 이미 1P, 2P다
  [mine, ...pair].forEach((h) => h.clear());
  $('menu').hidden = true;
  $('hud').hidden = $('pause').hidden = false;
  $('slots').hidden = mode === 'pair' || mode === 'watch';
  $('watch').hidden = mode !== 'watch';
  document.body.classList.toggle('watching', mode === 'watch');
  $('pair-keys').hidden = mode !== 'pair';
  document.body.classList.add('playing');
  document.activeElement?.blur();
  accumulator = 0;
  snap = JSON.parse((read = game.sim.snapshot()));
}

function leave() {
  pause.close();
  game?.link?.close();
  free();
  game = null;
  online.close();
  for (const id of ['hud', 'pause', 'slots', 'pair-keys', 'net', 'end', 'versus']) $(id).hidden = true;
  hud.say('');
  $('menu').hidden = false;
  show('home');
  document.body.classList.remove('playing', 'watching', 'done', 'versus', 'parting', 'ended', 'duo');
  view.reset();
  view.empty = true;
  backdrop = '';
}

// ── 진행 ──

let accumulator = 0;
let before = performance.now();

/** 한 틱. 상대를 기다리느라 진행하지 못하면 false */
function tick() {
  const { mode, sim, link } = game;
  if (mode === 'lesson') course.tick(mine.buttons);
  else if (mode === 'pair') sim.tick_local(pair[0].buttons, pair[1].buttons);
  else if (game.spar) sim.tick_local(mine.buttons, game.spar.buttons(JSON.parse(sim.snapshot())));
  else if (mode === 'bot') sim.tick_play(mine.buttons);
  else if (mode === 'watch') {
    sim.tick_play(0);
    watch.read(JSON.parse(sim.snapshot()));
  } else {
    const state = sim.advance(mine.buttons);
    link.send(sim.packet());
    if (state === 3) game.over = t('두 컴퓨터의 계산이 어긋나 경기를 이어 갈 수 없습니다. 무효입니다.');
    if (state) return false;
  }
  [mine, ...pair].forEach((h) => h.used());
  return true;
}

function frame(now) {
  requestAnimationFrame(frame);
  const ms = now - before;
  before = now;
  accumulator = Math.min(accumulator + steady(ms / 1000), TICK * MAX_TICKS);
  if (!game) return drawMenu(now);
  if (pause.open && !game.link) accumulator = 0;
  while (game && !game.over) {
    const lesson = game.mode === 'lesson' && course;
    const step = TICK / (lesson ? lesson.lesson.speed : game.mode === 'watch' ? watch.speed : 1);
    if (accumulator < step - 1e-9 || (lesson && lesson.waiting)) break;
    accumulator -= step;
    if (!tick()) break;
  }
  if (!game) return; // 튜토리얼이 끝났다
  if (game.link && !game.over) {
    const quiet = now - game.heard;
    if (game.link.lost || quiet > LOST_MS) game.over = t('상대와 연결이 끊겼습니다.');
    put('net', quiet > QUIET_MS && snap.phase !== 'done' && t('상대를 기다리는 중'));
  }
  const text = game.sim.snapshot();
  if (text !== read) snap = JSON.parse((read = text));
  if (pause.open && (snap.phase === 'done' || game.over)) pause.close();
  if (pause.looking) return poster.draw(now);
  const { classList } = document.body;
  const room = classList.contains('touch') ? 0 : Math.max(96, innerHeight * 0.14);
  Object.assign(view, { under: room, sides: besides(), duo: hud.duo && !view.calm });
  hud.veil(snap, view.calm);
  if (game.mode === 'lesson') course.draw(snap, pause.open ? 0 : ms);
  drawVersus();
  if (!hides(now)) drawStage();
  drawHud(now);
}

/** 방향 패드와 버튼이 전투 위에 얹힌 폭(px). 캐릭터가 그 뒤에 서지 않게 한다 */
/** 튜토리얼에서 캐릭터 왼쪽에 누를 버튼을 적을 폭(px) */
const PROMPT = 64;
let measured = { key: '', sides: [0, 0] };
function besides() {
  const on = document.body.classList.contains('touch') && innerWidth > innerHeight && game.mode !== 'watch';
  const lesson = game.mode === 'lesson';
  const key = `${on} ${lesson} ${innerWidth}x${innerHeight}`;
  if (key !== measured.key) {
    // 캐릭터는 늘 화면 끝에서 조금 떨어져 있으므로 버튼의 자리를 다 비우지 않아도 된다
    const sides = on ? [$('pad').getBoundingClientRect().right, innerWidth - $('actions-pad').getBoundingClientRect().left].map((px) => Math.round(px * 0.86)) : [0, 0];
    if (on && lesson) sides[0] += PROMPT;
    measured = { key, sides };
  }
  return measured.sides;
}

/** VS나 결과의 그림이 전투를 다 가리는지. VS가 멈춰 있을 때 한 번은 그려서, 갈라지는 순간에 배경을 만드느라 끊기지 않게 한다 */
function hides(now) {
  const { classList } = document.body;
  if (classList.contains('done')) return poster.covers(now);
  if (!classList.contains('versus') || classList.contains('parting')) return false;
  const first = !game.staged && rules.ready_frames - snap.left >= STAGE_AT;
  if (first) game.staged = true;
  return !first;
}

/** 전투를 그린다. 지난번과 같은 그림이면 그대로 둔다. 온라인은 되감으면 같은 프레임도 달라지므로 스냅샷의 글로 견준다 */
function drawStage() {
  const { under, duo, calm, dim, rises } = view;
  const state = [read, ...view.pixels(), under, duo, calm, dim, rises].join();
  if (state === drawn && view.last === snap.frame) return; // view.reset()을 부르면 last가 -1이다
  drawn = state;
  view.drawDuel(snap);
}

// ── 화면 ──

function put(id, text) {
  const el = $(id);
  el.hidden = !text;
  if (text && el.textContent !== text) el.textContent = text;
}

/** 이긴 쪽을 글과 색으로 */
function outcome(w) {
  if (w === 2) return [t('무승부'), ''];
  if (game.mode === 'pair' || game.mode === 'watch') return [t('{0} 승리', view.names[w]), `p${w}`];
  return w === game.me ? [t('승리'), 'win'] : [t('패배'), 'lose'];
}

/** 첫 라운드의 준비 시간 앞부분은 VS 장면이다. 두 면이 갈라지며 전투와 라운드 글자가 드러난다. */
function drawVersus() {
  const since = rules.ready_frames - snap.left;
  const on = snap.phase === 'ready' && snap.round === 0 && game.mode !== 'lesson' && since < game.part + PART && !game.over;
  if (!on && !$('versus').hidden) poster.clear(); // 결과 화면이 열릴 때 칼이 남아 보이지 않게
  $('versus').hidden = !on;
  document.body.classList.toggle('versus', on);
  document.body.classList.toggle('parting', on && since >= game.part);
  hud.opening = game.part + PART / 4;
  if (on) poster.drawVersus(since, game.part);
}
/** 아무 키나 누르면 바로 갈라진다 */
function skip() {
  if (game?.mode === 'lesson') return course.hurry();
  const since = game && snap?.phase === 'ready' ? rules.ready_frames - snap.left : 0;
  if (since > 20) game.part = Math.min(game.part, since);
}

let endedAt = 0;
/** 경기가 끝났거나 이어 갈 수 없게 됐을 때 */
function drawEnd(now) {
  const finished = snap.phase === 'done';
  const done = finished || Boolean(game.over);
  const winner = snap.wins.findIndex((w) => w >= rules.wins);
  if (snap.phase === 'rest' && winner >= 0) poster.prepare(winner);
  if (done && !game.closing) paintAccent(poster.showResult(finished ? snap.winner : null));
  game.closing = done;
  if (done) poster.draw(now);
  const open = done && (poster.landed || !$('end').hidden); // 그림이 준비될 때까지는 어두운 무대와 글자를 둔다
  const opened = open && $('end').hidden;
  $('end').hidden = !open;
  document.body.classList.toggle('done', open);
  if (!open) return;
  game.part = VERSUS_FRAMES - PART; // 한 판 더 하면 VS부터 다시
  put('net', '');
  const online = game.mode === 'online';
  const [text, tone] = finished ? outcome(snap.winner) : [t('경기 중단'), 'cut'];
  const asked = online && snap.again[game.me];
  const note = game.over ?? (online && !asked && snap.again[1 - game.me] ? t('상대가 한 판 더 하려고 합니다.') : '');
  const texts = {
    '#outcome': text, '#note': note, '#score span': snap.wins.join(' : '), '#again b': asked ? t('상대를 기다리는 중') : t('한 판 더'),
  };
  for (const [query, text] of Object.entries(texts)) {
    const el = document.querySelector(query);
    if (el.textContent !== text) el.textContent = text;
  }
  $('outcome').dataset.tone = tone;
  $('again').hidden = Boolean(game.over) && online;
  $('again').disabled = asked;
  $('learn').hidden = tone !== 'lose' || game.mode !== 'bot';
  if (opened) {
    endPicker.select(endPicker.items[0]);
    endedAt = performance.now();
  }
}

/** 시계 아래의 예상 승률. 값은 시뮬레이터가 계산하고, 확실하다고는 적지 않는다 */
function drawOdds() {
  const p = game.mode === 'lesson' || snap.phase === 'done' || kept.get('odds') === 'off' ? -1 : game.sim.win_chance();
  const el = $('odds');
  el.hidden = !(p >= 0);
  if (el.hidden) return;
  const left = Math.max(1, Math.min(99, Math.round(p * 100)));
  if (el.dataset.left === String(left)) return;
  el.dataset.left = left;
  el.style.setProperty('--left', `${left}%`);
  el.querySelector('.p0').textContent = `${left}%`;
  el.querySelector('.p1').textContent = `${100 - left}%`;
}
function markOdds() {
  $('odds-switch').firstElementChild.textContent = kept.get('odds') === 'off' ? t('예상 승률 켜기') : t('예상 승률 끄기');
}
markOdds();
$('odds-switch').addEventListener('click', () => {
  kept.set('odds', kept.get('odds') === 'off' ? 'on' : 'off');
  markOdds();
});

function drawHud(now) {
  const drill = game.mode === 'lesson' && !course.lesson.spar; // 라운드의 글자가 없다
  hud.draw(snap, outcome, drill || Boolean(game.over), now);
  drawOdds();
  drawEnd(now);
  if (game.mode === 'pair' || game.mode === 'watch') return;
  const [usable, cooling] = [game.sim.usable(game.me), game.sim.cooldowns(game.me)];
  const asked = drill ? course.asked : null; // 튜토리얼: 안내에 나온 버튼
  const stopped = drill && course.lesson.frozen;
  for (const el of document.querySelectorAll('.slot[data-id]')) {
    const i = skillIndex[el.dataset.id];
    el.classList.toggle('pressed', mine.held.has(el.dataset.id));
    if (i === undefined) {
      const p = snap.players[game.me];
      el.classList.toggle('usable', !stopped && snap.phase === 'fight' && p.grounded && !p.act && !p.stun); // 점프
      continue;
    }
    const chain = el.dataset.id === 'attack' && Boolean(usable[skillIndex.follow]);
    const down = snap.phase === 'fight' && snap.down[game.me] > 0;
    const roll = el.dataset.id === 'dash' && down && (!asked || asked.join() === 'dash');
    // 멈춰서 가르칠 때는 누를 칸만, 쓰러졌을 때는 안내에 나온 칸을 켠다
    const wanted = asked?.includes(el.dataset.id);
    el.classList.toggle('usable', stopped ? wanted : Boolean(usable[i]) || chain || roll || Boolean(down && wanted));
    el.classList.toggle('chain', !stopped && (chain || roll));
    const wait = el.dataset.id === 'guard' && !snap.pips[game.me] ? rules.guard_regen - snap.regen[game.me] : cooling[i];
    const whole = el.dataset.id === 'guard' ? rules.guard_regen : rules.class.skills[i].cooldown;
    el.style.setProperty('--cool', whole ? Math.min(1, wait / whole).toFixed(3) : 0);
    el.classList.toggle('cooling', wait > 0);
    const left = wait > 30 ? String(Math.ceil(wait / 60)) : '';
    const label = el.querySelector('.left');
    if (label.textContent !== left) label.textContent = left;
  }
}

function slot(id) {
  const el = document.createElement('div');
  el.className = `slot ${id}`;
  el.dataset.id = id;
  if (id === 'guard') el.dataset.firm = ''; // 누르고 있는 동안 손가락이 조금 미끄러져도 막기가 풀리지 않는다
  el.innerHTML = `<kbd></kbd><div class="face">${iconOf(id)}<span class="left"></span></div><span class="name"></span>`;
  el.querySelector('.name').textContent = NAMES[id];
  return el;
}
/** 한 컴퓨터에서 둘이 할 때: 두 사람의 키를 바닥 아래 양쪽에 둔다 */
const pairKeys = () => PAIR.map((keys, who) => {
  const side = document.createElement('p');
  side.className = `p${who}`;
  const caps = [[['left', 'right'], t('이동')], ...[...SKILLS, 'jump'].map((id) => [[id], NAMES[id]])];
  side.innerHTML = `<b>${who + 1}P</b>${caps.map(([ids, name]) => `<span><span>${ids.map((id) => `<kbd>${keyLabel(keys[id])}</kbd>`).join('')}</span>${name}</span>`).join('')}`;
  return side;
});
/** 전투 화면에 적힌 키 */
function showKeys() {
  $('pair-keys').replaceChildren(...pairKeys());
  for (const el of document.querySelectorAll('.slot[data-id]')) el.querySelector('kbd').textContent = keyLabel(mine.keys[el.dataset.id]);
}
$('slots').append(...[...SKILLS, 'jump'].map(slot));
$('actions-pad').append(...['attack', 'jump', 'heavy', 'guard', 'dash'].map(slot));
showKeys();

// ── 메뉴 ──

/** 고른 장면의 색을 화면 전체의 강조색으로 */
function paintAccent({ hot, on }) {
  document.body.style.setProperty('--hot', hot);
  document.body.style.setProperty('--on-hot', on);
}

const homePicker = new Picker($('home'), (el) => paintAccent(poster.show(el.dataset.scene)));
const moves = new Moves({ rules, keys: mine.keys, onkeys: showKeys });
const endPicker = new Picker($('end'));
const taughtPicker = new Picker($('taught'));

/** 키보드로 메뉴를 쓰고 있는지. 화면을 바꿀 때 초점을 옮길지 정한다 */
let typing = false;

/**
 * 튜토리얼은 처음 온 사람에게만 맨 위다. 마치고 나면 한 번만 아래로 내리고, 마지막에 고른 줄이나 봇을 돌려준다.
 * 순서가 그대로면 아무것도 돌려주지 않는다.
 */
function arrange() {
  const tutorial = $('go-tutorial');
  if (!course.learned || tutorial.previousElementSibling) return null;
  $('go-pair').after(tutorial);
  return homePicker.items.find((el) => el.id === kept.get('menu')) ?? $('go-bot');
}

/** 메뉴의 화면마다 뒤에 놓을 장면. 첫 메뉴는 고른 줄을 따라 바뀐다 */
const SCENE = { online: 'online', moves: 'move', lessons: 'lessons', taught: 'taught', about: 'about' };

/** 메뉴에서 볼 화면을 바꾼다. row: 먼저 고를 줄 */
function show(name, row = name === 'home' ? arrange() : null) {
  for (const id of ['home', ...Object.keys(SCENE)]) $(id).hidden = id !== name;
  $('menu').dataset.view = name;
  if (SCENE[name]) paintAccent(poster.show(SCENE[name]));
  const picker = pickers[name];
  if (!picker) {
    if (typing) $('back').focus();
    return;
  }
  const el = row || picker.current || picker.items[0];
  el.classList.remove('on'); // 돌아왔을 때도 장면을 다시 부른다
  picker.select(el, typing);
}

const still = JSON.parse(new DuelSim(0).snapshot());
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const followCalm = () => { poster.calm = view.calm = calm.matches; };
calm.addEventListener('change', followCalm);
followCalm();
// 메뉴의 캐릭터가 마우스를 따라 조금 움직인다
window.addEventListener('pointermove', (e) => {
  if (game || calm.matches || e.pointerType !== 'mouse') return;
  const { style } = $('poster');
  style.setProperty('--mx', (e.clientX / innerWidth * 2 - 1).toFixed(3));
  style.setProperty('--my', (e.clientY / innerHeight * 2 - 1).toFixed(3));
});
/** 뒤의 무대를 그린 크기. 사람이 없어 움직이지 않으므로 크기가 바뀔 때만 다시 그린다 */
let backdrop = '';

function drawMenu(now) {
  const size = `${innerWidth}x${innerHeight}`;
  if (size !== backdrop) {
    backdrop = size;
    view.drawDuel(still);
  }
  const { met } = online;
  poster.met = met;
  poster.draw(now);
}

// ── 일시정지 ──

const pause = new Pause({
  online: () => Boolean(game.link),
  rows: () => (game.mode === 'lesson'
    ? ['resume', 'lesson-again', course.previous && 'lesson-back', 'lesson-list', 'quit']
    : ['resume', 'pause-moves', odds && 'odds-switch', 'quit']),
  open() {
    [mine, ...pair].forEach((h) => h.clear());
    paintAccent({ hot: '#e5172f', on: '#fff' });
  },
  close: () => game && resume(),
  leave,
  look(on) {
    if (!on) {
      poster.clear();
      return paintAccent({ hot: '#e5172f', on: '#fff' });
    }
    moves.use(game.mode === 'pair');
    return show('moves');
  },
});
/** 창을 벗어나면 멈춘다. 온라인은 멈출 수 없다 */
const away = () => game && !game.link && $('end').hidden && pause.show();
window.addEventListener('blur', away);
document.addEventListener('visibilitychange', () => document.hidden && away());

// ── 튜토리얼 ──

const course = new Course({
  rules, keys: mine.keys, view, store: kept,
  on: {
    begin: learn,
    scene() {
      view.reset();
      hud.scene();
      accumulator = 0;
    },
    list: () => pick(MORE),
    end() {
      leave();
      show('taught', $('taught-bot'));
    },
  },
});
const pickers = { home: homePicker, moves: moves.picker, lessons: course.picker, taught: taughtPicker };

/** 단계 고르기. from: 이 가운데 아직 해내지 못한 단계를 먼저 고른다 */
function pick(from) {
  leave();
  const row = course.list(from);
  show('lessons', row);
  row.scrollIntoView({ block: 'nearest' });
}
$('lesson-again').addEventListener('click', () => {
  pause.close();
  course.again();
});
$('lesson-back').addEventListener('click', () => course.start(course.previous));
$('lesson-list').addEventListener('click', () => pick([course.now]));
$('taught-more').addEventListener('click', () => pick(MORE));
$('taught-home').addEventListener('click', leave);
$('taught-bot').addEventListener('click', () => {
  setLevel('easy');
  play('bot');
});
/** 세 기술이 서로 이기고 지는 것 */
$('relations').innerHTML = [
  ['attack', 'heavy', t('기본공격이 더 빨라서 강공격을 끊습니다.')],
  ['heavy', 'guard', t('강공격은 막기를 뚫습니다.')],
  ['guard', 'attack', t('기본공격을 두 번 다 막으면 반격할 수 있습니다.')],
].map(([a, b, text]) => `<li><span>${iconOf(a)}<i></i>${iconOf(b)}</span>${text}</li>`).join('');

// ── 온라인 ──

const online = new Online({ rules: DuelSim.rules(), open: () => show('online'), start: (me, link) => play('online', me, link) });

// ── 고르기 ──

const LEVELS = { easy: t('쉬움'), normal: t('보통##난이도'), hard: t('어려움 (AI)'), expert: t('매우 어려움 (AI)') };
let level = kept.get('level') in LEVELS ? kept.get('level') : 'easy';
function setLevel(next) {
  level = next;
  kept.set('level', level);
  $('level').textContent = LEVELS[level];
}
/** 난이도를 차례로 바꾼다. 왼쪽 화살표를 누르면 거꾸로 */
function turnLevel(step = 1) {
  const all = Object.keys(LEVELS);
  setLevel(all[(all.indexOf(level) + step + all.length) % all.length]);
}
setLevel(level);

/** 관전: AI의 상대 */
const FOES = { bot: t('AI 대 봇'), ai: t('AI 대 AI') };
let foe = kept.get('foe') in FOES ? kept.get('foe') : 'bot';
function setFoe(next) {
  foe = next;
  kept.set('foe', foe);
  $('foe').textContent = FOES[foe];
}
const turnFoe = () => setFoe(foe === 'bot' ? 'ai' : 'bot');
setFoe(foe);
coming.then(() => {
  if (brain) return;
  for (const name in AI_LATE) delete LEVELS[name];
  if (!(level in LEVELS)) setLevel('easy');
  $('go-watch').hidden = true;
});
/** 누른 자리가 왼쪽 화살표인지 */
const back = (e) => e.clientX > 0 && e.clientX < e.target.closest('.level').getBoundingClientRect().left + 30;

$('home').addEventListener('click', (e) => {
  const el = e.target.closest('button');
  if (el) kept.set('menu', el.id);
});
$('go-tutorial').addEventListener('click', () => (course.started ? pick() : course.start(LESSONS[0])));
$('go-online').addEventListener('click', () => online.prepare());
$('go-bot').addEventListener('click', (e) => (e.target.closest('.level') ? turnLevel(back(e) ? -1 : 1) : play('bot')));
$('go-watch').addEventListener('click', (e) => (e.target.closest('.level') ? turnFoe() : play('watch')));
$('go-pair').addEventListener('click', () => play('pair'));
$('go-moves').addEventListener('click', () => show('moves'));
$('go-about').addEventListener('click', () => show('about'));
$('back').addEventListener('click', () => (pause.looking ? pause.look(false) : leave()));
$('leave').addEventListener('click', leave);
function again() {
  if (game.mode === 'watch') return play('watch');
  for (const h of game.mode === 'pair' ? pair : [mine]) h.fresh |= BUTTON.again;
  document.activeElement?.blur();
}
$('again').addEventListener('click', again);
$('learn').addEventListener('click', () => {
  leave();
  $('go-tutorial').click();
});
$('end').addEventListener('click', (e) => { if (performance.now() - endedAt < HOLD_MS) e.stopPropagation(); }, true);
/** 메뉴를 고르는 중인지: 일시정지와 결과 */
const choosing = () => pause.open || !$('end').hidden;
const players = () => (game?.mode === 'pair' ? pair : [mine]);
window.addEventListener('keydown', (e) => {
  typing = true;
  // 격투게임처럼 기본공격 키로도 고른다
  if (game && choosing() && !pause.looking && !e.repeat && players().some((h) => h.keys.attack === e.code)) {
    e.preventDefault();
    return (pause.open ? pause.picker : endPicker).current?.click();
  }
  if (game && e.code === 'Escape' && $('end').hidden) return e.repeat || pause.back();
  if (pause.looking) return moves.picker.key(e);
  if (pause.open) return pause.picker.key(e);
  if (!e.repeat) skip();
  if (!game) {
    const { view: name } = $('menu').dataset;
    if (e.code === 'Escape' && name !== 'home') leave();
    else if (name === 'home' && ['ArrowLeft', 'ArrowRight'].includes(e.code) && homePicker.current === $('go-bot')) turnLevel(e.code === 'ArrowLeft' ? -1 : 1);
    else if (name === 'home' && ['ArrowLeft', 'ArrowRight'].includes(e.code) && homePicker.current === $('go-watch')) turnFoe();
    else pickers[name]?.key(e);
  } else if (!$('end').hidden) endPicker.key(e);
});
window.addEventListener('pointerdown', () => {
  typing = false;
  skip();
});

const resume = listen(players, () => Boolean(game) && !choosing());
const touching = () => document.body.classList.add('touch');
if (matchMedia('(pointer: coarse)').matches) touching();
window.addEventListener('touchstart', touching, { once: true, passive: true });
new Pad($('pad'), mine);
new Buttons($('actions-pad'), mine, () => Boolean(game) && !choosing());

view.empty = true;
show('home');

online.invited();
window.addEventListener('hashchange', () => !game && online.invited()); // 열어 둔 탭에 초대 링크를 붙여 넣었을 때

$('to-boss').addEventListener('click', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  wipe.to(e.currentTarget.href);
});
document.fonts.load('400 20px DuelNum').catch(() => {}); // 첫 VS의 숫자가 다른 글꼴로 나오지 않게
requestAnimationFrame(frame);
requestAnimationFrame(wipe.open);
window.__duel = { get game() { return game; }, get snap() { return snap; }, play, leave, view, poster, mine, pair, course };
