// 보스 도감과 직업 도감이 함께 쓰는 재생기: 첫 화면의 그림, 장면 재생, 단계 막대, 키보드, 주소(#).
// 무엇을 보여 줄지는 각 도감(patterns.js, jobs.js)이 정한다.
import { watchMore } from '../game/more.js';
import { t } from '../i18n/lang.js';
import { findStart, LEAD, Player } from './scene-kit.js';

const TICK = 1 / 60;
const MAX_TICKS_PER_DRAW = 5;
const SLOW = 0.4;
const TAIL = 30;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export const $ = (id) => document.getElementById(id);
export function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function fatal(message, error) {
  console.error(error);
  $('fatal').textContent = `${message}\n\n${error?.message ?? error}`;
  $('fatal').hidden = false;
}

export const total = (stages) => stages.reduce((sum, s) => sum + s.frames, 0);

/** 직업마다 한 번만 읽는 정의 */
function definitions(Sim, job) {
  const sim = new Sim(1, job);
  sim.set_cooldown_cut(0, 0); // 도감에는 감소하기 전의 쿨타임을 적는다
  sim.reset(1);
  const defs = {
    classDef: JSON.parse(sim.class_json()), bossDef: JSON.parse(sim.boss_json()), sources: JSON.parse(sim.sources_json()),
  };
  sim.free();
  return defs;
}

/**
 * 도감을 연다. `make(defs)`가 돌려주는 것:
 *   book(hash): 주소에 맞는 { key, entries, entry, job } (entry가 없으면 첫 화면. key는 #에 적는 값)
 *   hashOf(entry): 항목의 주소,  nameOf(entry)
 *   stagesOf(entry, boss),  plays: { 장면 이름: 버튼 글 }
 *   overview(book): 첫 화면의 글을 채우고 그림 함수 (ctx, w, h, t)를 돌려준다
 *   write(entry): 항목의 글,  status({ snap, state, stage, renderer }): 장면 위의 표시
 *   overlay(장면 정보): 장면 위에 덧그리기 (없어도 된다)
 */
export async function openGuide(make) {
  let Sim;
  let Renderer;
  try {
    const wasm = await import('../pkg/wasm_viewer.js');
    await wasm.default();
    ({ Renderer } = await import('../draw/renderer.js'));
    Sim = wasm.Sim;
    start(Sim, Renderer, make);
    watchMore(document.body, document.scrollingElement);
  } catch (e) {
    fatal(t('도감을 불러오지 못했습니다. 새로고침해 보세요.'), e);
  }
}

/** 주소에서 고른 항목. 깨진 주소는 첫 화면으로 본다. */
function address() {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return '';
  }
}

