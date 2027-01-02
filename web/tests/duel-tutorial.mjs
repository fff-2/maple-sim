// 대전 튜토리얼의 단계마다 시킨 대로 하면 넘어가고, 엉뚱한 방법으로는 넘어가지 않는지 브라우저 없이 확인한다.
// 쉬운 연습 상대(Spar)가 한 가지만 되풀이하는 방법에 지지 않는지도 잰다.
// 사용법: scripts/build_web.sh 실행 후  node web/tests/duel-tutorial.mjs [단계 id | spar]
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { BUTTON } from '../game/duel-input.js';
import { isFree, rng, sight, Spar } from '../game/duel-spar.js';
import { Lesson, LESSONS, MORE } from '../game/duel-tutorial.js';

const pkg = new URL('../pkg/', import.meta.url);
const { initSync, DuelSim } = await import(new URL('wasm_viewer.js', pkg));
initSync({ module: readFileSync(new URL('wasm_viewer_bg.wasm', pkg)) });
const rules = JSON.parse(new DuelSim(0).rules_json());
const SKILLS = rules.class.skills.map((s) => s.id);

const { left: L, right: R, down: D, jump: J, attack: A, heavy: H, dash: DA, guard: G } = BUTTON;
const ALL = [...LESSONS, ...MORE];
const SEEDS = [1, 2, 3, 4];
const MINUTE = 3600;

// ── 가짜 플레이어 ── (see: 늦게 보이는 화면, now: 내 몸, t: 장면이 시작된 뒤의 틱, lesson) → 버튼

const id = (p) => p.act && SKILLS[p.act.skill];
const doing = (p, skill, phase) => id(p) === skill && (!phase || p.act.phase === phase);
const far = (s) => sight(s, 0).far;
const tap = (t, button, every = 8) => (t % every < 2 ? button : 0);
/** d 안까지 걸어간다 */
const near = (s, d) => {
  const { far: gap, to, turned } = sight(s, 0);
  return gap > d || turned ? to : 0;
};

/** 시킨 대로 하는 사람 */
const GOOD = {
  string: (see, now, t) => (now.chain[0] ? see.chain[0] && A : near(now, 205) || tap(t, A, 40)),
  guard: (see) => (far(see) < 290 ? G : 0),
  punish: (see, now, t) => (doing(see.players[1], 'follow', 'recovery') ? tap(t, A) : far(see) < 290 ? G : 0),
  break: (see, now, t) => near(now, 180) || tap(t, H, 20),
  // 원래 속도에서 늦게 보이는 사람은 뒤로 대시한다
  stop: (see, now, t, { m, late }) => (doing(see.players[1], 'heavy', 'startup') ? (m.done === 2 && late > 15 ? L | DA : A) : 0),
  wake(see, now, t, { m }) {
    const pick = { guard: G, attack: A, roll: DA }[m.kind.answer ?? { attack: 'guard', heavy: 'attack' }[m.kind.foe]];
    return pick === G ? G : now.down[0] < 7 ? tap(t, pick, 4) : 0;
  },
  confirm: (see, now, t) => (now.chain[0] ? see.players[1].stun && !see.guarding[1] && A : near(now, 205) || (t > 20 ? tap(t, A, 80) : 0)),
  whiff: (see, now) => (doing(see.players[1], 'attack') ? near(now, 228) || A : far(now) < 262 ? L : 0),
  duck: (see) => (see.players[1].y > 5 ? D : 0),
  leap: (see, now, t) => (now.players[0].grounded ? (t > 20 ? R | tap(t, J) : 0) : R | (now.players[0].vy < -210 ? tap(t, A, 4) : 0)),
  hop(see, now, t, { m }) {
    if (!now.players[0].grounded) return R | (now.players[0].vy < -210 ? tap(t, A, 4) : 0);
    return doing(see.players[1], m.kind, m.kind === 'heavy' ? 'startup' : undefined) ? R | tap(t, J, 4) : 0;
  },
  press(see, now, t, { m }) {
    if (m.kind === 'guard') return now.down[1] < 8 ? tap(t, H, 4) : 0;
    if (m.kind === 'attack') return tap(t, A, 4);
    return now.down[1] ? tap(t, R | DA, 4) : near(now, 225) || tap(t, A, 4);
  },
};

