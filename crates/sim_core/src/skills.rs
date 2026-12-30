//! 스킬 FSM, 캔슬, 입력 버퍼, 매크로 시퀀스, 자동 시전, 소환 검과 지속 타격.

use crate::config::Config;
use crate::physics::{self, Aabb};
use crate::types::*;
use crate::world::World;

fn skill(cfg: &Config, i: u8) -> &SkillDef {
    &cfg.class.skills[i as usize]
}

pub fn sword_count(w: &World) -> u32 {
    w.swords.iter().flatten().count() as u32
}

pub fn sword_cap(cfg: &Config, w: &World) -> u32 {
    let extra: u32 = w
        .player
        .buffs
        .iter()
        .flatten()
        .map(|b| b.extra_swords)
        .sum();
    (cfg.class.max_swords + extra).min(MAX_SWORDS as u32)
}

/// 사용할 수 있을 때까지 남은 프레임. `requires` 스킬의 쿨타임까지 포함한다.
pub fn cooldown_left(cfg: &Config, w: &World, i: u8) -> u32 {
    cfg.requires[i as usize]
        .iter()
        .chain([&i])
        .map(|&k| {
            let (p, k) = (&w.player, k as usize);
            let empty = cfg.class.skills[k]
                .charges
                .as_ref()
                .is_some_and(|c| p.charges_used[k] >= c.max);
            p.cooldowns[k].max(if empty { p.recharge_left[k] } else { 0 })
        })
        .max()
        .unwrap_or(0)
}

/// 쿨타임, 자원, 검 개수 조건.
fn is_ready(cfg: &Config, w: &World, i: u8) -> bool {
    let s = skill(cfg, i);
    let base = cooldown_left(cfg, w, i) == 0
        && w.player.resource >= s.cost
        && sword_count(w) >= s.min_swords;
    base && (s.sequence.is_empty() || next_step(cfg, w, i, 0).is_some())
}

/// 이미 표식이 남아 있어 다시 쓸 이유가 없는 스킬 (시퀀스에서 건너뛴다)
fn already_marked(cfg: &Config, w: &World, i: u8) -> bool {
    w.boss.mark_left > 0
        && skill(cfg, i)
            .effects
            .iter()
            .any(|e| matches!(e, Effect::Mark { .. }))
}

/// `from` 이후 처음으로 준비된 시퀀스 단계. 쿨타임 중인 단계는 건너뛴다.
fn next_step(cfg: &Config, w: &World, root: u8, from: usize) -> Option<u8> {
    let seq = &cfg.sequences[root as usize];
    (from..seq.len())
        .find(|&k| is_ready(cfg, w, seq[k]) && !already_marked(cfg, w, seq[k]))
        .map(|k| k as u8)
}

/// 현재 시전을 스킬 `i`로 끊을 수 있는지. `cancelable_by`의 액션에 연결된 스킬만 끊는다.
fn can_cancel(cfg: &Config, act: &Act, i: u8) -> bool {
    skill(cfg, i).cancels_all
        || act.phase != SkillPhase::Active
            && (cfg.cancels[i as usize].contains(&act.root)
                || skill(cfg, act.root)
                    .cancelable_by
                    .iter()
                    .any(|a| cfg.slots[*a as usize] == Some(i)))
}

/// 후딜 종료 직전이라 입력을 예약할 수 있는지.
fn in_buffer_window(cfg: &Config, w: &World) -> bool {
    let frames = cfg.class.input_buffer_frames;
    w.player.act.is_some_and(|a| {
        (a.phase == SkillPhase::Recovery && a.left <= frames || a.cut.is_some_and(|c| c <= frames))
            && a.step
                .is_none_or(|k| next_step(cfg, w, a.root, k as usize + 1).is_none())
    })
}

fn can_cut(cfg: &Config, act: &Act, i: u8) -> bool {
    act.cut.is_none()
        && cfg.cuts[act.skill as usize]
            .iter()
            .any(|&(k, from)| k == i && act.age >= from)
}

