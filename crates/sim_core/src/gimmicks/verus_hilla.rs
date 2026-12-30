//! 진 힐라: 해골, 붉은 실, 촛불, 제단, 낫 베기.

use crate::boss;
use crate::config::Config;
use crate::env::{nearest, ObsSink};
use crate::physics::Aabb;
use crate::skills;
use crate::types::*;
use crate::world::{Hit, World};

/// 관측에 넣는 가장 가까운 실의 개수
pub const THREAD_SLOTS: usize = 4;
/// 좌우 자리마다 실이 닿을 때를 적는 칸의 수와 간격. 가운데가 지금 서 있는 자리다.
pub const DANGER_CELLS: usize = 33;
pub const DANGER_GAP: f32 = 28.0;
/// 몸 둘레를 촘촘히 본 칸 수와 간격
pub const NEAR_CELLS: usize = 17;
pub const NEAR_GAP: f32 = 8.0;
/// 정화 버프 키. 스킬 인덱스와 겹치지 않는다.
const ALTAR_BUFF_KEY: u8 = u8::MAX;

/// 관측에서 낫 타이머를 나누는 값(프레임). 주기를 줄여도 같은 값은 같은 시간을 뜻한다.
const SCYTHE_SCALE: f32 = 9000.0;

fn scythe_period(d: &VerusHillaDef, hp_ratio: f32) -> u32 {
    d.scythe
        .iter()
        .find(|s| hp_ratio > s.hp_above)
        .or(d.scythe.last())
        .map_or(u32::MAX, |s| s.frames)
}

fn next_volley(t: &ThreadDef, w: &mut World) -> u32 {
    let mut left = t.volley_cooldown;
    while w.rng.range(0.0, 1.0) >= t.volley_chance {
        left += t.volley_roll;
    }
    left
}

/// 다음 다발이 언제 나올지 다시 뽑는다. 마지막 다발 뒤로 지난 시간과 어긋나지 않게 한다.
pub fn redraw_volley(s: &mut VerusHillaState, t: &ThreadDef, w: &mut World) {
    let late = (s.volley_waited + 1).saturating_sub(t.volley_cooldown);
    let passed = late.div_ceil(t.volley_roll.max(1)) * t.volley_roll;
    s.volley_left = next_volley(t, w) + passed - s.volley_waited;
}

/// 순서표 `pick`번
fn table_volley(t: &ThreadDef, pick: usize) -> Volley {
    let mut v = Volley::default();
    for [hand, config] in t.volleys[pick].iter().take(MAX_THREADS) {
        v.drops[v.len] = HandDrop {
            hand: *hand,
            config: *config,
            flipped: false,
        };
        v.len += 1;
    }
    v
}

/// `from`번째부터의 손 순서와 모양, 좌우를 무작위로 바꾼다.
fn shuffle_from(v: &mut Volley, from: usize, t: &ThreadDef, w: &mut World) {
    for n in (from + 1..v.len).rev() {
        v.drops.swap(n, w.rng.int(from as u32, n as u32) as usize);
    }
    for drop in &mut v.drops[from..v.len] {
        drop.config = w.rng.int(0, t.configs.len() as u32 - 1) as usize;
        drop.flipped = w.rng.int(0, 1) != 0;
    }
}

impl VerusHillaState {
    pub fn new(d: &VerusHillaDef, cfg: &Config, w: &mut World) -> Self {
        let period = scythe_period(d, w.boss_hp_ratio(cfg));
        let mut s = Self {
            green: d.skulls,
            red: 0,
            candles: 0,
            candles_needed: 0,
            scythe_left: period,
            scythe_period: period,
            volley_left: next_volley(&d.threads, w),
            volley_waited: 0,
            thread_immunity: 0,
            fragments_left: 0,
            threads: [None; MAX_THREADS],
            volley: Volley::default(),
            altar: None,
            altar_delay: 0,
        };
        s.reset_candles(d);
        s
    }

    /// 해골을 이미 잃은 상태로 바꾼다.
    pub fn start_worn(&mut self, d: &VerusHillaDef, s: WornStart) {
        self.green = s.skulls.clamp(1, d.skulls);
        self.red = 0;
        self.reset_candles(d);
        self.scythe_left = ((self.scythe_period as f64 * s.scythe_left) as u32).max(1);
    }

