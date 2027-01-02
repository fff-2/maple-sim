//! RL과 뷰어가 쓰는 환경: reset, step, 마스크, 관측, 보상, 스냅샷.

use crate::boss;
use crate::config::Config;
use crate::gimmicks::verus_hilla::{DANGER_CELLS, DANGER_GAP, NEAR_CELLS, THREAD_SLOTS};
use crate::outlook::{self, LOOK_ACTIONS};
use crate::physics::{self, Aabb};
use crate::skills;
use crate::types::*;
use crate::world::{minion_box, SimRng, World};
use serde::Serialize;
use std::sync::Arc;

/// 관측 칸 수. 보스나 직업이 바뀌어도 같다.
pub const OBS_DIM: usize = 31
    + 11
    + MAX_PATTERNS
    + 9
    + THREAD_SLOTS * 4
    + ZONE_SLOTS * 6
    + MINION_SLOTS * 4
    + SHOT_SLOTS * 5
    + MIST_SLOTS * 4
    + 1
    // 여기부터는 화면에 보이는 나머지와 기억
    + (MAX_THREADS - THREAD_SLOTS) * 4
    + DANGER_CELLS
    + (MAX_ZONES - ZONE_SLOTS) * 6
    + MAX_MINIONS * MINION_MORE
    + (MAX_PROJECTILES - SHOT_SLOTS) * 5
    + (MAX_MISTS - MIST_SLOTS) * 4
    + 3
    + MAX_PATTERNS
    + 2
    + 1
    + MAX_MINIONS
    + 2 * DANGER_CELLS
    + NEAR_CELLS
    + 4 * LOOK_ACTIONS.len()
    + LATER_SKILLS;
/// 나중에 더한 행동의 쿨타임 칸. 예전 모델이 앞부분을 그대로 쓰도록 맨 뒤에 둔다.
const LATER_SKILLS: usize = NUM_ACTIONS - ActionId::Skill3 as usize;
const ZONE_SLOTS: usize = 4;
const MINION_SLOTS: usize = 2;
const SHOT_SLOTS: usize = 4;
const MIST_SLOTS: usize = 2;
/// 소환수마다 더 적는 칸: 존재, 위치, 종류, 방향, 동작, 남은 시간, HP
const MINION_MORE: usize = 2 + MAX_MINION_KINDS + 1 + 4 + 1 + 1;

/// 동작의 남은 시간. 쉬는 동안의 값은 다음 공격까지 숨은 시간이라 알려 주지 않는다.
fn visible_left(a: &Actor) -> f32 {
    if a.phase == BossPhase::Idle {
        0.0
    } else {
        a.left as f32 / 120.0
    }
}

/// 거리 절댓값이 작은 순서로 K개를 고른다 (힙 할당 없음).
pub fn nearest<T: Copy, const K: usize>(
    items: impl Iterator<Item = (f32, T)>,
) -> [Option<(f32, T)>; K] {
    let mut out: [Option<(f32, T)>; K] = [None; K];
    for item in items {
        let mut cur = Some(item);
        for slot in &mut out {
            let closer = match (&cur, &*slot) {
                (Some((a, _)), Some((b, _))) => a.abs() < b.abs(),
                (Some(_), None) => true,
                (None, _) => false,
            };
            if closer {
                std::mem::swap(&mut cur, slot);
            }
        }
    }
    out
}

/// 관측을 배열에 쓰거나 이름 목록으로 모으는 대상.
pub trait ObsSink {
    fn put(&mut self, name: &'static str, v: f32);
    fn put_all(&mut self, name: &'static str, vs: &[f32]) {
        for v in vs {
            self.put(name, *v);
        }
    }
    fn one_hot(&mut self, name: &'static str, n: usize, hot: Option<usize>) {
        for i in 0..n {
            self.put(name, (hot == Some(i)) as u8 as f32);
        }
    }
}

pub(crate) struct ArraySink<'a> {
    pub(crate) out: &'a mut [f32],
    pub(crate) len: usize,
}

