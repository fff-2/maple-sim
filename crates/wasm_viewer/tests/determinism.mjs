// 네이티브 기록을 WASM으로 재생해 스냅샷 JSON이 완전히 같은지 확인한다.
// 사용법: cargo run --release -p wasm_viewer --example trace > trace.json
//         node crates/wasm_viewer/tests/determinism.mjs trace.json
import { readFileSync } from 'node:fs';

const pkg = new URL('../../../web/pkg/', import.meta.url);
const { initSync, DuelSim, Sim } = await import(new URL('wasm_viewer.js', pkg));
initSync({ module: readFileSync(new URL('wasm_viewer_bg.wasm', pkg)) });

let bad = 0;
for (const { class: job, seed, mode, inputs, checks } of JSON.parse(readFileSync(process.argv[2], 'utf8'))) {
  const sim = mode.startsWith('duel') ? new DuelSim(0) : new Sim(seed, job);
  if (mode === 'ai') {
    sim.set_damage_mult(3);
    sim.reset(seed);
    sim.load_ai(readFileSync(new URL('../../../web/ai/basic.bin', import.meta.url)));
  }
  if (mode === 'duel_ai') {
    sim.load_ai(readFileSync(new URL('../../../web/ai/duel.bin', import.meta.url)));
    sim.set_pilot(0, 2, 14, 4, seed);
    sim.set_pilot(1, [1, 2][seed % 2], 20, 0, seed + 1);
  }
  let frame = 0;
  let mismatch = null;
  for (const check of checks) {
    for (; frame < check.frame; frame++) {
      if (mode === 'manual') sim.tick(...inputs[frame]);
      else if (mode === 'duel_ai') sim.tick_play(0);
      else if (mode === 'duel') sim.tick_local(...inputs[frame]);
      else if (mode === 'ai') sim.tick_ai();
      else sim.tick_policy();
    }
    if (sim.snapshot() !== check.snapshot) {
      mismatch = { frame, native: check.snapshot, wasm: sim.snapshot() };
      break;
    }
  }
  const { outcome, wins } = JSON.parse(sim.snapshot());
  console.log(`${job} seed ${seed} ${mode}: ${mismatch ? 'MISMATCH' : 'same'} (${frame} frames, ${checks.length} checks, ${outcome ?? `대전 ${wins.join(':')}`})`);
  if (mismatch) {
    console.log(mismatch);
    bad++;
  }
}
process.exit(bad ? 1 : 0);
