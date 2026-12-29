mod common;
use common::*;
use sim_core::world::SimRng;
use sim_core::*;
use std::sync::Arc;

fn random_valid(e: &SimEnv, rng: &mut SimRng) -> ActionId {
    let m = e.action_mask();
    let mut i = rng.int(0, NUM_ACTIONS as u32 - 1) as usize;
    while !m[i] {
        i = (i + 1) % NUM_ACTIONS;
    }
    ActionId::ALL[i]
}

fn random_any(rng: &mut SimRng) -> ActionId {
    ActionId::ALL[rng.int(0, NUM_ACTIONS as u32 - 1) as usize]
}

/// 관측·보상·상태를 비트 단위로 모은다.
fn trace(seed: u64, action_seed: u64, steps: u32) -> (Vec<u32>, Vec<u64>, String) {
    let mut e = SimEnv::new(Arc::new(Config::default_adele_hilla()), seed);
    let mut rng = SimRng::new(action_seed);
    let (mut obs, mut rew) = (vec![], vec![]);
    for _ in 0..steps {
        rew.push(e.step(random_any(&mut rng)).reward.to_bits());
        obs.extend(e.obs().iter().map(|v| v.to_bits()));
    }
    (obs, rew, serde_json::to_string(&e.snapshot()).unwrap())
}

#[test]
fn same_seed_and_actions_are_bit_identical() {
    for seed in 0..8 {
        assert!(
            trace(seed, 99, 3000) == trace(seed, 99, 3000),
            "seed {seed}"
        );
    }
}

#[test]
fn different_seeds_diverge() {
    assert!(trace(1, 99, 1000).0 != trace(2, 99, 1000).0);
}

#[test]
fn reset_equals_new() {
    let cfg = Arc::new(Config::default_adele_hilla());
    let mut a = SimEnv::new(cfg.clone(), 1);
    for _ in 0..500 {
        a.step(ActionId::MainAttack);
    }
    a.reset(5);
    assert!(a == SimEnv::new(cfg, 5));
}

/// RNG 수열이 바뀌면 저장된 리플레이가 깨지므로 값을 고정한다.
#[test]
fn rng_sequence_is_pinned() {
    let mut r = SimRng::new(0);
    let got: Vec<u32> = (0..4).map(|_| r.int(0, 999_999)).collect();
    let mut again = SimRng::new(0);
    assert_eq!(
        got,
        (0..4).map(|_| again.int(0, 999_999)).collect::<Vec<_>>()
    );
    assert_eq!(got, PINNED);
}
const PINNED: [u32; 4] = [654_697, 709_075, 729_869, 465_921];

#[test]
fn initial_mask() {
    let e = quiet();
    let on: Vec<ActionId> = ActionId::ALL.into_iter().filter(|a| can(&e, *a)).collect();
    use ActionId::*;
    assert_eq!(
        on,
        [
            Idle, MoveLeft, MoveRight, Jump, MainAttack, Dash, Guard, Burst, SemiBurst, Marker,
            Crouch, SubAttack
        ]
    );
}

#[test]
fn mask_follows_cooldowns_and_jumps() {
    let mut e = quiet();
    for a in [ActionId::Dash, ActionId::Guard, ActionId::Burst] {
        let i = e.config().slots[a as usize].unwrap() as usize;
        e.world.player.cooldowns[i] = 10;
        assert!(!can(&e, a), "{a:?}");
    }
    press(&mut e, ActionId::Jump);
    assert!(can(&e, ActionId::Jump), "플래시 점프");
    press(&mut e, ActionId::Jump);
    assert!(!can(&e, ActionId::Jump));
    assert!(can(&e, ActionId::UpJump));
    press(&mut e, ActionId::UpJump);
    assert!(!can(&e, ActionId::UpJump));
    wait_until(&mut e, 200, |e| e.world.player.grounded);
    assert!(can(&e, ActionId::Jump));
    assert!(!can(&e, ActionId::UpJump), "윗볼트는 공중에서만");
}

