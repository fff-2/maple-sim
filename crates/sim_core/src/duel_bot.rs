//! 대전 연습 상대. 사람처럼 상대의 모습을 몇 프레임 늦게 본다. 규칙에는 영향을 주지 않는다.

use crate::duel::{button, button::*, DuelConfig, DuelState};
use crate::types::SkillPhase;
use crate::world::SimRng;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    /// 다가가서 1타만
    Rush,
    /// 다가가서 늘 2타까지
    Mash,
    /// `Mix`와 같지만 보지 않고 늘 2타까지
    Blind,
    /// 끝 거리에서 1타만 치고 물러난다
    Poke,
    /// 뛰면서 때리기만
    Jump,
    /// 막기만
    Turtle,
    /// 닿는 거리에 들면 막고, 막은 뒤나 빈틈에 때린다
    Counter,
    /// 물러나 있다가 헛친 공격만 벌한다
    Whiff,
    /// 강공격만
    Heavy,
    /// 한 대 앞서면 도망만
    Flee,
    /// 막고 반격하면서 강공격은 보고 끊거나 피한다
    Wall,
    /// 대시하고 바로 1타, 2타
    Charge,
    /// 상황에 따라 섞는다
    Mix,
    /// 걸어가서 일정한 주기로 기본공격만 연타한다
    Tap,
    /// 아무 버튼이나 누른다
    Random,
}

impl Style {
    pub const ALL: [Self; 15] = [
        Self::Rush,
        Self::Mash,
        Self::Blind,
        Self::Poke,
        Self::Jump,
        Self::Turtle,
        Self::Counter,
        Self::Whiff,
        Self::Heavy,
        Self::Flee,
        Self::Wall,
        Self::Charge,
        Self::Mix,
        Self::Tap,
        Self::Random,
    ];

    pub fn name(self) -> String {
        format!("{self:?}")
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.name() == name)
    }
}

/// 일어나는 순간의 선택
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wake {
    Guard,
    Attack,
    Roll,
    Heavy,
    Still,
}

/// 쓰러뜨린 뒤의 선택
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Press {
    Attack,
    Heavy,
    /// 구르기를 미리 따라간다
    Chase,
    /// 막으며 기다린다
    Guard,
    Back,
}

/// 늦게 보이는 상대의 모습
#[derive(Clone, Copy, Default)]
struct Seen {
    x: f32,
    y: f32,
    /// 시전 중인 스킬과, 판정이 지났는지
    skill: Option<u8>,
    spent: bool,
    guarding: bool,
    hurt: bool,
    /// 상대가 막을 수 없다
    open: bool,
}

const MEMORY: usize = 32;
/// 기본공격이 닿는 거리보다 조금 안쪽
const REACH: f32 = 225.0;
const HEAVY_REACH: f32 = 190.0;
/// 이보다 빠르게 떨어질 때 공격을 누르면 선 상대에게 닿는다
const DIVE: f32 = -210.0;
/// 점프에 대응하는 동안은 `keep`이 이 값보다 크고, 그동안 다시 고르지 않는다
const ANSWER: u32 = 100;
/// 엎드리는 계획. `DOWN`은 물러나기다.
const DUCK: u16 = UP | DOWN;
/// 1타가 닿은 뒤의 2타
const FOLLOW_REACH: f32 = 300.0;

pub struct Bot {
    style: Style,
    me: usize,
    /// 상대를 보고 움직이기까지의 프레임
    late: usize,
    seen: [Seen; MEMORY],
    rng: SimRng,
    /// 정한 행동을 이어 갈 프레임
    keep: u32,
    plan: u16,
    /// 아무것도 하지 않고 기다릴 프레임
    wait: u32,
    /// 지금 나오는 강공격을 알아챘는지
    alert: Option<bool>,
    /// 지난번에 누른 것. 공격은 떼었다 눌러야 나간다.
    last: u16,
    /// 쓰러진 적이 있어 일어날 때 골라야 한다
    downed: bool,
    /// 이번에 쓰러뜨린 뒤의 행동을 골랐다
    pressed: bool,
    /// 고른 행동의 버튼과 이어 갈 프레임
    script: (u16, u32),
    /// `Tap`이 다가가는 거리
    reach: f32,
    /// `Tap`이 공격을 누르는 주기
    pub period: u32,
    /// 정하면 늘 그것만 한다
    pub wake: Option<Wake>,
    pub press: Option<Press>,
}