/** 한 가지만 하는 사람. 그것이 정답인 단계는 뒤에 적는다 */
const BAD = {
  '가만히': [() => 0],
  '막기만': [() => G, 'guard'],
  '엎드리기만': [() => D, 'duck'],
  '물러나기만': [() => L],
  '제자리 연타': [(see, now, t) => tap(t, A)],
  '다가가며 연타': [(see, now, t) => sight(now, 0).to | tap(t, A), 'string'],
  '다가가서 연타': [(see, now, t) => near(now, 205) || tap(t, A), 'string'],
  '느린 연타': [(see, now, t) => near(now, 205) || tap(t, A, 30), 'string'],
  '강공격 연타': [(see, now, t) => tap(t, H)],
  '다가가서 강공격 연타': [(see, now, t) => near(now, 175) || tap(t, H), 'break'],
  '대시 연타': [(see, now, t) => tap(t, DA)],
  '뛰며 연타': [(see, now, t) => (t % 40 > 2 ? J : 0) | tap(t, A)],
  '막으며 연타': [(see, now, t) => (t % 60 < 40 ? G : 0) | tap(t, A)],
};

/** 한 단계를 `play`대로 한다. 걸린 초(못 넘어가면 null)와 나온 글. 멈추면 20틱 뒤에 알려 준 키를 누른다. */
function run(key, play, { seed = 1, late = 0, teach = true, limit = MINUTE, obey = false } = {}) {
  const lesson = new Lesson(DuelSim, rules, ALL.find((l) => l.id === key), seed, teach);
  const said = new Set([lesson.say]);
  const why = {};
  let [seen, t, clock, frozen, hold, scenes] = [[lesson.snap], 0, 0, 0, 0, 0];
  lesson.late = late;
  while (clock < limit) {
    clock += 1 / lesson.speed;
    const see = seen[Math.max(0, seen.length - 1 - Math.round(late * lesson.speed))];
    let buttons = play(see, lesson.snap, t++, lesson);
    frozen = lesson.frozen ? frozen + 1 : 0;
    if (obey && frozen) {
      hold = frozen > 20 ? lesson.keys.reduce((all, key) => all | BUTTON[key], 0) : 0;
      buttons = hold;
    } else if (hold & (G | D)) buttons = hold;
    const was = lesson.end;
    const turn = lesson.tick(buttons);
    said.add(lesson.say);
    if (lesson.end && !was && lesson.end !== 'good') why[lesson.say] = (why[lesson.say] ?? 0) + 1;
    if (turn === 'done') {
      lesson.free();
      return { sec: clock / 60, said, why, scenes };
    }
    if (turn === 'scene') [seen, t, hold, scenes] = [[lesson.snap], 0, 0, scenes + 1];
    else if (seen.at(-1) !== lesson.snap) seen.push(lesson.snap);
  }
  const { stuck, count } = lesson;
  lesson.free();
  return { sec: null, said, why, stuck, count, scenes };
}

// ── 점검 ── 일꾼(worker)마다 몇 개씩 맡는다

const results = [];
const check = (name, ok, detail = '') => results.push([name, Boolean(ok), detail]);
const secs = (list) => list.map((r) => r.sec?.toFixed(0) ?? '-').join(' ');

