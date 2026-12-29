//! 고정 시드·입력으로 돌린 기록을 JSON으로 출력한다. `tests/determinism.mjs`가 WASM에서 재생해 비교한다.
use serde_json::{json, Value};
use sim_core::{world::SimRng, NUM_ACTIONS};
use wasm_viewer::Sim;

const FRAMES: u32 = 36_000;
const EVERY: u32 = 300;

/// `mode`는 `manual`(무작위 입력), `policy`(규칙 기반 봇), `ai`(학습된 AI).
fn run(class: &str, seed: u32, mode: &str) -> Value {
    let mut sim = Sim::new(seed, class).unwrap();
    if mode == "ai" {
        sim.set_damage_mult(3.0);
        sim.reset(seed);
        sim.load_ai(include_bytes!("../../../web/ai/basic.bin"))
            .unwrap();
    }
    let mut rng = SimRng::new(seed as u64 + 1000);
    let (mut inputs, mut checks) = (Vec::new(), Vec::new());
    let (mut dir, mut crouch, mut hold) = (0, false, -1);
    for f in 1..=FRAMES {
        if mode == "manual" {
            if f % 20 == 1 {
                dir = rng.int(0, 2) as i32 - 1;
                crouch = rng.int(0, 9) == 0;
            }
            let trigger = if f % 5 == 0 {
                rng.int(3, NUM_ACTIONS as u32 - 1) as i32
            } else {
                -1
            };
            let skill = if f % 7 == 0 {
                rng.int(0, 45) as i32
            } else {
                -1
            };
            if skill >= 0 {
                hold = skill;
            }
            let float = f / 90 % 2 == 0;
            sim.tick(dir, crouch, trigger, skill, hold, float);
            inputs.push(json!([dir, crouch, trigger, skill, hold, float]));
        } else if mode == "ai" {
            sim.tick_ai();
        } else {
            sim.tick_policy();
        }
        if f % EVERY == 0 {
            checks.push(json!({"frame": f, "snapshot": sim.snapshot()}));
        }
        if !sim.snapshot().contains("\"outcome\":\"running\"") {
            checks.push(json!({"frame": f, "snapshot": sim.snapshot()}));
            break;
        }
    }
    json!({"class": class, "seed": seed, "mode": mode, "inputs": inputs, "checks": checks})
}

fn main() {
    let runs: Vec<Value> = ["adele", "basic"]
        .iter()
        .flat_map(|c| (0..5).flat_map(move |s| [run(c, s, "manual"), run(c, s, "policy")]))
        .chain((0..5).map(|s| run("basic", s, "ai")))
        .collect();
    println!("{}", json!(runs));
}
