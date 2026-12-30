//! 범용 보스 엔진: 패턴(예고 → 판정 → 후딜), 소환수, 투사체, 독 안개.
//! 보스와 소환수는 같은 패턴 엔진을 쓰고, 수치와 범위는 전부 보스 JSON에 있다.

use crate::config::Config;
use crate::physics::Aabb;
use crate::skills;
use crate::types::*;
use crate::world::{Hit, World};

/// 쓸 패턴이 없을 때 다시 고르기까지의 프레임. 그동안 플레이어에게 걸어간다.
const RETHINK: u32 = 6;

/// 패턴 엔진이 개체에 대해 알아야 하는 설정.
struct Kind<'a> {
    patterns: &'a [PatternDef],
    idle: [u32; 2],
    walk_speed: f32,
    approach: f32,
    half_width: f32,
    arena: f32,
}

impl<'a> Kind<'a> {
    fn boss(b: &'a BossDef) -> Self {
        Kind {
            patterns: &b.patterns,
            idle: b.idle_frames,
            walk_speed: b.walk_speed,
            approach: b.approach_distance,
            half_width: b.body.width * 0.5,
            arena: b.arena_width,
        }
    }
    fn minion(b: &BossDef, m: &'a MinionDef) -> Self {
        Kind {
            patterns: &m.patterns,
            idle: m.idle_frames,
            walk_speed: m.walk_speed,
            approach: m.approach_distance,
            half_width: m.body.width * 0.5,
            arena: b.arena_width,
        }
    }
    fn clamp(&self, x: f32) -> f32 {
        x.clamp(self.half_width, self.arena - self.half_width)
    }
}

/// 저항 중이 아니면 바인드를 건다. 진행 중이던 패턴은 취소된다. 소환수는 멈추지 않는다.
pub fn try_bind(cfg: &Config, w: &mut World, frames: u32) -> bool {
    if w.boss.bind_resist > 0 || w.boss.away > 0 {
        return false;
    }
    // 저항은 바인드가 걸린 순간부터 센다.
    w.boss.bind_resist = cfg.boss.bind_resist_frames;
    hold(cfg, w, frames);
    true
}

/// 저항과 상관없이 묶는다. 이미 더 길게 묶여 있으면 그대로 둔다.
pub fn hold(cfg: &Config, w: &mut World, frames: u32) {
    if w.boss.away > 0 {
        return;
    }
    w.boss.bound = w.boss.bound.max(frames);
    let mut a = w.boss.actor;
    go_idle(w, &mut a, cfg.boss.idle_frames);
    w.boss.actor = a;
    w.events.push(Event::BossBound { frames });
}

/// 보스가 하던 패턴을 멈추고 `away`프레임 동안 사라진다. 돌아온 뒤 `guard`프레임은 맞지 않는다.
pub fn leave(cfg: &Config, w: &mut World, away: u32, guard: u32) {
    w.boss.away = away;
    w.boss.guard = away + guard;
    let mut a = w.boss.actor;
    go_idle(w, &mut a, cfg.boss.idle_frames);
    w.boss.actor = a;
}

fn go_idle(w: &mut World, a: &mut Actor, [lo, hi]: [u32; 2]) {
    a.left = w.rng.int(lo, hi);
    a.phase = BossPhase::Idle;
    a.pattern_hit = false;
    a.waited = 0;
}

/// 쉬는 보스와 소환수가 언제 움직일지 다시 뽑는다. 지금까지 쉰 시간과 어긋나지 않게 한다.
pub fn redraw_idle(cfg: &Config, w: &mut World) {
    let World {
        rng, boss, minions, ..
    } = w;
    let mut redraw = |a: &mut Actor, [lo, hi]: [u32; 2]| {
        if a.phase == BossPhase::Idle {
            a.left = if a.waited < hi {
                rng.int(lo.max(a.waited + 1), hi) - a.waited
            } else {
                rng.int(1, RETHINK) // 쓸 수 있는 공격이 없어 다시 고르는 중
            };
        }
    };
    redraw(&mut boss.actor, cfg.boss.idle_frames);
    for m in minions.iter_mut().flatten().filter(|m| m.downed == 0) {
        redraw(&mut m.actor, cfg.boss.minions[m.kind as usize].idle_frames);
    }
}

