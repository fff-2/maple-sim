#![allow(dead_code)]
use sim_core::*;
use std::sync::Arc;

/// 기본 설정을 고쳐서 환경을 만든다.
pub fn env_with(f: impl FnOnce(&mut Config)) -> SimEnv {
    let mut cfg = Config::default_adele_hilla();
    f(&mut cfg);
    SimEnv::new(Arc::new(cfg), 7)
}

/// 보스가 공격하지 않는 환경. 플레이어는 보스 옆에서 시작한다.
pub fn dummy() -> SimEnv {
    let mut e = env_with(|c| c.env.dummy_boss = true);
    e.world.player.x = e.world.boss.actor.x - 100.0;
    e.world.player.resource = 0.0;
    e
}

pub fn cast(e: &mut SimEnv, id: &str) {
    let i = skill(e, id) as u8;
    e.tick(InputFrame {
        skill: Some(i),
        ..InputFrame::default()
    });
}

/// `id`의 키를 누른 채로 진행한다.
pub fn hold(e: &mut SimEnv, id: &str, frames: u32) {
    let i = skill(e, id) as u8;
    for _ in 0..frames {
        e.tick(InputFrame {
            hold: Some(HoldKey::Skill(i)),
            ..InputFrame::default()
        });
    }
}

/// 실·패턴 없이 기믹만 도는 환경.
pub fn quiet() -> SimEnv {
    let mut e = env_with(|_| {});
    mute(&mut e);
    e
}

/// 보스 패턴, 안개, 다음 실 다발을 테스트 시간 밖으로 미룬다.
pub fn mute(e: &mut SimEnv) {
    e.world.boss.actor.phase = BossPhase::Idle;
    e.world.boss.actor.left = 1_000_000;
    e.world.mist_left = 1_000_000;
    // 혼자 공격하는 소환물도 쉬게 한다
    let hecate = skill(e, "hecate");
    e.world.player.cooldowns[hecate] = 1_000_000;
    hilla(e).volley_left = 1_000_000;
}

pub fn hilla(e: &mut SimEnv) -> &mut VerusHillaState {
    match &mut e.gimmick {
        GimmickState::VerusHilla(s) => s,
        GimmickState::None => panic!("진 힐라가 아님"),
    }
}

pub fn press(e: &mut SimEnv, a: ActionId) {
    e.tick(InputFrame {
        trigger: Some(a),
        ..InputFrame::default()
    });
}

pub fn wait(e: &mut SimEnv, frames: u32) {
    for _ in 0..frames {
        e.tick(InputFrame::default());
    }
}

pub fn wait_until(e: &mut SimEnv, max: u32, mut f: impl FnMut(&SimEnv) -> bool) {
    for _ in 0..max {
        if f(e) {
            return;
        }
        e.tick(InputFrame::default());
    }
    panic!("{max}프레임 안에 조건이 만족되지 않음");
}

pub fn skill(e: &SimEnv, id: &str) -> usize {
    e.config().skill_index(id).unwrap()
}

pub fn current(e: &SimEnv) -> Option<&str> {
    e.world
        .player
        .act
        .map(|a| e.config().class.skills[a.skill as usize].id.as_str())
}

pub fn phase(e: &SimEnv) -> Option<SkillPhase> {
    e.world.player.act.map(|a| a.phase)
}

pub fn dealt(e: &SimEnv, source: &str) -> f64 {
    let i = e
        .config()
        .sources
        .iter()
        .position(|s| s == source)
        .unwrap_or_else(|| panic!("없는 데미지 이름 {source}"));
    e.world.damage_by_source[i]
}

pub fn can(e: &SimEnv, a: ActionId) -> bool {
    e.action_mask()[a as usize]
}

/// 이름으로 보스 패턴을 판정 직전 상태로 만든다.
pub fn arm(e: &mut SimEnv, pattern: &str, facing: f32) {
    let i = e
        .config()
        .boss
        .patterns
        .iter()
        .position(|p| p.id == pattern)
        .unwrap();
    let a = &mut e.world.boss.actor;
    a.phase = BossPhase::Telegraph;
    a.pattern = i as u8;
    a.left = 1;
    a.facing = facing;
    a.pattern_hit = false;
}

/// 플레이어 위치에 수직 실 하나를 놓는다.
pub fn drop_thread(e: &mut SimEnv, delay: u32) {
    let x = e.world.player.x;
    hilla(e).threads[0] = Some(Thread {
        x_top: x,
        x_bottom: x,
        top: 600.0,
        delay,
        active: 18,
    });
}
