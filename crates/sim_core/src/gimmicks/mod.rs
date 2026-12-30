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
            GimmickDef::VerusHilla(d) => GimmickState::VerusHilla(VerusHillaState::new(d, cfg, w)),
        }
    }

    pub fn tick(&mut self, cfg: &Config, w: &mut World) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            s.tick(d, cfg, w);
        }
    }

    /// 목숨이 있는 보스면 줄어든 목숨으로 시작한다.
    pub fn start_worn(&mut self, cfg: &Config, start: WornStart) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            s.start_worn(d, start);
        }
    }

    /// 제단 연습 상태로 바꾼다. 제단이 없는 보스에서는 아무 일도 하지 않는다.
    pub fn start_near_altar(&mut self, cfg: &Config, w: &mut World, start: AltarStart) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            s.start_near_altar(d, start);
            w.player.hp = start.player_hp.clamp(0.01, 1.0);
        }
    }

    /// 빨간 해골이 쌓인 상태로 바꾼다. 해골이 없는 보스에서는 아무 일도 하지 않는다.
    pub fn start_with_red(&mut self, cfg: &Config, w: &mut World, start: RedStart) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            s.start_with_red(d, start);
            w.player.hp = start.player_hp.clamp(0.01, 1.0);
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

    /// 화면으로 알 수 없는 시각과, 아직 내려오지 않은 실을 다시 뽑는다.
    pub fn redraw_hidden(&mut self, cfg: &Config, w: &mut World) {
        if let (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) = (self, &cfg.boss.gimmick)
        {
            verus_hilla::redraw_volley(s, &d.threads, w);
            s.redraw_threads(&d.threads, w);
        }
    }

    /// 기믹 때문에 패배했는지.
    pub fn is_defeat(&self) -> bool {
        matches!(self, GimmickState::VerusHilla(s) if s.green == 0)
    }

    /// 상태 점수. 다치지 않고 빨간 해골도 없으면 0이고, 나쁠수록 작다.
    pub fn potential(&self, cfg: &Config, w: &World) -> f64 {
        let r = &cfg.env.reward;
        let hurt = (w.player.hp as f64 - 1.0) * r.hp_value;
        match (self, &cfg.boss.gimmick) {
            (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) => {
                // 정화하면 0으로 돌아가므로, 정화에 가까울수록 0에 가깝게 본다
                (hurt + s.red as f64 * r.red_skull)
                    * (1.0 - s.purify_progress(d, r.candle_progress))
            }
            _ => hurt,
        }
    }

    /// 항상 같은 개수의 칸을 쓴다. 해당 기믹이 없으면 0으로 채운다.
    pub fn write_obs<S: ObsSink>(&self, cfg: &Config, w: &World, out: &mut S) {
        verus_hilla::write_obs(self.verus_hilla(cfg), cfg, w, out);
    }

    /// 나중에 더한 항목. 관측의 맨 뒤쪽에 쓴다.
    pub fn write_more_obs<S: ObsSink>(&self, cfg: &Config, w: &World, out: &mut S) {
        verus_hilla::write_more_obs(self.verus_hilla(cfg), cfg, w, out);
    }

    /// 그 뒤에 더한 항목.
    pub fn write_last_obs<S: ObsSink>(&self, cfg: &Config, out: &mut S) {
        verus_hilla::write_last_obs(self.verus_hilla(cfg), out);
    }

    pub fn write_near_obs<S: ObsSink>(&self, cfg: &Config, w: &World, out: &mut S) {
        verus_hilla::write_near_obs(self.verus_hilla(cfg), cfg, w, out);
    }

    /// 궤적이 보이는 실, 실에 다시 맞을 수 있을 때까지 남은 프레임, 실의 반 굵기.
    pub fn visible_threads(&self, cfg: &Config) -> ([Option<Thread>; MAX_THREADS], u32, f32) {
        self.verus_hilla(cfg)
            .map_or(([None; MAX_THREADS], 0, 0.0), |(s, d)| {
                let t = &d.threads;
                let seen = s.threads.map(|th| th.filter(|th| th.delay <= t.telegraph));
                (seen, s.thread_immunity, t.half_thickness)
            })
    }

    fn verus_hilla<'a>(
        &'a self,
        cfg: &'a Config,
    ) -> Option<(&'a VerusHillaState, &'a VerusHillaDef)> {
        match (self, &cfg.boss.gimmick) {
            (GimmickState::VerusHilla(s), GimmickDef::VerusHilla(d)) => Some((s, d)),
            _ => None,
        }
    }
}
