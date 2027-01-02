//! 고정 시드·입력으로 돌린 기록을 JSON으로 출력한다. `tests/determinism.mjs`가 WASM에서 재생해 비교한다.
use serde_json::{json, Value};
use sim_core::{world::SimRng, NUM_ACTIONS};
use wasm_viewer::{DuelSim, Sim};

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

/// 두 쪽 모두 무작위 버튼을 누르는 대전
fn duel(seed: u32) -> Value {
    let mut sim = DuelSim::new(0);
    let mut rng = SimRng::new(seed as u64 + 2000);
    let (mut inputs, mut checks) = (Vec::new(), Vec::new());
    let mut held = [0; 2];
    for f in 1..=FRAMES / 2 {
        for b in &mut held {
            if rng.int(0, 8) == 0 {
                *b = rng.int(0, 1023) & rng.int(0, 1023);
            }
        }
        sim.tick_local(held[0], held[1]);
        inputs.push(json!(held));
        if f % EVERY == 0 {
            checks.push(json!({"frame": f, "snapshot": sim.snapshot()}));
        }
    }
    json!({"class": "basic", "seed": seed, "mode": "duel", "inputs": inputs, "checks": checks})
}

/// 학습한 AI와 봇, AI끼리의 대전
fn duel_ai(seed: u32) -> Value {
    let mut sim = DuelSim::new(0);
    sim.load_ai(include_bytes!("../../../web/ai/duel.bin"))
        .unwrap();
    let foe = [1, 2][seed as usize % 2];
    assert!(sim.set_pilot(0, 2, 14, 4, seed) && sim.set_pilot(1, foe, 20, 0, seed + 1));
    let mut checks = Vec::new();
    for f in 1..=7_200 {
        sim.tick_play(0);
        if f % 60 == 0 {
            checks.push(json!({"frame": f, "snapshot": sim.snapshot()}));
        }
    }
    json!({"class": "basic", "seed": seed, "mode": "duel_ai", "inputs": [], "checks": checks})
}

fn main() {
    let runs: Vec<Value> = ["adele", "basic"]
        .iter()
        .flat_map(|c| (0..5).flat_map(move |s| [run(c, s, "manual"), run(c, s, "policy")]))
        .chain((0..5).map(|s| run("basic", s, "ai")))
        .chain((0..5).map(duel))
        .chain((0..6).map(duel_ai))
        .collect();
    println!("{}", json!(runs));
}