impl Bot {
    pub fn new(style: Style, me: usize, late: usize, seed: u64) -> Self {
        let mut rng = SimRng::new(seed);
        // 다른 방식의 난수 순서는 그대로 둔다
        let (period, reach) = if style == Style::Tap {
            (rng.int(6, 16), rng.range(190.0, 220.0))
        } else {
            (0, 0.0)
        };
        Self {
            style,
            me,
            late: late.min(MEMORY - 1),
            seen: [Seen::default(); MEMORY],
            rng,
            period,
            reach,
            keep: 0,
            wait: 0,
            alert: None,
            plan: 0,
            last: 0,
            downed: false,
            pressed: false,
            script: (0, 0),
            wake: None,
            press: None,
        }
    }

    pub fn buttons(&mut self, cfg: &DuelConfig, s: &DuelState) -> u16 {
        let wanted = self.choose(cfg, s);
        self.last = wanted & !(self.last & (ATTACK | HEAVY));
        self.last
    }

    /// 쓰러졌다 일어나거나 쓰러뜨린 뒤에 할 것. 둘 다 보고 고르지 않고 미리 정한다.
    fn around_a_fall(&mut self, cfg: &DuelConfig, s: &DuelState) -> Option<u16> {
        let [p, foe] = [self.me, 1 - self.me].map(|i| &s.bodies[i].player);
        let (to, away) = if foe.x >= p.x {
            (RIGHT, LEFT)
        } else {
            (LEFT, RIGHT)
        };
        let face = if (foe.x - p.x) * p.facing < 0.0 {
            to
        } else {
            0
        };
        let roll = self.rng.unit();
        if s.down(cfg, self.me) > 0 && p.stun > 0 {
            self.downed = true;
            self.script = (0, 0);
        } else if self.downed {
            self.downed = false;
            let pick = self.wake.unwrap_or(match roll {
                r if r < 0.38 => Wake::Guard,
                r if r < 0.6 => Wake::Attack,
                r if r < 0.82 => Wake::Roll,
                r if r < 0.94 => Wake::Heavy,
                _ => Wake::Still,
            });
            self.script = match pick {
                Wake::Guard => (GUARD, 22),
                Wake::Attack => (face | ATTACK, 1),
                Wake::Roll => (DASH, 1),
                Wake::Heavy => (face | HEAVY, 1),
                Wake::Still => (0, 6),
            };
        }
        let fallen = s.down(cfg, 1 - self.me) > 0;
        if !fallen {
            self.pressed = false;
        } else if !self.pressed && p.act.is_none() && p.stun == 0 {
            self.pressed = true;
            let pick = self.press.unwrap_or(match roll {
                r if r < 0.36 => Press::Attack,
                r if r < 0.62 => Press::Heavy,
                r if r < 0.78 => Press::Chase,
                r if r < 0.94 => Press::Guard,
                _ => Press::Back,
            });
            self.script = match pick {
                Press::Attack => (face | ATTACK, 1),
                Press::Heavy => (face | HEAVY, 1),
                Press::Chase => (to | DASH, 1),
                Press::Guard => (GUARD, 24),
                Press::Back => (away, 14),
            };
        }
        if self.script.1 == 0 {
            return None;
        }
        self.script.1 -= 1;
        Some(self.script.0)
    }

    fn tap(&mut self, far: f32, to: u16, face: u16) -> u16 {
        self.keep = self.keep.saturating_sub(1);
        if far > self.reach {
            return to;
        }
        if self.keep > 0 {
            return face;
        }
        self.keep = self.period;
        face | ATTACK
    }

    fn fumble(&mut self) -> u16 {
        if self.keep == 0 {
            self.keep = self.rng.int(4, 14);
            let any = (ALL & !AGAIN) as u32;
            self.plan = (self.rng.int(0, any) & self.rng.int(0, any)) as u16;
        }
        self.keep -= 1;
        self.plan
    }