fn alive(w: &World, kind: u8) -> u32 {
    w.minions
        .iter()
        .flatten()
        .filter(|m| m.kind == kind)
        .count() as u32
}

/// 공격이 앞쪽으로 닿는 거리. 공격이 아니면 없음. 보스는 늘 플레이어를 보고 공격을 시작한다.
fn reach(p: &PatternDef) -> Option<f32> {
    if !p.zones.is_empty() && p.teleport == Some(TeleportAt::Telegraph) {
        return Some(f32::INFINITY);
    }
    let far = p.zones.iter().map(|z| z.max).reduce(f32::max)?;
    Some(far + p.move_speed * p.active as f32 * DT)
}

fn in_phase(p: &PatternDef, phase: u32) -> bool {
    p.weight > 0 && phase >= p.min_phase && p.max_phase.is_none_or(|m| phase <= m)
}

fn usable(cfg: &Config, w: &World, a: &Actor, i: usize, ps: &[PatternDef], phase: u32) -> bool {
    let p = &ps[i];
    let gap = (w.player.x - a.x).abs();
    in_phase(p, phase)
        && a.cooldowns[i] == 0
        && reach(p).is_none_or(|r| gap <= r)
        && p.summon_idx
            .is_none_or(|k| alive(w, k) < cfg.boss.minions[k as usize].max_alive)
}

/// 쓸 수 있는 패턴을 가중치로 뽑는다. 모두 쿨타임이거나 닿지 않으면 없음.
fn pick_pattern(cfg: &Config, w: &mut World, a: &Actor, ps: &[PatternDef]) -> Option<u8> {
    let phase = w.boss_phase_index(cfg);
    let total: u32 = ps
        .iter()
        .enumerate()
        .filter(|(i, _)| usable(cfg, w, a, *i, ps, phase))
        .map(|(_, p)| p.weight)
        .sum();
    if total == 0 {
        return None;
    }
    let mut roll = w.rng.int(0, total - 1);
    for (i, p) in ps.iter().enumerate() {
        if !usable(cfg, w, a, i, ps, phase) {
            continue;
        }
        if roll < p.weight {
            return Some(i as u8);
        }
        roll -= p.weight;
    }
    None
}

fn begin(w: &mut World, a: &mut Actor, k: &Kind, i: u8) {
    let p = &k.patterns[i as usize];
    a.pattern = i;
    a.phase = BossPhase::Telegraph;
    a.left = p.telegraph;
    a.pattern_hit = false;
    a.cooldowns[i as usize] = p.cooldown;
    if p.teleport == Some(TeleportAt::Telegraph) {
        a.x = k.clamp(w.player.x);
    }
}

/// 예고가 끝나는 순간: 순간이동, 투사체 발사, 소환.
fn activate(cfg: &Config, w: &mut World, a: &mut Actor, k: &Kind) {
    let p = &k.patterns[a.pattern as usize];
    a.phase = BossPhase::Active;
    a.left = p.active;
    if p.teleport == Some(TeleportAt::Active) {
        a.x = k.clamp(w.player.x);
    }
    if let Some(kind) = p.summon_idx {
        summon(cfg, w, a, kind);
    }
}

fn fire(w: &mut World, a: &Actor, p: &PatternDef) {
    let elapsed = p.active - a.left;
    for s in p.shots.iter().filter(|s| s.after == elapsed) {
        let vx = a.facing * s.vx;
        w.spawn_projectile(Projectile {
            x: a.x + vx.signum() * s.offset,
            y: s.y,
            vx,
            vy: 0.0,
            half_width: s.half_width,
            half_height: s.half_height,
            damage: s.damage,
            stun: s.stun,
        });
    }
}

