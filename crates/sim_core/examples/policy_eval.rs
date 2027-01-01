//! 뽑아낸 정책 파일의 클리어율. 사용법: policy_eval <파일> [전투 수] [첫 시드] [배율] [easy|hard|extreme]
use sim_core::{policy_mlp::MlpPolicy, Config, EnvDef, Level, Outcome, SimEnv};
use std::{sync::Arc, thread};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let num = |i: usize, or: f64| args.get(i).map_or(or, |v| v.parse().expect("숫자"));
    let bytes = std::fs::read(args.first().expect("정책 파일")).expect("파일 읽기");
    let info = MlpPolicy::from_bytes(&bytes).unwrap().info().clone();
    let (n, seed) = (num(1, 512.0) as u64, num(2, 3e9) as u64);
    let mut env = EnvDef {
        damage_mult: num(3, info.damage_mult),
        ..EnvDef::default()
    };
    let level = args.get(4).map_or(Some(Level::Hard), |a| Level::from_id(a));
    env.set_level(level.expect("난이도"));
    let cfg = Arc::new(Config::builtin(&info.class, None, env).unwrap());
    let threads = 4;
    let clears: u32 = thread::scope(|s| {
        let work: Vec<_> = (0..threads)
            .map(|t| {
                let (cfg, bytes) = (cfg.clone(), &bytes);
                s.spawn(move || {
                    let mut policy = MlpPolicy::from_bytes(bytes).unwrap();
                    let mut clears = 0;
                    for i in (t..n).step_by(threads as usize) {
                        let mut env = SimEnv::new(cfg.clone(), seed + i);
                        while env.outcome == Outcome::Running {
                            let action = policy.act(&env.obs(), &env.action_mask());
                            env.step(action);
                        }
                        clears += u32::from(env.outcome == Outcome::Clear);
                    }
                    clears
                })
            })
            .collect();
        work.into_iter().map(|w| w.join().unwrap()).sum()
    });
    println!(
        "{:?} {n}판 클리어 {:.1}%",
        info.nets,
        100.0 * clears as f64 / n as f64
    );
}