enum Accept {
    No,
    /// 시전 중인 스킬을 그대로 두고 함께 발동
    Free,
    /// 바로 발동하면서 시전 중인 스킬의 남은 동작을 자기 동작 길이로 바꾼다
    Cut,
    Start,
    Buffer,
}

fn accept(cfg: &Config, w: &World, i: u8) -> Accept {
    let p = &w.player;
    let stunned = p.stun > 0 && (p.sealed || !skill(cfg, i).usable_while_stunned);
    let airborne = skill(cfg, i).ground_only && !p.grounded;
    if stunned || airborne || p.respawn > 0 || !is_ready(cfg, w, i) {
        return Accept::No;
    }
    let held = |a: Act| a.phase == SkillPhase::Active && cfg.during[i as usize].contains(&a.skill);
    if p.act.is_some_and(held) {
        return Accept::Free;
    }
    if skill(cfg, i).free_cast {
        let locked = w.player.act.is_some_and(|a| a.step.is_some());
        let dashes = skill(cfg, i)
            .effects
            .iter()
            .any(|e| matches!(e, Effect::Dash { .. }));
        return if locked || (dashes && w.player.dash_left > 0) {
            Accept::No
        } else {
            Accept::Free
        };
    }
    if p.act.is_some_and(|a| can_cut(cfg, &a, i)) {
        return Accept::Cut;
    }
    match &w.player.act {
        None => Accept::Start,
        Some(act) if can_cancel(cfg, act, i) => Accept::Start,
        Some(_) if in_buffer_window(cfg, w) => Accept::Buffer,
        Some(_) => Accept::No,
    }
}

fn is_auto_only(cfg: &Config, i: u8) -> bool {
    let mut rules = cfg.auto_skills.iter().zip(&cfg.class.auto_rules);
    rules.any(|(&k, r)| k == i && !r.optional)
}

/// 스킬을 지금 직접 시전할 수 있는지. 자동으로 나가는 스킬은 직접 쓸 수 없다.
pub fn can_cast(cfg: &Config, w: &World, i: u8) -> bool {
    (i as usize) < cfg.class.skills.len()
        && !is_auto_only(cfg, i)
        && !matches!(accept(cfg, w, i), Accept::No)
}

/// 스킬 번호로 시전한다. 쓸 수 없으면 아무 일도 하지 않는다.
pub fn cast(cfg: &Config, w: &mut World, i: u8) {
    if !can_cast(cfg, w, i) {
        return;
    }
    match accept(cfg, w, i) {
        Accept::Start => {
            cancel_act(w);
            start(cfg, w, i);
        }
        Accept::Buffer => w.player.buffered = Some(i),
        Accept::Free => overlay(cfg, w, i),
        Accept::Cut => cut(cfg, w, i),
        Accept::No => {}
    }
}

/// 시전 중인 스킬과 별개로 바로 발동한다.
fn overlay(cfg: &Config, w: &mut World, i: u8) {
    pay(cfg, w, i);
    w.events.push(Event::SkillStarted { skill: i });
    fire(cfg, w, i);
}

fn cut(cfg: &Config, w: &mut World, i: u8) {
    overlay(cfg, w, i);
    let s = skill(cfg, i);
    if let Some(act) = &mut w.player.act {
        act.cut = Some(s.active + s.recovery);
    }
}

/// 이 입력이 지금 의미가 있는지. 마스크와 실제 입력 처리가 같은 함수를 쓴다.
/// `Interact`는 기믹이 판단하므로 `env`에서 처리한다.
pub fn is_action_valid(cfg: &Config, w: &World, action: ActionId) -> bool {
    match action {
        ActionId::Idle => true,
        ActionId::MoveLeft | ActionId::MoveRight => physics::is_free(w),
        ActionId::Crouch => physics::is_free(w) && w.player.grounded,
        ActionId::Jump => physics::can_jump(cfg, w),
        ActionId::UpJump => physics::can_up_jump(cfg, w),
        ActionId::Interact => false,
        _ => cfg.slots[action as usize]
            .is_some_and(|i| can_cast(cfg, w, i) || is_holding(cfg, w, Some(HoldKey::Skill(i)))),
    }
}

