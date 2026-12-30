//! 행동마다의 앞날(`outlook`)이 실제로 그 행동을 했을 때와 같은지 본다.
use sim_core::outlook::{look, LOOK_ACTIONS};
use sim_core::*;
use std::sync::Arc;

fn battle(seed: u64, set: impl FnOnce(&mut EnvDef)) -> SimEnv {
    let mut env = EnvDef {
        random_threads: 1.0,
        ..EnvDef::default()
    };
    set(&mut env);
    let cfg = Config::builtin("basic", None, env).unwrap();
    SimEnv::new(Arc::new(cfg), seed)
}

fn see(e: &SimEnv) -> [Option<outlook::Outlook>; 8] {
    look(e.config(), &e.world, &e.gimmick)
}

/// 살펴본 것과 같은 조작: 한 번 누르고 손을 떼며, 걷기와 엎드리기만 계속한다.
fn input(a: ActionId, t: u32) -> InputFrame {
    let keep = a.move_dir() != 0 || a == ActionId::Crouch;
    if t < 4 || keep {
        InputFrame::from_action(a, t == 0)
    } else {
        InputFrame::default()
    }
}

/// 여기저기 움직인 상태를 만든다.
fn wander(e: &mut SimEnv, seed: u64, steps: u64) {
    for n in 0..steps {
        let pick = (seed * 7 + n * n * 13 + n * 5) % 11;
        let a = LOOK_ACTIONS[(pick % 8) as usize];
        e.step(a);
    }
}

fn hilla(e: &SimEnv) -> &VerusHillaState {
    match &e.gimmick {
        GimmickState::VerusHilla(s) => s,
        GimmickState::None => unreachable!(),
    }
}

#[test]
fn threads_hit_exactly_when_the_outlook_says() {
    let (mut hits, mut misses) = (0, 0);
    for seed in 0..240 {
        let mut e = battle(seed, |_| {});
        for round in 0..12 {
            // 실만 남긴다
            e.world.boss.actor.phase = BossPhase::Idle;
            e.world.boss.actor.left = 1_000_000;
            e.world.mist_left = 1_000_000;
            e.world.minions = Default::default();
            e.world.projectiles = Default::default();
            e.world.mists = Default::default();
            e.world.player.hp = 1.0;
            wander(&mut e, seed + round, 6);
            if e.outcome != Outcome::Running {
                break;
            }
            for (a, o) in LOOK_ACTIONS.into_iter().zip(see(&e)) {
                let Some(o) = o else { continue };
                let mut real = e.clone();
                let mut hit = None;
                // 79프레임 안에는 아직 보이지 않는 실이 닿을 수 없다
                for t in 0..79 {
                    let was = hilla(&real).thread_immunity;
                    real.tick(input(a, t));
                    if hilla(&real).thread_immunity > was {
                        hit = Some(t);
                        break;
                    }
                }
                assert_eq!(o.thread.filter(|t| *t < 79), hit, "seed {seed} {a:?}");
                *(if hit.is_some() {
                    &mut hits
                } else {
                    &mut misses
                }) += 1;
            }
        }
    }
    assert!(hits > 300 && misses > 300, "{hits} {misses}");
}

#[test]
fn attacks_and_mist_match_the_real_battle() {
    // 투사체는 바인드, 범위는 보스가 새로 정한 행동 때문에 어긋날 수 있어 비율로 본다
    let (mut same, mut early, mut never, mut mist, mut mist_same) = (0, 0, 0, 0, 0);
    for seed in 0..120 {
        let mut e = battle(seed, |_| {});
        e.world.boss.hp *= 0.7;
        for round in 0..25 {
            wander(&mut e, seed * 3 + round, 9);
            e.world.player.hp = 1.0;
            if e.outcome != Outcome::Running {
                break;
            }
            for (a, o) in LOOK_ACTIONS.into_iter().zip(see(&e)) {
                let Some(o) = o else { continue };
                if let Some(first) = o.attack {
                    let mut real = e.clone();
                    let hit = (0..=first).find(|t| {
                        let was = real.world.player.hurt_iframe;
                        real.tick(input(a, *t));
                        real.world.player.hurt_iframe > was || real.world.player.stun > 0
                    });
                    match hit {
                        Some(t) if t == first => same += 1,
                        Some(_) => early += 1, // 아직 없던 공격이나 실에 먼저 맞았다
                        None => never += 1,
                    }
                }
                // 안개만 남기고 견준다
                if o.mist > 0 {
                    let mut real = e.clone();
                    real.gimmick = GimmickState::None;
                    real.world.boss.actor.phase = BossPhase::Idle;
                    real.world.boss.actor.left = 1_000_000;
                    real.world.minions = Default::default();
                    real.world.projectiles = Default::default();
                    real.world.mist_left = 1_000_000;
                    let mut inside = 0;
                    for t in 0..90 {
                        let hp = real.world.player.hp;
                        real.tick(input(a, t));
                        inside += (real.world.player.hp < hp) as u32;
                    }
                    mist += 1;
                    mist_same += (inside == o.mist) as u32;
                }
            }
        }
    }
    println!("공격 같음 {same} 먼저 맞음 {early} 안 맞음 {never}, 안개 {mist_same}/{mist}");
    assert!(same > 100 && never * 20 < same, "{same} {early} {never}");
    assert!(
        mist > 50 && mist_same * 20 > mist * 19,
        "{mist_same}/{mist}"
    );
}

/// 화면에 보이지 않는 것(난수, 다음 시각)을 바꿔도 같아야 한다.
#[test]
fn outlook_does_not_peek() {
    let mut some = 0;
    for seed in 0..40 {
        let mut e = battle(seed, |_| {});
        for n in 0..40 {
            wander(&mut e, seed + n, 4);
            let mut other = e.clone();
            other.imagine(seed * 100 + n);
            let seen = see(&e);
            assert_eq!(seen, see(&other));
            some += seen.iter().flatten().any(|o| o.thread.is_some()) as u32;
        }
    }
    assert!(some > 50, "{some}");
}

/// 좌우를 뒤집은 장면에서는 왼쪽과 오른쪽이 맞바뀐다.
#[test]
fn outlook_is_symmetric() {
    let mut compared = 0;
    for seed in 0..40 {
        let mut e = battle(seed, |_| {});
        for n in 0..20 {
            wander(&mut e, seed + n, 5);
            let width = e.config().boss.arena_width;
            let mut m = e.clone();
            let p = &mut m.world.player;
            (p.x, p.vx, p.facing, p.dash_vx) = (width - p.x, -p.vx, -p.facing, -p.dash_vx);
            let GimmickState::VerusHilla(g) = &mut m.gimmick else {
                unreachable!()
            };
            for t in g.threads.iter_mut().flatten() {
                (t.x_top, t.x_bottom) = (width - t.x_top, width - t.x_bottom);
            }
            let (a, mut b) = (see(&e), see(&m));
            b.swap(1, 2);
            for (a, b) in a.iter().zip(&b) {
                assert_eq!(a.is_some(), b.is_some());
                let (Some(a), Some(b)) = (a, b) else { continue };
                // 경계에 걸친 실은 반올림 때문에 한두 프레임 다를 수 있다
                compared += 1;
                let near = match (a.thread, b.thread) {
                    (Some(a), Some(b)) => a.abs_diff(b) <= 1,
                    (None, None) => true,
                    _ => false,
                };
                assert!(near, "seed {seed}: {a:?} {b:?}");
            }
        }
    }
    assert!(compared > 1000, "{compared}");
}
