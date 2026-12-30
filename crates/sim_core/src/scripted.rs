//! 규칙 기반 풀딜 정책. 보스 HP 조정과 이후 학습의 비교 기준으로 쓴다.

use crate::config::Config;
use crate::env::SimEnv;
use crate::skills::{cooldown_left, is_holding};
use crate::types::{ActionId, GimmickDef, HoldKey, TICK_HZ};
use std::sync::Arc;

/// 보스에 붙어서 준비된 스킬을 우선순위대로 쓴다. 회피는 하지 않는다.
pub fn full_dps_action(env: &SimEnv) -> ActionId {
    let mask = env.action_mask();
    let ok = |a: ActionId| mask[a as usize];
    let dx = env.world.boss.actor.x - env.world.player.x;
    let toward = if dx >= 0.0 {
        ActionId::MoveRight
    } else {
        ActionId::MoveLeft
    };
    // 이 거리 안쪽이면 모든 스킬이 닿는다.
    if dx.abs() > 160.0 && ok(toward) {
        return toward;
    }
    let (cfg, w) = (env.config(), &env.world);
    let slot = |id: &str| {
        let i = cfg.skill_index(id).map(|i| i as u8);
        ActionId::ALL
            .into_iter()
            .find(|&a| i.is_some() && cfg.slots[a as usize] == i)
    };
    let left = |id: &str| {
        cfg.skill_index(id)
            .map_or(0, |i| cooldown_left(cfg, w, i as u8))
    };
    // 누르고 있어야 이어지는 뤼페는 끝까지 쓴다
    if let Some(a) = slot("ruefe").filter(|a| is_holding(cfg, w, Some(HoldKey::Action(*a)))) {
        return a;
    }
    let buffed = w.player.buffs.iter().flatten().count() >= 4;
    let blooming = w
        .player
        .act
        .is_some_and(|a| Some(a.skill as usize) == cfg.skill_index("bloom"));
    // 에테르가 가득 차면 쓰고, 블로섬의 후딜은 되는대로 끊는다
    let order = blooming || w.player.resource >= cfg.class.resource.max;
    let gathered = w.swords.iter().flatten().any(|s| s.hold > 0);
    ROTATION
        .into_iter()
        .filter(|&(_, when)| match when {
            When::Ready => true,
            When::Buffed => buffed,
            When::Gathered => gathered,
            When::Rich => order,
            // 블로섬과 이어 쓸 수 있을 때만 모은다
            When::BeforeBloom => left("bloom") <= 12,
        })
        .filter_map(|(id, _)| slot(id))
        .chain([ActionId::Burst, ActionId::MainAttack])
        .find(|a| ok(*a))
        .unwrap_or(ActionId::Idle)
}

#[derive(Clone, Copy)]
enum When {
    Ready,
    Buffed,
    Gathered,
    Rich,
    BeforeBloom,
}

/// 아델이 스킬을 쓰는 순서. 직업에 없는 스킬은 건너뛴다.
const ROTATION: [(&str, When); 16] = [
    ("bloom", When::Gathered),
    ("order", When::Rich),
    ("burst", When::Ready),
    ("grave", When::Ready),
    ("styx", When::Ready),
    ("infinite", When::Ready),
    ("storm", When::Ready),
    ("squall", When::Ready),
    ("ruin", When::Ready),
    ("marker", When::Ready),
    ("territory", When::Ready),
    ("gathering", When::BeforeBloom),
    ("einheit", When::Buffed),
    ("maestro", When::Buffed),
    ("ruefe", When::Buffed),
    ("divide", When::Ready),
];

/// 허수아비 보스를 `seconds`초 동안 쉬지 않고 때린 전투. 데미지 배율 1.0의 기준을 정할 때 쓴다.
pub fn full_dps_run(mut cfg: Config, seconds: u32) -> SimEnv {
    cfg.env.dummy_boss = true;
    cfg.boss.hp = 1e12;
    let (scythe, guard) = match &cfg.boss.gimmick {
        GimmickDef::VerusHilla(d) => (d.scythe.clone(), d.scythe_away + d.scythe_guard),
        GimmickDef::None => (Vec::new(), 0),
    };
    let end = seconds * TICK_HZ;
    let mut next_cut = scythe.first().map_or(u32::MAX, |s| s.frames);
    let mut env = SimEnv::new(Arc::new(cfg), 0);
    while env.world.frame < end {
        // 낫 베기마다 보스가 피해를 받지 않는 시간을 넣는다. 보스 HP는 시간에 비례해 준다고 본다.
        if env.world.frame >= next_cut {
            env.world.boss.guard = guard;
            let hp = 1.0 - next_cut as f32 / end as f32;
            next_cut += scythe
                .iter()
                .find(|s| hp > s.hp_above)
                .map_or(u32::MAX / 2, |s| s.frames);
        }
        let before = env.world.frame;
        let action = full_dps_action(&env);
        env.step(action);
        let passed = env.world.frame - before;
        env.world.boss.guard = env.world.boss.guard.saturating_sub(passed);
    }
    env
}