function passes(key) {
  for (const late of [12, 16, 20, 24]) {
    for (const teach of [true, false]) {
      const runs = SEEDS.map((seed) => run(key, GOOD[key], { seed, late, teach, obey: teach }));
      const fails = runs.reduce((n, r) => n + Object.values(r.why).reduce((a, b) => a + b, 0), 0);
      check(`${key}: 시킨 대로 하면 넘어간다 (반응 ${late}${teach ? '' : ', 멈춤 없이'})`, runs.every((r) => r.sec), `${secs(runs)}초, 다시 ${fails}번`);
    }
  }
}

function blocks(key) {
  for (const [name, [play, answer]] of Object.entries(BAD)) {
    if (answer === key) continue;
    const runs = [true, false].map((teach, i) => run(key, play, { seed: SEEDS[i], teach }));
    check(`${key}: ${name}로는 넘어가지 않는다 (멈춤이 있을 때와 없을 때)`, runs.every((r) => r.sec === null), secs(runs));
  }
}

/** hop에서 앞의 상황(kinds)은 제대로 하고, 그다음부터 `play`대로 한다 */
const only = (kinds, play) => (see, now, t, lesson) => (kinds.includes(lesson.m.kind) ? GOOD.hop : play)(see, now, t, lesson);

/** 실패한 까닭마다 맞는 글이 나온다: [단계, 하는 것, 나와야 할 글] */
const REASONS = [
  ['string', (see, now, t) => tap(t, A, 60), '너무 멉니다. 더 다가가세요.'],
  ['string', (see, now, t) => near(now, 205) || tap(t, A, 80), '맞으면 바로 한 번 더 누르세요.'],
  ['string', (see, now, t) => near(now, 175) || tap(t, H, 80), '강공격입니다. 이번에는 기본공격으로 하세요.'],
  ['guard', () => 0, '맞기 전에 막기를 누르고 계세요.'],
  ['guard', (see, now) => (now.pips[0] === 3 ? G : 0), '너무 빨리 뗐습니다. 두 번 다 막으세요.'],
  ['guard', (see, now, t) => near(now, 205) || tap(t, A, 30), '먼저 치지 마세요. 상대가 올 때까지 기다리세요.'],
  ['guard', (see, now, t) => tap(t, A, 30), '손을 떼고 기다리세요. 계속 공격하면 상대가 오지 않습니다.'],
  ['punish', () => G, '늦었습니다. 두 번째를 막으면 바로 막기를 떼고 누르세요.'],
  ['punish', (see, now, t) => G | (now.pips[0] === 1 ? tap(t, A) : 0), '막기를 떼야 기본공격이 나갑니다.'],
  ['punish', (see, now) => (now.pips[0] === 3 ? G : 0), '너무 빨리 뗐습니다. 두 번 다 막으세요.'],
  ['punish', (see, now) => (now.players[0].vy < -210 ? A : !now.players[1].act && far(now) < 195 ? J : 0), '두 번 다 막은 다음에 치세요.'],
  ['break', (see, now, t) => near(now, 205) || tap(t, A, 60), '기본공격은 막힙니다. 강공격을 누르세요.'],
  ['break', (see, now, t) => near(now, 205) || tap(t, A, 8), '막기가 다 떨어져서 맞았습니다. 이번에는 강공격으로 뚫으세요.'],
  ['break', (see, now, t) => tap(t, H, 80), '강공격은 짧습니다. 더 다가가서 누르세요.'],
  ['stop', () => 0, '맞기 전에 기본공격을 누르세요. 상대가 붉게 빛날 때입니다.'],
  ['stop', (see, now, t, { m }) => (m.done < 2 ? (doing(now.players[1], 'heavy', 'startup') ? A : 0) : doing(now.players[1], 'heavy') && now.players[1].act.left < 20 ? DA : 0), '앞으로 대시했습니다. 왼쪽을 누른 채 대시하세요.'],
  ['stop', () => G, '강공격은 막기를 뚫습니다. 막지 말고 기본공격을 누르세요.'],
  ['stop', (see, now) => (doing(now.players[1], 'heavy') && now.players[1].act.left < 8 ? A : 0), '조금 늦었습니다. 붉은 빛이 보이면 바로 누르세요.'],
  ['stop', (see, now) => (doing(now.players[1], 'heavy') && now.players[1].act.left < 20 ? L | DA : 0), '잘 피했습니다. 이번에는 기본공격으로 끊어 보세요.'],
  ['wake', () => 0, '기본공격이 옵니다. 막거나, 대시로 굴러 피하세요.'],
  ['wake', (see, now) => (now.down[0] > 20 && now.down[0] < 32 ? G : 0), '너무 빨리 뗐습니다. 일어날 때까지 누르고 계세요.'],
  ['wake', (see, now, t, { m, snap }) => (m.kind.foe === 'attack' ? G : m.go !== undefined && m.t - m.go > 20 ? A : 0), '늦었습니다. 고리가 다 찰 때 누르세요.'],
  ['wake', (see, now, t) => tap(t, A, 4), '쓰러뜨린 쪽이 먼저 움직여서 집니다. 막거나, 대시로 굴러 피하세요.'],
  ['wake', () => G, '강공격은 막을 수 없습니다. 기본공격으로 끊거나, 대시로 굴러 피하세요.'],
  ['wake', (see, now) => (now.down[0] === 30 ? A : 0), '너무 일찍 눌렀습니다. 일어나는 순간에 누르세요.'],
  ['wake', (see, now, t) => tap(t, DA, 4), '그것도 됩니다. 이번에는 알려 준 대로 해 보세요.'],
  ['confirm', (see, now, t) => near(now, 205) || tap(t, A), '막혔을 때 이어 치면 반격당합니다. 멈추세요.'],
  ['confirm', (see, now, t) => near(now, 205) || tap(t, A, 80), '맞았습니다. 이럴 때는 한 번 더 누르세요.'],
  ['whiff', () => 0, '늦었습니다. 헛치는 것을 보면 바로 들어가서 치세요.'],
  ['whiff', (see, now) => near(now, 200), '너무 가까웠습니다. 칼이 닿지 않는 곳에서 기다리세요.'],
  ['duck', () => 0, '뛰는 것이 보이면 바로 아래를 누르고 계세요.'],
  ['duck', () => G, '막아도 됩니다. 이번에는 아래를 눌러 피해 보세요.'],
  ['leap', (see, now, t) => near(now, 205) || tap(t, A), '땅에서 쳤습니다. 먼저 뛰세요.'],
  ['leap', (see, now, t) => R | (now.players[0].grounded ? tap(t, J) : tap(t, A, 4)), '너무 일찍 눌렀습니다. 땅에 닿기 조금 전에 누르세요.'],
  ['leap', (see, now, t) => R | (now.players[0].grounded ? tap(t, J) : now.players[0].vy < -400 ? A : 0), '늦었습니다. 조금 더 일찍 누르세요.'],
  ['hop', () => 0, '상대가 붉게 빛나면 오른쪽을 누른 채 점프하세요.'],
  ['hop', (see, now) => (doing(now.players[1], 'heavy') && now.players[1].act.left < 8 ? R | J : 0), '늦게 뛰었습니다. 붉은 빛이 보이면 바로 뛰세요.'],
  ['hop', (see, now) => (doing(now.players[1], 'heavy', 'startup') ? R | J : R), '잘 뛰어넘었습니다. 땅에 닿기 조금 전에 기본공격도 누르세요.'],
  ['hop', (see, now) => (doing(now.players[1], 'heavy', 'startup') ? A : 0), '그것도 됩니다. 이번에는 뛰어넘어서 치세요.'],
  ['hop', only('heavy', (see, now) => near(now, 200)), '칼이 닿지 않는 곳에서 기다리다가, 상대가 칼을 휘두르면 뛰세요.'],
  ['press', () => 0, ['상대는 막습니다. 강공격으로 뚫으세요.', '상대는 일어나자마자 기본공격을 합니다. 일어나기 전에 치거나, 막고 반격하세요.', '상대는 뒤로 구릅니다. 대시로 따라가서 치세요.']],
];

