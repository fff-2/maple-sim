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
            Idle, MoveLeft, MoveRight, Jump, MainAttack, Dash, Guard, Burst, Skill2, Retreat,
            Crouch, SubAttack, Skill4, Skill5, Skill6, Skill7, Skill8, Skill9, Skill10, Skill11,
            Skill12, Skill13, Skill14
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
            && act.world.player.grounded == e.world.player.grounded
        {
            // 내려찍다가 이 틱에 착지하면 윗점프를 눌러도 표시가 나지 않는다.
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

    // 빨간 해골 하나와 촛불 3분의 1: -3 × (1 - 0.2)
    drop_thread(&mut e, 0);
    let red = -3.0 * 0.8;
    assert!((e.step(ActionId::Idle).reward - (0.999 * red - 0.003)).abs() < 1e-9);

    // 영구히 잃으면 -8. 빨간 해골에 매긴 점수는 돌려받는다.
    hilla(&mut e).scythe_left = 1;
    assert!((e.step(ActionId::Idle).reward - (-8.003 - red)).abs() < 1e-9);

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
    assert!(r.terminated && r.outcome == Outcome::Timeout);
    assert!((r.reward + 40.003).abs() < 1e-12);
}

/// 실에 `n`번 맞고 제단을 풀 때까지의 상태 점수 변화.
fn purify_gain(hp: f32) -> f64 {
    let mut e = quiet();
    e.world.player.hp = hp;
    let phi = |e: &SimEnv| e.gimmick.potential(e.config(), &e.world);
    let start = phi(&e);
    for _ in 0..3 {
        hilla(&mut e).thread_immunity = 0;
        drop_thread(&mut e, 0);
        wait(&mut e, 1);
        // 뒤따라 떨어지는 조각은 여기서 보지 않는다
        hilla(&mut e).fragments_left = 0;
    }
    assert_eq!(hilla(&mut e).red, 3);
    wait_until(&mut e, 400, |e| {
        matches!(&e.gimmick, GimmickState::VerusHilla(s) if s.altar.is_some())
            && e.world.player.stun == 0
    });
    let x = hilla(&mut e).altar.unwrap().x;
    e.world.player.x = x;
    let mut last = phi(&e);
    for _ in 0..15 {
        press(&mut e, ActionId::Interact);
        assert!(phi(&e) > last, "두드릴 때마다 좋아진다");
        last = phi(&e);
    }
    assert_eq!((hilla(&mut e).red, e.world.player.hp), (0, 1.0));
    phi(&e) - start
}

#[test]
fn purifying_pays_only_when_hp_was_low() {
    assert!((purify_gain(0.3) - 5.6).abs() < 1e-5);
    assert!(purify_gain(1.0).abs() < 1e-9);
}

/// 상태 점수를 더해도 할인 합계는 그대로다. 그래서 점수만 버는 정책이 생기지 않는다.
#[test]
fn shaping_keeps_the_discounted_return() {
    let run = |shaped: bool, seed: u64| {
        let mut cfg = Config::default_adele_hilla();
        if !shaped {
            cfg.env.reward.hp_value = 0.0;
            cfg.env.reward.red_skull = 0.0;
        }
        let gamma = cfg.env.reward.shaping_gamma;
        let mut e = SimEnv::new(Arc::new(cfg), seed);
        let mut rng = SimRng::new(seed);
        let (mut total, mut weight, mut extra) = (0.0, 1.0, false);
        while e.outcome == Outcome::Running {
            let r = e.step(random_valid(&e, &mut rng));
            extra |= r.reward.abs() > 1.0;
            total += weight * r.reward;
            weight *= gamma;
        }
        assert!(extra);
        total
    };
    for seed in 0..20 {
        let (a, b) = (run(true, seed), run(false, seed));
        assert!((a - b).abs() < 1e-6, "seed {seed}: {a} {b}");
    }
}

