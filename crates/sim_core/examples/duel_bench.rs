//! 대전 환경의 처리량: 무작위 행동 + 관측. 판단은 배우는 자리마다 센다.
//! 사용법: cargo run --release -p sim_core --example duel_bench [스레드 수]
use sim_core::duel::{DuelConfig, BOTH};
use sim_core::duel_bot::Style;
use sim_core::duel_env::{DuelEnv, EnvOpts, FoeDef, DUEL_ACTS, DUEL_FULL, SKIP};
use sim_core::world::SimRng;
use std::{hint::black_box, sync::Arc, time::Instant};

/// 환경 1,024개를 학습처럼 번갈아 진행한다.
fn play(threads: u64, with_bot: bool) -> f64 {
    const ENVS: u64 = 1024;
    const STEPS: u32 = 400;
    let cfg = Arc::new(DuelConfig::builtin());
    let foes = Style::ALL.map(|style| FoeDef {
        style,
        late: [14, 24],
        weight: 1.0,
    });
    let opts = EnvOpts {
        gamma: 0.995,
        late: [16, 16],
        varied: 0.4,
    };
    let t = Instant::now();
    std::thread::scope(|scope| {
        for k in 0..threads {
            let (cfg, foes) = (&cfg, &foes);
            scope.spawn(move || {
                let mut envs: Vec<DuelEnv> = (k..ENVS)
                    .step_by(threads as usize)
                    .map(|i| DuelEnv::new(cfg.clone(), i, with_bot, foes, opts))
                    .collect();
                let mut rng = SimRng::new(k);
                let mut full = [0.0; DUEL_FULL];
                for _ in 0..STEPS {
                    for env in &mut envs {
                        let acts = BOTH.map(|_| rng.int(0, DUEL_ACTS as u32 - 1) as u8);
                        black_box(env.step(acts, foes));
                        for seat in &env.seats[..if with_bot { 1 } else { 2 }] {
                            seat.full(&mut full);
                            black_box(&full);
                        }
                    }
                }
            });
        }
    });
    let learners = if with_bot { 1.0 } else { 2.0 };
    ENVS as f64 * STEPS as f64 * learners / t.elapsed().as_secs_f64()
}

fn main() {
    let threads = std::env::args()
        .nth(1)
        .map_or(1, |a| a.parse().expect("스레드 수"));
    for (name, with_bot) in [("셀프 플레이", false), ("봇 상대", true)] {
        let speed = play(threads, with_bot);
        println!(
            "{name} (스레드 {threads}): 초당 판단 {:.0}만, 틱 {:.0}만",
            speed / 1e4,
            speed * SKIP as f64 / if with_bot { 1e4 } else { 2e4 }
        );
    }
}