    /// 제단 연습 상태로 바꾼다. 실제로 나올 수 있는 상태만 만든다.
    pub fn start_near_altar(&mut self, d: &VerusHillaDef, s: AltarStart) {
        let skulls = s.skulls.clamp(1, d.skulls);
        self.green = skulls;
        self.red = 0;
        self.reset_candles(d);
        // 촛불은 실에 맞아야 켜지고, 그때 생긴 빨간 해골은 정화나 낫 베기까지 남는다.
        // 그래서 해골이 하나면 촛불이 켜져 있을 수 없다
        if skulls < 2 {
            return;
        }
        let missing = s.missing.min(self.candles_needed).min(skulls - 1);
        self.candles = self.candles_needed - missing;
        self.red = self.candles.min(skulls - 1);
        self.green = skulls - self.red;
        if missing == 0 {
            self.altar_delay = d.altar.spawn_delay.max(1);
        }
    }

    /// 실에 맞고 죽으며 빨간 해골이 쌓인 상태로 바꾼다. 촛불을 다 켤 만큼 맞았으면 곧 제단이 생긴다.
    pub fn start_with_red(&mut self, d: &VerusHillaDef, s: RedStart) {
        (self.green, self.red) = (s.skulls.min(d.skulls), 0);
        self.reset_candles(d);
        (self.green, self.red) = (s.green().max(1), s.hits);
        self.candles = s.hits.min(self.candles_needed);
        if self.candles == self.candles_needed {
            self.altar_delay = d.altar.spawn_delay.max(1);
        }
    }

    /// 정화까지의 진행도(0~1). 촛불을 다 켜면 `candle_share`, 제단을 다 풀면 0.4를 더한다.
    pub fn purify_progress(&self, d: &VerusHillaDef, candle_share: f64) -> f64 {
        let candles = self.candles as f64 / self.candles_needed.max(1) as f64;
        let taps = self
            .altar
            .map_or(0.0, |a| a.taps as f64 / d.altar.taps as f64);
        candle_share * candles + 0.4 * taps
    }

    /// 사망: 초록 해골 1개를 잃는다. 빨간 해골과 촛불, 제단은 그대로 남는다.
    pub fn lose_life(&mut self, w: &mut World) {
        self.green = self.green.saturating_sub(1);
        w.stats.lost += 1;
        w.stats.deaths += 1;
    }

    pub fn tick(&mut self, d: &VerusHillaDef, cfg: &Config, w: &mut World) {
        let bound = w.boss.bound > 0;
        self.thread_immunity = self.thread_immunity.saturating_sub(1);
        if !(bound && d.bind_pauses_threads) {
            self.tick_threads(d, cfg, w);
        } else {
            self.threads = [None; MAX_THREADS];
        }
        self.tick_fragments(&d.threads, w);
        self.tick_altar(d, cfg, w);
        if !(bound && d.bind_pauses_scythe) {
            self.tick_scythe(d, cfg, w);
        }
    }

    /// 순서표 하나를 골라 천장의 손들이 차례로 실을 내린다. `random`의 비율만큼은 손의 순서와
    /// 손마다의 모양, 좌우를 무작위로 한다.
    fn spawn_volley(&mut self, t: &ThreadDef, random: f64, w: &mut World) {
        w.seen.threads = 0;
        let pick = w.rng.int(0, t.volleys.len() as u32 - 1) as usize;
        self.volley = table_volley(t, pick);
        // 0이면 난수를 뽑지 않아 실제 규칙의 수열이 그대로다
        self.volley.random = random > 0.0 && f64::from(w.rng.range(0.0, 1.0)) < random;
        if self.volley.random {
            shuffle_from(&mut self.volley, 0, t, w);
        }
        self.hang_from(0, 0, t);
    }

    /// 다발의 `from`번째 손부터 실을 건다. `passed`는 다발이 시작된 뒤 지난 프레임이다.
    fn hang_from(&mut self, from: usize, passed: u32, t: &ThreadDef) {
        for n in from..self.volley.len {
            let drop = self.volley.drops[n];
            let side = if drop.flipped { -1.0 } else { 1.0 };
            let hand = t.hands[drop.hand];
            for [top, bottom] in &t.configs[drop.config] {
                let thread = Thread {
                    x_top: hand + side * top,
                    x_bottom: hand + side * bottom,
                    top: t.top,
                    delay: t.telegraph + n as u32 * t.hand_gap - passed,
                    active: t.active,
                };
                if let Some(slot) = self.threads.iter_mut().find(|s| s.is_none()) {
                    *slot = Some(thread);
                }
            }
        }
    }