impl ObsSink for ArraySink<'_> {
    fn put(&mut self, _: &'static str, v: f32) {
        self.out[self.len] = v.clamp(-1.0, 1.0);
        self.len += 1;
    }
}

/// 관측 벡터에서 한 항목이 차지하는 구간.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ObsField {
    pub name: &'static str,
    pub start: usize,
    pub len: usize,
}

#[derive(Default)]
pub(crate) struct LayoutSink {
    pub(crate) fields: Vec<ObsField>,
    len: usize,
}

impl ObsSink for LayoutSink {
    fn put(&mut self, name: &'static str, _: f32) {
        match self.fields.last_mut() {
            Some(f) if f.name == name => f.len += 1,
            _ => self.fields.push(ObsField {
                name,
                start: self.len,
                len: 1,
            }),
        }
        self.len += 1;
    }
}

/// 관측 벡터의 이름과 위치. 관측을 쓰는 코드에서 그대로 뽑으므로 어긋나지 않는다.
pub fn obs_layout(cfg: &Arc<Config>) -> Vec<ObsField> {
    let mut sink = LayoutSink::default();
    SimEnv::new(cfg.clone(), 0).write_obs(&mut sink);
    sink.fields
}

/// 뷰어 디버그용 히트박스 (월드 좌표).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct DebugBoxes {
    pub player: Aabb,
    pub boss: Aabb,
    /// 시전 중인 스킬의 히트박스
    pub skill: Option<Aabb>,
    pub minions: Vec<Aabb>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SimEnv {
    cfg: Arc<Config>,
    pub world: World,
    pub gimmick: GimmickState,
    pub outcome: Outcome,
}

impl SimEnv {
    pub fn new(cfg: Arc<Config>, seed: u64) -> Self {
        let mut world = World::new(&cfg, seed);
        let gimmick = GimmickState::new(&cfg, &mut world);
        Self {
            cfg,
            world,
            gimmick,
            outcome: Outcome::Running,
        }
    }

    pub fn config(&self) -> &Config {
        &self.cfg
    }

    pub fn shared_config(&self) -> Arc<Config> {
        self.cfg.clone()
    }

    /// 진행 중인 전투의 설정을 바꾼다. 보상만 다른 설정이어야 한다.
    pub fn set_config(&mut self, cfg: Arc<Config>) {
        self.cfg = cfg;
    }

    pub fn reset(&mut self, seed: u64) {
        self.reset_at(seed, 1.0);
    }

    /// 보스 HP가 `hp_ratio`만큼 남은 시점부터 시작한다. 남은 시간도 같은 비율이다 (후반 연습용).
    pub fn reset_at(&mut self, seed: u64, hp_ratio: f64) {
        self.world = World::new(&self.cfg, seed);
        self.world.boss.hp *= hp_ratio;
        let limit = self.cfg.boss.time_limit_frames;
        self.world.frame = limit - (limit as f64 * hp_ratio) as u32;
        self.gimmick = GimmickState::new(&self.cfg, &mut self.world);
        self.outcome = Outcome::Running;
    }

    /// 방금 시작한 전투를 여기까지 싸워 온 상태로 바꾼다 (후반 연습용).
    pub fn start_worn(&mut self, start: WornStart) {
        let limit = self.cfg.boss.time_limit_frames;
        self.world.frame = limit - (limit as f64 * start.time_left.clamp(0.0, 1.0)) as u32;
        self.world.player.hp = start.player_hp.clamp(0.01, 1.0);
        self.gimmick.start_worn(&self.cfg, start);
    }