    fn choose(&mut self, cfg: &DuelConfig, s: &DuelState) -> u16 {
        let id = |id: &str| cfg.def.class.skills.iter().position(|k| k.id == id);
        let skill = |name: &str| id(name).map(|i| i as u8);
        let other = &s.bodies[1 - self.me].player;
        let t = s.frame as usize;
        self.seen[t % MEMORY] = Seen {
            x: other.x,
            y: other.y,
            skill: other.act.map(|a| a.skill),
            spent: other.act.is_some_and(|a| a.phase != SkillPhase::Startup),
            guarding: s.guarding(cfg, 1 - self.me),
            hurt: other.stun > 0,
            open: s.pips[1 - self.me] == 0,
        };
        let foe = self.seen[t.saturating_sub(self.late) % MEMORY];
        let p = &s.bodies[self.me].player;
        let gap = foe.x - p.x;
        let far = gap.abs();
        let (to, away) = if gap >= 0.0 {
            (RIGHT, LEFT)
        } else {
            (LEFT, RIGHT)
        };
        // 돌아서 있으면 그쪽을 보면서 때린다
        let face = if gap * p.facing < 0.0 { to } else { 0 };
        match self.style {
            Style::Tap => return self.tap(far, to, face),
            Style::Random => return self.fumble(),
            _ => {}
        }
        let me = self.me;
        let ready = |name: &str| skill(name).is_some_and(|i| s.can_use(cfg, me, i));
        let doing = |name: &str| foe.skill.is_some() && foe.skill == skill(name);

        let plain = matches!(
            self.style,
            Style::Rush
                | Style::Mash
                | Style::Blind
                | Style::Poke
                | Style::Jump
                | Style::Turtle
                | Style::Heavy
                | Style::Whiff
        );
        if !plain {
            if let Some(b) = self.around_a_fall(cfg, s) {
                return b;
            }
            // 구르는 것을 보면 따라가 때린다
            if doing("roll") && p.stun == 0 && p.act.is_none() {
                return if far < REACH { face | ATTACK } else { to };
            }
        }

        // 1타가 닿은 뒤: 2타를 할지 정하는 동안 다른 것은 하지 않는다
        if s.chain[self.me] > 0 {
            let go = match self.style {
                Style::Mash | Style::Blind | Style::Jump => true,
                Style::Counter
                | Style::Wall
                | Style::Charge
                | Style::Whiff
                | Style::Mix
                | Style::Flee => foe.hurt,
                _ => false,
            };
            return if go { ATTACK } else { 0 };
        }
        // 동작 중에 누른 공격은 남아 있다가 저절로 나가므로, 움직일 수 있을 때만 누른다
        let blocked = s.blocked[self.me] > 0;
        let free = (p.act.is_none() || blocked && s.lock[self.me] == 0) && p.stun == 0;
        let hit = if free { face | ATTACK } else { 0 };
        let smash = if free { face | HEAVY } else { 0 };
        let swinging = doing("attack") || doing("follow") || doing("heavy");
        if !doing("heavy") {
            self.alert = None;
        }
        let whiffed = swinging && foe.spent && foe.y < 50.0;
        match self.style {
            Style::Tap | Style::Random => 0,
            Style::Rush | Style::Mash => {
                if far < REACH {
                    // 사람처럼 누르는 때가 조금씩 다르다
                    if self.rng.unit() < 0.2 {
                        hit
                    } else {
                        0
                    }
                } else if ready("dash") && far > 420.0 {
                    to | DASH
                } else {
                    to
                }
            }
            Style::Poke => {
                if far < 195.0 {
                    away
                } else if far < REACH + 10.0 {
                    hit
                } else {
                    to
                }
            }
            Style::Jump => {
                if !p.grounded {
                    // 내려오면서 때린다
                    to | if far < REACH && p.vy < DIVE { hit } else { 0 }
                } else if far < REACH {
                    face | JUMP
                } else {
                    to | JUMP
                }
            }
            Style::Turtle => {
                if far < 330.0 {
                    GUARD
                } else {
                    0
                }
            }
            Style::Charge => {
                if far < REACH {
                    hit
                } else if far < 480.0 && ready("dash") {
                    to | DASH
                } else if far > 420.0 {
                    to
                } else {
                    away
                }
            }
            Style::Wall if doing("heavy") && !foe.spent && far < 260.0 => {
                if !free {
                    0
                } else if far > 100.0 && ready("dash") {
                    away | DASH
                } else {
                    hit
                }
            }
            Style::Counter | Style::Wall => {
                if (whiffed || blocked && free) && far < REACH {
                    hit
                } else if whiffed && far < FOLLOW_REACH + 160.0 && ready("dash") {
                    to | DASH
                } else if far < FOLLOW_REACH {
                    if s.pips[self.me] > 0 {
                        GUARD
                    } else {
                        away
                    }
                } else {
                    to
                }
            }
            Style::Whiff => {
                if whiffed && far < REACH {
                    hit
                } else if whiffed && far < 460.0 && ready("dash") {
                    to | DASH
                } else if far < 270.0 {
                    away
                } else if far > 310.0 {
                    to
                } else {
                    0
                }
            }
            Style::Heavy => {
                if far < HEAVY_REACH {
                    smash
                } else {
                    to
                }
            }
            Style::Flee if p.hp > other.hp => {
                let wall =
                    p.x < 80.0 && away == LEFT || p.x > cfg.def.arena_width - 80.0 && away == RIGHT;
                let run = if wall { to } else { away };
                if far > 420.0 {
                    0
                } else if !p.grounded {
                    run
                } else if wall || !ready("dash") {
                    run | JUMP
                } else {
                    run | DASH
                }
            }
            Style::Flee | Style::Mix | Style::Blind => {
                // 뛰었으면 내려오면서 때린다
                if !p.grounded {
                    return to | if far < REACH && p.vy < DIVE { hit } else { 0 };
                }
                // 뛰어드는 상대는 엎드려 피하거나, 막거나, 떨어뜨리거나, 물러난다
                if foe.y > 20.0 && far < 320.0 && self.keep < ANSWER {
                    self.keep = ANSWER + 34;
                    self.wait = 0;
                    self.plan = match self.rng.unit() {
                        r if r < 0.35 => DUCK,
                        r if r < 0.66 => GUARD,
                        r if r < 0.9 => {
                            self.wait = 21u32.saturating_sub(self.late as u32);
                            ATTACK
                        }
                        _ => DOWN,
                    };
                }
                if self.keep == ANSWER {
                    self.keep = 0;
                }
                if self.wait > 0 {
                    self.wait -= 1;
                    return 0;
                }
                // 보고 대응하는 것: 강공격은 끊거나 피하고, 빈틈은 벌하고, 막기만 하면 뚫는다.
                // 강공격은 가끔 놓친다.
                let noticed = doing("heavy") && {
                    let sharp = self.rng.unit() < 0.6;
                    *self.alert.get_or_insert(sharp)
                };
                if noticed && !foe.spent && far < 260.0 {
                    return if ready("dash") {
                        away | DASH
                    } else if far < REACH {
                        hit
                    } else {
                        away
                    };
                }
                if whiffed {
                    return if far < REACH {
                        hit
                    } else if far < 460.0 && ready("dash") {
                        to | DASH
                    } else {
                        to
                    };
                }
                // 막은 뒤에는 바로 되받아치거나 계속 막는다
                if blocked && s.lock[self.me] > 0 {
                    self.keep = self.rng.int(14, 26);
                    self.plan = if self.rng.unit() < 0.65 {
                        ATTACK
                    } else {
                        GUARD
                    };
                    return GUARD;
                }
                // 내 공격이 막혔으면 상대가 먼저 움직이므로 대개 막는다
                if p.act.is_some() && foe.guarding && self.plan == ATTACK {
                    self.keep = self.rng.int(28, 44);
                    self.plan = if self.rng.unit() < 0.75 { GUARD } else { DOWN };
                }
                if foe.guarding && p.act.is_none() && self.plan != HEAVY && self.rng.unit() < 0.12 {
                    self.keep = self.rng.int(40, 60);
                    self.plan = HEAVY;
                }
                if self.keep == 0 {
                    self.keep = self.rng.int(6, 16);
                    let roll = self.rng.unit();
                    // 막을 수 없는 상대에게는 더 세게 나간다
                    let guard = if foe.open { 0.1 } else { 0.34 };
                    self.plan = if far < REACH + 25.0 {
                        match roll {
                            r if r < guard && ready("guard") => {
                                self.keep = self.rng.int(16, 36);
                                GUARD
                            }
                            r if r < 0.74 => ATTACK,
                            r if r < 0.84 => HEAVY,
                            r if r < 0.88 => JUMP,
                            _ => DOWN, // 물러난다
                        }
                    } else if far < 330.0 {
                        match roll {
                            r if r < 0.34 => UP, // 다가간다
                            r if r < 0.44 => DASH,
                            r if r < 0.54 => JUMP,
                            r if r < 0.72 => DOWN,
                            r if r < 0.84 => GUARD,
                            _ => 0,
                        }
                    } else if roll < 0.25 {
                        DASH
                    } else {
                        UP
                    };
                }
                self.keep -= 1;
                match self.plan {
                    ATTACK if far < REACH + 10.0 => hit,
                    HEAVY if far < HEAVY_REACH => smash,
                    ATTACK | HEAVY => to,
                    GUARD => GUARD,
                    JUMP => to | JUMP,
                    DASH => to | DASH,
                    UP => to,
                    DUCK => button::DOWN,
                    DOWN => away,
                    _ => 0,
                }
            }
        }
    }
}