    /// 아직 화면에 없는 손의 실을, 이미 보이는 손과 어긋나지 않게 다시 뽑는다.
    pub fn redraw_threads(&mut self, t: &ThreadDef, w: &mut World) {
        let last = self.threads.iter().flatten().map(|th| th.delay).max();
        let Some(last) = last.filter(|d| *d > t.telegraph) else {
            return;
        };
        let passed = t.telegraph + (self.volley.len as u32 - 1) * t.hand_gap - last;
        let shown = (passed / t.hand_gap.max(1)) as usize + 1;
        if self.volley.random {
            shuffle_from(&mut self.volley, shown, t, w);
        } else {
            let seen = self.volley.drops;
            let fits = |k: &usize| table_volley(t, *k).drops[..shown] == seen[..shown];
            let count = (0..t.volleys.len()).filter(fits).count() as u32;
            let pick = w.rng.int(0, count - 1) as usize;
            if let Some(k) = (0..t.volleys.len()).filter(fits).nth(pick) {
                self.volley = table_volley(t, k);
            }
        }
        for slot in &mut self.threads {
            *slot = slot.filter(|th| th.delay <= t.telegraph);
        }
        self.hang_from(shown, passed, t);
    }

    fn tick_threads(&mut self, d: &VerusHillaDef, cfg: &Config, w: &mut World) {
        let t = &d.threads;
        for k in 0..MAX_THREADS {
            let Some(mut th) = self.threads[k] else {
                continue;
            };
            if th.delay > 0 {
                th.delay -= 1;
            } else {
                let touched = self.thread_immunity == 0
                    && w.player_box(cfg).hits_segment(
                        th.x_top,
                        th.top,
                        th.x_bottom,
                        0.0,
                        t.half_thickness,
                    );
                if touched && skills::is_invincible(cfg, w) {
                    w.events.push(Event::HitBlocked { x: w.player.x });
                } else if touched {
                    self.on_thread_hit(d, cfg, w);
                }
                th.active -= 1;
            }
            self.threads[k] = (th.active > 0).then_some(th);
        }
        self.volley_left -= 1;
        self.volley_waited += 1;
        if self.volley_left == 0 {
            self.volley_waited = 0;
            self.volley_left = next_volley(t, w);
            self.spawn_volley(t, cfg.env.random_threads, w);
        }
    }

    fn on_thread_hit(&mut self, d: &VerusHillaDef, cfg: &Config, w: &mut World) {
        self.thread_immunity = d.threads.hit_immunity;
        if self.green > 0 {
            self.green -= 1;
            self.red += 1;
            self.candles = (self.candles + 1).min(self.candles_needed);
            w.stats.reddened += 1;
            w.events.push(Event::SkullReddened);
            if self.candles == self.candles_needed && self.altar.is_none() && self.altar_delay == 0
            {
                self.altar_delay = d.altar.spawn_delay.max(1);
            }
        }
        self.fragments_left = d.threads.fragments.delay.max(1);
        w.hit_player(
            cfg,
            &Hit {
                damage: 0.0,
                vx: 0.0,
                vy: 0.0,
                stun: d.threads.stun,
                seal: true,
            },
        );
    }

    /// 잡힌 영혼의 조각이 천장에서 플레이어 주변으로 천천히 떨어진다.
    fn tick_fragments(&mut self, t: &ThreadDef, w: &mut World) {
        if self.fragments_left == 0 {
            return;
        }
        self.fragments_left -= 1;
        if self.fragments_left > 0 {
            return;
        }
        let f = &t.fragments;
        let mid = f.count.saturating_sub(1) as f32 * 0.5;
        for k in 0..f.count {
            w.spawn_projectile(Projectile {
                x: w.player.x,
                y: t.top,
                vx: (k as f32 - mid) * f.spread * f.fall_speed / t.top,
                vy: -f.fall_speed,
                half_width: f.half_size,
                half_height: f.half_size,
                damage: f.damage,
                stun: f.stun,
            });
        }
    }

    fn tick_altar(&mut self, d: &VerusHillaDef, cfg: &Config, w: &mut World) {
        let a = &d.altar;
        if let Some(altar) = &mut self.altar {
            altar.life -= 1;
            let touched = a.boss_touch_destroys
                && w.boss.away == 0
                && (w.boss.actor.x - altar.x).abs() <= cfg.boss.body.width * 0.5;
            if altar.life == 0 || touched {
                self.altar = None;
                self.altar_delay = a.spawn_delay.max(1);
            }
        } else if self.altar_delay > 0 {
            self.altar_delay -= 1;
            if self.altar_delay == 0 {
                let mut x = 0.0;
                // 보스와 겹치지 않는 자리를 몇 번만 시도한다 (틱 시간을 고정하기 위해).
                for _ in 0..8 {
                    x = w.rng.range(a.margin, cfg.boss.arena_width - a.margin);
                    if (x - w.boss.actor.x).abs() >= a.min_boss_distance {
                        break;
                    }
                }
                self.altar = Some(Altar {
                    x,
                    taps: 0,
                    life: a.lifetime,
                });
                w.events.push(Event::AltarSpawned { x });
            }
        }
    }