/// 죽으면 HP가 다시 차지만, 다칠 때 잃은 점수까지 합치면 해골 하나(-8)만큼 손해다.
#[test]
fn dying_costs_a_skull_in_total() {
    for hp in [0.01, 0.1] {
        let mut e = quiet();
        e.world.player.hp = hp;
        e.world.boss.actor.x = e.world.player.x - 100.0;
        let hurt = e.gimmick.potential(e.config(), &e.world);
        arm(&mut e, "downward_slash", 1.0);
        let r = e.step(ActionId::Idle).reward;
        assert_eq!(hilla(&mut e).green, 4, "죽어서 해골을 잃었다");
        // 그사이 자동 스킬이 준 피해는 뺀다
        let dealt = e.world.stats.damage / e.config().boss.hp * 100.0;
        assert!((hurt + r - dealt + 8.003).abs() < 1e-6, "{hurt} {r}");
    }
}

/// 마지막 초록 해골은 어떻게 잃어도 값이 같다. 다르면 싼 쪽으로 지려고 한다.
#[test]
fn every_defeat_costs_the_same() {
    let lose = |by_thread: bool, red: u32| {
        let mut e = quiet();
        (hilla(&mut e).green, hilla(&mut e).red) = (1, red);
        e.world.player.hp = 0.1;
        let before = e.gimmick.potential(e.config(), &e.world);
        if by_thread {
            drop_thread(&mut e, 0);
        } else {
            e.world.boss.actor.x = e.world.player.x - 100.0;
            arm(&mut e, "downward_slash", 1.0);
        }
        let r = e.step(ActionId::Idle).reward;
        assert_eq!(e.outcome, Outcome::DecaOut);
        r + before - e.world.stats.damage / e.config().boss.hp * 100.0
    };
    for red in [0, 1] {
        let (thread, hp) = (lose(true, red), lose(false, red));
        assert!((thread + 40.003).abs() < 1e-6, "{thread}");
        assert!((thread - hp).abs() < 1e-6, "{thread} {hp}");
    }
}

#[test]
fn late_start_matches_time_and_scythe() {
    let mut e = quiet();
    e.reset_at(3, 0.4);
    let c = e.config().clone();
    assert!((e.world.boss.hp / c.boss.hp - 0.4).abs() < 1e-9);
    assert_eq!(e.world.frame, 21_600);
    assert_eq!(hilla(&mut e).scythe_left, 3600);
    e.reset(3);
    assert_eq!((e.world.frame, hilla(&mut e).scythe_left), (0, 3600));
    assert!(e == SimEnv::new(Arc::new(c), 3));
}

#[test]
fn worn_start_has_fewer_lives() {
    let mut e = quiet();
    e.reset_at(3, 0.2);
    e.start_worn(WornStart {
        player_hp: 0.5,
        skulls: 2,
        time_left: 0.6,
        scythe_left: 0.5,
    });
    assert_eq!((e.world.frame, e.world.player.hp), (14_400, 0.5));
    let s = hilla(&mut e).clone();
    assert_eq!((s.green, s.red, s.candles_needed), (2, 0, 1));
    assert_eq!((s.scythe_left, s.scythe_period), (1800, 3600));
    assert!((e.world.boss.hp / e.config().boss.hp - 0.2).abs() < 1e-9);
}

/// 연습 상태는 실제 규칙으로 나올 수 있어야 하고, 해제하면 가득 회복한다.
#[test]
fn altar_start_is_a_reachable_state() {
    for skulls in 2..=5 {
        for missing in 0..=3 {
            let mut e = quiet();
            e.start_near_altar(AltarStart {
                player_hp: 0.3,
                skulls,
                missing,
            });
            assert_eq!(e.world.player.hp, 0.3);
            let s = hilla(&mut e).clone();
            assert_eq!(s.green + s.red, skulls);
            assert_eq!(s.candles_needed, skulls.div_ceil(2));
            let left = s.candles_needed - s.candles;
            assert!(left <= missing && s.green > left, "{s:?}");
            assert_eq!(s.altar_delay > 0, left == 0);
            assert_eq!(
                s.red,
                s.candles.min(skulls - 1),
                "촛불마다 빨간 해골이 있다"
            );
        }
    }
    let mut e = quiet();
    e.start_near_altar(AltarStart {
        player_hp: 0.3,
        skulls: 1,
        missing: 0,
    });
    let s = hilla(&mut e);
    assert_eq!((s.green, s.red, s.candles, s.altar_delay), (1, 0, 0, 0));
}

