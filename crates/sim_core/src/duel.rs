//! 두 플레이어의 1대1 대전. 몸마다 `World`를 하나씩 두고 이동과 스킬은 보스전의 함수를 그대로 쓴다.
//! 보스와 기믹은 돌리지 않는다. 한 단계를 두 사람 모두 끝낸 뒤 다음으로 가므로 번호는 결과에 영향이 없다.

use crate::config::ConfigError;
use crate::physics::{self, Aabb};
use crate::skills;
use crate::types::*;
use crate::world::{Hit, World};
use crate::Config;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

const RULES: &str = include_str!("../../../data/duel.json");
const BOSS: &str = include_str!("../../../data/boss_verus_hilla.json");
/// 보스를 두는 자리. 공격이 닿지 않을 만큼 멀다.
const NOWHERE: f32 = -1.0e6;
/// 일어난 뒤 이만큼 늦게 눌러도 구른다
const WAKE: u32 = 2;

/// 누르고 있는 버튼. 네트워크로는 이 값만 오간다.
pub mod button {
    pub const LEFT: u16 = 1;
    pub const RIGHT: u16 = 1 << 1;
    pub const UP: u16 = 1 << 2;
    pub const DOWN: u16 = 1 << 3;
    pub const JUMP: u16 = 1 << 4;
    pub const ATTACK: u16 = 1 << 5;
    pub const HEAVY: u16 = 1 << 6;
    pub const DASH: u16 = 1 << 7;
    pub const GUARD: u16 = 1 << 8;
    /// 경기가 끝난 뒤 한 판 더 하자는 뜻
    pub const AGAIN: u16 = 1 << 9;
    pub const ALL: u16 = (1 << 10) - 1;
}