    /// 방금 시작한 전투에서 둘이 서 있는 자리를 바꾼다. 0은 왼쪽 끝, 1은 오른쪽 끝이고 서로 마주 본다 (학습용).
    pub fn place(&mut self, player: f32, boss: f32) {
        let at = |t: f32, width: f32| {
            let half = width * 0.5;
            half + t.clamp(0.0, 1.0) * (self.cfg.boss.arena_width - width)
        };
        let px = at(player, self.cfg.class.body.width);
        let bx = at(boss, self.cfg.boss.body.width);
        let facing = if px <= bx { 1.0 } else { -1.0 };
        let w = &mut self.world;
        (w.player.x, w.player.facing) = (px, facing);
        (w.boss.actor.x, w.boss.actor.facing) = (bx, -facing);
    }

    /// 방금 시작한 전투를 제단이 필요한 상태로 바꾼다 (제단 연습용).
    pub fn start_near_altar(&mut self, start: AltarStart) {
        self.gimmick
            .start_near_altar(&self.cfg, &mut self.world, start);
    }

    /// 방금 시작한 전투를 빨간 해골이 쌓인 상태로 바꾼다 (빨간 해골 연습용).
    pub fn start_with_red(&mut self, start: RedStart) {
        self.gimmick
            .start_with_red(&self.cfg, &mut self.world, start);
    }

    /// 화면에 보이는 것은 그대로 두고, 앞으로 일어날 일을 새로 뽑는다. 미리 해 보는 계산이 미래를 엿보지 않게 한다.
    pub fn imagine(&mut self, seed: u64) {
        self.world.rng = SimRng::new(seed);
        boss::redraw_idle(&self.cfg, &mut self.world);
        self.gimmick.redraw_hidden(&self.cfg, &mut self.world);
    }

    fn is_valid(&self, a: ActionId) -> bool {
        if a == ActionId::Interact {
            self.gimmick.can_interact(&self.cfg, &self.world)
        } else {
            skills::is_action_valid(&self.cfg, &self.world, a)
        }
    }

    pub fn action_mask(&self) -> ActionMask {
        ActionId::ALL.map(|a| self.is_valid(a))
    }

    /// 지금 쓸 수 없는 액션은 `Idle`로 바꾼다.
    pub fn masked(&self, action: ActionId) -> ActionId {
        if self.is_valid(action) {
            action
        } else {
            ActionId::Idle
        }
    }

    /// RL 스텝: `frame_skip` 프레임 진행. 마스크된 액션은 `Idle`로 처리한다.
    pub fn step(&mut self, action: ActionId) -> StepResult {
        if self.outcome != Outcome::Running {
            return self.result(0.0);
        }
        let action = self.masked(action);
        let before = self.gimmick.potential(&self.cfg, &self.world);
        self.world.stats = StepStats::default();
        self.world.events.clear();
        for k in 0..self.cfg.env.frame_skip {
            self.advance(InputFrame::from_action(action, k == 0));
            if self.outcome != Outcome::Running {
                break;
            }
        }
        let r = self.reward(before);
        self.result(r)
    }

    /// 직접 플레이용: 정확히 1프레임 진행. 이벤트와 집계도 프레임마다 초기화된다.
    pub fn tick(&mut self, input: InputFrame) -> Outcome {
        if self.outcome == Outcome::Running {
            self.world.stats = StepStats::default();
            self.world.events.clear();
            self.advance(input);
        }
        self.outcome
    }