/// 만든 상태는 실제로 그만큼 맞고 죽었을 때와 같다.
#[test]
fn red_start_matches_real_hits_and_deaths() {
    let start = |skulls, hits, deaths| {
        let mut e = quiet();
        let red = RedStart {
            player_hp: 0.2,
            skulls,
            hits,
            deaths,
        };
        e.start_with_red(red);
        assert_eq!(e.world.player.hp, 0.2);
        let s = hilla(&mut e).clone();
        assert_eq!(s.green, red.green());
        (
            s.green,
            s.red,
            s.candles,
            s.candles_needed,
            s.altar_delay > 0,
        )
    };
    assert_eq!(start(5, 2, 1), (2, 2, 2, 3, false), "한 번 더 맞으면 제단");
    assert_eq!(start(5, 3, 1), (1, 3, 3, 3, true), "곧 제단");
    assert_eq!(start(5, 4, 0), (1, 4, 3, 3, true));
    assert_eq!(start(5, 2, 2), (1, 2, 2, 3, false), "맞으면 진다");
    assert_eq!(start(3, 2, 0), (1, 2, 2, 2, true));
    assert_eq!(start(2, 1, 0), (1, 1, 1, 1, true));
    // 실제로 두 번 맞고 한 번 죽어 본다
    let mut e = quiet();
    for _ in 0..2 {
        hilla(&mut e).thread_immunity = 0;
        drop_thread(&mut e, 1);
        wait(&mut e, 5);
    }
    let mut w = e.world.clone();
    hilla(&mut e).lose_life(&mut w);
    let s = hilla(&mut e).clone();
    assert_eq!((s.green, s.red, s.candles, s.candles_needed), (2, 2, 2, 3));
}

#[test]
fn healing_at_the_altar_pays_the_bonus() {
    let run = |bonus: f64| {
        let mut e = quiet();
        let mut cfg = e.config().clone();
        cfg.env.reward.heal_bonus = bonus;
        e = SimEnv::new(Arc::new(cfg), 1);
        e.start_near_altar(AltarStart {
            player_hp: 0.3,
            skulls: 2,
            missing: 0,
        });
        let mut total = 0.0;
        for _ in 0..600 {
            if let Some(a) = hilla(&mut e).altar {
                e.world.player.x = a.x;
                e.world.player.hp = 0.3;
            }
            total += e.step(ActionId::Interact).reward;
            if e.world.stats.altars > 0 {
                assert_eq!(e.world.stats.purified, 1);
                assert!((e.world.stats.healed - 0.7).abs() < 1e-6);
                return total;
            }
        }
        panic!("제단을 해제하지 못했다");
    };
    assert!((run(8.0) - run(0.0) - 5.6).abs() < 1e-5);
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
    // 허수아비는 낫 베기 때 사라지지 않아, 실제(약 585초)보다 9번 × 7.2초만큼 빠르다
    assert!((505..550).contains(&one), "{one}초");
    assert_eq!(run(0.8).0, Outcome::Timeout);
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

fn field(e: &SimEnv, name: &str) -> Vec<f32> {
    let f = obs_layout(&e.shared_config());
    let f = f.iter().find(|f| f.name == name).unwrap();
    e.obs()[f.start..f.start + f.len].to_vec()
}

/// 보이는 실은 모두 관측에 있고, 자리마다 적은 위험은 실제 판정과 같다.
#[test]
fn every_visible_thread_is_observed() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let half = cfg.class.body.width * 0.5;
    let (mut most, mut hits) = (0, 0);
    for seed in 0..40 {
        let mut e = SimEnv::new(cfg.clone(), seed);
        for _ in 0..900 {
            e.tick(InputFrame::default());
            let GimmickState::VerusHilla(g) = &e.gimmick else {
                unreachable!()
            };
            let seen = g.threads.iter().flatten().filter(|t| t.delay <= 79);
            let count = seen.count();
            let far = field(&e, "threads_far");
            let far = far.chunks(4).filter(|c| c[0] == 1.0).count();
            assert_eq!(far, count.saturating_sub(4));
            most = most.max(count);

            let danger = field(&e, "thread_danger");
            let here = danger[danger.len() / 2];
            let x = e.world.player.x;
            for (k, d) in danger.iter().enumerate() {
                let there = x + (k as f32 - 16.0) * 28.0;
                let outside = there < half || there > cfg.boss.arena_width - half;
                assert_eq!(*d == -1.0, outside);
            }
            // 판정 중인 실이 있고 서 있는 자리가 위험하다고 했으면, 다음 틱에 실제로 맞는다
            let p = &e.world.player;
            let free = g.thread_immunity == 0 && p.respawn == 0 && p.iframe == 0;
            let still = p.y == 0.0 && p.vx == 0.0 && p.vy == 0.0;
            if here == 1.0 && free && still {
                e.tick(InputFrame::default());
                let GimmickState::VerusHilla(g) = &e.gimmick else {
                    unreachable!()
                };
                assert!(g.thread_immunity > 0, "seed {seed}");
                hits += 1;
            }
        }
    }
    assert!(most > 12 && hits > 10, "{most} {hits}");
}