    fn reset_candles(&mut self, d: &VerusHillaDef) {
        self.candles = 0;
        self.candles_needed = ((self.green + self.red) as f32 * d.candle_fraction).ceil() as u32;
        self.altar = None;
        self.altar_delay = 0;
    }

    fn tick_scythe(&mut self, d: &VerusHillaDef, cfg: &Config, w: &mut World) {
        self.scythe_left -= 1;
        if self.scythe_left > 0 {
            return;
        }
        w.stats.lost += self.red;
        w.events.push(Event::ScytheCut { lost: self.red });
        self.red = 0;
        self.reset_candles(d);
        self.scythe_period = scythe_period(d, w.boss_hp_ratio(cfg));
        self.scythe_left = self.scythe_period;
        boss::leave(cfg, w, d.scythe_away, d.scythe_guard);
    }

    /// 땅을 딛고 제단 위에 있으면 누를 수 있다. 경직과 시전은 막지 않지만 부활하는 동안은 안 된다.
    pub fn can_interact(&self, d: &VerusHillaDef, w: &World) -> bool {
        w.player.grounded
            && w.player.respawn == 0
            && self
                .altar
                .is_some_and(|a| (a.x - w.player.x).abs() <= d.altar.radius)
    }

    pub fn interact(&mut self, d: &VerusHillaDef, w: &mut World) {
        if !self.can_interact(d, w) {
            return;
        }
        let Some(altar) = &mut self.altar else { return };
        altar.taps += 1;
        if altar.taps < d.altar.taps {
            return;
        }
        let purified = self.red;
        self.green += self.red;
        self.red = 0;
        self.reset_candles(d);
        w.stats.purified += purified;
        let healed = d.altar.heal.min(1.0 - w.player.hp);
        w.player.hp += healed;
        w.player.hp_lock = d.altar.hp_lock_frames;
        w.stats.altars += 1;
        w.stats.healed += healed;
        w.add_buff(BuffInst {
            key: ALTAR_BUFF_KEY,
            damage_mult: d.altar.buff_damage_mult,
            resource_gain_mult: 1.0,
            extra_swords: 0,
            left: d.altar.buff_frames,
        });
        w.events.push(Event::AltarCleared { purified });
    }
}

pub fn write_obs<S: ObsSink>(
    pair: Option<(&VerusHillaState, &VerusHillaDef)>,
    cfg: &Config,
    w: &World,
    out: &mut S,
) {
    let Some((s, d)) = pair else {
        out.put_all("green_skulls", &[0.0]);
        out.put_all("red_skulls", &[0.0]);
        out.put_all("candle_ratio", &[0.0]);
        out.put_all("scythe_timer", &[0.0]);
        out.put_all("altar_active", &[0.0]);
        out.put_all("altar_rel_x", &[0.0]);
        out.put_all("altar_progress", &[0.0]);
        out.put_all("thread_immunity", &[0.0]);
        out.put_all("fragment_timer", &[0.0]);
        out.put_all("threads", &[0.0; THREAD_SLOTS * 4]);
        return;
    };
    let max = d.skulls as f32;
    let px = w.player.x;
    out.put("green_skulls", s.green as f32 / max);
    out.put("red_skulls", s.red as f32 / max);
    out.put(
        "candle_ratio",
        s.candles as f32 / s.candles_needed.max(1) as f32,
    );
    out.put("scythe_timer", s.scythe_left as f32 / SCYTHE_SCALE);
    out.put("altar_active", s.altar.is_some() as u8 as f32);
    out.put(
        "altar_rel_x",
        s.altar.map_or(0.0, |a| (a.x - px) / cfg.boss.arena_width),
    );
    out.put(
        "altar_progress",
        s.altar.map_or(0.0, |a| a.taps as f32 / d.altar.taps as f32),
    );
    let t = &d.threads;
    out.put(
        "thread_immunity",
        s.thread_immunity as f32 / t.hit_immunity.max(1) as f32,
    );
    out.put(
        "fragment_timer",
        s.fragments_left as f32 / t.fragments.delay.max(1) as f32,
    );

    for slot in &near_threads(s, d, w)[..THREAD_SLOTS] {
        out.put_all("threads", &thread_obs(slot, d, cfg));
    }
}