fn summon(cfg: &Config, w: &mut World, a: &Actor, kind: u8) {
    let def = &cfg.boss.minions[kind as usize];
    let k = Kind::minion(&cfg.boss, def);
    let idle = w.rng.int(def.idle_frames[0], def.idle_frames[1]);
    let m = Minion {
        kind,
        actor: Actor::new(k.clamp(a.x + a.facing * 150.0), a.facing, idle),
        hp: def.hp.unwrap_or(f64::MAX),
        downed: 0,
        revives: def.revives,
        life: def.lifetime.unwrap_or(u32::MAX),
    };
    if let Some(slot) = w.minions.iter_mut().find(|s| s.is_none()) {
        *slot = Some(m);
        w.events.push(Event::MinionSummoned { kind });
    }
}

fn zones_of(a: &Actor, p: &PatternDef) -> [Option<ZoneView>; ZONES_PER_PATTERN] {
    let mut out = [None; ZONES_PER_PATTERN];
    let frames_to_hit = match a.phase {
        BossPhase::Telegraph => a.left,
        BossPhase::Active => 0,
        _ => return out,
    };
    for (slot, z) in out.iter_mut().zip(&p.zones) {
        let (h0, h1) = (z.height, z.height_max.unwrap_or(z.height));
        *slot = Some(if a.facing > 0.0 {
            ZoneView {
                x_min: a.x + z.min,
                x_max: a.x + z.max,
                height_left: h0,
                height_right: h1,
                frames_to_hit,
            }
        } else {
            ZoneView {
                x_min: a.x - z.max,
                x_max: a.x - z.min,
                height_left: h1,
                height_right: h0,
                frames_to_hit,
            }
        });
    }
    out
}

/// 예고 중이거나 판정 중인 모든 공격 범위. 앞쪽은 보스, 뒤쪽은 소환수.
pub fn active_zones(cfg: &Config, w: &World) -> [Option<ZoneView>; MAX_ZONES] {
    let mut out = [None; MAX_ZONES];
    let a = &w.boss.actor;
    out[..ZONES_PER_PATTERN].copy_from_slice(&zones_of(a, &cfg.boss.patterns[a.pattern as usize]));
    for (slot, m) in out[ZONES_PER_PATTERN..].iter_mut().zip(&w.minions) {
        let Some(m) = m else { continue };
        let def = &cfg.boss.minions[m.kind as usize];
        *slot = if m.downed > 0 {
            let hw = def.body.width * 0.5;
            (def.downed_touch_damage > 0.0).then_some(ZoneView {
                x_min: m.actor.x - hw,
                x_max: m.actor.x + hw,
                height_left: def.body.height * 0.5,
                height_right: def.body.height * 0.5,
                frames_to_hit: 0,
            })
        } else {
            zones_of(&m.actor, &def.patterns[m.actor.pattern as usize])[0]
        };
    }
    out
}

/// 공격 범위마다 판정이 끝나는 프레임을 붙인다. `active_zones`와 같은 순서다.
pub fn zone_windows(cfg: &Config, w: &World) -> [Option<(ZoneView, u32)>; MAX_ZONES] {
    let end = |a: &Actor, p: &PatternDef| match a.phase {
        BossPhase::Telegraph => a.left + p.active,
        _ => a.left,
    };
    let zones = active_zones(cfg, w);
    std::array::from_fn(|k| {
        let zone = zones[k]?;
        let end = match k.checked_sub(ZONES_PER_PATTERN) {
            None => {
                let a = &w.boss.actor;
                end(a, &cfg.boss.patterns[a.pattern as usize])
            }
            Some(k) => {
                let m = w.minions[k].as_ref()?;
                let def = &cfg.boss.minions[m.kind as usize];
                if m.downed > 0 {
                    m.downed
                } else {
                    end(&m.actor, &def.patterns[m.actor.pattern as usize])
                }
            }
        };
        Some((zone, end))
    })
}