    fn advance(&mut self, input: InputFrame) {
        let cfg = &*self.cfg;
        let w = &mut self.world;
        w.frame += 1;
        w.player.steer = input.move_dir.signum();
        w.seen.tick();

        // 입력을 가장 먼저 처리해야 직전에 계산한 마스크와 판정이 정확히 일치한다.
        match input.trigger {
            Some(ActionId::Interact) => self.gimmick.interact(cfg, w),
            Some(a) => skills::handle_trigger(cfg, w, a, input.move_dir),
            None => {}
        }
        if let Some(i) = input.skill {
            skills::cast(cfg, w, i);
        }
        w.player.holding = skills::is_holding(cfg, w, input.hold);
        // 이번 틱에 후딜이 끝나더라도 이동은 마스크와 같이 다음 틱부터 가능하다.
        let free = physics::is_free(w);
        skills::tick_fsm(cfg, w);
        w.player.steer = 0;
        physics::tick(cfg, w, &input, free);
        skills::tick_auto(cfg, w);
        skills::tick_swords(cfg, w);
        skills::tick_fields(cfg, w);
        if !cfg.env.dummy_boss {
            let was_idle = w.boss.actor.phase == BossPhase::Idle;
            boss::tick(cfg, w);
            let now = &w.boss.actor;
            if was_idle && now.phase != BossPhase::Idle {
                w.seen.patterns[now.pattern as usize] = 0;
            }
            self.gimmick.tick(cfg, w);
        } else {
            w.boss.mark_left = w.boss.mark_left.saturating_sub(1);
        }

        skills::tick_timers(cfg, w);

        if w.player.hp <= 0.0 && w.boss.hp > 0.0 && self.gimmick.lose_life(w) {
            w.respawn_player(cfg);
        }

        self.outcome = if w.boss.hp <= 0.0 {
            Outcome::Clear
        } else if self.gimmick.is_defeat() {
            Outcome::DecaOut
        } else if w.player.hp <= 0.0 {
            Outcome::Dead
        } else if w.frame >= cfg.boss.time_limit_frames {
            Outcome::Timeout
        } else {
            Outcome::Running
        };
    }

    fn time_left_ratio(&self) -> f64 {
        1.0 - self.world.frame as f64 / self.cfg.boss.time_limit_frames as f64
    }

    /// `before`는 스텝을 시작할 때의 상태 점수. 끝난 뒤의 점수는 0이라야 합계가 원래 보상과 같다.
    fn reward(&self, before: f64) -> f64 {
        let r = &self.cfg.env.reward;
        let s = &self.world.stats;
        let terminal = match self.outcome {
            Outcome::Clear => r.clear + r.clear_time_bonus * self.time_left_ratio(),
            Outcome::Dead | Outcome::DecaOut => r.death,
            Outcome::Timeout => r.timeout,
            Outcome::Running => 0.0,
        };
        let after = match self.outcome {
            Outcome::Running => self.gimmick.potential(&self.cfg, &self.world),
            _ => 0.0,
        };
        // 패배 보상에 마지막 해골의 값이 들어 있다. 따로 더하면 실에 맞아 지는 쪽이 싸진다
        let lives = match self.outcome {
            Outcome::Dead | Outcome::DecaOut => 0.0,
            _ => s.lost as f64 * r.skull_lost + s.deaths as f64 * r.killed,
        };
        s.damage / self.cfg.boss.hp * r.damage_total
            + r.time_per_step
            + lives
            + s.healed as f64 * r.heal_bonus
            + r.shaping_gamma * after
            - before
            + terminal
    }

    fn result(&self, reward: f64) -> StepResult {
        StepResult {
            reward,
            terminated: self.outcome != Outcome::Running,
            outcome: self.outcome,
        }
    }

    pub fn obs(&self) -> [f32; OBS_DIM] {
        let mut out = [0.0; OBS_DIM];
        self.write_obs_into(&mut out);
        out
    }

    pub fn write_obs_into(&self, out: &mut [f32; OBS_DIM]) {
        let mut sink = ArraySink { out, len: 0 };
        self.write_obs(&mut sink);
        debug_assert_eq!(sink.len, OBS_DIM);
    }

