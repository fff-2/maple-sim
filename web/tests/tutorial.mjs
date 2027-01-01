// 튜토리얼의 단계마다 시킨 대로 하면 넘어가고, 시킨 대로 하지 않으면 넘어가지 않는지 브라우저 없이 확인한다.
// 사용법: scripts/build_web.sh 실행 후  node web/tests/tutorial.mjs
import { readFileSync } from 'node:fs';
import { Lesson, STEPS } from '../game/tutorial.js';

const pkg = new URL('../pkg/', import.meta.url);
const { initSync, Sim } = await import(new URL('wasm_viewer.js', pkg));
initSync({ module: readFileSync(new URL('wasm_viewer_bg.wasm', pkg)) });

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, detail);
}

const [JUMP, UP_JUMP, INTERACT] = [3, 4, 9];
const SKILLS = JSON.parse(new Sim(1, 'basic').class_json()).skills.map((s) => s.id);
const [ATTACK, DASH, GUARD] = ['attack', 'dash', 'guard'].map((id) => SKILLS.indexOf(id));
const LIMIT = 60 * 60;

/** 한 단계를 `play`대로 한다. 넘어갈 때까지의 초(못 넘어가면 null), 다시 한 횟수, 나온 글을 돌려준다. */
function run(id, play, { seed = 1, mult = 1.5, limit = LIMIT } = {}) {
  const sim = new Sim(seed, 'basic');
  sim.set_damage_mult(mult);
  sim.set_level('easy');
  sim.reset(seed);
  const index = STEPS.findIndex((s) => s.id === id);
  const boss = JSON.stringify(STEPS[index].scene(JSON.parse(sim.boss_json())));
  if (!sim.set_boss(boss)) throw new Error(`${id}: 쓸 수 없는 보스`);
  sim.reset(seed);
  const lesson = new Lesson(index);
  let snap = JSON.parse(sim.snapshot());
  const said = new Set([lesson.say]);
  let again = 0;
  let memory = {};
  for (let t = 0; t < limit; t++) {
    const { move = 0, press = -1, skill = -1 } = play(snap, memory) ?? {};
    sim.tick(move, false, press, skill, -1, false);
    const events = JSON.parse(sim.events());
    snap = JSON.parse(sim.snapshot());
    const turn = lesson.tick(snap, events);
    said.add(lesson.say);
    if (turn === 'next') return { time: t / 60, again, said };
    if (turn === 'again') {
      again++;
      lesson.restart(lesson.say);
      sim.reset(seed);
      snap = JSON.parse(sim.snapshot());
      memory = {};
    }
  }
  return { time: null, again, said };
}

const still = () => null;
const walk = (x, to) => (Math.abs(to - x) < 8 ? 0 : Math.sign(to - x));
const telegraph = ({ boss: { actor } }, after) => actor.phase === 'telegraph' && actor.left <= after;

/** 지금 걸린 실이 바닥 근처에서 닿지 않는 가장 가까운 자리 */
function gap({ player, gimmick }) {
  const lines = gimmick.threads.filter(Boolean).map((t) => t.x_bottom);
  const safe = (x) => lines.every((l) => Math.abs(l - x) > 45);
  for (let d = 0; d < 600; d += 4) for (const x of [player.x - d, player.x + d]) if (x > 30 && x < 1760 && safe(x)) return x;
  return player.x;
}

const good = {
  attack: ({ player, boss }) => (boss.actor.x - player.x > 180 ? { move: 1 } : { skill: ATTACK }),
  jump: ({ player, frame }) => (frame % 12 === 0 && (player.grounded || !player.air_jump_used) ? { press: JUMP } : null),
  up_jump: ({ player }) => (player.grounded ? { press: JUMP } : player.vy < 300 && !player.up_jump_used ? { press: UP_JUMP } : null),
  behind: (snap) => (telegraph(snap, 50) && (snap.player.x - snap.boss.actor.x) * snap.boss.actor.facing > 0
    ? { move: snap.boss.actor.x > snap.player.x ? 1 : -1, skill: DASH } : null),
  guard: (snap) => (telegraph(snap, 25) ? { skill: GUARD } : null),
  threads: (snap) => ({ move: walk(snap.player.x, gap(snap)) }),
  altar: ({ player, gimmick: { altar }, frame }) => altar && (Math.abs(altar.x - player.x) > 40
    ? { move: walk(player.x, altar.x) } : { press: frame % 4 === 0 ? INTERACT : -1 }),
};

let total = 0;
for (const { id } of STEPS) {
  const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => run(id, good[id], { seed }));
  const times = runs.map((r) => r.time);
  check(`${id}: 시킨 대로 하면 넘어간다`, times.every((s) => s !== null), times.map((s) => s?.toFixed(1)).join(' '));
  check(`${id}: 가만히 있으면 넘어가지 않는다`, [1, 2, 3].every((seed) => run(id, still, { seed }).time === null));
  total += Math.max(...times);
}
check('다 하는 데 2분이 걸리지 않는다', total < 120, `${total.toFixed(0)}초`);

const behind = run('behind', (snap) => (telegraph(snap, 25) ? { skill: GUARD } : null), { limit: 1500 });
check('behind: 무적으로 막으면 넘어가지 않는다', behind.time === null);
check('up_jump: 공중 점프로는 넘어가지 않는다', run('up_jump', good.jump, { limit: 900 }).time === null);
const far = run('behind', () => ({ move: -1 }), { limit: 900 });
check('behind: 멀리 가면 가까이 가라고 한다', far.time === null && [...far.said].some((s) => s.includes('너무 멉니다')));
const late = run('guard', still, { limit: 900 });
check('guard: 맞으면 다시 한다', late.again > 0 && [...late.said].some((s) => s.includes('조금 더 일찍')));
const blocked = run('threads', (s) => (s.gimmick.threads.some((t) => t && t.delay < 5) ? { skill: GUARD } : null), { limit: 1200 });
check('threads: 무적으로 막은 실은 세지 않는다', blocked.time === null && [...blocked.said].some((s) => s.includes('무적 없이')));
const cut = run('altar', still, { limit: 3900 });
check('altar: 두면 영혼베기에 잃거나 다시 한다', cut.time === null);
for (const mult of [0.1, 10]) check(`attack: 데미지 ${mult}배에서도 넘어간다`, run('attack', good.attack, { mult }).time !== null);

console.log(failed ? `실패 ${failed}개` : '모두 통과');
process.exit(failed ? 1 : 0);
