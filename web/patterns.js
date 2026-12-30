// 패턴 도감. 시뮬레이터에 패턴 하나만 쓰는 보스를 만들어 되풀이해 보여준다. 내용과 장면은 patterns-data.js에 있다.
import { describe, findStart, GROUPS, LEAD, PATTERNS, phasesOf, Player } from './patterns-data.js';

const TICK = 1 / 60;
const MAX_TICKS_PER_DRAW = 5;
const SLOW = 0.4;
const TAIL = 30;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const PLAY_NAMES = { dodge: '피했을 때', hit: '맞았을 때' };

const $ = (id) => document.getElementById(id);
function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function fatal(message, error) {
  console.error(error);
  $('fatal').textContent = `${message}\n\n${error?.message ?? error}`;
  $('fatal').hidden = false;
}

async function load() {
  try {
    const wasm = await import('./pkg/wasm_viewer.js');
    await wasm.default();
    const { Renderer } = await import('./renderer.js');
    start(wasm.Sim, Renderer);
  } catch (e) {
    fatal('패턴을 불러오지 못했습니다. 새로고침해 보세요.', e);
  }
}

function start(Sim, Renderer) {
  const base = new Sim(1, 'basic');
  const boss = JSON.parse(base.boss_json());
  const classDef = JSON.parse(base.class_json());
  const sources = JSON.parse(base.sources_json());
  base.free();
  const found = new Map(); // 장면마다 패턴이 시작되는 프레임

  const state = {
    entry: null,
    play: 'dodge',
    paused: reducedMotion.matches,
    slow: false,
    /** 패턴이 시작된 뒤 지난 프레임 */
    t: 0,
    snap: null,
  };
  let sim = null;
  let player = null;
  let renderer = null;
  let stages = [];
  let length = 0;
  let events = [];
  let dirty = true;
  let accumulator = 0;
  let lastTime = null;

  /** 장면을 만들다 실패하면 조용히 멈추지 않고 알린다. */
  const guarded = (action) => {
    try { action(); } catch (e) { fatal('이 패턴을 보여 주지 못했습니다. 새로고침해 보세요.', e); }
  };

  /** 이름을 누르면 멈춰 있었어도 처음부터 재생한다. */
  function open(id) {
    if (!reducedMotion.matches) setPaused(false);
    if (location.hash.slice(1) === id) guarded(() => show(id));
    else location.hash = id;
  }

  // ── 목록 ──
  const buttons = new Map();
  for (const group of GROUPS) {
    const box = element('section');
    box.append(element('h3', '', group.name), element('p', 'muted', group.hint));
    const list = element('ul');
    for (const entry of PATTERNS.filter((p) => p.group === group.id)) {
      const button = element('button', '', describe(entry, boss).name);
      button.addEventListener('click', () => open(entry.id));
      const item = element('li');
      item.append(button);
      list.append(item);
      buttons.set(entry.id, button);
    }
    box.append(list);
    $('list').append(box);
  }

  // ── 장면 ──
  /** 장면을 처음부터 다시 돌려 패턴이 시작된 뒤 `t`프레임까지 간다. */
  function seek(t) {
    const { boss: def, start: first } = found.get(state.entry.id);
    sim?.free();
    sim = Sim.with_boss(state.entry.seed ?? 1, 'basic', JSON.stringify(def));
    player = new Player(state.entry.plays[state.play]);
    state.t = -first;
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
    const [move, crouch, trigger] = state.t >= 0 ? player.input(state.t, state.snap) : [0, false, -1];
    sim.tick(move, crouch, trigger, -1, -1, false);
    // 보여 주기 전에 있었던 일의 효과는 그리지 않는다
    if (state.t >= -LEAD) events.push(...JSON.parse(sim.events()));
    state.snap = JSON.parse(sim.snapshot());
    dirty = true;
  }

  function show(id, play) {
    const entry = PATTERNS.find((p) => p.id === id) ?? PATTERNS[0];
    if (!found.has(entry.id)) found.set(entry.id, findStart(Sim, entry, boss));
    const { boss: def } = found.get(entry.id);
    state.entry = entry;
    state.play = play ?? Object.keys(entry.plays)[0];
    stages = entry.stages(def);
    length = stages.reduce((sum, s) => sum + s.frames, 0) + (entry.tail ?? TAIL);
    renderer = new Renderer($('game'), { classDef, bossDef: def, sources });
    writeText(entry);
    seek(-LEAD);
  }

  // ── 글 ──
  function writeText(entry) {
    const { name, facts } = describe(entry, boss);
    document.title = `${name} - 진 힐라 패턴 도감`;
    $('name').textContent = name;
    $('summary').textContent = entry.summary;
    $('detail').textContent = entry.detail;
    $('how').textContent = entry.how ?? '피하는 법';
    $('tip').textContent = entry.tip;
    $('note').textContent = entry.note ?? '';
    $('dodge').replaceChildren(...entry.dodge.map((line) => element('li', '', line)));
    $('facts').replaceChildren(...facts.flatMap(([k, v]) => [element('dt', '', k), element('dd', '', v)]));
    $('game').setAttribute('aria-label', `${name}: ${entry.summary}`);

    const [from, to] = phasesOf(entry, boss);
    const edges = [1, ...boss.phase_thresholds, 0].map((v) => Math.round(v * 100));
    $('phases').replaceChildren(...edges.slice(1).map((low, i) => {
      const box = element('span', i >= from && i <= to ? 'on' : '');
      box.append(element('b', '', `${i + 1}페이즈`), element('small', '', `${edges[i]}~${low}%`));
      box.title = i >= from && i <= to ? '나온다' : '나오지 않는다';
      return box;
    }));

    for (const [id, button] of buttons) {
      if (id === entry.id) {
        button.setAttribute('aria-current', 'true');
        button.scrollIntoView({ block: 'nearest', inline: 'center' });
      } else button.removeAttribute('aria-current');
    }
    const at = PATTERNS.indexOf(entry);
    for (const [id, step, mark] of [['prev', -1, '‹ '], ['next', 1, ' ›']]) {
      const other = PATTERNS[(at + step + PATTERNS.length) % PATTERNS.length];
      const text = describe(other, boss).name;
      $(id).textContent = step < 0 ? mark + text : text + mark;
      $(id).onclick = () => open(other.id);
    }

    const hadFocus = $('plays').contains(document.activeElement);
    const plays = Object.keys(entry.plays).filter((k) => k in PLAY_NAMES);
    $('plays').replaceChildren(...plays.map((k) => {
      const button = element('button', k, PLAY_NAMES[k]);
      button.setAttribute('aria-pressed', k === state.play);
      button.addEventListener('click', () => guarded(() => show(entry.id, k)));
      return button;
    }));
    if (hadFocus) $('plays').querySelector('[aria-pressed="true"]')?.focus();

    let at0 = 0;
    $('stages').replaceChildren(...stages.map((s) => {
      const from0 = at0;
      at0 += s.frames;
      const button = element('button', s.kind, s.name);
      button.style.flexGrow = s.frames;
      button.title = `${s.name} ${+(s.frames / 60).toFixed(1)}초`;
      button.addEventListener('click', () => guarded(() => seek(from0)));
      return button;
    }));
  }

  function writeStatus() {
    const { player: p, gimmick: g } = state.snap;
    const hp = p.respawn > 0 ? 0 : p.hp;
    $('hp-fill').style.transform = `scaleX(${hp})`;
    $('hp-text').textContent = `내 HP ${Math.ceil(hp * 100)}%`;
    const withSkulls = state.entry.status === 'skulls';
    const taken = Math.min(renderer.takenSouls, g.red); // 베이려고 빠져나간 해골
    const skulls = withSkulls ? `${g.green},${g.red},${taken}` : '';
    if ($('skulls').dataset.now !== skulls) {
      $('skulls').dataset.now = skulls;
      $('skulls').innerHTML = withSkulls
        ? '<svg class="green"><use href="#skull"/></svg>'.repeat(g.green) + '<svg class="away"><use href="#skull"/></svg>'.repeat(taken) + '<svg class="red"><use href="#skull"/></svg>'.repeat(g.red - taken)
        : '';
    }
    $('candles').textContent = withSkulls ? `촛불 ${g.candles}/${g.candles_needed}` : '';
    $('candles').hidden = !withSkulls;

    $('scythe').hidden = state.entry.id !== 'scythe';
    $('scythe').textContent = `영혼베기 ${(g.scythe_left / 60).toFixed(1)}초`;

    let left = state.t;
    const now = left < 0 ? -1 : stages.findIndex((s) => (left -= s.frames) < 0);
    const stage = stages[now];
    const say = (state.play === 'hit' ? stage && state.entry.hit : stage?.say) ?? '';
    $('say').textContent = say;
    $('say').className = `${state.play === 'hit' ? 'stun' : stage?.kind ?? ''} ${state.entry.sayAside ? 'aside' : ''}`;
    $('say').hidden = !say;
    [...$('stages').children].forEach((el, i) => el.classList.toggle('now', i === now));
    const total = stages.reduce((sum, s) => sum + s.frames, 0);
    $('cursor').style.left = `${Math.min(1, Math.max(0, state.t / total)) * 100}%`;
  }

  /** 피하는 모습에서 가려는 자리를 바닥에 표시한다. */
  function drawTarget() {
    if (state.play !== 'dodge' || player.target === null || state.t < 0) return;
    if (state.t > stages.reduce((sum, s) => sum + s.frames, 0)) return;
    const { ctx, k, ox, oy, cam } = renderer;
    const x = ox + (player.target - cam.x) * k;
    const y = oy + 690 * k;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = ctx.fillStyle = '#8dff9a';
    ctx.lineWidth = 4 * k;
    ctx.beginPath();
    ctx.ellipse(x, y + 4 * k, 44 * k, 11 * k, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `700 ${Math.max(12, 24 * k)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('이동', x, y + 20 * k);
    ctx.restore();
  }

  /** 예고 상자보다 멀리 움직이는 돌진은 닿는 끝까지 화살표로 보여준다. */
  function drawLane() {
    const m = state.snap.minions.find(Boolean);
    if (!state.entry.lane || m?.actor.phase !== 'telegraph') return;
    const pat = found.get(state.entry.id).boss.minions[m.kind].patterns[m.actor.pattern];
    const { ctx, k, ox, oy, cam } = renderer;
    const dir = m.actor.facing;
    const at = (d) => ox + (m.actor.x + dir * d - cam.x) * k;
    const end = (pat.move_speed * pat.active) / 60 + 90;
    const y = oy + 655 * k;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.75;
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = ctx.fillStyle = '#ffb340';
    ctx.lineWidth = 6 * k;
    ctx.setLineDash([18 * k, 12 * k]);
    ctx.beginPath();
    ctx.moveTo(at(90), y);
    ctx.lineTo(at(end - 34), y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(at(end), y);
    ctx.lineTo(at(end - 34), y - 20 * k);
    ctx.lineTo(at(end - 34), y + 20 * k);
    ctx.fill();
    ctx.restore();
  }

  function draw() {
    renderer.draw(state.snap, { events });
    events = [];
    drawLane();
    drawTarget();
    writeStatus();
    dirty = false;
  }

  function setPaused(on) {
    state.paused = on;
    $('pause').textContent = on ? '재생' : '멈춤';
    $('big-play').hidden = !on;
  }

  function frame(now) {
    try {
      const dt = lastTime === null ? 0 : (now - lastTime) / 1000;
      lastTime = now;
      if (!state.paused) {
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
      if (dirty) draw();
    } catch (e) {
      fatal('재생하다가 오류가 났습니다. 새로고침해 보세요.', e);
      return;
    }
    requestAnimationFrame(frame);
  }

  const move = (step) => {
    const at = PATTERNS.indexOf(state.entry) + step;
    open(PATTERNS[(at + PATTERNS.length) % PATTERNS.length].id);
  };
  $('pause').addEventListener('click', () => setPaused(!state.paused));
  $('big-play').addEventListener('click', () => { setPaused(false); $('pause').focus(); });
  $('game').addEventListener('click', () => setPaused(!state.paused));
  $('slow').addEventListener('click', () => {
    state.slow = !state.slow;
    $('slow').setAttribute('aria-pressed', state.slow);
  });
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'ArrowRight') move(1);
    else if (e.key === 'ArrowLeft') move(-1);
    else if (e.key === ' ' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'A') setPaused(!state.paused);
    else return;
    e.preventDefault();
  });
  addEventListener('hashchange', () => {
    guarded(() => show(location.hash.slice(1)));
    // 설명 아래의 단추로 넘기면 그림이 화면 밖에 있을 수 있다
    const box = document.querySelector('.screen').getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) document.querySelector('.title').scrollIntoView({ block: 'start' });
  });
  new ResizeObserver(() => { dirty = true; }).observe($('game'));

  setPaused(state.paused);
  show(location.hash.slice(1));
  requestAnimationFrame(frame);
  // 시험에서 쓴다
  window.__guide = { state, show, seek, tick, draw, setPaused, length: () => length };
}

load();