/// 궤적이 보이는 실을 플레이어 발 높이에서 가까운 순서로. 아직 보이지 않는 실은 관측에도 넣지 않는다.
fn near_threads(
    s: &VerusHillaState,
    d: &VerusHillaDef,
    w: &World,
) -> [Option<(f32, Thread)>; MAX_THREADS] {
    nearest(visible_threads(s, d).map(|th| {
        let t = (w.player.y / th.top).min(1.0);
        let x = th.x_bottom + (th.x_top - th.x_bottom) * t;
        (x - w.player.x, *th)
    }))
}

fn visible_threads<'a>(
    s: &'a VerusHillaState,
    d: &'a VerusHillaDef,
) -> impl Iterator<Item = &'a Thread> {
    let all = s.threads.iter().flatten();
    all.filter(|th| th.delay <= d.threads.telegraph)
}

/// 존재, 상대 위치, 기울기, 판정까지 남은 시간
fn thread_obs(slot: &Option<(f32, Thread)>, d: &VerusHillaDef, cfg: &Config) -> [f32; 4] {
    slot.map_or([0.0; 4], |(rel, th)| {
        [
            1.0,
            rel / cfg.boss.arena_width,
            (th.x_top - th.x_bottom) / cfg.boss.arena_width,
            th.delay as f32 / d.threads.telegraph as f32,
        ]
    })
}

/// 화면에 보이는 나머지 실과, 좌우 자리마다 서 있으면 실에 닿기까지 남은 시간.
pub fn write_more_obs<S: ObsSink>(
    pair: Option<(&VerusHillaState, &VerusHillaDef)>,
    cfg: &Config,
    w: &World,
    out: &mut S,
) {
    let Some((s, d)) = pair else {
        out.put_all("threads_far", &[0.0; (MAX_THREADS - THREAD_SLOTS) * 4]);
        out.put_all("thread_danger", &[0.0; DANGER_CELLS]);
        return;
    };
    for slot in &near_threads(s, d, w)[THREAD_SLOTS..] {
        out.put_all("threads_far", &thread_obs(slot, d, cfg));
    }
    let body = &cfg.class.body;
    let half = body.width * 0.5;
    for k in 0..DANGER_CELLS {
        let x = w.player.x + (k as f32 - (DANGER_CELLS / 2) as f32) * DANGER_GAP;
        let v = if x < half || x > cfg.boss.arena_width - half {
            -1.0 // 벽 너머
        } else {
            let there = Aabb {
                x0: x - half,
                x1: x + half,
                y0: 0.0,
                y1: body.height,
            };
            thread_danger(s, d, &there)
        };
        out.put("thread_danger", v);
    }
}

/// 몸이 `there`에 있으면 실에 닿는가. 막 보이기 시작하면 0.2, 판정이 시작되면 1. 닿는 실이 없으면 0
fn thread_danger(s: &VerusHillaState, d: &VerusHillaDef, there: &Aabb) -> f32 {
    let pad = d.threads.half_thickness;
    visible_threads(s, d)
        .filter(|t| there.hits_segment(t.x_top, t.top, t.x_bottom, 0.0, pad))
        .map(|t| 1.0 - 0.8 * t.delay as f32 / d.threads.telegraph as f32)
        .fold(0.0, f32::max)
}

/// 지금 높이와 자세 그대로 조금씩 옆에 있으면 실에 닿는가. `thread_danger`는 땅에 서 있을 때만 본다.
pub fn write_near_obs<S: ObsSink>(
    pair: Option<(&VerusHillaState, &VerusHillaDef)>,
    cfg: &Config,
    w: &World,
    out: &mut S,
) {
    let body = w.player_box(cfg);
    let half = cfg.class.body.width * 0.5;
    for k in 0..NEAR_CELLS {
        let by = (k as f32 - (NEAR_CELLS / 2) as f32) * NEAR_GAP;
        let x = w.player.x + by;
        let there = Aabb {
            x0: body.x0 + by,
            x1: body.x1 + by,
            ..body
        };
        let v = match pair {
            _ if x < half || x > cfg.boss.arena_width - half => -1.0,
            Some((s, d)) => thread_danger(s, d, &there),
            None => 0.0,
        };
        out.put("thread_near", v);
    }
}

/// 제단이 사라지기까지 남은 시간.
pub fn write_last_obs<S: ObsSink>(pair: Option<(&VerusHillaState, &VerusHillaDef)>, out: &mut S) {
    let left = pair.and_then(|(s, d)| {
        let altar = s.altar?;
        Some(altar.life as f32 / d.altar.lifetime.max(1) as f32)
    });
    out.put("altar_left", left.unwrap_or(0.0));
}