    fn write_obs<S: ObsSink>(&self, out: &mut S) {
        let (cfg, w) = (&*self.cfg, &self.world);
        let (p, b) = (&w.player, &w.boss);
        let class = &cfg.class;
        let arena = cfg.boss.arena_width;

        // ── 플레이어 (31) ──
        out.put("player_x", p.x / arena * 2.0 - 1.0);
        out.put("player_y", p.y / 600.0);
        out.put("player_vx", p.vx / 1300.0);
        out.put("player_vy", p.vy / 1300.0);
        out.put("player_facing", p.facing);
        out.put("is_grounded", p.grounded as u8 as f32);
        out.put("is_crouching", p.crouching as u8 as f32);
        out.put("hp_ratio", p.hp);
        let state = match &p.act {
            _ if p.stun > 0 => 5,
            None => 0,
            Some(a) if a.step.is_some() => 4,
            Some(a) => match a.phase {
                SkillPhase::Startup => 1,
                SkillPhase::Active => 2,
                SkillPhase::Recovery => 3,
            },
        };
        out.one_hot("action_state", 6, Some(state));
        let lock = p.act.map_or(p.stun, |a| a.left);
        out.put("lock_frames", lock as f32 / 60.0);
        out.put("resource", p.resource / class.resource.max.max(1.0));
        out.put(
            "flash_jump_ready",
            (!p.air_jump_used && !p.up_jump_used) as u8 as f32,
        );
        out.put(
            "up_jump_ready",
            (!p.up_jump_used && class.physics.up_jump_velocity > 0.0) as u8 as f32,
        );
        out.put("swords", skills::sword_count(w) as f32 / MAX_SWORDS as f32);
        let cd = |a: ActionId| {
            cfg.slots[a as usize].map_or(1.0, |i| {
                let max = class.skills[i as usize].cooldown.max(1);
                skills::cooldown_left(cfg, w, i) as f32 / max as f32
            })
        };
        out.put("dash_cd", cd(ActionId::Dash));
        out.put("guard_cd", cd(ActionId::Guard));
        out.put("burst_cd", cd(ActionId::Burst));
        out.put("skill1_cd", cd(ActionId::Skill1));
        out.put("skill2_cd", cd(ActionId::Skill2));
        out.put("retreat_cd", cd(ActionId::Retreat));

        out.put("sub_attack_cd", cd(ActionId::SubAttack));
        out.put("burst_ready", (cd(ActionId::Burst) == 0.0) as u8 as f32);
        out.put("is_iframe", skills::is_invincible(cfg, w) as u8 as f32);
        let buff: f64 = p.buffs.iter().flatten().map(|b| b.damage_mult).product();
        out.put("buff_bonus", (buff - 1.0) as f32 * 2.0);
        out.put("mark_left", b.mark_left as f32 / 1500.0);
        out.put("time_left", self.time_left_ratio() as f32);

        // ── 보스 (10 + 패턴 수) ──
        out.put("boss_rel_x", (b.actor.x - p.x) / arena);
        out.put("boss_hp_ratio", w.boss_hp_ratio(cfg));
        out.put("boss_facing", b.actor.facing);
        let acting = b.actor.phase != BossPhase::Idle;
        out.one_hot(
            "boss_pattern",
            MAX_PATTERNS,
            acting.then_some(b.actor.pattern as usize),
        );
        out.one_hot("boss_phase", 4, Some(b.actor.phase as usize));
        out.put("boss_pattern_timer", visible_left(&b.actor));
        out.put("boss_bound", b.bound as f32 / 600.0);
        out.put("boss_guard", b.guard as f32 / 600.0);
        out.put(
            "bind_resist",
            b.bind_resist as f32 / cfg.boss.bind_resist_frames.max(1) as f32,
        );

        // ── 기믹 (9 + 실 4×4) ──
        self.gimmick.write_obs(cfg, w, out);

        // ── 공격 범위: 판정이 빠른 순. 존재, 양 끝 위치, 양 끝 높이, 남은 시간 ──
        let zones = boss::active_zones(cfg, w);
        let zones =
            nearest::<_, MAX_ZONES>(zones.iter().flatten().map(|z| (z.frames_to_hit as f32, *z)));
        let zone = |z: &Option<(f32, ZoneView)>| {
            z.map_or([0.0; 6], |(t, z)| {
                [
                    1.0,
                    (z.x_min - p.x) / arena,
                    (z.x_max - p.x) / arena,
                    z.height_left / 600.0,
                    z.height_right / 600.0,
                    t / 120.0,
                ]
            })
        };
        for z in &zones[..ZONE_SLOTS] {
            out.put_all("zones", &zone(z));
        }

        // ── 소환수: 존재, 위치, 쓰러짐, 남은 수명 ──
        let minions =
            nearest::<_, MAX_MINIONS>(w.minions.iter().flatten().map(|m| (m.actor.x - p.x, *m)));
        for m in &minions[..MINION_SLOTS] {
            let v = m.map_or([0.0; 4], |(rel, m)| {
                let life = if m.life == u32::MAX {
                    1.0
                } else {
                    m.life as f32 / 1800.0
                };
                [1.0, rel / arena, m.downed as f32 / 720.0, life]
            });
            out.put_all("minions", &v);
        }

        // ── 투사체: 존재, 상대 위치, 속도 ──
        let shots =
            nearest::<_, MAX_PROJECTILES>(w.projectiles.iter().flatten().map(|s| (s.x - p.x, *s)));
        let shot = |s: &Option<(f32, Projectile)>| {
            s.map_or([0.0; 5], |(rel, s)| {
                [
                    1.0,
                    rel / arena,
                    (s.y - p.y) / 600.0,
                    s.vx / 1300.0,
                    s.vy / 1300.0,
                ]
            })
        };
        for s in &shots[..SHOT_SLOTS] {
            out.put_all("projectiles", &shot(s));
        }

        // ── 독 안개: 존재, 위치, 높이, 피해 시작까지 남은 시간 ──
        let mists = nearest::<_, MAX_MISTS>(w.mists.iter().flatten().map(|m| (m.x - p.x, *m)));
        let mist = |m: &Option<(f32, Mist)>| {
            m.map_or([0.0; 4], |(rel, m)| {
                [
                    1.0,
                    rel / arena,
                    (m.y - p.y) / 600.0,
                    m.delay as f32 / 120.0,
                ]
            })
        };
        for m in &mists[..MIST_SLOTS] {
            out.put_all("mists", &mist(m));
        }

        // ── 나중에 더한 항목. 앞쪽 자리를 바꾸지 않으면 예전 모델도 앞부분만 잘라 쓸 수 있다 ──
        out.put("hp_lock", p.hp_lock as f32 / 600.0);

        // ── 위에서 자리가 모자라 빠진 것: 화면에 보이면 모두 넣는다 ──
        self.gimmick.write_more_obs(cfg, w, out);
        for z in &zones[ZONE_SLOTS..] {
            out.put_all("zones_far", &zone(z));
        }
        for m in &minions {
            let Some((rel, m)) = m else {
                out.put_all("minions_more", &[0.0; MINION_MORE]);
                continue;
            };
            let kind = &cfg.boss.minions[m.kind as usize];
            out.put_all("minions_more", &[1.0, rel / arena]);
            out.one_hot("minions_more", MAX_MINION_KINDS, Some(m.kind as usize));
            out.put("minions_more", m.actor.facing);
            out.one_hot("minions_more", 4, Some(m.actor.phase as usize));
            out.put("minions_more", visible_left(&m.actor));
            // 처치할 수 없는 소환수는 체력 막대가 없다
            let hp = kind.hp.map_or(1.0, |max| (m.hp / max) as f32);
            out.put("minions_more", hp);
        }
        for s in &shots[SHOT_SLOTS..] {
            out.put_all("projectiles_far", &shot(s));
        }
        for m in &mists[MIST_SLOTS..] {
            out.put_all("mists_far", &mist(m));
        }
        out.put("boss_away", b.away as f32 / 600.0);
        out.put("respawn", p.respawn as f32 / 120.0);
        out.put("hurt_iframe", p.hurt_iframe as f32 / 120.0);

        // ── 기억: 마지막으로 본 뒤 지난 시간. 10초면 0.5, 1분이면 0.86, 아직 없었으면 1 ──
        let ago = |frames: u32| {
            let t = frames as f32;
            t / (t + 600.0)
        };
        for t in w.seen.patterns {
            out.put("pattern_ago", ago(t));
        }
        out.put("threads_ago", ago(w.seen.threads));
        out.put("mist_ago", ago(w.seen.mist));

        // ── 화면의 막대와 테두리: 제단이 사라지기까지, 소환수가 다시 일어날 횟수 ──
        self.gimmick.write_last_obs(cfg, out);
        for m in &minions {
            let v = m.map_or(0.0, |(_, m)| {
                m.revives as f32 / cfg.boss.minions[m.kind as usize].revives.max(1) as f32
            });
            out.put("minion_revives", v);
        }

        // ── 자리마다 서 있으면 독 안개에 닿는가: 안개가 막 생기면 1, 사라질 때 0.2. 닿지 않으면 0, 벽 너머는 -1 ──
        let (body, half) = (&cfg.class.body, cfg.class.body.width * 0.5);
        for k in 0..DANGER_CELLS {
            let x = p.x + (k as f32 - (DANGER_CELLS / 2) as f32) * DANGER_GAP;
            let there = Aabb {
                x0: x - half,
                x1: x + half,
                y0: 0.0,
                y1: body.height,
            };
            let v = match &cfg.boss.mist {
                _ if x < half || x > arena - half => -1.0,
                Some(d) => w
                    .mists
                    .iter()
                    .flatten()
                    .filter(|m| there.overlaps(&d.area(m)))
                    .map(|m| 0.2 + 0.8 * m.left as f32 / d.duration.max(1) as f32)
                    .fold(0.0, f32::max),
                None => 0.0,
            };
            out.put("mist_danger", v);
        }

        // ── 자리마다 서 있으면 공격 범위에 드는가(쓰러진 잔영의 몸 포함): 판정 중이면 1, 예고는 2초 전 0.2에서 1로 ──
        for k in 0..DANGER_CELLS {
            let x = p.x + (k as f32 - (DANGER_CELLS / 2) as f32) * DANGER_GAP;
            let v = if x < half || x > arena - half {
                -1.0
            } else {
                zones
                    .iter()
                    .flatten()
                    .filter(|(_, z)| z.contains(x, 0.0))
                    .map(|(t, _)| 1.0 - 0.8 * (t / 120.0).min(1.0))
                    .fold(0.0, f32::max)
            };
            out.put("attack_danger", v);
        }

        // ── 몸 둘레의 실을 지금 높이에서 촘촘히 ──
        self.gimmick.write_near_obs(cfg, w, out);

        // ── 행동마다, 지금 하면 보이는 것에 언제 닿는가 ──
        outlook::write_obs(cfg, w, &self.gimmick, out);

        for &a in &ActionId::ALL[NUM_ACTIONS - LATER_SKILLS..] {
            out.put("later_skill_cd", cd(a));
        }
    }

    pub fn debug_boxes(&self) -> DebugBoxes {
        let (cfg, w) = (&*self.cfg, &self.world);
        DebugBoxes {
            player: w.player_box(cfg),
            boss: w.boss_box(cfg),
            skill: w
                .player
                .act
                .and_then(|a| skills::skill_box(cfg, w, a.skill)),
            minions: w
                .minions
                .iter()
                .flatten()
                .map(|m| minion_box(cfg, m))
                .collect(),
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        let w = &self.world;
        Snapshot {
            frame: w.frame,
            outcome: self.outcome,
            player: w.player.clone(),
            boss: w.boss.clone(),
            boss_max_hp: self.cfg.boss.hp,
            swords: w.swords,
            bloom: w.bloom,
            fields: w.fields,
            zones: boss::active_zones(&self.cfg, w),
            minions: w.minions,
            projectiles: w.projectiles,
            mists: w.mists,
            gimmick: self.gimmick.clone(),
            damage_by_source: w.damage_by_source,
        }
    }
}