/// 마스크가 막은 액션은 대기와 같고, 허용한 단발 액션은 실제로 무언가를 바꾼다.
#[test]
fn mask_agrees_with_behavior() {
    let mut rng = SimRng::new(3);
    let mut e = SimEnv::new(Arc::new(Config::default_adele_hilla()), 3);
    let mut seen = [[0u32; 2]; NUM_ACTIONS];
    for n in 0..20_000u64 {
        let mask = e.action_mask();
        let a = random_any(&mut rng);
        let mut idle = e.clone();
        let mut act = e.clone();
        idle.tick(InputFrame::default());
        act.tick(InputFrame::from_action(a, true));
        let allowed = mask[a as usize];
        seen[a as usize][allowed as usize] += 1;
        if !allowed {
            assert!(idle == act, "막힌 {a:?}가 상태를 바꿈 (n={n})");
        } else if a != ActionId::Idle
            && a.move_dir() == 0
            && act.world.player.respawn == 0
            && act.world.player.stun <= e.world.player.stun
        {
            // 이동은 공중이거나 넉백되면 아무것도 바꾸지 않을 수 있고, 사망하거나 경직된 틱은 입력이 지워진다.
            assert!(idle != act, "허용된 {a:?}가 아무 일도 안 함 (n={n})");
        }
        let next = random_valid(&e, &mut rng);
        e.step(next);
        if e.outcome != Outcome::Running {
            e.reset(n);
        }
    }
    for a in ActionId::ALL
        .into_iter()
        .filter(|a| *a != ActionId::Interact)
    {
        assert!(seen[a as usize][1] > 0, "{a:?}가 한 번도 허용되지 않음");
    }
}

#[test]
fn frame_skip_holds_movement_and_edges_jump() {
    let mut e = quiet();
    let x = e.world.player.x;
    e.step(ActionId::MoveRight);
    // 1400px/s²로 4프레임 가속
    assert!((e.world.player.vx - 1400.0 * 4.0 * DT).abs() < 1e-2);
    assert!(e.world.player.x > x);
    for _ in 0..3 {
        e.step(ActionId::Idle);
    }
    let stopped = e.world.player.x;
    e.step(ActionId::Idle);
    assert_eq!(e.world.player.x, stopped);

    e.step(ActionId::Jump);
    assert!(!e.world.player.grounded);
    assert!(
        !e.world.player.air_jump_used,
        "한 스텝에 점프가 두 번 나가면 안 된다"
    );
    assert_eq!(e.world.frame, 24);
}

#[test]
fn physics_jump_heights() {
    let peak = |second: Option<ActionId>, first: ActionId| {
        let mut e = quiet();
        press(&mut e, first);
        if let Some(a) = second {
            wait(&mut e, 5);
            press(&mut e, a);
        }
        let mut top = 0.0f32;
        while !e.world.player.grounded {
            wait(&mut e, 1);
            top = top.max(e.world.player.y);
        }
        (top, e.world.player.x - e.config().boss.player_spawn_x)
    };
    let jump = peak(None, ActionId::Jump);
    let flash = peak(Some(ActionId::Jump), ActionId::Jump);
    let up = peak(Some(ActionId::UpJump), ActionId::Jump);
    // v²/2g = 682.65² / 4000 ≈ 116.5
    assert!((112.0..118.0).contains(&jump.0), "{jump:?}");
    assert!(flash.1 > 150.0, "{flash:?}");
    assert!(up.0 > 2.0 * jump.0, "{up:?}");
}

#[test]
fn invariants_hold_in_random_play() {
    let mut outcomes = std::collections::BTreeSet::new();
    for seed in 0..60 {
        let mut e = SimEnv::new(Arc::new(Config::default_adele_hilla()), seed);
        let mut rng = SimRng::new(seed + 1000);
        while e.outcome == Outcome::Running {
            let a = random_valid(&e, &mut rng);
            let r = e.step(a);
            assert!(r.reward.is_finite());
            assert!(e.obs().iter().all(|v| (-1.0..=1.0).contains(v)));
            let p = &e.world.player;
            assert!((0.0..=e.config().boss.arena_width).contains(&p.x) && p.y >= 0.0);
            assert!((0.0..=1.0).contains(&p.hp));
            assert!((0.0..=400.0).contains(&p.resource));
            assert!(skills::sword_count(&e.world) <= 8);
            let s = hilla(&mut e);
            assert!(s.green + s.red <= 5 && s.candles <= 3);
        }
        outcomes.insert(format!("{:?}", e.outcome));
    }
    assert!(!outcomes.is_empty());
}