/// `key`를 누르고 있으면 지금 시전이 더 이어지는지.
pub fn is_holding(cfg: &Config, w: &World, key: Option<HoldKey>) -> bool {
    let i = match key {
        Some(HoldKey::Action(a)) => cfg.slots[a as usize],
        Some(HoldKey::Skill(i)) => Some(i),
        None => None,
    };
    w.player.act.is_some_and(|a| {
        Some(a.skill) == i && a.phase == SkillPhase::Active && skill(cfg, a.skill).hold.is_some()
    })
}

/// 쿨타임과 자원을 쓴다.
fn pay(cfg: &Config, w: &mut World, i: u8) {
    let s = skill(cfg, i);
    let p = &mut w.player;
    p.cooldowns[i as usize] = s.cooldown;
    if let Some(c) = &s.charges {
        if p.charges_used[i as usize] == 0 {
            p.recharge_left[i as usize] = c.recharge;
        }
        p.charges_used[i as usize] += 1;
    }
    p.resource -= s.cost;
}

pub fn handle_trigger(cfg: &Config, w: &mut World, action: ActionId, move_dir: i8) {
    match action {
        ActionId::Jump if physics::can_jump(cfg, w) => physics::jump(cfg, w, move_dir),
        ActionId::UpJump if physics::can_up_jump(cfg, w) => physics::up_jump(cfg, w),
        _ => {
            if let Some(i) = cfg.slots[action as usize] {
                cast(cfg, w, i);
            }
        }
    }
}

/// 시전을 끊는다. 채널링 지속 타격도 함께 사라진다.
pub fn cancel_act(w: &mut World) {
    if let Some(act) = w.player.act.take() {
        w.events.push(Event::SkillCanceled { skill: act.skill });
        stop_channel(w);
        w.player.dash_left = 0;
    }
    w.player.buffered = None;
}

fn stop_channel(w: &mut World) {
    for f in &mut w.fields {
        if f.is_some_and(|f| f.channel) {
            *f = None;
        }
    }
    w.player.reduction_left = 0;
}

/// 누르고 있던 스킬을 마친다. 남은 시간만큼 쿨타임을 돌려받는다.
fn end_hold(cfg: &Config, w: &mut World, act: &Act, h: &HoldDef) {
    let i = act.skill as usize;
    let left = h.max - skill(cfg, act.skill).active - act.held;
    let refund = left / TICK_HZ * h.refund;
    w.player.cooldowns[i] = w.player.cooldowns[i].saturating_sub(refund);
    stop_channel(w);
    for e in &h.end_effects {
        apply(cfg, w, act.skill, e, false);
    }
}

fn start(cfg: &Config, w: &mut World, root: u8) {
    if skill(cfg, root).sequence.is_empty() {
        begin(cfg, w, root, root, None);
    } else if let Some(k) = next_step(cfg, w, root, 0) {
        w.player.cooldowns[root as usize] = skill(cfg, root).cooldown;
        let first = cfg.sequences[root as usize][k as usize];
        begin(cfg, w, root, first, Some(k));
    }
}

fn begin(cfg: &Config, w: &mut World, root: u8, i: u8, step: Option<u8>) {
    let s = skill(cfg, i);
    pay(cfg, w, i);
    let quick = s.sequence_frames.filter(|_| step.is_some());
    w.player.act = Some(Act {
        root,
        skill: i,
        step,
        phase: SkillPhase::Startup,
        left: quick.map_or(s.startup, |_| 0),
        held: 0,
        age: 0,
        cut: None,
    });
    w.events.push(Event::SkillStarted { skill: i });
    settle(cfg, w);
}