function reasons() {
  for (const [key, play, want] of REASONS) {
    const said = new Set((Array.isArray(want) ? [1, 2, 3, 4, 5, 6, 7, 8] : SEEDS.slice(0, 2)).flatMap((seed) => [...run(key, play, { seed, teach: false, limit: 1500 }).said]));
    for (const text of [want].flat()) check(`${key}: 까닭을 알린다`, said.has(text), text);
  }
}

// ── 연습 상대 ──

const ROUNDS = 60;
/** 배운 대로 싸우는 사람: 강공격은 끊고, 두 번 막으면 반격하고, 헛치면 치고, 막으면 뚫고, 맞은 것을 보고 잇는다 */
function learned(late) {
  return (rand) => {
    let [plan, keep, last] = ['rest', 20, 0];
    const choose = (see, now) => {
      const { far: gap, to, turned } = sight(now, 0);
      const free = isFree(now, 0);
      const foe = see.players[1];
      const face = turned ? to : 0;
      if (now.down[0]) {
        [plan, keep] = ['guard', 40];
        return G;
      }
      if (now.chain[0]) return foe.stun && !see.guarding[1] ? A : 0;
      if (doing(foe, 'heavy', 'startup') && gap < 235) return free ? face | A : 0;
      const open = doing(foe, 'follow', 'recovery') || (!now.guarding[0] && !see.chain[1] && ['attack', 'heavy'].includes(id(foe)) && foe.act.phase === 'recovery');
      if (open && gap < 238) return free ? face | A : 0;
      if (see.guarding[1] && free && gap < 260 && keep < 20) return gap > 185 ? to : face | H;
      if (keep-- > 0) return plan === 'guard' ? G : plan === 'near' ? near(now, 200) : 0;
      if (!free) return 0;
      if (gap > 225 || turned) {
        [plan, keep] = ['near', 12];
        return to;
      }
      const r = rand();
      [plan, keep] = r < 0.4 ? ['hit', 30] : r < 0.85 ? ['guard', 45] : ['rest', 12];
      return { hit: face | A, guard: G, rest: 0 }[plan];
    };
    return (see, now) => {
      last = choose(see, now) & ~(last & (A | H | DA));
      return last;
    };
  };
}
const same = (play) => () => play;
/** [이름, 사람, 이겨야 할 비율의 범위, 반응] */
const RIVALS = [
  ['가만히', same(() => 0), 0, 0],
  ['막기만', same(() => G), 0, 0],
  ...[6, 12, 30].flatMap((n) => [
    [`제자리 연타 ${n}`, same((see, now, t) => (t % n < 3 ? A : 0)), 0, 0.5],
    [`다가가며 연타 ${n}`, same((see, now, t) => sight(now, 0).to | (t % n < 3 ? A : 0)), 0, 0.5],
    ...[190, 210, 225].map((d) => [`${d}에서 멈춰 연타 ${n}`, same((see, now, t) => near(now, d) || (t % n < 3 ? A : 0)), 0, 0.5]),
  ]),
  ['다가가며 강공격', same((see, now, t) => sight(now, 0).to | tap(t, H)), 0, 0.5],
  ['175에서 강공격', same((see, now, t) => near(now, 175) || tap(t, H)), 0, 0.5],
  ['190에서 강공격 12', same((see, now, t) => near(now, 190) || tap(t, H, 12)), 0, 0.5],
  ['150에서 강공격 30', same((see, now, t) => near(now, 150) || tap(t, H, 30)), 0, 0.5],
  ['뛰며 연타', same((see, now, t) => sight(now, 0).to | J | tap(t, A)), 0, 0.5],
  ...[18, 20, 22].map((late) => [`배운 대로 (반응 ${late})`, learned(late), 0.7, 0.95, late]),
];

