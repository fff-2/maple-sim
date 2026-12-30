// 패턴 도감의 장면이 설명대로 되는지 브라우저 없이 확인한다.
// 사용법: scripts/build_web.sh 실행 후  node web/tests/patterns.mjs
import { readFileSync } from 'node:fs';
import { describe, findStart, FIRST_HIT, GROUPS, PATTERNS, phasesOf, Player } from '../patterns-data.js';

const pkg = new URL('../pkg/', import.meta.url);
const { initSync, Sim } = await import(new URL('wasm_viewer.js', pkg));
initSync({ module: readFileSync(new URL('wasm_viewer_bg.wasm', pkg)) });

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, detail);
}

const base = JSON.parse(new Sim(1, 'basic').boss_json());

/** 한 장면을 끝까지 돌려 잃은 HP와 해골, 처음 잃은 때, 회복 여부를 돌려준다. */
function run(entry, play) {
  const { boss, start } = findStart(Sim, entry, base);
  const stages = entry.stages(boss);
  const end = stages.reduce((sum, s) => sum + s.frames, 0) + (entry.tail ?? 30);
  const sim = Sim.with_boss(entry.seed ?? 1, 'basic', JSON.stringify(boss));
  const player = new Player(entry.plays[play]);
  let snap = JSON.parse(sim.snapshot());
  let before = null;
  const out = { hp: 0, red: 0, lost: 0, healed: null, redAt: null, first: null, running: true };
  for (let t = 1 - start; t <= end; t++) {
    const [move, crouch, trigger] = t >= 0 ? player.input(t, snap) : [0, false, -1];
    sim.tick(move, crouch, trigger, -1, -1, false);
    snap = JSON.parse(sim.snapshot());
    const now = { hp: snap.player.hp, green: snap.gimmick.green, red: snap.gimmick.red };
    if (t >= 0 && before) {
      const hurt = Math.max(0, before.hp - now.hp);
      const red = Math.max(0, now.red - before.red);
      const lost = before.green + before.red - now.green - now.red;
      if (out.first === null && (hurt || red || lost)) out.first = t;
      out.hp += hurt;
      out.red += red;
      out.lost += lost;
      if (red) out.redAt ??= t;
      if (now.hp > before.hp && now.red < before.red) out.healed = t;
    }
    before = now;
  }
  out.running = snap.outcome === 'running';
  let left = out.first;
  out.stage = out.first === null ? null : stages.find((s) => (left -= s.frames) < 0)?.kind;
  return out;
}

const text = (r) => `HP -${Math.round(r.hp * 100)}%, 빨간 해골 +${r.red}, 잃은 해골 ${r.lost}, 처음 ${r.first}`;
const pattern = (id) => base.patterns.find((p) => p.id === id);
/** 여러 번 맞는 장면에서 모두 맞았을 때 잃는 HP */
const FULL = {
  fragments: base.gimmick.threads.fragments.damage,
  bind: pattern('bind_volley').damage + pattern('bind_swing').damage,
  spinning_slash: pattern('spinning_slash').damage + pattern('spinning_slash').shots[0].damage,
};
for (const entry of PATTERNS) {
  const { name, facts } = describe(entry, base);
  const { dodge, hit, watch } = Object.fromEntries(Object.keys(entry.plays).map((k) => [k, run(entry, k)]));
  check(`${name}: 이름과 수치가 있다`, name && facts.length >= 2 && facts.every(([k, v]) => k && v && !/NaN|undefined/.test(v)));
  const [from, to] = phasesOf(entry, base);
  check(`${name}: 페이즈`, from >= 0 && from <= to && to <= 3, `${from + 1}~${to + 1}`);
  if (hit) {
    check(`${name}: 맞는 모습에서는 맞는다`, hit.hp + hit.red > 0 && hit.running, text(hit));
    check(`${name}: 판정 단계에서 맞는다`, ['active', 'stun'].includes(hit.stage), hit.stage ?? '');
    // 안개는 나오는 동안 조금 닳고, 영혼 조각은 실에 맞은 다음의 이야기다
    const spared = { mist: dodge.hp < hit.hp / 4, fragments: dodge.hp === 0 }[entry.id] ?? (dodge.hp + dodge.red === 0);
    check(`${name}: 피하는 모습에서는 피한다`, spared && dodge.running, text(dodge));
  }
  if (entry.id in FULL) check(`${name}: 모두 맞는다`, Math.abs(hit.hp - FULL[entry.id]) < 1e-3, text(hit));
  if (['fragments', 'altar'].includes(entry.id)) {
    const { redAt } = hit ?? watch;
    check(`${name}: 단계 막대와 실에 맞는 때가 같다`, redAt === FIRST_HIT, `${redAt}`);
  }
  check(`${name}: 맞는 장면에만 그 안내가 있다`, Boolean(entry.hit) === Boolean(hit));
  if (watch) check(`${name}: 끝까지 싸우고 있다`, watch.running, text(watch));
  if (entry.id === 'altar') {
    const stages = entry.stages(base);
    const freed = stages.slice(0, -1).reduce((sum, s) => sum + s.frames, 0);
    check('제단: 해제 단계가 끝날 때 회복된다', watch.healed !== null && Math.abs(watch.healed - freed) <= 3, `${watch.healed}, 막대 ${freed}`);
  }
  if (entry.id === 'scythe') check('영혼베기: 빨간 해골만 잃는다', watch.lost === 1 && watch.hp === 0 && watch.stage === 'active');
}

// 보스와 소환수의 피해를 주는 패턴이 빠짐없이 있다
const shown = new Set([...PATTERNS.map((p) => p.source), 'bind_swing']);
const all = [...base.patterns, ...base.minions.flatMap((m) => m.patterns)].filter((p) => p.damage > 0);
check('빠진 공격이 없다', all.every((p) => shown.has(p.id)), all.filter((p) => !shown.has(p.id)).map((p) => p.id).join());
check('모두 묶음에 들어 있다', PATTERNS.every((p) => GROUPS.some((g) => g.id === p.group)));

console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