/// 맞거나 막은 쪽이 겪는 일
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReactDef {
    pub stun: u32,
    /// 때린 쪽에서 멀어지는 속도
    pub vx: f32,
    #[serde(default)]
    pub vy: f32,
    /// 밀리는 거리. 뒤가 벽이라 덜 밀리면 그만큼 때린 쪽이 물러난다.
    pub push: f32,
    /// 경직이 풀린 뒤에도 맞지 않는 시간. 공격을 시작하면 바로 끝난다.
    #[serde(default)]
    pub grace: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlockDef {
    pub stun: u32,
    pub vx: f32,
    pub push: f32,
    pub stop: u32,
    #[serde(default)]
    pub cut: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveDef {
    pub damage: f32,
    /// 맞는 순간 두 사람이 함께 멈추는 시간
    pub stop: u32,
    /// 맞혔을 때 때린 쪽에 남는 동작. 없으면 원래 동작을 끝까지 한다.
    #[serde(default)]
    pub cut: Option<u32>,
    pub hit: ReactDef,
    /// 떠 있는 상대가 맞았을 때. 없으면 `hit`과 같다.
    #[serde(default)]
    pub air: Option<ReactDef>,
    /// 막혔을 때. 없으면 막기를 뚫는다.
    #[serde(default)]
    pub block: Option<BlockDef>,
    /// 땅에서 쳐서 땅의 상대에게 닿거나 막히면 2타로 이어진다
    #[serde(default)]
    pub chains: bool,
    /// 공중에서 쳤을 때 달라지는 값
    #[serde(default)]
    pub leap: Option<LeapDef>,
    /// 맞으면 쓰러진다
    #[serde(default)]
    pub downs: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LeapDef {
    pub damage: f32,
    /// 맞혔을 때 때린 쪽에 남는 동작
    pub cut: u32,
}

/// 쓰러뜨리기. 쓰러진 동안은 맞지 않고, 일어나는 순간부터 서로 고른다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DownDef {
    /// 쓰러져 있는 시간
    pub stun: u32,
    pub vx: f32,
    pub vy: f32,
    /// 쓰러지며 밀려나는 거리
    pub push: f32,
    /// 때린 쪽에 남는 동작
    pub cut: u32,
    /// 때린 쪽이 따라붙거나 물러나 만드는 거리
    pub gap: f32,
    /// 일어난 뒤 이 안에 다시 쓰러지면 멀리 날아간다
    pub again: u32,
    /// 구르는 동안 맞지 않는 시간
    pub roll_iframe: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MovesDef {
    pub attack: MoveDef,
    pub follow: MoveDef,
    pub heavy: MoveDef,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DuelDef {
    #[serde(rename = "_notes", default)]
    pub notes: Vec<String>,
    pub arena_width: f32,
    pub spawns: [f32; 2],
    pub hp: f32,
    /// 이만큼 먼저 이기면 경기가 끝난다
    pub wins: u8,
    pub ready_frames: u32,
    pub round_frames: u32,
    pub rest_frames: u32,
    /// 물러나는 빠르기 (px/프레임)
    pub slide: f32,
    /// 누른 공격을 기억하는 시간
    pub press: u32,
    /// 1타가 닿은 뒤 2타를 누를 수 있는 시간
    pub chain: u32,
    /// 막을 수 있는 횟수와, 막지 않는 동안 한 번이 돌아오는 시간
    pub guard_pips: u32,
    pub guard_regen: u32,
    /// 막고 굳은 것이 풀린 뒤, 막기를 떼면 바로 움직일 수 있는 시간
    pub guard_free: u32,
    pub down: DownDef,
    pub moves: MovesDef,
    pub class: ClassDef,
}

/// 대전에서 쓰는 스킬 번호
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Slots {
    attack: u8,
    follow: u8,
    heavy: u8,
    dash: u8,
    guard: u8,
    roll: u8,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DuelConfig {
    pub def: DuelDef,
    pub core: Config,
    slots: Slots,
}

impl DuelConfig {
    pub fn builtin() -> Self {
        Self::from_json(RULES).expect("내장 설정은 테스트로 검증된다")
    }

    pub fn from_json(rules: &str) -> Result<Self, ConfigError> {
        let def: DuelDef = serde_json::from_str(rules)?;
        let bad = |m: &str| Err(ConfigError::Invalid(format!("대전: {m}")));
        let inside = |x: f32| x > 0.0 && x < def.arena_width;
        if !(def.hp > 0.0 && def.slide > 0.0) || !def.spawns.into_iter().all(inside) {
            return bad("hp, slide, spawns 범위 오류");
        }
        if def.wins == 0 || def.ready_frames == 0 || def.round_frames == 0 || def.rest_frames == 0 {
            return bad("wins와 시간은 1 이상");
        }
        if def.press == 0 || def.chain == 0 || def.guard_regen == 0 {
            return bad("press, chain, guard_regen은 1 이상");
        }
        let mut boss: BossDef = serde_json::from_str(BOSS)?;
        boss.gimmick = GimmickDef::None;
        boss.arena_width = def.arena_width;
        [boss.player_spawn_x, boss.spawn_x] = def.spawns;
        let core = Config::new(def.class.clone(), boss, EnvDef::default())?;
        let find = |id: &str| core.class.skills.iter().position(|s| s.id == id);
        let (Some(attack), Some(follow), Some(heavy), Some(dash), Some(guard), Some(roll)) = (
            find("attack"),
            find("follow"),
            find("heavy"),
            find("dash"),
            find("guard"),
            find("roll"),
        ) else {
            return bad("attack, follow, heavy, dash, guard, roll이 모두 필요함");
        };
        let slots = Slots {
            attack: attack as u8,
            follow: follow as u8,
            heavy: heavy as u8,
            dash: dash as u8,
            guard: guard as u8,
            roll: roll as u8,
        };
        Ok(Self { def, core, slots })
    }

    fn move_of(&self, skill: u8) -> Option<&MoveDef> {
        if skill == self.slots.attack {
            Some(&self.def.moves.attack)
        } else if skill == self.slots.follow {
            Some(&self.def.moves.follow)
        } else if skill == self.slots.heavy {
            Some(&self.def.moves.heavy)
        } else {
            None
        }
    }

    /// 규칙이 같은지 견주는 값 (FNV-1a)
    pub fn rules_hash() -> u32 {
        RULES.bytes().fold(Hasher::default(), Hasher::byte).0
    }

    fn body(&self, i: usize) -> World {
        let mut w = World::new(&self.core, 0);
        w.player.x = self.def.spawns[i];
        w.player.facing = if self.def.spawns[i] <= self.def.spawns[1 - i] {
            1.0
        } else {
            -1.0
        };
        w.player.hp = self.def.hp;
        w.boss.actor.x = NOWHERE;
        w
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// 시작 전. 움직일 수 없다.
    Ready,
    Fight,
    /// 라운드가 끝나고 쉬는 동안
    Rest,
    /// 경기 끝. 둘 다 `AGAIN`을 누르면 새 경기를 한다.
    Done,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DuelEvent {
    Cast {
        who: u8,
        skill: u8,
    },
    /// `who`가 맞았다
    Hit {
        who: u8,
        skill: u8,
        damage: f32,
        x: f32,
        y: f32,
    },
    /// `who`가 막았다
    Block {
        who: u8,
        skill: u8,
        x: f32,
        y: f32,
    },
    /// 이긴 쪽. 비기면 2
    Round {
        winner: u8,
    },
}

const MAX_DUEL_EVENTS: usize = 6;

#[derive(Clone, Debug, PartialEq)]
pub struct DuelState {
    pub frame: u32,
    pub bodies: [World; 2],
    /// 지난 틱의 버튼
    prev: [u16; 2],
    /// 지금 휘두르는 공격을 이미 판정했는지
    swung: [bool; 2],
    /// 벽 앞의 상대를 때려서 물러날 남은 거리. 부호가 방향이다.
    slide: [f32; 2],
    /// 맞는 순간 두 사람과 시계가 함께 멈춰 있는 남은 시간
    pub stop: u32,
    /// 누른 기본공격과 강공격을 기억하는 남은 시간
    press: [[u32; 3]; 2],
    /// 2타를 이을 수 있는 남은 시간
    pub chain: [u32; 2],
    /// 남은 막기 횟수와, 다음 한 번을 위해 쌓인 시간
    pub pips: [u32; 2],
    pub regen: [u32; 2],
    /// 막은 뒤 굳어 있는 남은 시간
    pub lock: [u32; 2],
    /// 막은 뒤, 막기를 떼면 후딜 없이 움직일 수 있는 남은 시간
    pub blocked: [u32; 2],
    /// 쓰러진 뒤 남은 시간. 누워 있는 시간과 `again`을 더한 값에서 시작한다.
    pub fell: [u32; 2],
    /// 쓰러질 때 밀려난 방향. 구르기도 이쪽으로 간다.
    back: [i8; 2],
    pub phase: Phase,
    /// 이 단계가 끝날 때까지 남은 프레임
    pub left: u32,
    pub wins: [u8; 2],
    /// 끝난 라운드 수
    pub round: u8,
    pub again: [bool; 2],
    events: [Option<DuelEvent>; MAX_DUEL_EVENTS],
}

pub const BOTH: [usize; 2] = [0, 1];

impl DuelState {
    pub fn new(cfg: &DuelConfig) -> Self {
        Self {
            frame: 0,
            bodies: BOTH.map(|i| cfg.body(i)),
            prev: [0; 2],
            swung: [false; 2],
            slide: [0.0; 2],
            stop: 0,
            press: [[0; 3]; 2],
            chain: [0; 2],
            pips: [cfg.def.guard_pips; 2],
            regen: [0; 2],
            lock: [0; 2],
            blocked: [0; 2],
            fell: [0; 2],
            back: [0; 2],
            phase: Phase::Ready,
            left: cfg.def.ready_frames,
            wins: [0; 2],
            round: 0,
            again: [false; 2],
            events: [None; MAX_DUEL_EVENTS],
        }
    }

    /// 마지막 틱에서 일어난 일
    pub fn events(&self) -> impl Iterator<Item = &DuelEvent> {
        self.events.iter().flatten()
    }

    fn emit(&mut self, e: DuelEvent) {
        if let Some(slot) = self.events.iter_mut().find(|s| s.is_none()) {
            *slot = Some(e);
        }
    }

    pub fn tick(&mut self, cfg: &DuelConfig, buttons: [u16; 2]) {
        self.frame += 1;
        self.events = [None; MAX_DUEL_EVENTS];
        let fighting = self.phase == Phase::Fight;
        if fighting {
            for i in BOTH {
                let fresh = buttons[i] & !self.prev[i];
                for (left, b) in
                    self.press[i]
                        .iter_mut()
                        .zip([button::ATTACK, button::HEAVY, button::DASH])
                {
                    if fresh & b != 0 {
                        *left = cfg.def.press;
                    }
                }
            }
            if self.stop > 0 {
                // 멈춘 동안에도 누른 것은 기억한다
                self.stop -= 1;
                self.prev = buttons;
                return;
            }
        }
        for i in BOTH {
            let input = if fighting {
                self.hold_guard(cfg, i, buttons[i]);
                self.read_input(cfg, i, buttons[i])
            } else {
                self.bodies[i].player.holding = false;
                InputFrame::default()
            };
            self.advance(cfg, i, &input);
        }
        if fighting {
            for i in BOTH {
                self.count_down(cfg, i);
            }
            self.strike(cfg);
        }
        for w in &mut self.bodies {
            skills::tick_timers(&cfg.core, w);
        }
        self.referee(cfg, buttons);
        self.prev = buttons;
    }

    pub fn guarding(&self, cfg: &DuelConfig, i: usize) -> bool {
        let act = self.bodies[i].player.act;
        act.is_some_and(|a| a.skill == cfg.slots.guard && a.phase == SkillPhase::Active)
    }

    /// 막기를 이어 갈지 정한다. 막은 뒤 굳어 있는 동안은 손을 떼도 이어진다.
    fn hold_guard(&mut self, cfg: &DuelConfig, i: usize, buttons: u16) {
        let keep = buttons & button::GUARD != 0 && self.pips[i] > 0;
        self.bodies[i].player.holding = keep || self.lock[i] > 0;
        if !self.guarding(cfg, i) {
            self.blocked[i] = 0;
        } else if self.blocked[i] > 0 && !self.bodies[i].player.holding {
            self.bodies[i].player.act = None;
        }
    }

    /// 대전에만 있는 시간을 한 틱 줄인다.
    fn count_down(&mut self, cfg: &DuelConfig, i: usize) {
        for left in self.press[i].iter_mut().chain([
            &mut self.chain[i],
            &mut self.lock[i],
            &mut self.blocked[i],
            &mut self.fell[i],
        ]) {
            *left = left.saturating_sub(1);
        }
        if self.pips[i] == cfg.def.guard_pips {
            self.regen[i] = 0;
        } else if !self.guarding(cfg, i) {
            self.regen[i] += 1;
            if self.regen[i] >= cfg.def.guard_regen {
                self.regen[i] = 0;
                self.pips[i] += 1;
            }
        }
    }

    /// 한 사람의 입력, 시전, 이동. 상대는 읽지 않는다.
    fn advance(&mut self, cfg: &DuelConfig, i: usize, input: &InputFrame) {
        let core = &cfg.core;
        let w = &mut self.bodies[i];
        w.frame = self.frame;
        w.events.clear();
        w.stats = StepStats::default();
        w.player.steer = input.move_dir;
        if let Some(a) = input.trigger {
            skills::handle_trigger(core, w, a, input.move_dir);
        }
        if let Some(s) = input.skill {
            let rolls = s == cfg.slots.roll;
            if rolls {
                // 어느 쪽을 누르고 있어도 밀려난 쪽으로 구른다
                w.player.steer = 0;
                w.player.facing = -self.back[i] as f32;
            }
            skills::cast(core, w, s);
            if rolls {
                w.player.hurt_iframe = cfg.def.down.roll_iframe + 1;
            }
        }
        let free = physics::is_free(w);
        skills::tick_fsm(core, w);
        w.player.steer = 0;
        // 맞지 않는 동안 마음대로 때릴 수 없게 한다
        let attacking = |a: Act| a.phase == SkillPhase::Startup && cfg.move_of(a.skill).is_some();
        if w.player.act.is_some_and(attacking) {
            w.player.hurt_iframe = 0;
        }
        physics::tick(core, w, input, free);
        let step = self.slide[i].clamp(-cfg.def.slide, cfg.def.slide);
        if step != 0.0 {
            let half = core.class.body.width * 0.5;
            w.player.x = (w.player.x + step).clamp(half, cfg.def.arena_width - half);
            self.slide[i] -= step;
        }
        let mut cast = None;
        for e in w.events.iter() {
            if let Event::SkillStarted { skill } = e {
                cast = Some(*skill);
            }
        }
        if let Some(skill) = cast {
            self.emit(DuelEvent::Cast {
                who: i as u8,
                skill,
            });
        }
    }

    /// 이번 틱에 판정할 `i`의 공격
    fn swing(&mut self, cfg: &DuelConfig, i: usize) -> Option<(u8, Aabb)> {
        let w = &self.bodies[i];
        let skill = match w.player.act {
            Some(a) if a.phase == SkillPhase::Active && cfg.move_of(a.skill).is_some() => a.skill,
            _ => {
                self.swung[i] = false;
                return None;
            }
        };
        if std::mem::replace(&mut self.swung[i], true) {
            return None;
        }
        skills::skill_box(&cfg.core, w, skill).map(|b| (skill, b))
    }

    /// 두 공격을 모두 판정한 뒤에 한꺼번에 적용한다. 동시에 때리면 둘 다 맞는다.
    fn strike(&mut self, cfg: &DuelConfig) {
        let swings = BOTH.map(|i| self.swing(cfg, i));
        let bodies = &self.bodies;
        let landed = BOTH.map(|a| {
            let (skill, area) = swings[a]?;
            let (from, to) = (&bodies[a], &bodies[1 - a]);
            let open = to.player.hurt_iframe == 0 && area.overlaps(&to.player_box(&cfg.core));
            // 자리가 같으면 때린 쪽이 보는 방향으로 민다
            let gap = to.player.x - from.player.x;
            let dir = if gap == 0.0 {
                from.player.facing
            } else {
                gap.signum()
            };
            open.then_some((skill, dir))
        });
        // 맞으면 물러나던 것을 멈춘다. 서로 때렸을 때 새로 정한 거리까지 지우지 않게 먼저 한다.
        for a in BOTH {
            if landed[a].is_some() {
                self.slide[1 - a] = 0.0;
            }
        }
        // 먼저 적용한 쪽이 나중 쪽의 모습을 바꾸므로 뛰어서 쳤는지는 미리 본다
        let leapt = BOTH.map(|i| !self.bodies[i].player.grounded);
        for a in BOTH {
            if let Some((skill, dir)) = landed[a] {
                self.land(cfg, a, skill, dir, leapt[a]);
            }
        }
        // 서로 맞혔으면 둘 다 이어 칠 수 없다
        if landed.iter().all(Option::is_some) {
            self.chain = [0; 2];
            if self.down(cfg, 0) > 0 && self.down(cfg, 1) > 0 {
                // 함께 쓰러지면 아무도 따라붙지 않는다
                self.slide = [0.0; 2];
            }
        }
    }

    /// 쓰러져 누워 있는 남은 시간
    pub fn down(&self, cfg: &DuelConfig, i: usize) -> u32 {
        self.fell[i].saturating_sub(cfg.def.down.again)
    }

    /// `a`가 상대를 바로 앞에 쓰러뜨리고 `gap`만큼 떨어진 자리로 간다.
    fn knock_down(&mut self, cfg: &DuelConfig, a: usize, damage: f32, dir: f32) {
        let d = cfg.def.down;
        let v = 1 - a;
        let hit = Hit {
            damage,
            vx: dir * d.vx,
            vy: d.vy,
            stun: d.stun,
            seal: false,
        };
        let x = self.bodies[v].player.x;
        self.bodies[v].hit_player(&cfg.core, &hit);
        let p = &mut self.bodies[v].player;
        p.hurt_iframe = d.stun + 1;
        p.facing = -dir;
        self.back[v] = dir as i8;
        self.fell[v] = d.stun + d.again;
        if let Some(act) = &mut self.bodies[a].player.act {
            act.cut = Some(d.cut);
        }
        let half = cfg.core.class.body.width * 0.5;
        let inside = |x: f32| x.clamp(half, cfg.def.arena_width - half);
        let lands = inside(x + dir * d.push);
        self.slide[a] = inside(lands - dir * d.gap) - self.bodies[a].player.x;
    }

    fn land(&mut self, cfg: &DuelConfig, a: usize, skill: u8, dir: f32, leapt: bool) {
        let Some(m) = cfg.move_of(skill) else { return };
        let v = 1 - a;
        let who = v as u8;
        let guarding = self.guarding(cfg, v);
        // 뛰어서 친 공격은 이어지지 않고, 막히면 빈틈이 그대로 남는다
        let chain = if m.chains && !leapt { cfg.def.chain } else { 0 };
        let p = &mut self.bodies[v].player;
        let (x, y) = (p.x, p.y);
        let (cut, push) = if let Some(b) = m.block.filter(|_| guarding) {
            p.vx = dir * b.vx;
            self.lock[v] = b.stun;
            self.blocked[v] = b.stun + cfg.def.guard_free;
            self.pips[v] = self.pips[v].saturating_sub(1);
            self.chain[a] = chain;
            self.stop = self.stop.max(b.stop);
            self.emit(DuelEvent::Block { who, skill, x, y });
            if leapt {
                (None, 0.0)
            } else {
                (b.cut, b.push)
            }
        } else {
            let react = if p.grounded {
                m.hit
            } else {
                m.air.unwrap_or(m.hit)
            };
            let leap = m.leap.filter(|_| leapt);
            let damage = leap.map_or(m.damage, |l| l.damage);
            self.chain[v] = 0;
            self.lock[v] = 0;
            let falls = m.downs || !p.grounded;
            if falls && self.fell[v] == 0 {
                self.chain[a] = 0;
                self.stop = self.stop.max(m.stop);
                self.emit(DuelEvent::Hit {
                    who,
                    skill,
                    damage,
                    x,
                    y,
                });
                return self.knock_down(cfg, a, damage, dir);
            }
            self.chain[a] = if p.grounded { chain } else { 0 };
            if falls {
                // 일어나자마자 다시 쓰러지면 멀리 날아가 공세가 끝난다
                self.fell[v] = 0;
            }
            let hit = Hit {
                damage,
                vx: dir * react.vx,
                vy: react.vy,
                stun: react.stun,
                seal: false,
            };
            self.bodies[v].hit_player(&cfg.core, &hit);
            self.bodies[v].player.hurt_iframe = if react.grace > 0 {
                react.stun + react.grace
            } else {
                0
            };
            self.stop = self.stop.max(m.stop);
            self.emit(DuelEvent::Hit {
                who,
                skill,
                damage,
                x,
                y,
            });
            (leap.map(|l| l.cut).or(m.cut), react.push)
        };
        if let Some(act) = &mut self.bodies[a].player.act {
            act.cut = cut;
        }
        let half = cfg.core.class.body.width * 0.5;
        let room = if dir > 0.0 {
            cfg.def.arena_width - half - x
        } else {
            x - half
        };
        self.slide[a] = -dir * (push - room).max(0.0);
    }

    fn referee(&mut self, cfg: &DuelConfig, buttons: [u16; 2]) {
        self.left = self.left.saturating_sub(1);
        match self.phase {
            Phase::Ready if self.left == 0 => {
                self.phase = Phase::Fight;
                self.left = cfg.def.round_frames;
            }
            Phase::Fight => {
                let hp = BOTH.map(|i| self.bodies[i].player.hp);
                if hp[0] > 0.0 && hp[1] > 0.0 && self.left > 0 {
                    return;
                }
                // 비기면 둘 다 이긴 것으로 센다
                for i in BOTH {
                    self.wins[i] += (hp[i] >= hp[1 - i]) as u8;
                }
                let winner = if hp[0] == hp[1] {
                    2
                } else {
                    (hp[1] > hp[0]) as u8
                };
                self.round += 1;
                self.stop = 0;
                self.phase = Phase::Rest;
                self.left = cfg.def.rest_frames;
                self.emit(DuelEvent::Round { winner });
            }
            Phase::Rest if self.left == 0 => {
                if self.wins.iter().any(|w| *w >= cfg.def.wins) {
                    self.phase = Phase::Done;
                } else {
                    *self = Self {
                        frame: self.frame,
                        prev: self.prev,
                        wins: self.wins,
                        round: self.round,
                        ..Self::new(cfg)
                    };
                }
            }
            Phase::Done => {
                for i in BOTH {
                    self.again[i] |= buttons[i] & button::AGAIN != 0;
                }
                if self.again == [true; 2] {
                    *self = Self {
                        frame: self.frame,
                        ..Self::new(cfg)
                    };
                }
            }
            _ => {}
        }
    }

    /// 경기에서 이긴 쪽. 비기면 2, 아직이면 `None`
    pub fn winner(&self) -> Option<u8> {
        let [a, b] = self.wins;
        (self.phase == Phase::Done).then_some(if a == b { 2 } else { (b > a) as u8 })
    }

    /// 두 컴퓨터의 상태가 같은지 견주는 값
    pub fn checksum(&self) -> u32 {
        let Self {
            frame,
            bodies,
            prev,
            swung,
            slide,
            stop,
            press,
            chain,
            pips,
            regen,
            lock,
            blocked,
            fell,
            back,
            phase,
            left,
            wins,
            round,
            again,
            events: _,
        } = self;
        let mut h = Hasher::default();
        h = h
            .word(*frame)
            .word(*phase as u32)
            .word(*left)
            .word(*round as u32)
            .word(*stop);
        for i in BOTH {
            h = h
                .word(prev[i] as u32)
                .word(swung[i] as u32)
                .float(slide[i])
                .word(wins[i] as u32)
                .word(again[i] as u32)
                .word(press[i][0])
                .word(press[i][1])
                .word(press[i][2])
                .word(chain[i])
                .word(pips[i])
                .word(regen[i])
                .word(lock[i])
                .word(blocked[i])
                .word(fell[i])
                .word(back[i] as u32);
            h = hash_player(h, &bodies[i].player);
        }
        h.0
    }
}

/// 대전에서 바뀌는 값을 모두 넣는다. 아델만 쓰는 값은 대전에서 늘 처음 그대로다.
fn hash_player(h: Hasher, p: &PlayerState) -> Hasher {
    let mut h = h
        .float(p.x)
        .float(p.y)
        .float(p.vx)
        .float(p.vy)
        .float(p.facing)
        .float(p.hp)
        .float(p.dash_vx)
        .word(p.grounded as u32)
        .word(p.crouching as u32)
        .word(p.air_jump_used as u32)
        .word(p.up_jump_used as u32)
        .word(p.buffered.map_or(u32::MAX, u32::from))
        .word(p.stun)
        .word(p.iframe)
        .word(p.hurt_iframe)
        .word(p.dash_left)
        .word(p.holding as u32);
    if let Some(a) = p.act {
        h = h
            .word(a.skill as u32)
            .word(a.phase as u32)
            .word(a.left)
            .word(a.age)
            .word(a.held)
            .word(a.cut.unwrap_or(u32::MAX));
    }
    for c in &p.cooldowns {
        h = h.word(*c);
    }
    h
}

#[derive(Clone, Copy)]
struct Hasher(u32);

impl Default for Hasher {
    fn default() -> Self {
        Self(0x811c_9dc5)
    }
}

impl Hasher {
    fn byte(self, b: u8) -> Self {
        Self((self.0 ^ b as u32).wrapping_mul(0x0100_0193))
    }
    fn word(self, v: u32) -> Self {
        v.to_le_bytes().into_iter().fold(self, Self::byte)
    }
    fn float(self, v: f32) -> Self {
        self.word(v.to_bits())
    }
}

impl DuelState {
    /// 지금 쓸 수 있는 스킬인지. 화면의 칸과 입력이 같은 함수를 쓴다.
    pub fn can_use(&self, cfg: &DuelConfig, i: usize, skill: u8) -> bool {
        let w = &self.bodies[i];
        let s = cfg.slots;
        let allowed = if skill == s.follow {
            self.chain[i] > 0
        } else if skill == s.guard {
            self.pips[i] > 0
        } else if skill == s.roll {
            // 일어나는 순간에만
            self.fell[i] + WAKE >= cfg.def.down.again
        } else {
            true
        };
        allowed && skills::can_cast(&cfg.core, w, skill)
    }

    /// 버튼을 한 틱의 입력으로 바꾼다. 이동과 점프를 누르는 법은 보스전(web/game/input.js)과 같다.
    fn read_input(&mut self, cfg: &DuelConfig, i: usize, now: u16) -> InputFrame {
        use button::*;
        let on = |b: u16| now & b != 0;
        let p = &self.bodies[i].player;
        let move_dir = on(RIGHT) as i8 - on(LEFT) as i8;
        // 시전 중이 아닌 틱에만 돌아선다. 돌아서려는 동안은 공격을 미뤄 그 틱을 만든다.
        let turning = move_dir != 0 && move_dir as f32 != p.facing;
        let trigger = (p.grounded && on(JUMP) && !on(DOWN)).then_some(ActionId::Jump);
        let s = cfg.slots;
        let [attack, heavy, dash] = self.press[i].map(|left| left > 0);
        let skill = [
            (on(GUARD), s.guard),
            (on(DASH) || dash, s.roll),
            (on(DASH), s.dash),
            (attack, s.follow),
            (heavy && !turning, s.heavy),
            (attack && !turning, s.attack),
        ]
        .into_iter()
        .filter(|(wanted, _)| *wanted)
        .map(|(_, k)| k)
        .find(|&k| self.can_use(cfg, i, k));
        // 한 번 누르면 한 번만 나간다
        if skill == Some(s.heavy) {
            self.press[i][1] = 0;
        } else if skill == Some(s.roll) {
            self.press[i][2] = 0;
        } else if skill.is_some_and(|k| cfg.move_of(k).is_some()) {
            self.press[i][0] = 0;
            // 연타해도 2타가 처음부터 다시 나가지 않는다
            self.chain[i] = 0;
        }
        InputFrame {
            move_dir,
            crouch: on(DOWN) && move_dir == 0,
            trigger,
            skill,
            hold: None,
            float: false,
        }
    }
}

/// 설정을 함께 들고 다니는 대전
#[derive(Clone)]
pub struct Duel {
    pub cfg: Arc<DuelConfig>,
    pub s: DuelState,
}

impl Duel {
    pub fn new(cfg: Arc<DuelConfig>) -> Self {
        let s = DuelState::new(&cfg);
        Self { cfg, s }
    }
    pub fn tick(&mut self, buttons: [u16; 2]) {
        self.s.tick(&self.cfg, buttons);
    }
}