function rival([name, make, low, high, late = 0]) {
  let [won, frames] = [0, 0];
  for (let i = 0; i < ROUNDS; i++) {
    const sim = new DuelSim(0);
    const play = make(rng(i * 77 + 5));
    const spar = new Spar(rules, 1, i + 1);
    const seen = [];
    for (let t = 0; t <= rules.ready_frames + rules.round_frames; t++) {
      const now = JSON.parse(sim.snapshot());
      const fight = now.phase === 'fight';
      if (fight) seen.push(now);
      if (now.phase === 'rest') {
        won += now.players[0].hp > now.players[1].hp;
        break;
      }
      sim.tick_local(fight ? play(seen[Math.max(0, seen.length - 1 - late)], now, seen.length) : 0, spar.buttons(now));
    }
    frames += seen.length;
    sim.free();
  }
  const rate = won / ROUNDS;
  const ok = high === 0.5 ? rate < high : rate >= low && rate <= high;
  check(`연습 상대: ${name}`, ok, `${won}/${ROUNDS} (${Math.round(rate * 100)}%), 한 판 ${(frames / ROUNDS / 60).toFixed(0)}초`);
}

// ── 그 밖 ──

/** `gap`에서 온 1타와 2타를 다 막은 뒤, 언제 눌러도 반격이 안 닿으면 false */
function reaches(gap) {
  const lesson = new Lesson(DuelSim, rules, { gap, need: 1, say: '', keys: [], foe: () => 0, watch: () => null }, 1, false);
  const start = sight(lesson.snap, 0).far;
  for (let wait = 10; wait < 40; wait += 2) {
    lesson.open();
    let [both, hit] = [0, false];
    for (let t = 0; t < 140; t++) {
      if (both) both++;
      const foe = t === 10 || (lesson.snap.chain[1] && !both) ? A : 0;
      lesson.run(both > wait ? (both === wait + 2 ? A : 0) : G, foe);
      if (lesson.snap.now.some((e) => e.kind === 'block' && e.skill === 'follow')) both = 1;
      hit ||= lesson.snap.now.some((e) => e.kind === 'hit' && e.who === 1);
    }
    if (hit) return [true, start];
  }
  return [false, start];
}