#[test]
fn reward_components_add_up() {
    let mut e = quiet();
    assert!((e.step(ActionId::Idle).reward + 0.003).abs() < 1e-12);

    drop_thread(&mut e, 0);
    assert!((e.step(ActionId::Idle).reward + 3.003).abs() < 1e-12);

    hilla(&mut e).scythe_left = 1;
    assert!((e.step(ActionId::Idle).reward + 8.003).abs() < 1e-12);

    let mut e = dummy();
    e.world.player.resource = 0.0;
    let mut total = 0.0;
    for _ in 0..200 {
        total += e.step(ActionId::MainAttack).reward + 0.003;
    }
    let dmg: f64 = e.world.damage_by_source.iter().sum();
    assert!(dmg > 0.0);
    assert!((total - dmg / e.config().boss.hp * 100.0).abs() < 1e-9);
}

#[test]
fn clear_and_timeout() {
    let mut e = dummy();
    e.world.boss.hp = 0.1;
    let mut last = e.step(ActionId::MainAttack);
    while !last.terminated {
        last = e.step(ActionId::Idle);
    }
    assert_eq!(last.outcome, Outcome::Clear);
    assert!(last.reward > 99.0 && last.reward < 101.0, "{}", last.reward);

    let mut e = quiet();
    e.world.frame = e.config().boss.time_limit_frames - 1;
    let r = e.step(ActionId::Idle);
    assert!(r.truncated && !r.terminated);
    assert!((r.reward + 0.003).abs() < 1e-12);
}

#[test]
fn obs_layout_covers_vector() {
    let cfg = Arc::new(Config::default_adele_hilla());
    let l = obs_layout(&cfg);
    let mut at = 0;
    for f in &l {
        assert_eq!(f.start, at);
        at += f.len;
    }
    assert_eq!(at, OBS_DIM);

    // 기믹이 없는 보스도 관측 크기와 위치가 같다.
    let mut c = Config::default_adele_hilla();
    c.boss.gimmick = GimmickDef::None;
    assert_eq!(obs_layout(&Arc::new(c)), l);
}

/// 배율 1.0은 풀딜로 제한시간(10분)을 거의 다 쓰는 기준이고, 높을수록 빨리 잡는다.
#[test]
fn damage_multiplier_speeds_up_the_kill() {
    let base = Config::default_adele_hilla();
    let run = |mult: f64| {
        let env = EnvDef {
            dummy_boss: true,
            damage_mult: mult,
            ..EnvDef::default()
        };
        let c = Config::new(base.class.clone(), base.boss.clone(), env).unwrap();
        let mut e = SimEnv::new(Arc::new(c), 1);
        while e.outcome == Outcome::Running {
            let a = sim_core::scripted::full_dps_action(&e);
            e.step(a);
        }
        (e.outcome, e.world.frame / TICK_HZ)
    };
    let (outcome, one) = run(1.0);
    assert_eq!(outcome, Outcome::Clear);
    // 허수아비는 낫 베기 때 사라지지 않아 실제(약 585초)보다 조금 빠르다
    assert!((540..600).contains(&one), "{one}초");
    assert_eq!(run(0.9).0, Outcome::Timeout);
    let (outcome, fast) = run(1.5);
    assert_eq!(outcome, Outcome::Clear);
    assert!(fast + 120 < one, "{fast}초");
    for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        let env = EnvDef {
            damage_mult: bad,
            ..EnvDef::default()
        };
        assert!(Config::new(base.class.clone(), base.boss.clone(), env).is_err());
    }
}