/// 자리마다 적은 안개는 실제 피해와 같다.
#[test]
fn mist_cells_match_the_damage() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let half = cfg.class.body.width * 0.5;
    let (mut inside, mut outside) = (0, 0);
    for seed in 0..40 {
        let mut e = SimEnv::new(cfg.clone(), seed);
        for _ in 0..1500 {
            e.tick(InputFrame::default());
            if e.outcome != Outcome::Running {
                break;
            }
            let danger = field(&e, "mist_danger");
            let p = &e.world.player;
            for (k, d) in danger.iter().enumerate() {
                let there = p.x + (k as f32 - 16.0) * 28.0;
                let wall = there < half || there > cfg.boss.arena_width - half;
                assert_eq!(*d == -1.0, wall);
                assert!(wall || *d == 0.0 || (0.2..=1.0).contains(d));
            }
            let still = p.y == 0.0 && p.vx == 0.0 && p.vy == 0.0;
            let waiting = e.world.mists.iter().flatten().any(|m| m.delay > 0);
            let bound = e.world.boss.bound > 0;
            if !still || waiting || bound || p.hp < 0.1 || p.respawn > 0 || p.iframe > 0 {
                continue;
            }
            let (here, before) = (danger[16], p.hp);
            e.tick(InputFrame::default());
            let lost = before - e.world.player.hp;
            if e.world.player.respawn > 0 || e.outcome != Outcome::Running {
                continue; // 그 틱에 큰 공격을 맞고 쓰러졌다
            }
            if here > 0.0 {
                assert!(lost > 0.0016, "seed {seed} {lost}");
                inside += 1;
            } else {
                // 다른 공격은 10% 이상이고, 안개는 한 틱에 0.17%다
                let fresh = e.world.mists.iter().flatten().any(|m| m.delay > 0);
                assert!(
                    fresh || !(0.0001..0.01).contains(&lost),
                    "seed {seed} {lost}"
                );
                outside += 1;
            }
        }
    }
    assert!(inside > 500 && outside > 5000, "{inside} {outside}");
}

/// 자리마다 적은 공격은 화면의 공격 범위와 같고, 판정 중인 자리에 서 있으면 실제로 맞는다.
#[test]
fn attack_cells_match_the_hits() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let half = cfg.class.body.width * 0.5;
    let (mut cells, mut hits) = (0, 0);
    for seed in 0..40 {
        let mut e = SimEnv::new(cfg.clone(), seed);
        for _ in 0..1500 {
            e.tick(InputFrame::default());
            let danger = field(&e, "attack_danger");
            let x = e.world.player.x;
            let zones = e.snapshot().zones;
            for (k, d) in danger.iter().enumerate() {
                let there = x + (k as f32 - 16.0) * 28.0;
                if there < half || there > cfg.boss.arena_width - half {
                    assert_eq!(*d, -1.0);
                    continue;
                }
                let covers = zones.iter().flatten().filter(|z| z.contains(there, 0.0));
                let soonest = covers.map(|z| z.frames_to_hit).min();
                let want = soonest.map_or(0.0, |t| 1.0 - 0.8 * (t as f32 / 120.0).min(1.0));
                assert!((d - want).abs() < 1e-5, "seed {seed} {d} {want}");
                cells += (want > 0.0) as u32;
            }
            // 보스의 판정이 막 시작됐고 맞을 수 있으면 다음 틱에 맞는다
            let (p, a) = (&e.world.player, &e.world.boss.actor);
            let free = p.hurt_iframe == 0 && p.iframe == 0 && p.respawn == 0 && p.hp_lock == 0;
            let still = p.y == 0.0 && p.vx == 0.0 && p.vy == 0.0;
            let boss = zones[0].is_some_and(|z| z.frames_to_hit == 0 && z.contains(p.x, 0.0));
            if boss && a.left > 1 && !a.pattern_hit && free && still {
                assert_eq!(danger[16], 1.0);
                let before = p.hp;
                e.tick(InputFrame::default());
                assert!(e.world.player.hp < before - 0.05 || e.world.player.respawn > 0);
                hits += 1;
            }
        }
    }
    assert!(cells > 10_000 && hits > 5, "{cells} {hits}");
}