/// 남은 프레임이 0인 단계를 넘긴다. 선딜 0인 스킬은 입력한 프레임에 바로 발동한다.
fn settle(cfg: &Config, w: &mut World) {
    while let Some(mut act) = w.player.act {
        // 끊긴 스킬도 타격이 나간 뒤에야 끝난다
        if act.cut == Some(0) && act.phase != SkillPhase::Startup {
            act.phase = SkillPhase::Recovery;
            act.left = 0;
        }
        if act.left > 0 {
            return;
        }
        let s = skill(cfg, act.skill);
        let quick = s.sequence_frames.filter(|_| act.step.is_some());
        match act.phase {
            SkillPhase::Startup => {
                w.player.act = Some(Act {
                    phase: SkillPhase::Active,
                    left: quick.unwrap_or(s.active),
                    ..act
                });
                fire(cfg, w, act.skill);
            }
            SkillPhase::Active => {
                if let Some(h) = &s.hold {
                    if (w.player.holding || act.step.is_some()) && s.active + act.held < h.max {
                        w.player.act = Some(Act {
                            left: 1,
                            held: act.held + 1,
                            ..act
                        });
                        return;
                    }
                    end_hold(cfg, w, &act, h);
                }
                w.player.act = Some(Act {
                    phase: SkillPhase::Recovery,
                    left: quick.map_or(s.recovery, |_| 0),
                    ..act
                });
            }
            SkillPhase::Recovery => {
                w.player.act = None;
                let next = act
                    .step
                    .and_then(|k| next_step(cfg, w, act.root, k as usize + 1));
                if let Some(k) = next {
                    let i = cfg.sequences[act.root as usize][k as usize];
                    begin(cfg, w, act.root, i, Some(k));
                } else if let Some(i) = w.player.buffered.take() {
                    if matches!(accept(cfg, w, i), Accept::Start) {
                        start(cfg, w, i);
                    }
                }
                return;
            }
        }
    }
}

/// 시전 단계를 한 프레임 진행한다.
pub fn tick_fsm(cfg: &Config, w: &mut World) {
    if let Some(act) = &mut w.player.act {
        act.left = act.left.saturating_sub(1);
        act.age += 1;
        act.cut = act.cut.map(|c| c.saturating_sub(1));
        settle(cfg, w);
    }
}

pub fn is_invincible(cfg: &Config, w: &World) -> bool {
    w.player.iframe > 0
        || w.player
            .act
            .is_some_and(|a| skill(cfg, a.skill).iframe_while_casting)
}

fn hitbox_of(cfg: &Config, w: &World, h: &Hitbox) -> Aabb {
    let p = &w.player;
    let (l, r) = if p.facing > 0.0 {
        (h.back, h.front)
    } else {
        (h.front, h.back)
    };
    let cy = p.y + cfg.class.body.height * 0.5;
    Aabb {
        x0: p.x - l,
        x1: p.x + r,
        y0: cy - h.down,
        y1: cy + h.up,
    }
}

/// 지금 위치와 방향에서의 스킬 히트박스. 히트박스가 없는 스킬은 `None`.
pub fn skill_box(cfg: &Config, w: &World, i: u8) -> Option<Aabb> {
    skill(cfg, i).hitbox.as_ref().map(|h| hitbox_of(cfg, w, h))
}

fn skill_in_range(cfg: &Config, w: &World, i: u8) -> bool {
    skill_box(cfg, w, i).is_some_and(|b| b.overlaps(&w.boss_box(cfg)))
}

fn gain_resource(cfg: &Config, w: &mut World, amount: f32) {
    let mult: f32 = w
        .player
        .buffs
        .iter()
        .flatten()
        .map(|b| b.resource_gain_mult)
        .product();
    w.player.resource = (w.player.resource + amount * mult).min(cfg.class.resource.max);
}

/// 판정 프레임 진입: 스킬의 모든 효과를 적용한다.
fn fire(cfg: &Config, w: &mut World, i: u8) {
    let s = skill(cfg, i);
    let hit = skill_in_range(cfg, w, i);
    w.skill_hit |= hit && !cfg.auto_skills.contains(&i);
    for e in &s.effects {
        apply(cfg, w, i, e, hit);
    }
    // 소환수는 체력이 매우 낮아 어떤 스킬이든 맞으면 쓰러진다. 디바이드 1회분으로 계산한다.
    let hit_minion = skill_box(cfg, w, i).is_some_and(|b| w.hit_minions(cfg, &b, 1.0));
    if hit || hit_minion {
        if s.resource_on_hit > 0.0 {
            gain_resource(cfg, w, s.resource_on_hit);
        }
        w.trigger_hit |= s.is_trigger;
    }
}