function start(Sim, Renderer, make) {
  const known = new Map();
  const defs = (job = 'basic') => {
    if (!known.has(job)) known.set(job, definitions(Sim, job));
    return known.get(job);
  };
  const guide = make(defs);
  const found = new Map(); // 장면마다 시작되는 프레임과 보스

  const state = {
    entry: null,
    play: '',
    paused: reducedMotion.matches,
    slow: false,
    /** 장면이 시작된 뒤 지난 프레임 */
    t: 0,
    snap: null,
  };
  let book = null;
  let scene = null;
  let sim = null;
  let player = null;
  let renderer = null;
  let art = null;
  let stages = [];
  let length = 0;
  let events = [];
  let dirty = true;
  let accumulator = 0;
  let lastTime = null;

  /** 장면을 만들다 실패하면 조용히 멈추지 않고 알린다. */
  const guarded = (action) => {
    try { action(); } catch (e) { fatal(t('이 장면을 보여 주지 못했습니다. 새로고침해 보세요.'), e); }
  };

  /** 이름을 누르면 멈춰 있었어도 처음부터 재생한다. */
  function open(hash) {
    if (!reducedMotion.matches) setPaused(false);
    if (address() === hash) guarded(() => show(hash));
    else location.hash = hash;
  }

  // ── 장면 ──
  /** 장면을 처음부터 다시 돌려 시작된 뒤 `t`프레임까지 간다. */
  function seek(t) {
    const { entry } = state;
    sim?.free();
    sim = Sim.with_boss(entry.seed ?? 1, book.job, JSON.stringify(scene.boss));
    player = new Player(entry.plays[state.play], scene.classDef.skills);
    state.t = -scene.start;
    state.snap = JSON.parse(sim.snapshot());
    // 건너뛰는 동안에도 렌더러에 매 프레임을 알려야 지난 효과가 제때 끝나고 자세가 이어진다
    renderer.resize();
    renderer.resetEffects();
    renderer.skullRow = $('skulls');
    events = [];
    while (state.t < t) {
      tick();
      if (state.t < -LEAD) continue;
      renderer.f = state.snap.frame;
      renderer.ingest(state.snap, events);
      events = [];
    }
    accumulator = 0;
    dirty = true;
  }

  function tick() {
    state.t++;
    sim.tick(...player.input(state.t, state.snap));
    // 보여 주기 전에 있었던 일의 효과는 그리지 않는다
    if (state.t >= -LEAD) events.push(...JSON.parse(sim.events()));
    state.snap = JSON.parse(sim.snapshot());
    dirty = true;
  }

  /** 주소에 맞는 화면을 연다. 항목이 없으면 첫 화면이다. */
  function show(hash, play) {
    book = guide.book(hash);
    const { entry } = book;
    document.body.classList.toggle('overview', !entry);
    $('overview').hidden = Boolean(entry);
    state.entry = entry;
    markList(entry ? guide.hashOf(entry) : book.key);
    writeMoves();
    if (!entry) {
      sim?.free();
      sim = renderer = null;
      art = guide.overview(book);
      artSize = '';
      return;
    }
    art = null;
    const { classDef, bossDef, sources } = defs(book.job);
    const id = guide.hashOf(entry);
    if (!found.has(id)) found.set(id, findStart(Sim, entry, bossDef, book.job));
    scene = { ...found.get(id), classDef };
    state.play = play in entry.plays ? play : Object.keys(entry.plays)[0];
    stages = guide.stagesOf(entry, scene.boss);
    length = entry.length ?? total(stages) + (entry.tail ?? TAIL);
    $('game').parentElement.classList.toggle('near', Boolean(guide.near?.(entry)));
    renderer = new Renderer($('game'), { classDef, bossDef: scene.boss, sources });
    guide.write(entry);
    writePlays(entry);
    writeStages();
    seek(-LEAD);
  }

  // ── 글 ──
  function markList(hash) {
    for (const el of document.querySelectorAll('nav [data-hash]')) {
      if (el.dataset.hash === hash) {
        el.setAttribute('aria-current', 'true');
        el.scrollIntoView({ block: 'nearest', inline: 'center' });
      } else el.removeAttribute('aria-current');
    }
  }

  /** 첫 화면과 모든 항목을 한 바퀴로 돈다. */
  const near = (step) => {
    const ring = [null, ...book.entries];
    return ring[(ring.indexOf(state.entry) + step + ring.length) % ring.length];
  };
  const hashOf = (entry) => (entry ? guide.hashOf(entry) : book.key);

  function writeMoves() {
    for (const [id, step] of [['prev', -1], ['next', 1]]) {
      const other = near(step);
      const name = other ? guide.nameOf(other) : t('소개');
      $(id).textContent = step < 0 ? `‹ ${name}` : `${name} ›`;
      $(id).onclick = () => open(hashOf(other));
    }
  }

  function writePlays(entry) {
    const hadFocus = $('plays').contains(document.activeElement);
    const names = { ...guide.plays, ...entry.playNames };
    const shown = Object.keys(entry.plays).filter((k) => k in names);
    $('plays').replaceChildren(...shown.map((k) => {
      const button = element('button', k, t(names[k]));
      button.setAttribute('aria-pressed', k === state.play);
      button.addEventListener('click', () => guarded(() => show(guide.hashOf(entry), k)));
      return button;
    }));
    if (hadFocus) $('plays').querySelector('[aria-pressed="true"]')?.focus();
  }

  function writeStages() {
    let at = 0;
    $('stages').replaceChildren(...stages.map((s) => {
      const from = at;
      at += s.frames;
      const button = element('button', s.kind, t(s.name));
      button.style.flexGrow = s.frames;
      button.title = t('{0} {1}초', t(s.name), +(s.frames / 60).toFixed(1));
      button.addEventListener('click', () => guarded(() => seek(from)));
      return button;
    }));
  }

  function writeStatus() {
    let left = state.t;
    const now = left < 0 ? -1 : stages.findIndex((s) => (left -= s.frames) < 0);
    const stage = stages[now];
    guide.status({ snap: state.snap, state, stage, renderer });
    [...$('stages').children].forEach((el, i) => el.classList.toggle('now', i === now));
    $('cursor').style.left = `${Math.min(1, Math.max(0, state.t / total(stages))) * 100}%`;
  }

  function draw() {
    if (!renderer) return;
    renderer.draw(state.snap, { events });
    events = [];
    guide.overlay?.({ renderer, player, state, scene, end: total(stages) });
    writeStatus();
    dirty = false;
  }

  // ── 첫 화면의 그림 ──
  let artSize = '';
  let artSeen = true;
  let artDrawn = 0;
  let resizedAt = -Infinity;
  addEventListener('resize', () => { resizedAt = performance.now(); });
  new IntersectionObserver(([at]) => { artSeen = at.isIntersecting; }).observe($('art'));

  function drawArt(now) {
    const canvas = $('art');
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const size = `${w}x${h}x${ratio}`;
    // 천천히 움직이는 그림이라 초당 30번이면 된다. 크기마다 밑그림을 새로 만드니 창을 끄는 동안에는 기다린다
    if (size === artSize && (reducedMotion.matches || !artSeen || now - artDrawn < 30)) return;
    if (size !== artSize && artSize && now - resizedAt < 200) return;
    artDrawn = now;
    if (size !== artSize) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      artSize = size;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    art(ctx, w, h, reducedMotion.matches ? 0 : now / 1000);
  }

  function setPaused(on) {
    state.paused = on;
    $('pause').textContent = on ? t('재생') : t('멈춤');
    $('big-play').hidden = !on;
  }

  function frame(now) {
    try {
      const dt = lastTime === null ? 0 : (now - lastTime) / 1000;
      lastTime = now;
      if (art) drawArt(now);
      else {
        if (!state.paused) advance(dt);
        if (dirty) draw();
      }
    } catch (e) {
      fatal(t('재생하다가 오류가 났습니다. 새로고침해 보세요.'), e);
      return;
    }
    requestAnimationFrame(frame);
  }

  function advance(dt) {
    accumulator += (Math.abs(dt - TICK) < 0.0015 ? TICK : dt) * (state.slow ? SLOW : 1);
    let ticks = 0;
    while (accumulator >= TICK - 1e-9 && ticks < MAX_TICKS_PER_DRAW) {
      accumulator -= TICK;
      ticks++;
      if (state.t >= length) seek(-LEAD);
      else tick();
    }
    if (ticks === MAX_TICKS_PER_DRAW) accumulator = 0;
  }

  $('pause').addEventListener('click', () => setPaused(!state.paused));
  $('big-play').addEventListener('click', () => { setPaused(false); $('pause').focus(); });
  $('game').addEventListener('click', () => setPaused(!state.paused));
  $('slow').addEventListener('click', () => {
    state.slow = !state.slow;
    $('slow').setAttribute('aria-pressed', state.slow);
  });
  // 목록, 첫 화면의 링크는 모두 주소만 바꾼다
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-hash]');
    if (el) open(el.dataset.hash);
  });
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'ArrowRight') open(hashOf(near(1)));
    else if (e.key === 'ArrowLeft') open(hashOf(near(-1)));
    else if (e.key === ' ' && state.entry && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'A') setPaused(!state.paused);
    else return;
    e.preventDefault();
  });
  let left = {}; // 첫 화면에서 읽던 자리. 스킬을 보고 돌아오면 이어서 읽는다
  addEventListener('hashchange', () => {
    if (!state.entry) left = { key: book.key, y: scrollY };
    guarded(() => show(address()));
    if (!state.entry) {
      scrollTo(0, left.key === book.key ? left.y : 0);
      return;
    }
    // 설명 아래의 단추로 넘기면 그림이 화면 밖에 있을 수 있다
    const box = document.querySelector('.screen').getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) document.querySelector('.title').scrollIntoView({ block: 'start' });
  });
  new ResizeObserver(() => { dirty = true; }).observe($('game'));

  setPaused(state.paused);
  show(address());
  requestAnimationFrame(frame);
  // 시험에서 쓴다
  window.__guide = { state, show, seek, tick, draw, setPaused, length: () => length };
}

/** 목록의 한 묶음 */
export function listGroup(group, entries, nameOf, hashOf) {
  const box = element('section');
  const list = element('ul');
  for (const entry of entries) {
    const button = element('button', '', nameOf(entry));
    button.dataset.hash = hashOf(entry);
    const item = element('li');
    item.append(button);
    list.append(item);
  }
  box.append(element('h3', '', t(group.name)), list);
  return box;
}

/** [이름, 값] 목록 */
export const factList = (facts) => facts.flatMap(([k, v]) => [element('dt', '', k), element('dd', '', v)]);

/** 첫 화면에 가로로 놓는 [이름, 값] */
export const statList = (facts) => facts.map((fact) => {
  const box = element('div');
  box.append(...factList([fact]));
  return box;
});