/// 몸 둘레의 실은 공중에서도 실제 판정과 같다.
#[test]
fn near_threads_match_the_hits_in_the_air() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let reddened = |e: &SimEnv| match &e.gimmick {
        GimmickState::VerusHilla(g) => g.thread_immunity,
        _ => unreachable!(),
    };
    let (mut hits, mut safe) = (0, 0);
    for seed in 0..60 {
        let mut e = SimEnv::new(cfg.clone(), seed);
        for i in 0..1500 {
            let jump = InputFrame {
                trigger: (i % 50 == 0).then_some(ActionId::Jump),
                ..Default::default()
            };
            e.tick(jump);
            let p = &e.world.player;
            if p.y < 20.0 || p.vx != 0.0 || p.iframe > 0 || p.respawn > 0 || reddened(&e) > 0 {
                continue;
            }
            let near = field(&e, "thread_near");
            // 한 틱에 조금 떨어지므로 바로 옆 칸까지 뚜렷할 때만 견준다
            let around = &near[6..=10];
            let sure = around.iter().all(|v| *v == 1.0) || around.iter().all(|v| *v < 0.9);
            if !sure {
                continue;
            }
            e.tick(InputFrame::default());
            assert_eq!(reddened(&e) > 0, near[8] == 1.0, "seed {seed}");
            hits += (near[8] == 1.0) as u32;
            safe += (near[8] < 0.9) as u32;
        }
    }
    assert!(hits > 0 && safe > 1000, "{hits} {safe}");
}

/// 보스가 기술을 쓰면 0이 되고, 시간이 지나면 1에 가까워진다.
#[test]
fn past_events_are_remembered() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let mut e = SimEnv::new(cfg, 3);
    assert!(field(&e, "pattern_ago").iter().all(|v| *v > 0.999));
    while e.world.boss.actor.phase == BossPhase::Idle {
        e.tick(InputFrame::default());
    }
    let used = e.world.boss.actor.pattern as usize;
    assert_eq!(field(&e, "pattern_ago")[used], 0.0);
    for _ in 0..60 {
        e.tick(InputFrame::default());
    }
    assert!((field(&e, "pattern_ago")[used] - 60.0 / 660.0).abs() < 1e-6);
    for _ in 0..540 {
        e.tick(InputFrame::default());
    }
    assert!(field(&e, "threads_ago")[0] < 0.6);
    assert!(field(&e, "mist_ago")[0] < 0.6);
}

#[test]
fn hidden_countdowns_are_not_observed() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let mut e = SimEnv::new(cfg, 3);
    let (mut idle, mut acting) = (0, 0);
    for _ in 0..3000 {
        e.tick(InputFrame::default());
        let a = &e.world.boss.actor;
        let shown = field(&e, "boss_pattern_timer")[0];
        if a.phase == BossPhase::Idle {
            assert_eq!(shown, 0.0);
            idle += (a.left > 0) as u32;
        } else {
            assert_eq!(shown, a.left as f32 / 120.0);
            acting += 1;
        }
    }
    assert!(idle > 0 && acting > 0);
}