fn add_field(w: &mut World, f: Field) {
    let slot = w.fields.iter_mut().find(|s| s.is_none());
    debug_assert!(slot.is_some(), "MAX_FIELDS 초과");
    if let Some(slot) = slot {
        *slot = Some(f);
    }
}

fn apply(cfg: &Config, w: &mut World, i: u8, e: &Effect, hit: bool) {
    match e {
        Effect::Damage {
            dmg,
            empowered,
            per_resource,
        } => {
            if !hit {
                return;
            }
            let times = per_resource
                .as_ref()
                .map_or(1, |r| ((w.player.resource / r.amount) as u32).min(r.max));
            if times == 0 {
                return;
            }
            match empowered {
                Some(emp) if w.player.empowered_cd[i as usize] == 0 => {
                    w.player.empowered_cd[i as usize] = emp.cooldown;
                    w.deal_damage(emp.dmg.base, emp.dmg.src);
                }
                _ => w.deal_damage(dmg.base * times as f64, dmg.src),
            }
        }
        Effect::PerSwordDamage {
            dmg,
            repeat_mult,
            range,
            delay,
            hold,
        } => {
            let mut spots = [None; MAX_SWORDS];
            for (s, spot) in w.swords.iter_mut().zip(&mut spots) {
                if let Some(s) = s.as_mut().filter(|s| s.gather.is_none()) {
                    *spot = Some([s.x, s.y]);
                    s.hold = *hold;
                    s.passing = false;
                    s.timer = 0;
                }
            }
            w.bloom = Some(Bloom {
                left: *delay,
                spots,
                base: dmg.base,
                src: dmg.src,
                repeat_mult: *repeat_mult,
                range: *range,
            });
        }
        Effect::GatherSwords {
            dmg,
            seek,
            speed,
            hold,
        } => {
            let b = w.boss_box(cfg);
            let boss = [(b.x0 + b.x1) * 0.5, (b.y0 + b.y1) * 0.5];
            let marked = w.boss.mark_left > 0 && hitbox_of(cfg, w, seek).overlaps(&b);
            let to = if marked {
                boss
            } else {
                [w.player.x, w.player.y + cfg.class.body.height]
            };
            w.sword_gather_speed = *speed;
            let mut crossed = 0;
            for s in w.swords.iter_mut().flatten() {
                crossed += b.hits_segment(s.x, s.y, to[0], to[1], 0.0) as u32;
                s.gather = Some(to);
                s.hold = *hold;
                s.passing = false;
                s.timer = 0;
            }
            if hit && crossed > 0 {
                w.deal_damage(dmg.base * crossed as f64, dmg.src);
            }
        }
        Effect::Field {
            dmg,
            anchor,
            range,
            delay,
            interval,
            count,
            channel,
            per_sword_pair,
        } => {
            let x = w.player.x;
            let times = if *per_sword_pair {
                (sword_count(w) / 2).max(1)
            } else {
                1
            };
            add_field(
                w,
                Field {
                    anchor: *anchor,
                    x,
                    range: *range,
                    timer: *delay,
                    interval: *interval,
                    count: *count,
                    channel: *channel,
                    base: dmg.base * times as f64,
                    src: dmg.src,
                },
            );
        }
        Effect::Shards {
            dmg,
            count,
            spacing,
            half_width,
            delay,
        } => {
            let mid = (*count - 1) as f32 * 0.5;
            for k in 0..*count {
                let x = w.player.x + (k as f32 - mid) * spacing;
                add_field(
                    w,
                    Field {
                        anchor: Anchor::Cast,
                        x,
                        range: *half_width,
                        timer: *delay,
                        interval: 1,
                        count: 1,
                        channel: false,
                        base: dmg.base,
                        src: dmg.src,
                    },
                );
            }
        }
        Effect::SummonSwords {
            dmg,
            count,
            life,
            interval,
            speed,
            swing,
        } => {
            // 최대 개수를 넘으면 남은 시간이 가장 짧은 검부터 사라진다
            let cap = sword_cap(cfg, w);
            for _ in 0..(sword_count(w) + count).saturating_sub(cap) {
                let oldest = w.swords.iter_mut().filter(|s| s.is_some());
                if let Some(s) = oldest.min_by_key(|s| s.map_or(0, |s| s.life)) {
                    *s = None;
                }
            }
            let (x, y) = (w.player.x, w.player.y + cfg.class.body.height);
            for k in 0..(*count).min(cap) {
                if let Some(slot) = w.swords.iter_mut().find(|s| s.is_none()) {
                    *slot = Some(Sword {
                        x,
                        y: y + k as f32 * 12.0,
                        speed: *speed,
                        swing: *swing,
                        life: *life,
                        timer: 0,
                        interval: *interval,
                        base: dmg.base,
                        src: dmg.src,
                        ..Sword::default()
                    });
                }
            }
        }
        Effect::Teleport { distance } => {
            let hw = cfg.class.body.width * 0.5;
            let p = &mut w.player;
            p.x = (p.x + move_dir_of(p) * distance).clamp(hw, cfg.boss.arena_width - hw);
            (p.vx, p.vy) = (0.0, 0.0);
        }
        Effect::Dash { speed, frames } => {
            let p = &mut w.player;
            let dir = move_dir_of(p);
            if p.act.is_none() {
                p.facing = dir;
            }
            p.dash_left = *frames;
            p.dash_vx = dir * speed;
        }
        Effect::Blink { float, float_speed } => {
            if w.player.grounded {
                let hw = cfg.class.body.width * 0.5;
                w.player.x = w.rng.range(hw, cfg.boss.arena_width - hw);
            } else {
                w.player.float_left = *float;
                w.player.float_speed = *float_speed;
            }
        }
        Effect::Stance { frames } => w.player.stance_left = *frames,
        Effect::Cleanse { frames } => {
            w.player.stun = 0;
            w.player.cleanse_left = *frames;
        }
        Effect::Barrier { ratio, frames } => {
            w.player.barrier_ratio = *ratio;
            w.player.barrier_left = *frames;
        }
        Effect::Plunge { speed } => {
            if !w.player.grounded {
                w.player.float_left = 0;
                w.player.vy = -speed;
            }
        }
        Effect::Iframe { frames } => w.player.iframe = w.player.iframe.max(*frames),
        Effect::DamageReduction { mult, frames } => {
            w.player.reduction_mult = *mult;
            w.player.reduction_left = *frames;
        }
        Effect::Buff {
            damage_mult,
            resource_gain_mult,
            extra_swords,
            frames,
        } => w.add_buff(BuffInst {
            key: i,
            damage_mult: *damage_mult,
            resource_gain_mult: *resource_gain_mult,
            extra_swords: *extra_swords,
            left: *frames,
        }),
        Effect::Mark {
            damage_mult,
            frames,
        } => {
            if hit {
                w.boss.mark_mult = *damage_mult;
                w.boss.mark_left = *frames;
            }
        }
        Effect::Bind {
            frames,
            ignore_resist,
        } => {
            if hit && *ignore_resist {
                crate::boss::hold(cfg, w, *frames);
            } else if hit {
                crate::boss::try_bind(cfg, w, *frames);
            }
        }
    }
}

