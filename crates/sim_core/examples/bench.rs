//! 단일 스레드 처리량: 무작위 유효 액션 + 관측 + 마스크.
use sim_core::{world::SimRng, ActionId, Config, Outcome, SimEnv, NUM_ACTIONS};
use std::{hint::black_box, sync::Arc, time::Instant};

fn main() {
    const STEPS: u32 = 3_000_000;
    let mut env = SimEnv::new(Arc::new(Config::default_adele_hilla()), 0);
    let mut rng = SimRng::new(1);
    let mut episodes = 0u64;
    let t = Instant::now();
    for _ in 0..STEPS {
        let mask = env.action_mask();
        let mut i = rng.int(0, NUM_ACTIONS as u32 - 1) as usize;
        while !mask[i] {
            i = (i + 1) % NUM_ACTIONS;
        }
        black_box(env.step(ActionId::ALL[i]));
        black_box(env.obs());
        if env.outcome != Outcome::Running {
            episodes += 1;
            env.reset(episodes);
        }
    }
    let s = t.elapsed().as_secs_f64();
    println!(
        "{STEPS} 스텝 / {s:.2}초 = {:.0} SPS ({episodes} 에피소드)",
        STEPS as f64 / s
    );
}
