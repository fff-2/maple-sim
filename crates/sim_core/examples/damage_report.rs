//! 허수아비 상대 풀딜: 스킬별 점유율과 DPS. 인자로 초를 준다 (기본 300).
use sim_core::{scripted::full_dps_action, Config, GimmickDef, SimEnv, TICK_HZ};
use std::sync::Arc;

fn main() {
    let seconds: u32 = std::env::args()
        .nth(1)
        .map_or(300, |s| s.parse().expect("초 단위 정수"));
    let mut cfg = Config::default_adele_hilla();
    let boss_hp = cfg.boss.hp;
    cfg.env.dummy_boss = true;
    let (scythe, guard) = match &cfg.boss.gimmick {
        GimmickDef::VerusHilla(d) => (d.scythe.clone(), d.scythe_away + d.scythe_guard),
        GimmickDef::None => (Vec::new(), 0),
    };
    let mut next_cut = scythe.first().map_or(u32::MAX, |s| s.frames);
    cfg.boss.hp = 1e12;
    let mut env = SimEnv::new(Arc::new(cfg), 0);
    let mut burst30 = 0.0;
    while env.world.frame < seconds * TICK_HZ {
        // 낫 베기마다 보스가 피해를 받지 않는 시간을 넣는다 (50%, 35% HP는 시간에 비례한다고 가정).
        if env.world.frame >= next_cut {
            env.world.boss.guard = guard;
            let hp = 1.0 - next_cut as f32 / (seconds * TICK_HZ) as f32;
            next_cut += scythe
                .iter()
                .find(|s| hp > s.hp_above)
                .map_or(u32::MAX / 2, |s| s.frames);
        }
        let before = env.world.frame;
        let a = full_dps_action(&env);
        env.step(a);
        env.world.boss.guard = env
            .world
            .boss
            .guard
            .saturating_sub(env.world.frame - before);
        if env.world.frame == 30 * TICK_HZ {
            burst30 = env.world.damage_by_source.iter().sum();
        }
    }
    let total: f64 = env.world.damage_by_source.iter().sum();
    let mut rows: Vec<_> = env
        .config()
        .sources
        .iter()
        .zip(env.world.damage_by_source)
        .collect();
    rows.sort_by(|a, b| b.1.total_cmp(&a.1));
    println!("{seconds}초 총 피해 {total:.1} (디바이드 1회 = 1.0)");
    println!(
        "DPS {:.2}, 첫 30초 비중 {:.1}%",
        total / seconds as f64,
        burst30 / total * 100.0
    );
    println!("현재 보스 HP {boss_hp}");
    for (name, dmg) in rows {
        println!("{:>6.2}%  {:>8.1}  {}", dmg / total * 100.0, dmg, name);
    }
}
