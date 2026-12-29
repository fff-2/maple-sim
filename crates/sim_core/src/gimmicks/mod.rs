//! 보스 고유 기믹 연결부. 새 보스는 여기의 각 `match`에 항목을 추가한다.

pub mod verus_hilla;

use crate::config::Config;
use crate::env::ObsSink;
use crate::types::*;
use crate::world::World;

impl GimmickState {
    pub fn new(cfg: &Config, w: &mut World) -> Self {
        match &cfg.boss.gimmick {
            GimmickDef::None => GimmickState::None,
            GimmickDef::VerusHilla(d) => GimmickState::VerusHilla(VerusHillaState::new(d, w)),
        }
    }

    pub fn tick(&mut self, cfg: &Config, w: &mut World) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            s.tick(d, cfg, w);
        }
    }

    pub fn can_interact(&self, cfg: &Config, w: &World) -> bool {
        match (self, &cfg.boss.gimmick) {
            (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) => s.can_interact(d, w),
            _ => false,
        }
    }

    pub fn interact(&mut self, cfg: &Config, w: &mut World) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            s.interact(d, w);
        }
    }

    /// HP 0일 때 목숨을 하나 쓴다. 목숨이 없는 보스면 `false`.
    pub fn lose_life(&mut self, w: &mut World) -> bool {
        match self {
            GimmickState::None => false,
            GimmickState::VerusHilla(s) => {
                s.lose_life(w);
                true
            }
        }
    }

    /// 기믹 때문에 패배했는지.
    pub fn is_defeat(&self) -> bool {
        matches!(self, GimmickState::VerusHilla(s) if s.green == 0)
    }

    /// 항상 같은 개수의 칸을 쓴다. 해당 기믹이 없으면 0으로 채운다.
    pub fn write_obs<S: ObsSink>(&self, cfg: &Config, w: &World, out: &mut S) {
        let pair = match (self, &cfg.boss.gimmick) {
            (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) => Some((s, d)),
            _ => None,
        };
        verus_hilla::write_obs(pair, cfg, w, out);
    }
}