#[test]
fn altar_time_and_revives_are_observed() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let mut e = SimEnv::new(cfg, 3);
    assert_eq!(field(&e, "altar_left")[0], 0.0);
    e.start_near_altar(AltarStart {
        player_hp: 0.3,
        skulls: 4,
        missing: 0,
    });
    let mut seen = Vec::new();
    for _ in 0..240 {
        e.tick(InputFrame::default());
        if field(&e, "altar_active")[0] == 1.0 {
            seen.push(field(&e, "altar_left")[0]);
        }
    }
    assert!(seen.len() > 1 && seen[0] > 0.9);
    assert!(seen.windows(2).all(|v| v[1] < v[0]));
    let first = |e: &SimEnv| e.world.minions.iter().flatten().any(|m| m.revives > 0);
    for _ in 0..6000 {
        e.tick(InputFrame::default());
        if first(&e) {
            break;
        }
    }
    assert!(first(&e) && field(&e, "minion_revives").iter().any(|v| *v > 0.0));
}

#[test]
fn imagining_keeps_what_is_visible() {
    let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
    let mut e = SimEnv::new(cfg.clone(), 5);
    let GimmickDef::VerusHilla(d) = &cfg.boss.gimmick else {
        panic!()
    };
    let t = &d.threads;
    let [lo, hi] = cfg.boss.idle_frames;
    let (mut idle_changed, mut volley_changed) = (0, 0);
    for frame in 0..6000u64 {
        e.tick(InputFrame::default());
        if e.outcome != Outcome::Running {
            e.reset(frame);
        }
        let mut other = e.clone();
        other.imagine(frame);
        assert_eq!(e.obs(), other.obs());
        let (a, b) = (&e.world.boss.actor, &other.world.boss.actor);
        if b.phase == BossPhase::Idle && b.waited < hi {
            assert!(b.left > 0 && (lo..=hi).contains(&(b.waited + b.left)));
            idle_changed += (a.left != b.left) as u32;
        } else if b.phase != BossPhase::Idle {
            assert_eq!(a.left, b.left);
        }
        let GimmickState::VerusHilla(v) = &other.gimmick else {
            panic!()
        };
        let gap = v.volley_waited + v.volley_left;
        assert!(v.volley_left > 0 && gap >= t.volley_cooldown);
        assert_eq!((gap - t.volley_cooldown) % t.volley_roll, 0);
        let GimmickState::VerusHilla(u) = &e.gimmick else {
            panic!()
        };
        volley_changed += (u.volley_left != v.volley_left) as u32;
    }
    assert!(idle_changed > 100 && volley_changed > 1000);
}

/// 아직 화면에 없는 실은 다시 뽑고, 보이는 실과 손마다의 시각은 그대로 둔다.
#[test]
fn imagining_redraws_threads_not_yet_visible() {
    for random_threads in [0.0, 1.0] {
        let env = EnvDef {
            random_threads,
            ..EnvDef::default()
        };
        let cfg = Arc::new(Config::builtin("basic", None, env).unwrap());
        let GimmickDef::VerusHilla(d) = &cfg.boss.gimmick else {
            panic!()
        };
        let t = &d.threads;
        let mut e = SimEnv::new(cfg.clone(), 5);
        let (mut hidden, mut changed) = (0, 0);
        for frame in 0..6000u64 {
            e.tick(InputFrame::default());
            if e.outcome != Outcome::Running {
                e.reset(frame);
            }
            let mut other = e.clone();
            other.imagine(frame);
            let split = |e: &SimEnv| {
                let GimmickState::VerusHilla(s) = &e.gimmick else {
                    panic!()
                };
                let all: Vec<_> = s.threads.iter().flatten().copied().collect();
                all.into_iter()
                    .partition::<Vec<_>, _>(|th| th.delay <= t.telegraph)
            };
            let ((seen, later), (seen_too, redrawn)) = (split(&e), split(&other));
            assert_eq!(seen, seen_too);
            let times = |v: &[Thread]| {
                let mut v: Vec<u32> = v.iter().map(|th| th.delay).collect();
                v.dedup();
                v
            };
            assert_eq!(times(&later), times(&redrawn));
            hidden += !later.is_empty() as u32;
            changed += (later != redrawn) as u32;
        }
        assert!(hidden > 500, "{hidden}");
        // 순서표에서는 대개 처음 보이는 두 손만으로 나머지가 정해진다
        let least = if random_threads > 0.0 { 0.9 } else { 0.03 };
        assert!(
            f64::from(changed) > least * f64::from(hidden),
            "{changed}/{hidden}"
        );
    }
}