/// 닿은 공격이 아픈지. 무적으로 막았으면 `x`에서 온 공격을 막았다고 알린다.
fn can_hurt(cfg: &Config, w: &mut World, x: f32) -> bool {
    if w.player.hurt_iframe > 0 {
        return false;
    }
    if skills::is_invincible(cfg, w) {
        w.events.push(Event::HitBlocked { x });
        return false;
    }
    true
}

fn try_hit(cfg: &Config, w: &mut World, a: &mut Actor, p: &PatternDef) {
    if a.pattern_hit {
        return;
    }
    let (px, py) = (w.player.x, w.player.y);
    if !zones_of(a, p).iter().flatten().any(|z| z.contains(px, py)) || !can_hurt(cfg, w, a.x) {
        return;
    }
    a.pattern_hit = true;
    w.player.hurt_iframe = cfg.class.hurt_iframe_frames;
    let dir = if px >= a.x { 1.0 } else { -1.0 };
    w.hit_player(
        cfg,
        &Hit {
            damage: p.damage,
            vx: dir * p.knockback_vx,
            vy: p.knockback_vy,
            stun: p.stun,
            seal: false,
        },
    );
}

fn tick_actor(cfg: &Config, w: &mut World, a: &mut Actor, k: &Kind) {
    for c in &mut a.cooldowns {
        *c = c.saturating_sub(1);
    }
    let cur = &k.patterns[a.pattern as usize];
    match a.phase {
        BossPhase::Active => {
            if cur.move_speed != 0.0 {
                a.x = k.clamp(a.x + a.facing * cur.move_speed * DT);
            }
            try_hit(cfg, w, a, cur);
            fire(w, a, cur);
        }
        BossPhase::Idle => {
            let gap = w.player.x - a.x;
            if gap != 0.0 {
                a.facing = gap.signum();
            }
            a.waited += 1;
            if gap.abs() > k.approach {
                a.x = k.clamp(a.x + a.facing * k.walk_speed * DT);
            }
        }
        _ => {}
    }

    a.left = a.left.saturating_sub(1);
    if a.left > 0 {
        return;
    }
    match a.phase {
        BossPhase::Idle => match pick_pattern(cfg, w, a, k.patterns) {
            Some(i) => begin(w, a, k, i),
            None => a.left = RETHINK,
        },
        BossPhase::Telegraph => activate(cfg, w, a, k),
        BossPhase::Active => match cur.follow_idx {
            Some(i) => begin(w, a, k, i),
            None => {
                a.phase = BossPhase::Recovery;
                a.left = cur.recovery;
            }
        },
        BossPhase::Recovery => go_idle(w, a, k.idle),
    }
}

fn tick_minions(cfg: &Config, w: &mut World) {
    for i in 0..MAX_MINIONS {
        let Some(mut m) = w.minions[i] else { continue };
        let def = &cfg.boss.minions[m.kind as usize];
        if m.life != u32::MAX {
            m.life -= 1;
            if m.life == 0 {
                w.minions[i] = None;
                continue;
            }
        }
        if m.downed > 0 {
            touch_downed(cfg, w, &m, def);
            m.downed -= 1;
            if m.downed == 0 {
                m.hp = def.hp.unwrap_or(f64::MAX);
                go_idle(w, &mut m.actor, def.idle_frames);
            }
        } else {
            tick_actor(cfg, w, &mut m.actor, &Kind::minion(&cfg.boss, def));
        }
        w.minions[i] = Some(m);
    }
}

fn touch_downed(cfg: &Config, w: &mut World, m: &Minion, def: &MinionDef) {
    let hw = def.body.width * 0.5;
    let near = (w.player.x - m.actor.x).abs() <= hw && w.player.y < def.body.height * 0.5;
    if def.downed_touch_damage > 0.0 && near && can_hurt(cfg, w, m.actor.x) {
        w.player.hurt_iframe = cfg.class.hurt_iframe_frames;
        w.hit_player(
            cfg,
            &Hit {
                damage: def.downed_touch_damage,
                vx: 0.0,
                vy: 0.0,
                stun: 0,
                seal: false,
            },
        );
    }
}