function rest() {
  for (const [gap, want] of [[170, true], [183, true], [192, false]]) {
    const [hit, start] = reaches(gap);
    check(`간격 ${gap}에서 막은 뒤 반격이 ${want ? '닿는다' : '닿지 않는다'}`, hit === want, `실제 ${start.toFixed(1)}`);
  }
  check('막기는 세 번, 2초마다 돌아온다 (막기 단계의 글)', rules.guard_pips === 3 && rules.guard_regen === 120);
  const at = (key) => ALL.find((l) => l.id === key);
  check('필수 8단계와 더 배우기 5단계', LESSONS.length === 8 && MORE.length === 5 && new Set(ALL.map((l) => l.id)).size === 13);

  // 연습 경기는 이기든 지든 한 라운드로 끝난다
  const lost = run('spar', () => 0, { limit: 5000 });
  check('spar: 져도 끝난다', lost.sec && lost.said.has('졌습니다.'), `${lost.sec?.toFixed(0)}초`);

  // 누르고 있던 공격은 떼었다 누를 때까지 나가지 않는다
  const held = run('string', (see, now) => near(now, 205) || A, { limit: 900 });
  check('string: 누르고만 있으면 넘어가지 않는다', held.sec === null);
  const carried = new Lesson(DuelSim, rules, at('string'), 1);
  let cast = false;
  for (let t = 0; t < 120; t++) {
    carried.tick(A);
    cast ||= Boolean(carried.snap.players[0].act);
  }
  check('장면이 바뀌기 전부터 누르고 있던 공격은 나가지 않는다', !cast);
  carried.tick(0);
  carried.tick(A);
  check('떼었다 누르면 나간다', carried.snap.players[0].act?.id === 'attack');

  // 멈춤: 다른 키로는 풀리지 않고, 멈추기 전부터 누르던 공격도 떼었다 누르면 바로 나간다
  const frozen = new Lesson(DuelSim, rules, at('stop'), 1);
  for (let t = 0; t < 600 && !frozen.frozen; t++) frozen.tick(frozen.m.go === undefined ? 0 : A);
  const { frame } = frozen.snap;
  for (let t = 0; t < 30; t++) frozen.tick(t < 15 ? A : G);
  check('멈춤: 누르고 있거나 다른 키로는 풀리지 않는다', frozen.frozen && frozen.snap.frame === frame && frozen.keys.join() === 'attack');
  frozen.tick(0);
  frozen.tick(A);
  check('멈춤: 알려 준 키를 누르면 이어진다', !frozen.frozen && frozen.snap.players[0].act?.id === 'attack', frozen.snap.players[0].act?.id);

  // 시간이 다 되지 않고, 오래 해내지 못하거나 이어서 실패하면 건너뛰기를 권한다
  const idle = run('string', () => 0, { limit: 2 * MINUTE });
  check('가만히 있으면 장면을 새로 열고 건너뛰기를 권한다', idle.sec === null && idle.stuck && idle.scenes >= 1, `장면 ${idle.scenes}번`);
  const failing = new Lesson(DuelSim, rules, at('guard'), 1, false);
  for (let t = 0; t < MINUTE && failing.fails < 5; t++) failing.tick(0);
  check('다섯 번 이어서 실패하면 건너뛰기를 권한다', failing.stuck && failing.since < 45 * 60);
  const shown = failing.say;
  failing.restart();
  check('다시 시작하면 처음 글로 돌아간다', failing.say !== shown && failing.say === at('guard').say && failing.snap.players[0].hp === rules.hp);

  // 한 판 더와 새 라운드
  const spar = new Spar(rules, 1, 1);
  const snap = JSON.parse(new DuelSim(0).snapshot());
  check('Spar: 경기가 끝나면 한 판 더를 누른다', spar.buttons({ ...snap, phase: 'done' }) === BUTTON.again);
  Object.assign(spar.habit, { id: 'attack', times: 5 });
  spar.buttons({ ...snap, phase: 'ready' });
  check('Spar: 새 라운드에서는 처음부터다', spar.habit.times === 0);
}

