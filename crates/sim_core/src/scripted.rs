//! 규칙 기반 풀딜 정책. 보스 HP 조정과 이후 학습의 비교 기준으로 쓴다.

use crate::env::SimEnv;
use crate::types::ActionId;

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
    [
        ActionId::Burst,
        ActionId::SemiBurst,
        ActionId::Marker,
        ActionId::Combo,
        ActionId::MainAttack,
    ]
    .into_iter()
    .find(|a| ok(*a))
    .unwrap_or(ActionId::Idle)
}