fn tick_projectiles(cfg: &Config, w: &mut World) {
    let body = w.player_box(cfg);
    for i in 0..MAX_PROJECTILES {
        let Some(mut p) = w.projectiles[i] else {
            continue;
        };
        p.x += p.vx * DT;
        p.y += p.vy * DT;
        let area = Aabb {
            x0: p.x - p.half_width,
            x1: p.x + p.half_width,
            y0: p.y - p.half_height,
            y1: p.y + p.half_height,
        };
        let hit = area.overlaps(&body) && can_hurt(cfg, w, p.x);
        if hit {
            w.player.hurt_iframe = cfg.class.hurt_iframe_frames;
            w.hit_player(
                cfg,
                &Hit {
                    damage: p.damage,
                    vx: 0.0,
                    vy: 0.0,
                    stun: p.stun,
                    seal: false,
                },
            );
        }
        let gone = hit || p.y + p.half_height < 0.0 || !(0.0..=cfg.boss.arena_width).contains(&p.x);
        w.projectiles[i] = (!gone).then_some(p);
    }
}

fn tick_mists(cfg: &Config, w: &mut World) {
    let Some(d) = &cfg.boss.mist else { return };
    if d.bind_pauses && w.boss.bound > 0 {
        w.mists = Default::default();
        return;
    }
    w.mist_left -= 1;
    if w.mist_left == 0 {
        w.mist_left = d.interval;
        w.seen.mist = 0;
        // 중심이 벽까지 온다. 벽에서 떼어 놓으면 구석이 안전해진다
        let mut x = w.rng.range(0.0, cfg.boss.arena_width);
        let mut y = w.rng.range(d.y_range[0], d.y_range[1]);
        if w.rng.unit() < d.on_player_chance {
            (x, y) = (w.player.x, w.player.y + cfg.class.body.height * 0.5);
        }
        if let Some(slot) = w.mists.iter_mut().find(|m| m.is_none()) {
            *slot = Some(Mist {
                x,
                y,
                delay: d.telegraph,
                left: d.duration,
            });
        }
    }
    let body = w.player_box(cfg);
    let mut inside = false;
    for slot in &mut w.mists {
        let Some(m) = slot else { continue };
        if m.delay > 0 {
            m.delay -= 1;
            continue;
        }
        inside |= body.overlaps(&d.area(m));
        m.left -= 1;
        if m.left == 0 {
            *slot = None;
        }
    }
    // 지속 피해라 경직과 피격 무적이 없다. 겹쳐 있어도 한 번만 받는다.
    if inside && !skills::is_invincible(cfg, w) {
        let dmg = d.damage_per_second * DT * w.damage_mult();
        w.lose_hp(dmg);
    }
}

pub fn tick(cfg: &Config, w: &mut World) {
    w.boss.bind_resist = w.boss.bind_resist.saturating_sub(1);
    w.boss.mark_left = w.boss.mark_left.saturating_sub(1);
    let was_bound = w.boss.bound > 0;
    w.boss.guard = w.boss.guard.saturating_sub(1);
    w.boss.bound = w.boss.bound.saturating_sub(1);
    if w.boss.away > 0 {
        w.boss.away -= 1;
    } else if !was_bound {
        let mut a = w.boss.actor;
        let before = a.phase;
        tick_actor(cfg, w, &mut a, &Kind::boss(&cfg.boss));
        if a.phase == BossPhase::Telegraph && before != a.phase {
            w.events.push(Event::PatternStarted { pattern: a.pattern });
        }
        w.boss.actor = a;
    }
    tick_minions(cfg, w);
    tick_projectiles(cfg, w);
    tick_mists(cfg, w);
}
