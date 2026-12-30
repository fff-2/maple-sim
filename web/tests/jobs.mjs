// 직업 도감의 장면이 설명대로 되는지 브라우저 없이 확인한다.
// 사용법: scripts/build_web.sh 실행 후  node web/tests/jobs.mjs [-v]
import { readFileSync } from 'node:fs';
import { BIND_HIT, JOBS, SLASH_HIT, SWING_HIT } from '../jobs-data.js';
import { findStart, LEAD, Player } from '../scene-kit.js';
import { cooldownOf, factsOf } from '../skill-facts.js';
import { SKILL_TEXT } from '../skill-text.js';

const pkg = new URL('../pkg/', import.meta.url);
const { initSync, Sim } = await import(new URL('wasm_viewer.js', pkg));
initSync({ module: readFileSync(new URL('wasm_viewer_bg.wasm', pkg)) });

const verbose = process.argv.includes('-v');
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  if (!ok || verbose) console.log(ok ? 'ok  ' : 'FAIL', name, detail);
}
const broken = (v) => /NaN|undefined|null|\[object/.test(v);

const boss = JSON.parse(new Sim(1, 'basic').boss_json());
/** 도감에 없는 스킬과 그 이유 */
const HIDDEN = { bloom_combo: 'AI의 행동 하나로 묶으려고 만든 것이라 키도 칸도 없다' };

/** 장면을 끝까지 돌려 보이는 구간에 일어난 일을 모은다. */
function run(job, entry, play) {
  const { boss: b, start } = findStart(Sim, entry, boss, job.id);
  const sim = Sim.with_boss(entry.seed ?? 1, job.id, JSON.stringify(b));
  const cls = JSON.parse(sim.class_json());
  const length = entry.stages(cls).reduce((sum, s) => sum + s.frames, 0);
  const player = new Player(entry.plays[play], cls.skills);
  const id = (e) => cls.skills[e.skill].id;
  const out = {
    refused: [], silent: [], started: [], damage: {}, hits: [], bound: null, stun: 0, stunAt: null, freed: null, shield: 0,
    ymax: 0, xs: [], swords: 0, lost: 0, float: 0, crouch: 0,
  };
  let snap = JSON.parse(sim.snapshot());
  for (let t = 1 - start; t <= length + 40; t++) {
    if (t > length) {
      // 되풀이하기 전의 짧은 여유. 누를 것은 남아 있지 않다.
      sim.tick(...player.input(t, snap));
      snap = JSON.parse(sim.snapshot());
      continue;
    }
    const input = player.input(t, snap);
    const pressed = input[3];
    if (input[2] >= 0 && !sim.mask()[input[2]]) out.refused.push(`동작 ${input[2]}@${t}`);
    if (pressed >= 0 && !sim.skill_mask()[pressed]) out.refused.push(`${cls.skills[pressed].id}@${t}`);
    sim.tick(...input);
    const events = JSON.parse(sim.events());
    const now = JSON.parse(sim.snapshot());
    if (pressed >= 0) {
      const steps = cls.skills[pressed].sequence ?? [];
      const own = (k) => k === pressed || steps.includes(cls.skills[k].id);
      if (!events.some((e) => e.type === 'skill_started' && own(e.skill))) out.silent.push(`${cls.skills[pressed].id}@${t}`);
    }
    for (const e of events) {
      if (['skill_started', 'auto_cast'].includes(e.type) && t >= -LEAD) out.started.push([id(e), t, e.type]);
      if (e.type === 'player_hit') out.hits.push(t);
      if (e.type === 'boss_bound') out.bound ??= t;
    }
    if (t >= 0) {
      now.damage_by_source.forEach((v, i) => {
        if (v > snap.damage_by_source[i]) (out.damage[i] ??= []).push([t, v - snap.damage_by_source[i]]);
      });
      const p = now.player;
      out.stun += p.stun > 0;
      if (p.stun > 0) out.stunAt ??= t;
      if (p.stun === 0 && snap.player.stun > 0) out.freed ??= t;
      out.lost += Math.max(0, snap.player.hp - p.hp);
      out.shield = Math.max(out.shield, p.shield);
      out.ymax = Math.max(out.ymax, p.y);
      out.xs.push(p.x);
      out.float += p.float_left > 0;
      out.crouch += p.crouching;
      out.swords = Math.max(out.swords, now.swords.filter(Boolean).length);
    }
    snap = now;
  }
  out.running = snap.outcome === 'running';
  out.skullsSafe = snap.gimmick.red === 0;
  const sources = JSON.parse(sim.sources_json());
  const own = cls.skills.find((s) => s.id === entry.skill);
  // 피해가 기록되는 이름: 스킬 이름과 강화된 타격의 이름
  const labels = own ? [own.name, ...(own.effects ?? []).map((e) => e.empowered?.dmg.label).filter(Boolean)] : [];
  out.own = Object.entries(out.damage).filter(([i]) => labels.includes(sources[i])).flatMap(([, v]) => v).sort((x, y) => x[0] - y[0]);
  out.sources = Object.entries(out.damage).map(([i, v]) => `${sources[i]} ${v[0][0]}~${v.at(-1)[0]}x${v.length}`);
  sim.free();
  return out;
}

const hurts = (s) => (s.effects ?? []).some((e) => e.dmg);
const show = (r) => `피격 ${r.hits} HP -${Math.round(r.lost * 100)}% 굳음 ${r.stun} (${r.stunAt}~${r.freed}) x ${Math.round(r.xs[0])}→${Math.round(r.xs.at(-1))} y ${Math.round(r.ymax)} 묶음 ${r.bound} | ${r.sources.join(', ')}`;

for (const job of JOBS) {
  const cls = JSON.parse(new Sim(1, job.id).class_json());
  const results = {};
  const ids = job.entries.map((e) => e.id);
  check(`${job.id}: id가 겹치지 않는다`, new Set(ids).size === ids.length);
  for (const t of job.traits) {
    const text = [t.text].flat(2);
    const links = [...text.join().matchAll(/\[(.*?)\]/g)].map((m) => m[1]);
    check(`${job.id}: 기본 운영 ${t.name}`, t.name && text.length && text.every((s) => s && !/\d/.test(s)) && links.every((id) => ids.includes(id)), links.join());
  }
  check(`${job.id}: 소개`, job.intro);
  for (const g of job.groups) {
    const count = job.entries.filter((e) => e.group === g.id).length;
    check(`${job.id}: ${g.name} 묶음`, count > 0 && count <= 10, `${count}개`);
  }
  check(`${job.id}: 모두 묶음에 들어 있다`, job.entries.every((e) => job.groups.some((g) => g.id === e.group)));
  const missing = cls.skills.filter((s) => !(s.id in HIDDEN) && !job.entries.some((e) => e.skill === s.id)).map((s) => s.id);
  check(`${job.id}: 빠진 스킬이 없다`, missing.length === 0, missing.join());

  for (const entry of job.entries) {
    const def = cls.skills.find((s) => s.id === entry.skill);
    const name = `${job.id}/${entry.id}`;
    const text = def ? SKILL_TEXT[job.id]?.[def.id] : entry;
    check(`${name}: 설명이 있다`, text?.line && text.more && !broken(text.line + text.more));
    check(`${name}: 쓰는 법이 있다`, entry.how.length >= 1 && entry.how.length <= 3 && entry.how.every((h) => h && !broken(h)));
    check(`${name}: 글에 숫자를 적지 않는다`, !/\d/.test([...entry.how, entry.note].join()));
    if (def) {
      const facts = factsOf(def, cls);
      check(`${name}: 수치`, facts.length <= 4 && facts.every(([k, v]) => k && v && !broken(k + v)), JSON.stringify(facts));
      check(`${name}: 쿨타임`, !broken(cooldownOf(def)) && Boolean(cooldownOf(def)) === Boolean(def.cooldown || def.charges), cooldownOf(def));
    } else check(`${name}: 이름이 있다`, entry.name);
    const stages = entry.stages(cls);
    check(`${name}: 단계`, stages.every((s) => s.name && Number.isInteger(s.frames) && s.frames > 0 && ['cast', 'strike', 'rest'].includes(s.kind)), stages.map((s) => `${s.name} ${s.frames}`).join(', '));
    const length = stages.reduce((sum, s) => sum + s.frames, 0);
    check(`${name}: 단계의 합이 길이와 같다`, entry.length === undefined || entry.length === length);
    check(`${name}: 비교하는 장면에만 이름이 있다`, Object.keys(entry.plays).length === 1 ? !entry.playNames : Object.keys(entry.plays).every((k) => entry.playNames?.[k]));

    for (const play of Object.keys(entry.plays)) {
      const r = run(job, entry, play);
      (results[entry.id] ??= {})[play] = r;
      check(`${name} ${play}: 누르면 나간다`, r.refused.length + r.silent.length === 0, `거절 ${r.refused} 무시 ${r.silent}`);
      check(`${name} ${play}: 끝까지 싸우고 있다`, r.running && r.skullsSafe, show(r));
    }
    const { use } = results[entry.id];
    if (def) check(`${name}: 이 스킬이 나간다`, def.sequence || use.started.some(([id]) => id === def.id));
    if (def && hurts(def)) {
      check(`${name}: 보이는 동안 피해를 준다`, use.own.length > 0, show(use));
      // 막대의 첫 타격 칸이 시작될 때 처음 맞는다
      let at = 0;
      for (const s of stages) { if (s.kind === 'strike') break; at += s.frames; }
      if (use.own.length) check(`${name}: 막대의 타격과 맞는 때가 같다`, Math.abs(use.own[0][0] - at) <= 6, `맞음 ${use.own[0][0]}, 막대 ${at}`);
    }
  }

  const { walk, jump, air_jump: air, up_jump: up, crouch } = Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.use]));
  const reach = (r) => Math.max(...r.xs) - r.xs[0];
  check(`${job.id}: 걷기는 갔다가 돌아온다`, reach(walk) > 100 && Math.abs(walk.xs.at(-1) - walk.xs[0]) < 30, show(walk));
  check(`${job.id}: 공중 점프는 멀리, 윗점프는 높이`, reach(air) > 300 && up.ymax > jump.ymax * 2 && jump.ymax > 0, `${reach(air)} ${jump.ymax} ${up.ymax}`);
  check(`${job.id}: 엎드린다`, crouch.crouch > 50);
  const dash = results[job.id === 'basic' ? 'dash' : 'glint'].use;
  check(`${job.id}: 보스를 지나갔다가 돌아온다`, reach(dash) > 200 && dash.xs.at(-1) - dash.xs[0] < 60 && dash.lost === 0, show(dash));

  for (const id of ['guard', 'dike']) {
    const { use, plain } = results[id] ?? {};
    if (!use) continue;
    check(`${job.id}/${id}: 막는다`, use.lost === 0 && use.stun === 0 && use.xs.every((x) => x === use.xs[0]), show(use));
    check(`${job.id}/${id}: 안 쓰면 맞는다`, plain.lost > 0 && plain.stun > 0 && plain.hits[0] === SLASH_HIT, show(plain));
  }
  if (job.id !== 'adele') continue;

  const { bloom, body_of_steel: steel, will_of_erda: erda, lef_will: lef, nobility, feather, blink, order } = results;
  const total = (r) => r.own.reduce((sum, [, v]) => sum + v, 0);
  check('블로섬: 모으지 않으면 훨씬 약하다', total(bloom.plain) < total(bloom.use) / 3, `${total(bloom.plain)} / ${total(bloom.use)}`);
  const one = cls.skills.find((s) => s.id === 'bloom').effects[0].dmg;
  const unit = one.percent * one.hits / cls.unit_percent;
  check('블로섬: 여섯 자루가 모두 맞는다', Math.abs(total(bloom.use) / unit - (1 + 5 * cls.skills.find((s) => s.id === 'bloom').effects[0].repeat_mult)) < 0.4, `${total(bloom.use) / unit}배`);
  check('오더: 여섯 자루가 된다', order.use.swords === 6);
  for (const id of ['squall', 'erda_nova', 'styx']) check(`${id}: 묶어서 베기를 막는다`, results[id].use.lost === 0 && results[id].use.own.length > 0, show(results[id].use));
  check('바디 오브 스틸: 맞지만 굳지도 밀리지도 않는다', steel.use.lost > 0 && steel.use.stun === 0 && Math.abs(steel.use.xs.at(-1) - steel.use.xs[0]) < 1, show(steel.use));
  check('바디 오브 스틸: 안 쓰면 굳고 밀린다', steel.plain.hits[0] === SLASH_HIT && steel.plain.stun > 0 && Math.abs(steel.plain.xs.at(-1) - steel.plain.xs[0]) > 50, show(steel.plain));
  for (const [id, r] of [['에르다의 의지', erda], ['레프 용사의 의지', lef]]) {
    check(`${id}: 묶인 것이 풀린다`, r.use.stunAt === BIND_HIT && r.use.freed === 100 && (r.plain.freed ?? Infinity) > 100, `${show(r.use)} / ${show(r.plain)}`);
  }
  const pushed = (r) => Math.abs(r.xs.at(-1) - r.xs[0]) > 50;
  check('의지: 에르다는 낫에도 밀리지 않고 레프는 밀린다', !pushed(erda.use) && pushed(lef.use) && erda.use.hits[1] === SWING_HIT, `${show(erda.use)} / ${show(lef.use)}`);
  check('노빌리티: 보호막이 생겨 덜 잃는다', nobility.use.shield > 0 && nobility.use.lost < erda.plain.lost, `${show(nobility.use)} / ${show(erda.plain)}`);
  const jumps = feather.use.xs.slice(1).map((x, i) => feather.use.xs[i] - x);
  check('페더: 한 번에 뒤로 옮겨 간다', Math.max(...jumps) > 400 && jumps.filter((d) => d > 1).length === 1, show(feather.use));
  check('블링크: 공중에 떠 있다', blink.use.float > 100 && blink.use.sources.length > 0, show(blink.use));
  check('블링크: 땅에서는 자리가 바뀐다', blink.plain.ymax === 0 && Math.abs(blink.plain.xs.at(-1) - blink.plain.xs[0]) > 200, show(blink.plain));
  for (const id of ['burst', 'semi_burst']) {
    const steps = cls.skills.find((s) => s.id === id).sequence;
    const went = new Set(results[id].use.started.map(([k]) => k));
    check(`${id}: 모든 단계가 나간다`, steps.every((k) => went.has(k)), steps.filter((k) => !went.has(k)).join());
    const ends = results[id].use.started.filter(([k]) => steps.includes(k)).map(([k, t]) => `${k}@${t}`);
    if (verbose) console.log('    ', ends.join(' '));
  }
  for (const [auto, buff] of [['aura_wave', 'aura_weapon'], ['spell_storm', 'overdrive']]) {
    check(`${buff}: 켜고 때리면 ${auto}가 나간다`, results[buff].use.started.some(([k]) => k === auto) && results[auto].use.started.some(([k, t]) => k === auto && t >= 0));
  }
}

console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