/// 시전 중이라 몸을 돌리지 못해도 누른 방향으로 나간다.
fn move_dir_of(p: &PlayerState) -> f32 {
    if p.steer == 0 {
        p.facing
    } else {
        p.steer as f32
    }
}

/// 입력 없이 조건만으로 나가는 스킬. 시전 동작이 없어 다른 스킬과 동시에 나간다.
pub fn tick_auto(cfg: &Config, w: &mut World, skip_optional: bool) {
    let links = cfg.auto_skills.iter().zip(&cfg.auto_buffs);
    for (rule, (&i, need)) in cfg.class.auto_rules.iter().zip(links) {
        let s = skill(cfg, i);
        let summons = s
            .effects
            .iter()
            .any(|e| matches!(e, Effect::SummonSwords { .. }));
        if rule.optional && skip_optional {
            continue;
        }
        let in_sequence = rule.sequence_min_resource.filter(|_| {
            summons
                && sword_count(w) < sword_cap(cfg, w)
                && w.player.act.is_some_and(|a| {
                    a.step.is_some() && skill(cfg, a.skill).sequence_frames.is_some()
                })
        });
        let ok = is_ready(cfg, w, i)
            && w.player.resource >= in_sequence.unwrap_or(rule.min_resource)
            && match rule.trigger {
                AutoTrigger::Always => true,
                AutoTrigger::OnTriggerHit => w.trigger_hit,
                AutoTrigger::OnHit => w.skill_hit,
            }
            && need.is_none_or(|k| w.player.buffs.iter().flatten().any(|b| b.key == k))
            && (!rule.require_unlocked || w.player.stun == 0)
            && (!rule.require_in_range || skill_in_range(cfg, w, i));
        if !ok {
            continue;
        }
        // 동작이 있는 스킬은 직접 쓸 때와 같은 조건에서만 나간다
        let has_motion = s.active + s.recovery > 0;
        if has_motion && in_sequence.is_none() {
            match accept(cfg, w, i) {
                // 저절로 나간 스킬이 이동이나 회피를 막지 않게 한다
                Accept::Start => overlay(cfg, w, i),
                Accept::Cut => cut(cfg, w, i),
                _ => {}
            }
        } else {
            pay(cfg, w, i);
            w.events.push(Event::AutoCast { skill: i });
            fire(cfg, w, i);
        }
    }
    w.trigger_hit = false;
    w.skill_hit = false;
}

