//! 모든 모듈이 공유하는 전투 상태와 피해 처리.

use crate::config::Config;
use crate::physics::Aabb;
use crate::types::*;
use rand_chacha::rand_core::{RngCore, SeedableRng};
use rand_chacha::ChaCha8Rng;

/// 플랫폼과 무관하게 같은 수열을 내는 RNG.
#[derive(Clone, Debug, PartialEq)]
pub struct SimRng(ChaCha8Rng);

impl SimRng {
    pub fn new(seed: u64) -> Self {
        Self(ChaCha8Rng::seed_from_u64(seed))
    }
    /// [0, 1)
    pub fn unit(&mut self) -> f32 {
        (self.0.next_u32() >> 8) as f32 / (1u32 << 24) as f32
    }
    pub fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.unit()
    }
    /// 양 끝 포함
    pub fn int(&mut self, lo: u32, hi: u32) -> u32 {
        let span = (hi - lo) as u64 + 1;
        lo + ((self.0.next_u32() as u64 * span) >> 32) as u32
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct World {
    pub frame: u32,
    pub player: PlayerState,
    pub boss: BossState,
    pub swords: [Option<Sword>; MAX_SWORDS],
    pub bloom: Option<Bloom>,
    pub sword_gather_speed: f32,
    pub fields: [Option<Field>; MAX_FIELDS],
    pub minions: [Option<Minion>; MAX_MINIONS],
    pub projectiles: [Option<Projectile>; MAX_PROJECTILES],
    pub mists: [Option<Mist>; MAX_MISTS],
    pub mist_left: u32,
    pub seen: Seen,
    /// `EnvDef.damage_mult`
    pub player_damage_mult: f64,
    pub rng: SimRng,
    pub events: EventBuf,
    pub stats: StepStats,
    pub damage_by_source: [f64; MAX_SOURCES],
    /// 이번 틱에 주력기가 적중했는지 (자동 규칙용)
    pub trigger_hit: bool,
    /// 이번 틱에 직접 쓴 스킬이 보스에게 적중했는지 (자동 규칙용)
    pub skill_hit: bool,
}

/// 플레이어에게 가해지는 공격.
pub struct Hit {
    pub damage: f32,
    pub vx: f32,
    pub vy: f32,
    pub stun: u32,
    /// 실에 묶임. 상태 이상 면역으로 막거나 풀 수 없다.
    pub seal: bool,
}

impl MistDef {
    /// 안개가 덮는 범위
    pub fn area(&self, m: &Mist) -> Aabb {
        Aabb {
            x0: m.x - self.half_width,
            x1: m.x + self.half_width,
            y0: m.y - self.half_height,
            y1: m.y + self.half_height,
        }
    }
}

pub fn minion_box(cfg: &Config, m: &Minion) -> Aabb {
    let body = &cfg.boss.minions[m.kind as usize].body;
    let hw = body.width * 0.5;
    Aabb {
        x0: m.actor.x - hw,
        x1: m.actor.x + hw,
        y0: 0.0,
        y1: body.height,
    }
}

impl World {
    pub fn new(cfg: &Config, seed: u64) -> Self {
        let mut rng = SimRng::new(seed);
        let facing = if cfg.boss.player_spawn_x <= cfg.boss.spawn_x {
            1.0
        } else {
            -1.0
        };
        let idle = rng.int(cfg.boss.idle_frames[0], cfg.boss.idle_frames[1]);
        World {
            frame: 0,
            player: PlayerState {
                x: cfg.boss.player_spawn_x,
                y: 0.0,
                vx: 0.0,
                vy: 0.0,
                facing,
                grounded: true,
                crouching: false,
                air_jump_used: false,
                up_jump_used: false,
                hp: 1.0,
                resource: cfg.class.resource.start,
                regen_timer: cfg.class.resource.regen_interval,
                act: None,
                buffered: None,
                respawn: 0,
                stun: 0,
                iframe: 0,
                hurt_iframe: 0,
                hp_lock: 0,
                dash_left: 0,
                dash_vx: 0.0,
                reduction_mult: 1.0,
                reduction_left: 0,
                holding: false,
                steer: 0,
                sealed: false,
                stance_left: 0,
                float_left: 0,
                float_speed: 0.0,
                cleanse_left: 0,
                barrier_left: 0,
                barrier_ratio: 0.0,
                shield: 0.0,
                buffs: [None; MAX_BUFFS],
                cooldowns: [0; MAX_SKILLS],
                charges_used: [0; MAX_SKILLS],
                recharge_left: [0; MAX_SKILLS],
                empowered_cd: [0; MAX_SKILLS],
            },
            boss: BossState {
                actor: Actor::new(cfg.boss.spawn_x, -facing, idle),
                hp: cfg.boss.hp,
                bound: 0,
                bind_resist: 0,
                mark_left: 0,
                mark_mult: 1.0,
                away: 0,
                guard: 0,
            },
            swords: [None; MAX_SWORDS],
            bloom: None,
            sword_gather_speed: 0.0,
            fields: [None; MAX_FIELDS],
            minions: [None; MAX_MINIONS],
            projectiles: [None; MAX_PROJECTILES],
            mists: [None; MAX_MISTS],
            mist_left: cfg.boss.mist.as_ref().map_or(0, |m| m.interval),
            seen: Seen::default(),
            player_damage_mult: cfg.env.damage_mult,
            rng,
            events: EventBuf::default(),
            stats: StepStats::default(),
            damage_by_source: [0.0; MAX_SOURCES],
            trigger_hit: false,
            skill_hit: false,
        }
    }

    pub fn player_box(&self, cfg: &Config) -> Aabb {
        let hw = cfg.class.body.width * 0.5;
        Aabb {
            x0: self.player.x - hw,
            x1: self.player.x + hw,
            y0: self.player.y,
            y1: self.player.y
                + if self.player.crouching {
                    cfg.class.crouch_height
                } else {
                    cfg.class.body.height
                },
        }
    }

    pub fn boss_box(&self, cfg: &Config) -> Aabb {
        let hw = cfg.boss.body.width * 0.5;
        Aabb {
            x0: self.boss.actor.x - hw,
            x1: self.boss.actor.x + hw,
            y0: 0.0,
            y1: cfg.boss.body.height,
        }
    }

    pub fn boss_hp_ratio(&self, cfg: &Config) -> f32 {
        (self.boss.hp / cfg.boss.hp) as f32
    }

    pub fn boss_phase_index(&self, cfg: &Config) -> u32 {
        let r = self.boss_hp_ratio(cfg);
        cfg.boss
            .phase_thresholds
            .iter()
            .filter(|t| r <= **t)
            .count() as u32
    }

    /// `damage = base * active_buff_multiplier * conditional_multiplier`
    pub fn deal_damage(&mut self, base: f64, src: u8) {
        if self.boss.guard > 0 {
            return;
        }
        let buff: f64 = self
            .player
            .buffs
            .iter()
            .flatten()
            .map(|b| b.damage_mult)
            .product();
        let mark = if self.boss.mark_left > 0 {
            self.boss.mark_mult
        } else {
            1.0
        };
        let dealt = (base * buff * mark * self.player_damage_mult).min(self.boss.hp);
        self.boss.hp -= dealt;
        self.stats.damage += dealt;
        self.damage_by_source[src as usize] += dealt;
    }

    /// 상자에 겹친 소환수에게 피해를 준다. 보스 피해 집계에는 넣지 않는다.
    pub fn hit_minions(&mut self, cfg: &Config, area: &Aabb, base: f64) -> bool {
        let mut any = false;
        for slot in &mut self.minions {
            let Some(m) = slot else { continue };
            let def = &cfg.boss.minions[m.kind as usize];
            if m.downed > 0 || !area.overlaps(&minion_box(cfg, m)) {
                continue;
            }
            any = true;
            if def.hp.is_none() {
                continue;
            }
            m.hp -= base * self.player_damage_mult;
            if m.hp <= 0.0 {
                if m.revives > 0 {
                    m.revives -= 1;
                    m.downed = def.downed_frames;
                } else {
                    *slot = None;
                }
            }
        }
        any
    }

    pub fn spawn_projectile(&mut self, p: Projectile) {
        if let Some(slot) = self.projectiles.iter_mut().find(|s| s.is_none()) {
            *slot = Some(p);
        }
    }

    /// 그 자리에서 쓰러졌다가 HP를 채우고 부활한다. 버프와 소환물은 사라진다.
    pub fn respawn_player(&mut self, cfg: &Config) {
        let r = &cfg.boss.respawn;
        let p = &mut self.player;
        p.hp = 1.0;
        p.act = None;
        p.buffered = None;
        p.dash_left = 0;
        p.vx = 0.0;
        p.reduction_left = 0;
        p.buffs = [None; MAX_BUFFS];
        p.stance_left = 0;
        p.float_left = 0;
        p.cleanse_left = 0;
        p.barrier_left = 0;
        p.shield = 0.0;
        p.sealed = false;
        p.respawn = r.frames;
        p.stun = r.frames;
        p.iframe = r.frames + r.invincible_frames;
        self.swords = [None; MAX_SWORDS];
        self.bloom = None;
        self.fields = [None; MAX_FIELDS];
        self.events.push(Event::PlayerDied);
    }

    pub fn damage_mult(&self) -> f32 {
        if self.player.reduction_left > 0 {
            self.player.reduction_mult
        } else {
            1.0
        }
    }

    pub fn add_buff(&mut self, buff: BuffInst) {
        let slots = &mut self.player.buffs;
        let i = slots
            .iter()
            .position(|b| b.is_some_and(|b| b.key == buff.key))
            .or_else(|| slots.iter().position(|b| b.is_none()));
        if let Some(i) = i {
            slots[i] = Some(buff);
        }
    }

    pub fn has_super_armor(&self, cfg: &Config) -> bool {
        self.player
            .act
            .is_some_and(|a| cfg.class.skills[a.root as usize].super_armor)
    }

    /// 제단을 해제한 직후에는 줄지 않는다.
    pub fn lose_hp(&mut self, amount: f32) {
        let p = &mut self.player;
        if p.hp_lock == 0 {
            p.hp = (p.hp - amount).max(0.0);
        }
    }

    /// 무적 여부는 호출하는 쪽에서 먼저 확인한다.
    pub fn hit_player(&mut self, cfg: &Config, hit: &Hit) {
        let damage = hit.damage * self.damage_mult();
        let absorbed = self.player.shield.min(damage);
        self.player.shield -= absorbed;
        self.lose_hp(damage - absorbed);
        let p = &mut self.player;
        if p.barrier_left > 0 {
            p.shield += damage * p.barrier_ratio;
        }
        let immune = !hit.seal && (p.stance_left > 0 || p.cleanse_left > 0);
        let shown = if p.hp_lock > 0 { 0.0 } else { damage };
        self.events.push(Event::PlayerHit { damage: shown });
        if immune || self.has_super_armor(cfg) {
            return;
        }
        let pushes = (hit.vx, hit.vy) != (0.0, 0.0);
        if hit.stun > 0 {
            crate::skills::cancel_act(self);
            let p = &mut self.player;
            p.stun = p.stun.max(hit.stun);
            p.sealed |= hit.seal;
        } else if !pushes {
            return;
        }
        // 경직 없이 밀기만 하는 공격은 시전을 끊지 않는다
        let p = &mut self.player;
        p.dash_left = 0;
        // 떠 있으면 밀려나지 않는다. 제자리에 묶는 공격이나 실에 맞으면 떨어진다.
        if p.float_left > 0 && !hit.seal && pushes {
            return;
        }
        p.float_left = 0;
        p.vx = hit.vx;
        if hit.vy > 0.0 {
            p.vy = hit.vy;
            p.grounded = false;
        }
    }
}

impl Actor {
    pub fn new(x: f32, facing: f32, idle: u32) -> Self {
        Self {
            x,
            facing,
            phase: BossPhase::Idle,
            pattern: 0,
            left: idle,
            pattern_hit: false,
            waited: 0,
            cooldowns: [0; MAX_PATTERNS],
        }
    }
}
