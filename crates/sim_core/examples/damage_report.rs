//! 허수아비 상대 풀딜: 스킬별 점유율과 DPS. 인자로 초와 직업을 준다 (기본 585 adele).
use sim_core::{scripted::full_dps_run, Config, EnvDef};

fn main() {
    let mut args = std::env::args().skip(1);
    let seconds: u32 = args
        .next()
        .map_or(585, |s| s.parse().expect("초 단위 정수"));
    let class = args.next().unwrap_or("adele".into());
    let cfg = Config::builtin(&class, None, EnvDef::default()).expect("직업 id");
    let boss_hp = cfg.boss.hp;
    let env = full_dps_run(cfg, seconds);

    let damage = env.world.damage_by_source;
    let total: f64 = damage.iter().sum();
    let mut rows: Vec<_> = env.config().sources.iter().zip(damage).collect();
    rows.sort_by(|a, b| b.1.total_cmp(&a.1));
    println!(
        "{seconds}초 총 피해 {total:.1}, DPS {:.2}",
        total / seconds as f64
    );
    println!("현재 보스 HP {boss_hp}");
    for (name, dmg) in rows {
        println!("{:>6.2}%  {:>8.1}  {}", dmg / total * 100.0, dmg, name);
    }
}