/// 검이 적을 뚫고 지나가는 방향. 바닥 아래로는 가지 않는다.
const SWING: [[f32; 2]; 8] = [
    [1.0, 0.1],
    [-0.9, 0.4],
    [0.7, 0.7],
    [-1.0, 0.0],
    [0.9, 0.4],
    [-0.5, 0.8],
    [1.0, 0.0],
    [-0.7, 0.7],
];

/// 소환된 검: 보스를 쫓아가 겹치면 때리고, 뚫고 지나갔다가 `interval` 뒤에 돌아와 다시 때린다.
pub fn tick_swords(cfg: &Config, w: &mut World) {
    let b = w.boss_box(cfg);
    let boss = [(b.x0 + b.x1) * 0.5, (b.y0 + b.y1) * 0.5];
    tick_bloom(cfg, w, boss);
    for k in 0..MAX_SWORDS {
        let Some(mut s) = w.swords[k] else { continue };
        if let Some(to) = s.gather {
            fly(&mut s, to, w.sword_gather_speed);
            if s.x == to[0] && s.y == to[1] {
                s.gather = None;
            }
        } else if s.hold > 0 {
            s.hold -= 1;
        } else {
            s.timer = s.timer.saturating_sub(1);
            let mut to = boss;
            if s.passing {
                // `interval` 뒤에 정확히 되돌아온다
                let t = 1.0 - s.timer as f32 / s.interval as f32;
                let d = s.swing * 4.0 * t * (1.0 - t);
                let dir = SWING[(k * 3 + s.turn as usize) % SWING.len()];
                to = [boss[0] + dir[0] * d, boss[1] + dir[1] * d];
            }
            let speed = s.speed;
            fly(&mut s, to, speed);
            if s.timer == 0 && s.x >= b.x0 && s.x <= b.x1 && s.y <= b.y1 {
                s.timer = s.interval;
                s.passing = true;
                s.turn = s.turn.wrapping_add(1);
                w.deal_damage(s.base, s.src);
            }
            s.life -= 1;
        }
        w.swords[k] = (s.life > 0).then_some(s);
    }
}