const keys = Object.keys(GOOD);
const JOBS = {
  ...Object.fromEntries(RIVALS.map((r) => [`spar ${r[0]}`, () => rival(r)])),
  ...Object.fromEntries(keys.flatMap((key) => [[`${key} 통과`, () => passes(key)], [`${key} 꼼수`, () => blocks(key)]])),
  reasons, rest,
};

if (isMainThread) {
  const only = process.argv[2];
  const queue = Object.keys(JOBS).filter((name) => !only || name.startsWith(only));
  const done = {};
  const size = Math.min(queue.length, availableParallelism());
  const todo = [...queue];
  await Promise.all(Array.from({ length: size }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => (todo.length ? worker.postMessage(todo.shift()) : worker.terminate().then(resolve));
    worker.on('message', ([name, list]) => {
      done[name] = list;
      next();
    });
    worker.on('error', reject);
    next();
  })));
  const list = queue.flatMap((name) => done[name]);
  for (const [name, ok, detail] of list) console.log(ok ? 'ok  ' : 'FAIL', name, detail);
  const failed = list.filter(([, ok]) => !ok).length;
  console.log(failed ? `${failed}개 실패` : `모두 통과 (${list.length}개)`);
  process.exit(failed ? 1 : 0);
}
parentPort.on('message', (name) => {
  results.length = 0;
  JOBS[name]();
  parentPort.postMessage([name, [...results]]);
});