fn fly(s: &mut Sword, to: [f32; 2], speed: f32) {
    let step = speed * DT;
    s.x += (to[0] - s.x).clamp(-step, step);
    s.y += (to[1] - s.y).clamp(-step, step);
}

/// 보스 몸의 중심이 범위 안에 있어야 맞는다. 범위에 닿은 소환수는 바로 쓰러진다.
fn tick_bloom(cfg: &Config, w: &mut World, boss: [f32; 2]) {
    let Some(m) = &mut w.bloom else { return };
    m.left = m.left.saturating_sub(1);
    if m.left > 0 {
        return;
    }
    let m = *m;
    w.bloom = None;
    let mut hits = 0;
    for [x, y] in m.spots.into_iter().flatten() {
        let area = Aabb {
            x0: x - m.range,
            x1: x + m.range,
            y0: y - m.range,
            y1: y + m.range,
        };
        w.hit_minions(cfg, &area, 1.0);
        hits += ((boss[0] - x).abs() <= m.range && (boss[1] - y).abs() <= m.range) as u32;
    }
    if hits > 0 {
        let total = m.base * (1.0 + (hits - 1) as f64 * m.repeat_mult);
        w.deal_damage(total, m.src);
        w.skill_hit = true;
    }
}

pub fn tick_fields(cfg: &Config, w: &mut World) {
    let b = w.boss_box(cfg);
    for k in 0..MAX_FIELDS {
        let Some(mut f) = w.fields[k] else { continue };
        f.timer = f.timer.saturating_sub(1);
        if f.timer == 0 {
            let x = match f.anchor {
                Anchor::Cast => f.x,
                Anchor::Player => w.player.x,
                Anchor::Boss => w.boss.actor.x,
            };
            let area = Aabb {
                x0: x - f.range,
                x1: x + f.range,
                y0: 0.0,
                y1: f32::MAX,
            };
            if area.overlaps(&b) {
                w.skill_hit = true;
                w.deal_damage(f.base, f.src);
            }
            w.hit_minions(cfg, &area, f.base);
            f.timer = f.interval;
            f.count -= 1;
        }
        w.fields[k] = (f.count > 0).then_some(f);
    }
}

/// 몸의 움직임과 피격 판정에 쓰는 타이머.
pub fn tick_body_timers(p: &mut PlayerState) {
    p.respawn = p.respawn.saturating_sub(1);
    p.iframe = p.iframe.saturating_sub(1);
    p.hurt_iframe = p.hurt_iframe.saturating_sub(1);
    p.hp_lock = p.hp_lock.saturating_sub(1);
    p.reduction_left = p.reduction_left.saturating_sub(1);
    p.stance_left = p.stance_left.saturating_sub(1);
    p.float_left = p.float_left.saturating_sub(1);
}

/// 틱 끝에 모든 타이머를 줄인다.
pub fn tick_timers(cfg: &Config, w: &mut World) {
    let p = &mut w.player;
    for c in p.cooldowns.iter_mut().chain(p.empowered_cd.iter_mut()) {
        *c = c.saturating_sub(1);
    }
    tick_body_timers(p);
    p.cleanse_left = p.cleanse_left.saturating_sub(1);
    p.barrier_left = p.barrier_left.saturating_sub(1);
    if p.barrier_left == 0 {
        p.shield = 0.0;
    }
    for (i, s) in cfg.class.skills.iter().enumerate() {
        let Some(c) = &s.charges else { continue };
        if p.charges_used[i] > 0 {
            p.recharge_left[i] -= 1;
            if p.recharge_left[i] == 0 {
                p.charges_used[i] -= 1;
                p.recharge_left[i] = c.recharge;
            }
        }
    }
    for slot in &mut p.buffs {
        if let Some(b) = slot {
            b.left -= 1;
            if b.left == 0 {
                *slot = None;
            }
        }
    }
    p.regen_timer = p.regen_timer.saturating_sub(1);
    if p.regen_timer == 0 {
        p.regen_timer = cfg.class.resource.regen_interval;
        gain_resource(cfg, w, cfg.class.resource.regen_amount);
    }
}
