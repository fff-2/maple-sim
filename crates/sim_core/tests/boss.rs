mod common;
use common::*;
use sim_core::*;

#[test]
fn thread_turns_one_green_skull_red() {
    let mut e = quiet();
    drop_thread(&mut e, 3);
    wait(&mut e, 3);
    assert_eq!(hilla(&mut e).red, 0, "예고 중에는 맞지 않는다");
    wait(&mut e, 1);
    let s = hilla(&mut e);
    assert_eq!((s.green, s.red, s.candles), (4, 1, 1));
    assert_eq!(e.world.stats.reddened, 1);
    assert!(e.world.player.stun > 0);
    wait(&mut e, 17);
    assert_eq!(hilla(&mut e).red, 1, "같은 다발에 두 번 맞지 않는다");
}

#[test]
fn thread_misses_when_invincible_or_away() {
    let mut e = quiet();
    drop_thread(&mut e, 0);
    e.world.player.iframe = 60;
    wait(&mut e, 20);
    assert_eq!(hilla(&mut e).red, 0);

    drop_thread(&mut e, 0);
    e.world.player.x += 60.0;
    wait(&mut e, 20);
    assert_eq!(hilla(&mut e).red, 0);
}

#[test]
fn blocked_hits_are_announced_and_change_nothing() {
    let blocked = |e: &SimEnv| {
        e.world
            .events
            .iter()
            .any(|v| matches!(v, Event::HitBlocked { .. }))
    };
    let mut e = quiet();
    drop_thread(&mut e, 0);
    e.world.player.iframe = 60;
    wait(&mut e, 1);
    assert!(blocked(&e), "실을 무적으로 막으면 알린다");
    assert_eq!((hilla(&mut e).red, e.world.player.hp), (0, 1.0));

    let mut e = quiet();
    drop_thread(&mut e, 0);
    e.world.player.x += 60.0;
    e.world.player.iframe = 60;
    wait(&mut e, 1);
    assert!(!blocked(&e), "닿지 않은 공격은 막은 것이 아니다");
}

#[test]
fn thread_stun_locks_everything() {
    let mut e = quiet();
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    let m = e.action_mask();
    assert!(m[0] && m[1..].iter().all(|b| !b));
}

#[test]
fn burst_super_armor_keeps_cast_but_skull_reddens() {
    let mut e = quiet();
    press(&mut e, ActionId::Burst);
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    assert_eq!(hilla(&mut e).red, 1);
    assert_eq!(e.world.player.stun, 0);
    assert!(e.world.player.act.is_some());
}

#[test]
fn normal_cast_is_interrupted_by_thread() {
    let mut e = quiet();
    press(&mut e, ActionId::MainAttack);
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    assert!(e.world.player.act.is_none());
}

/// 실에 `n`번 맞은 상태.
fn hit_n(n: u32) -> SimEnv {
    let mut e = quiet();
    e.world.boss.actor.x = 1200.0;
    for _ in 0..n {
        drop_thread(&mut e, 0);
        wait(&mut e, 160); // 연속 피격 무적이 끝날 때까지
        e.world.projectiles = Default::default();
    }
    e
}

#[test]
fn altar_appears_after_three_candles_and_purifies_all() {
    let mut e = hit_n(2);
    wait(&mut e, 400);
    assert!(hilla(&mut e).altar.is_none(), "촛불 2개로는 부족하다");
    drop_thread(&mut e, 0);
    wait_until(
        &mut e,
        300,
        |e| matches!(&e.gimmick, GimmickState::VerusHilla(s) if s.altar.is_some()),
    );
    let ax = hilla(&mut e).altar.unwrap().x;
    wait(&mut e, 100); // 실 경직이 풀릴 때까지

    e.world.player.x = if ax > 700.0 { ax - 200.0 } else { ax + 200.0 };
    assert!(!can(&e, ActionId::Interact), "반경 밖");
    press(&mut e, ActionId::Interact);
    assert_eq!(hilla(&mut e).altar.unwrap().taps, 0);

    e.world.player.x = ax;
    assert!(can(&e, ActionId::Interact));
    e.world.player.hp = 0.4;
    for _ in 0..14 {
        press(&mut e, ActionId::Interact);
    }
    assert_eq!(hilla(&mut e).red, 3);
    press(&mut e, ActionId::Interact);
    let s = hilla(&mut e).clone();
    assert_eq!((s.green, s.red, s.candles), (5, 0, 0));
    assert!(s.altar.is_none());
    assert_eq!(e.world.stats.purified, 3);
    assert_eq!(e.world.player.hp, 1.0);
}

/// 맞아서 굳어 있거나 공격 중이어도 제단 위라면 누를 수 있다. 공중에서는 안 된다.
#[test]
fn altar_can_be_tapped_while_stunned_or_attacking() {
    let mut e = hit_n(3);
    wait_until(
        &mut e,
        300,
        |e| matches!(&e.gimmick, GimmickState::VerusHilla(s) if s.altar.is_some()),
    );
    let ax = hilla(&mut e).altar.unwrap().x;
    e.world.player.x = ax;

    e.world.player.stun = 60;
    assert!(!can(&e, ActionId::MainAttack));
    for _ in 0..5 {
        press(&mut e, ActionId::Interact);
    }
    assert!(e.world.player.stun > 0);
    assert_eq!(hilla(&mut e).altar.unwrap().taps, 5, "경직 중");

    e.world.player.stun = 0;
    press(&mut e, ActionId::MainAttack);
    for _ in 0..5 {
        press(&mut e, ActionId::Interact);
    }
    assert!(e.world.player.act.is_some(), "공격은 끊기지 않는다");
    assert_eq!(hilla(&mut e).altar.unwrap().taps, 10, "공격 중");

    e.world.player.act = None;
    press(&mut e, ActionId::Jump);
    for _ in 0..5 {
        press(&mut e, ActionId::Interact);
    }
    assert!(!e.world.player.grounded);
    assert!(!can(&e, ActionId::Interact));
    assert_eq!(hilla(&mut e).altar.unwrap().taps, 10, "공중");
}

/// 죽어서 부활하는 동안에는 제단 위라도 누를 수 없다.
#[test]
fn altar_is_closed_while_respawning() {
    let mut e = hit_n(3);
    wait_until(
        &mut e,
        300,
        |e| matches!(&e.gimmick, GimmickState::VerusHilla(s) if s.altar.is_some()),
    );
    e.world.player.x = hilla(&mut e).altar.unwrap().x;
    e.world.player.hp = 0.0;
    wait(&mut e, 1);
    assert!(e.world.player.respawn > 0);
    while e.world.player.respawn > 0 {
        assert!(!can(&e, ActionId::Interact));
        press(&mut e, ActionId::Interact);
        assert_eq!(hilla(&mut e).altar.unwrap().taps, 0);
    }
    assert!(can(&e, ActionId::Interact));
}

/// 해제한 뒤 6초 동안은 맞아도 HP가 그대로다. 경직과 밀림은 받는다.
#[test]
fn purifying_stops_hp_loss_for_a_while() {
    let mut e = hit_n(3);
    wait_until(
        &mut e,
        300,
        |e| matches!(&e.gimmick, GimmickState::VerusHilla(s) if s.altar.is_some()),
    );
    wait(&mut e, 100);
    e.world.player.x = hilla(&mut e).altar.unwrap().x;
    e.world.player.hp = 0.2;
    for _ in 0..15 {
        press(&mut e, ActionId::Interact);
    }
    assert_eq!(e.world.player.hp, 1.0);
    let left = e.world.player.hp_lock;
    assert!(left > 350 && left <= 360, "{left}");
    let cfg = e.config().clone();
    let hit = sim_core::world::Hit {
        damage: 0.3,
        vx: 300.0,
        vy: 0.0,
        stun: 20,
        seal: false,
    };
    e.world.hit_player(&cfg, &hit);
    assert_eq!(e.world.player.hp, 1.0);
    assert_eq!((e.world.player.stun, e.world.player.vx), (20, 300.0));
    wait(&mut e, left);
    assert_eq!(e.world.player.hp_lock, 0);
    let before = e.world.player.hp;
    e.world.hit_player(&cfg, &hit);
    assert!((before - e.world.player.hp - 0.3).abs() < 1e-6);
}

#[test]
fn altar_expires_and_respawns() {
    let mut e = hit_n(3);
    let is_up = |e: &SimEnv| matches!(&e.gimmick, GimmickState::VerusHilla(s) if s.altar.is_some());
    wait_until(&mut e, 300, is_up);
    wait_until(&mut e, 1000, |e| !is_up(e));
    wait_until(&mut e, 200, is_up);
}

#[test]
fn boss_touching_altar_destroys_it() {
    let mut e = hit_n(3);
    let bx = e.world.boss.actor.x;
    hilla(&mut e).altar = Some(Altar {
        x: bx,
        taps: 0,
        life: 500,
    });
    wait(&mut e, 1);
    assert!(hilla(&mut e).altar.is_none());
}

#[test]
fn scythe_removes_only_red_skulls() {
    let mut e = hit_n(2);
    hilla(&mut e).scythe_left = 1;
    wait(&mut e, 1);
    let s = hilla(&mut e).clone();
    assert_eq!((s.green, s.red, s.candles), (3, 0, 0));
    assert_eq!(s.scythe_left, 3600);
    assert_eq!(e.world.stats.lost, 2);
    assert_eq!(e.world.stats.deaths, 0);
    assert_eq!(e.outcome, Outcome::Running);
    assert_eq!(s.candles_needed, 2, "해골 3개면 촛불 2개");
}

#[test]
fn scythe_with_no_green_is_deca_out() {
    let mut e = quiet();
    let s = hilla(&mut e);
    s.green = 0;
    s.red = 2;
    s.scythe_left = 1;
    let r = e.step(ActionId::Idle);
    assert_eq!(r.outcome, Outcome::DecaOut);
    assert!(r.terminated);
    // 패배 보상 하나만 받는다. 함께 사라진 빨간 해골의 상태 점수(-3 × 2)는 돌려받는다
    assert!((r.reward + 40.003 - 6.0).abs() < 1e-6, "{}", r.reward);
}

#[test]
fn scythe_period_follows_boss_hp() {
    for (hp, want) in [
        (0.9, 9000),
        (0.51, 9000),
        (0.5, 7500),
        (0.36, 7500),
        (0.3, 6000),
        (0.05, 6000),
    ] {
        let mut e = env_with(|cfg| {
            let GimmickDef::VerusHilla(d) = &mut cfg.boss.gimmick else {
                unreachable!()
            };
            d.scythe = [(0.5, 9000), (0.35, 7500), (0.0, 6000)]
                .map(|(hp_above, frames)| ScythePeriod { hp_above, frames })
                .to_vec();
        });
        mute(&mut e);
        e.world.boss.hp = e.config().boss.hp * hp;
        assert_eq!(hilla(&mut e).scythe_left, 9000, "진행 중인 주기는 그대로");
        hilla(&mut e).scythe_left = 1;
        wait(&mut e, 1);
        assert_eq!(hilla(&mut e).scythe_left, want, "hp {hp}");
    }
}

#[test]
fn scythe_happens_every_minute() {
    let mut e = quiet();
    let mut cuts = vec![];
    for f in 1..=7200 {
        wait(&mut e, 1);
        if e.world
            .events
            .iter()
            .any(|v| matches!(v, Event::ScytheCut { .. }))
        {
            cuts.push(f);
        }
    }
    assert_eq!(cuts, [3600, 7200]);
}

#[test]
fn bind_stops_patterns_for_ten_seconds() {
    let mut e = quiet();
    e.world.boss.actor.phase = BossPhase::Telegraph;
    e.world.boss.actor.left = 1;
    let x = e.world.boss.actor.x;
    let cfg = e.config().clone();
    assert!(boss::try_bind(&cfg, &mut e.world, 600));
    let scythe = hilla(&mut e).scythe_left;
    for _ in 0..600 {
        wait(&mut e, 1);
        assert_eq!(e.world.boss.actor.phase, BossPhase::Idle);
        assert_eq!(e.world.boss.actor.x, x);
    }
    assert_eq!(e.world.boss.bound, 0);
    assert_eq!(
        hilla(&mut e).scythe_left,
        scythe - 600,
        "낫 타이머는 계속 흐른다"
    );
    wait_until(&mut e, 120, |e| {
        e.world.boss.actor.phase == BossPhase::Telegraph
    });
}

#[test]
fn bind_resist_lasts_90_seconds() {
    let mut e = quiet();
    let cfg = e.config().clone();
    assert!(boss::try_bind(&cfg, &mut e.world, 600));
    e.world.boss.bind_resist = 1;
    assert!(!boss::try_bind(&cfg, &mut e.world, 600));
    let mut e = quiet();
    boss::try_bind(&cfg, &mut e.world, 600);
    mute(&mut e);
    wait(&mut e, 5399);
    assert!(!boss::try_bind(&cfg, &mut e.world, 600));
    wait(&mut e, 1);
    assert!(boss::try_bind(&cfg, &mut e.world, 600));
}

#[test]
fn attack_skills_bind_the_boss() {
    let mut e = quiet();
    e.world.player.x = e.world.boss.actor.x - 100.0;
    // 스틱스는 저항 없이 4초, 스콜은 10초 묶고 저항을 남긴다
    press(&mut e, ActionId::Skill7);
    wait_until(&mut e, 10, |e| e.world.boss.bound > 0);
    assert_eq!(e.world.boss.bind_resist, 0);
    press(&mut e, ActionId::Skill10);
    wait_until(&mut e, 60, |e| e.world.boss.bind_resist > 0);
    wait_until(&mut e, 60, |e| e.world.player.act.is_none());
    // 마에스트로는 저항 중에도 묶는다
    press(&mut e, ActionId::Skill13);
    wait_until(&mut e, 10, |e| e.world.boss.bound >= 598);
    assert!(e.world.boss.bind_resist > 0 && e.world.boss.bound >= 598);
}

/// 패턴의 판정 순간에 거리 `dist`(양수면 보스 앞), 높이 `y`에서 맞는지.
fn pattern_hits(id: &str, dist: f32, y: f32) -> bool {
    let mut e = quiet();
    e.world.boss.actor.x = 700.0;
    arm(&mut e, id, 1.0);
    wait(&mut e, 1);
    e.world.player.x = 700.0 + dist;
    e.world.player.y = y;
    e.world.player.grounded = y == 0.0;
    wait(&mut e, 1);
    e.world.player.hp < 1.0
}

#[test]
fn pattern_safe_zones() {
    // 전방 베기: 뒤와 위는 안전
    assert!(pattern_hits("forward_slash", 100.0, 0.0));
    assert!(!pattern_hits("forward_slash", -100.0, 0.0));
    assert!(!pattern_hits("forward_slash", 100.0, 200.0));
    // 초록: 앞에 붙으면 안전, 뒤는 위험
    assert!(!pattern_hits("green_wave", 80.0, 0.0));
    // 안전한 곳은 보스 앞뿐이다. 등에 붙어 있어도 맞는다
    assert!(pattern_hits("green_wave", -40.0, 0.0));
    assert!(pattern_hits("green_wave", -150.0, 0.0));
    assert!(pattern_hits("green_wave", -250.0, 0.0));
    assert!(pattern_hits("green_wave", 400.0, 0.0));
    // 보라: 뒤에 붙으면 안전, 앞은 위험
    assert!(!pattern_hits("purple_wave", -80.0, 0.0));
    assert!(pattern_hits("purple_wave", 80.0, 0.0));
    assert!(pattern_hits("purple_wave", -400.0, 0.0));
}

/// 초록 기둥은 멀수록 높고 보라 기둥은 멀수록 낮다.
#[test]
fn wave_height_changes_with_distance() {
    assert!(!pattern_hits("green_wave", 300.0, 250.0));
    assert!(pattern_hits("green_wave", 600.0, 250.0));
    assert!(pattern_hits("purple_wave", 200.0, 200.0));
    assert!(!pattern_hits("purple_wave", 750.0, 200.0));
}

#[test]
fn waves_start_at_phase_two_and_slashes_end() {
    for (hp, on, off) in [
        (0.9, "forward_slash", "green_wave"),
        (0.7, "green_wave", "forward_slash"),
        (0.7, "spinning_slash", "summon_lotus"),
        (0.4, "summon_lotus", "summon_damien"),
        (0.2, "summon_damien", "downward_slash"),
    ] {
        let mut e = env_with(|_| {});
        let mut seen = std::collections::BTreeSet::new();
        for _ in 0..12_000 {
            e.world.boss.hp = e.config().boss.hp * hp;
            e.world.player.hp = 1.0;
            hilla(&mut e).volley_left = 9999;
            hilla(&mut e).scythe_left = 9999;
            wait(&mut e, 1);
            for v in e.world.events.iter() {
                if let Event::PatternStarted { pattern } = v {
                    seen.insert(e.config().boss.patterns[*pattern as usize].id.clone());
                }
            }
        }
        assert!(seen.contains(on), "hp {hp}: {on} 없음 {seen:?}");
        assert!(!seen.contains(off), "hp {hp}: {off} 나옴");
    }
}

#[test]
fn bind_volley_stuns_then_swing_launches() {
    let mut e = quiet();
    e.world.player.x = e.world.boss.actor.x - 200.0;
    arm(&mut e, "bind_volley", -1.0);
    wait(&mut e, 2);
    assert!(e.world.player.stun > 200, "약 4초 속박");
    assert!((e.world.player.hp - 0.9).abs() < 1e-6);
    wait(&mut e, 30);
    let a = e.world.boss.actor;
    assert_eq!(
        e.config().boss.patterns[a.pattern as usize].id,
        "bind_swing"
    );
    let x = e.world.player.x;
    wait(&mut e, 200);
    assert!(
        (e.world.player.hp - 0.8).abs() < 1e-6,
        "{}",
        e.world.player.hp
    );
    assert!(x - e.world.player.x > 400.0, "맵을 가로질러 날아간다");
}

#[test]
fn spinning_slash_skulls_are_dodged_by_crouching() {
    let run = |crouch: bool| {
        let mut e = quiet();
        e.world.player.x = e.world.boss.actor.x - 450.0;
        arm(&mut e, "spinning_slash", -1.0);
        wait(&mut e, 25);
        assert_eq!(
            e.world.projectiles.iter().flatten().count(),
            2,
            "양쪽으로 하나씩"
        );
        for _ in 0..90 {
            e.tick(InputFrame {
                crouch,
                ..InputFrame::default()
            });
        }
        e.world.player.hp
    };
    assert_eq!(run(true), 1.0);
    assert!((run(false) - 0.7).abs() < 1e-6);
}

#[test]
fn teleport_moves_boss_to_player() {
    let mut e = quiet();
    arm(&mut e, "teleport", -1.0);
    wait(&mut e, 1);
    assert_eq!(e.world.boss.actor.x, e.world.player.x);
}

/// 플레이어를 계속 `dist`만큼 떼어 놓고 보스가 고른 패턴과 시작 프레임을 모은다.
fn choices(hp: f64, dist: f32, frames: u32) -> Vec<(String, u32)> {
    let mut e = env_with(|_| {});
    let mut out = vec![];
    for f in 0..frames {
        e.world.boss.hp = e.config().boss.hp * hp;
        e.world.player.hp = 1.0;
        let x = e.world.boss.actor.x;
        // 벽에 막히지 않는 쪽에 세운다
        e.world.player.x = if x > 896.0 { x - dist } else { x + dist };
        hilla(&mut e).volley_left = 9999;
        hilla(&mut e).scythe_left = 9999;
        wait(&mut e, 1);
        for v in e.world.events.iter() {
            if let Event::PatternStarted { pattern } = v {
                out.push((e.config().boss.patterns[*pattern as usize].id.clone(), f));
            }
        }
    }
    out
}

#[test]
fn boss_attacks_only_in_range_and_teleports_more_when_far() {
    let seen = |hp, dist| -> std::collections::BTreeSet<String> {
        choices(hp, dist, 7200).into_iter().map(|c| c.0).collect()
    };
    let near = seen(0.9, 100.0);
    assert!(near.contains("forward_slash") && near.contains("downward_slash"));
    let teleports = |dist| {
        let log = choices(0.9, dist, 7200);
        log.iter().filter(|c| c.0 == "teleport").count()
    };
    let (close, away) = (teleports(100.0), teleports(700.0));
    assert!(close > 0 && close < away, "{close} {away}");
    // 내려찍기 290, 전방 베기 420, 속박 600
    let mid = seen(0.9, 350.0);
    assert!(mid.contains("forward_slash") && !mid.contains("downward_slash"));
    let far = seen(0.9, 700.0);
    assert!(far.contains("teleport"));
    for id in ["forward_slash", "downward_slash", "bind_volley"] {
        assert!(!far.contains(id), "{id}");
    }
    assert!(!seen(0.6, 500.0).contains("spinning_slash"));
}

#[test]
fn every_boss_pattern_respects_its_cooldown() {
    let cfg = Config::default_adele_hilla();
    for (hp, dist) in [(0.9, 100.0), (0.6, 100.0), (0.6, 700.0)] {
        let log = choices(hp, dist, 12_000);
        for p in cfg.boss.patterns.iter().filter(|p| p.weight > 0) {
            assert!(p.cooldown > 0, "{}", p.id);
            let at: Vec<u32> = log.iter().filter(|c| c.0 == p.id).map(|c| c.1).collect();
            assert!(
                at.windows(2).all(|t| t[1] - t[0] >= p.cooldown),
                "{} {at:?}",
                p.id
            );
        }
    }
}

fn with_minion(id: &str) -> SimEnv {
    let mut e = quiet();
    e.world.player.x = e.world.boss.actor.x - 300.0;
    arm(&mut e, id, -1.0);
    wait(&mut e, 1);
    mute(&mut e);
    assert!(e.world.minions[0].is_some());
    e
}

#[test]
fn echo_is_downed_revives_twice_then_dies() {
    let mut e = with_minion("summon_echo");
    for left in [1, 0] {
        press(&mut e, ActionId::MainAttack);
        wait(&mut e, 40);
        let m = e.world.minions[0].unwrap();
        assert!(m.downed > 0);
        assert_eq!(m.revives, left);
        // 쓰러진 잔영에 닿으면 10%
        e.world.player.hp = 1.0;
        let x = e.world.player.x;
        e.world.player.x = m.actor.x;
        wait(&mut e, 1);
        assert!((e.world.player.hp - 0.9).abs() < 1e-6);
        e.world.player.x = x;
        wait(&mut e, 725);
        assert_eq!(e.world.minions[0].unwrap().downed, 0, "12초 뒤 부활");
        e.world.player.x = e.world.minions[0].unwrap().actor.x - 150.0;
        e.world.player.facing = 1.0;
        wait(&mut e, 60);
        e.world.player.stun = 0;
    }
    e.world.player.hurt_iframe = 100;
    press(&mut e, ActionId::MainAttack);
    wait(&mut e, 40);
    assert!(e.world.minions[0].is_none());
}

#[test]
fn lotus_and_damien_expire_and_hurt() {
    for id in ["summon_lotus", "summon_damien"] {
        let mut e = with_minion(id);
        let mut hurt = false;
        for _ in 0..1240 {
            hurt |= e.world.player.hp < 1.0;
            e.world.player.hp = 1.0;
            wait(&mut e, 1);
        }
        assert!(hurt, "{id}");
        assert!(e.world.minions[0].is_none(), "{id}");
    }
}

/// 안개는 벽에 붙어서도 생긴다. 구석에 서 있어도 가운데 못지않게 덮인다.
#[test]
fn mist_also_appears_at_the_walls() {
    let mut e = quiet();
    let w = e.config().boss.arena_width;
    let half = e.config().boss.mist.as_ref().unwrap().half_width;
    let mut xs = vec![];
    for _ in 0..600 {
        // 무작위로 생긴 것만 보려고 플레이어를 가운데 고정한다
        e.world.player.x = w * 0.5;
        e.world.player.hp = 1.0;
        e.world.mists = Default::default();
        e.world.mist_left = 1;
        e.tick(Default::default());
        let m = e.world.mists.iter().flatten().next().unwrap();
        if (m.x - w * 0.5).abs() > 5.0 {
            xs.push(m.x);
        }
    }
    assert!(xs.iter().all(|x| (0.0..=w).contains(x)));
    let near = |a: f32| xs.iter().filter(|x| (*x - a).abs() < half).count();
    assert!(near(0.0) > 10 && near(w) > 10, "{} {}", near(0.0), near(w));
}

#[test]
fn mist_deals_ten_percent_per_second() {
    let mut e = quiet();
    let x = e.world.player.x;
    e.world.mists[0] = Some(Mist {
        x,
        y: 60.0,
        delay: 30,
        left: 480,
    });
    wait(&mut e, 30);
    assert_eq!(e.world.player.hp, 1.0, "예고 중");
    wait(&mut e, 60);
    assert!((e.world.player.hp - 0.9).abs() < 1e-4);
    assert_eq!(e.world.player.stun, 0);
}

#[test]
fn thread_hit_drops_three_fragments() {
    let mut e = quiet();
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    assert_eq!(e.world.player.hp, 1.0, "실 자체는 피해가 없다");
    assert_eq!(e.world.projectiles.iter().flatten().count(), 0);
    wait(&mut e, 231);
    assert_eq!(e.world.projectiles.iter().flatten().count(), 3);
    wait(&mut e, 245);
    assert!((e.world.player.hp - 0.7).abs() < 1e-6, "가운데 조각에 맞음");
}

/// 다음 틱에 HP가 0이 되게 한다.
fn kill(e: &mut SimEnv) {
    e.world.player.hp = 0.0005;
    e.world.player.iframe = 0;
    let x = e.world.player.x;
    e.world.mists[0] = Some(Mist {
        x,
        y: 60.0,
        delay: 0,
        left: 1,
    });
    wait(e, 1);
}

#[test]
fn death_costs_one_skull_and_respawns() {
    let mut e = hit_n(1);
    wait(&mut e, 200);
    kill(&mut e);
    assert_eq!(e.outcome, Outcome::Running);
    let s = hilla(&mut e).clone();
    assert_eq!(
        (s.green, s.red),
        (3, 1),
        "빨간 해골이 있어도 초록 해골을 잃는다"
    );
    assert_eq!(s.candles_needed, 3, "사망해도 필요한 촛불 수는 그대로");
    assert_eq!(e.world.stats.lost, 1);
    assert_eq!(e.world.stats.deaths, 1);
    assert_eq!(e.world.player.hp, 1.0);
    assert!(!can(&e, ActionId::MoveLeft) && !can(&e, ActionId::Guard));
    wait(&mut e, 120);
    assert_eq!(e.world.player.respawn, 0);
    assert!(can(&e, ActionId::MoveLeft));
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    assert_eq!(hilla(&mut e).green, 3, "일어난 직후에는 무적");
}

#[test]
fn last_skull_death_is_deca_out() {
    let mut e = quiet();
    hilla(&mut e).green = 2;
    kill(&mut e);
    assert_eq!(e.outcome, Outcome::Running);
    kill(&mut e);
    assert_eq!(e.outcome, Outcome::DecaOut);
    let again = e.step(ActionId::MainAttack);
    assert_eq!(again.reward, 0.0, "끝난 뒤에는 진행되지 않는다");
}

/// 빨간 해골은 목숨이 아니다. 마지막 초록 해골로 싸우다 죽으면 빨간 해골이 남아도 진다.
#[test]
fn red_skulls_do_not_save_a_life() {
    let mut e = quiet();
    (hilla(&mut e).green, hilla(&mut e).red) = (1, 3);
    kill(&mut e);
    assert_eq!(e.outcome, Outcome::DecaOut);
    let s = hilla(&mut e);
    assert_eq!((s.green, s.red), (0, 3));
}

#[test]
fn boss_without_lives_ends_on_death() {
    let mut c = Config::default_adele_hilla();
    c.boss.gimmick = GimmickDef::None;
    let mut e = SimEnv::new(std::sync::Arc::new(c), 1);
    e.world.boss.actor.left = 1_000_000;
    kill(&mut e);
    assert_eq!(e.outcome, Outcome::Dead);
}

/// 낫 베기 동안 보스는 사라져 공격하지도 맞지도 않고, 돌아온 뒤 잠시 더 맞지 않는다.
#[test]
fn scythe_makes_boss_leave() {
    let mut e = quiet();
    hilla(&mut e).scythe_left = 1;
    wait(&mut e, 1);
    let cfg = e.config().clone();
    assert!(!boss::try_bind(&cfg, &mut e.world, 600));
    for f in 0..433 {
        wait(&mut e, 1);
        e.world.deal_damage(1.0, 0);
        assert_eq!(e.world.boss.hp, cfg.boss.hp, "{f}");
        if e.world.boss.away > 0 {
            assert_eq!(e.world.boss.actor.phase, BossPhase::Idle);
        }
    }
    assert_eq!(e.world.boss.away, 0);
    wait(&mut e, 1);
    e.world.deal_damage(1.0, 0);
    assert!(e.world.boss.hp < cfg.boss.hp);
}

#[test]
fn bind_clears_threads_and_mist() {
    let mut e = quiet();
    let x = e.world.player.x;
    e.world.mists[0] = Some(Mist {
        x,
        y: 60.0,
        delay: 0,
        left: 400,
    });
    drop_thread(&mut e, 5);
    let cfg = e.config().clone();
    boss::try_bind(&cfg, &mut e.world, 600);
    e.world.mist_left = 5;
    hilla(&mut e).volley_left = 5;
    for _ in 0..590 {
        wait(&mut e, 1);
        assert!(e.world.mists.iter().all(Option::is_none));
        assert!(hilla(&mut e).threads.iter().all(Option::is_none));
    }
    assert_eq!(hilla(&mut e).red, 0);
}

/// 다발은 순서표대로 손을 차례로 쓰고, 간격은 3.2초에 약 1.07초씩 늘어난다.
#[test]
fn volleys_follow_presets() {
    let mut e = quiet();
    let cfg = e.config().clone();
    let GimmickDef::VerusHilla(d) = &cfg.boss.gimmick else {
        unreachable!()
    };
    let t = &d.threads;
    let mut seen = std::collections::BTreeSet::new();
    for _ in 0..200 {
        hilla(&mut e).threads = Default::default();
        hilla(&mut e).volley_left = 1;
        wait(&mut e, 1);
        let s = hilla(&mut e);
        let gap = s.volley_left - t.volley_cooldown;
        assert_eq!(gap % t.volley_roll, 0);
        let got: Vec<(u32, f32)> = s
            .threads
            .iter()
            .flatten()
            .map(|h| (h.delay, h.x_bottom))
            .collect();
        let n = t.volleys.iter().position(|v| {
            let want: Vec<(u32, f32)> = v
                .iter()
                .enumerate()
                .flat_map(|(i, &[h, c])| {
                    let delay = t.telegraph + i as u32 * t.hand_gap;
                    t.configs[c].iter().map(move |o| (delay, t.hands[h] + o[1]))
                })
                .collect();
            want == got
        });
        seen.insert(n.expect("순서표에 없는 다발"));
    }
    assert_eq!(seen.len(), t.volleys.len());
}

/// 무작위 다발은 손마다 한 번씩, 정해진 모양이나 그 좌우를 뒤집은 모양을 내린다.
#[test]
fn random_volleys_mix_order_shape_and_side() {
    let base = quiet().config().clone();
    let env = EnvDef {
        random_threads: 1.0,
        ..base.env.clone()
    };
    let mut e = SimEnv::new(std::sync::Arc::new(Config { env, ..base }), 1);
    let cfg = e.config().clone();
    let GimmickDef::VerusHilla(d) = &cfg.boss.gimmick else {
        unreachable!()
    };
    let t = &d.threads;
    let (mut orders, mut shapes) = (
        std::collections::BTreeSet::new(),
        std::collections::BTreeSet::new(),
    );
    for _ in 0..200 {
        hilla(&mut e).threads = Default::default();
        hilla(&mut e).volley_left = 1;
        e.world.player.hp = 1.0;
        wait(&mut e, 1);
        let mut order = vec![];
        for n in 0..t.hands.len() as u32 {
            let got: Vec<f32> = hilla(&mut e)
                .threads
                .iter()
                .flatten()
                .filter(|h| h.delay == t.telegraph + n * t.hand_gap)
                .map(|h| h.x_bottom)
                .collect();
            let found = t.hands.iter().enumerate().find_map(|(h, x)| {
                t.configs.iter().enumerate().find_map(|(c, set)| {
                    [1.0, -1.0].into_iter().find_map(|side| {
                        let want: Vec<f32> = set.iter().map(|o| x + side * o[1]).collect();
                        (want == got).then_some((h, c, side > 0.0))
                    })
                })
            });
            let (h, c, side) = found.expect("정해지지 않은 모양");
            order.push(h);
            shapes.insert((c, side));
        }
        let mut hands = order.clone();
        hands.sort_unstable();
        assert_eq!(hands, (0..t.hands.len()).collect::<Vec<_>>());
        orders.insert(order);
    }
    assert!(orders.len() > t.volleys.len() * 5);
    assert_eq!(shapes.len(), t.configs.len() * 2);
}

/// 실에 맞아 해골이 모두 빨간색이 되면 낫 베기를 기다리지 않고 바로 패배한다.
#[test]
fn all_red_skulls_is_instant_defeat() {
    let mut e = quiet();
    let s = hilla(&mut e);
    (s.green, s.red) = (2, 3);
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    assert_eq!(e.outcome, Outcome::Running, "초록이 남아 있으면 계속한다");
    hilla(&mut e).thread_immunity = 0;
    drop_thread(&mut e, 0);
    wait(&mut e, 1);
    assert_eq!(e.outcome, Outcome::DecaOut);
}

fn stunned_by(e: &mut SimEnv, seal: bool) -> u32 {
    let cfg = e.config().clone();
    e.world.hit_player(
        &cfg,
        &world::Hit {
            damage: 0.1,
            vx: 0.0,
            vy: 0.0,
            stun: 100,
            seal,
        },
    );
    e.world.player.stun
}

/// 속박은 의지로 풀 수 있지만 실은 풀 수 없다.
#[test]
fn will_cleanses_binds_but_not_threads() {
    for (seal, after) in [(false, 0), (true, 99)] {
        let mut e = quiet();
        assert_eq!(stunned_by(&mut e, seal), 100);
        cast(&mut e, "will_of_erda");
        assert_eq!(e.world.player.stun, after);
    }
}

#[test]
fn body_of_steel_blocks_stun_but_not_damage() {
    let mut e = quiet();
    cast(&mut e, "body_of_steel");
    wait(&mut e, 40);
    assert_eq!(stunned_by(&mut e, false), 0);
    assert!(e.world.player.hp < 1.0);
    assert_eq!(stunned_by(&mut e, true), 100, "실은 막지 못한다");
}

/// 노빌리티는 받은 피해의 일부를 보호막으로 돌려준다.
#[test]
fn nobility_builds_a_shield_from_damage() {
    let mut e = quiet();
    cast(&mut e, "nobility");
    wait(&mut e, 30);
    stunned_by(&mut e, false);
    assert!((e.world.player.hp - 0.9).abs() < 1e-6);
    assert!((e.world.player.shield - 0.024).abs() < 1e-6);
    stunned_by(&mut e, false);
    assert!((e.world.player.hp - 0.824).abs() < 1e-6);
    wait(&mut e, 1200);
    assert_eq!(e.world.player.shield, 0.0);
}

#[test]
fn minions_attack_only_in_range() {
    let mut e = with_minion("summon_echo");
    let start = |e: &SimEnv| e.world.minions.iter().flatten().next().unwrap().actor;
    let mut attacked = false;
    for _ in 0..1200 {
        let before = start(&e);
        wait(&mut e, 1);
        let now = start(&e);
        if before.phase == BossPhase::Idle && now.phase == BossPhase::Telegraph {
            attacked = true;
            assert!((now.x - e.world.player.x).abs() <= 141.0);
        }
    }
    assert!(attacked, "걸어와서 공격해야 한다");
}

/// 소환수의 공격에는 굳지 않고 하던 공격도 끊기지 않는다. 스우의 슈퍼 넉백만 밀어낸다.
#[test]
fn minion_attacks_do_not_stagger() {
    for id in ["summon_echo", "summon_lotus", "summon_damien"] {
        let mut e = with_minion(id);
        let (mut hits, mut pushed) = (0, 0);
        for _ in 0..3000 {
            e.world.player.hp = 1.0;
            e.world.player.hurt_iframe = 0;
            e.world.player.y = 0.0;
            e.world.player.grounded = true;
            // 쓰러진 몸에 닿는 피해와 섞이지 않게 쓰러지지 않도록 한다
            if let Some(m) = &mut e.world.minions[0] {
                m.hp = 1e9;
            }
            let Some(m) = e.world.minions.iter().flatten().next() else {
                break;
            };
            e.world.player.x = m.actor.x + 30.0 * m.actor.facing;
            press(&mut e, ActionId::MainAttack);
            hits += (e.world.player.hp < 1.0) as u32;
            assert_eq!(e.world.player.stun, 0, "{id}");
            assert!(e.world.player.act.is_some(), "{id}");
            if !e.world.player.grounded {
                pushed += 1;
                assert!(e.world.player.vx.abs() > 900.0, "{id}");
            }
        }
        assert!(hits >= 3, "{id}: {hits}");
        assert_eq!(pushed > 0, id == "summon_lotus", "{id}: {pushed}");
    }
}

/// 학습용으로 독 안개와 쓰러진 잔영만 더 아프게 할 수 있다. 다른 피해는 그대로다.
#[test]
fn chip_damage_can_be_raised() {
    let base = Config::default_adele_hilla();
    let with = |mist, downed| {
        let env = EnvDef {
            mist_damage: mist,
            downed_damage: downed,
            ..EnvDef::default()
        };
        Config::new(base.class.clone(), base.boss.clone(), env)
    };
    let hard = with(Some(0.3), Some(0.4)).unwrap();
    assert_eq!(hard.boss.mist.as_ref().unwrap().damage_per_second, 0.3);
    for (now, old) in hard.boss.minions.iter().zip(&base.boss.minions) {
        let falls = old.downed_touch_damage > 0.0;
        let want = if falls { 0.4 } else { 0.0 };
        assert_eq!(now.downed_touch_damage, want, "{}", old.id);
        let damage = |m: &MinionDef| m.patterns.iter().map(|p| p.damage).collect::<Vec<_>>();
        assert_eq!(damage(now), damage(old));
    }
    assert_eq!(with(None, None).unwrap().boss, base.boss);
    for bad in [-0.1, 1.5, f32::NAN] {
        assert!(with(Some(bad), None).is_err() && with(None, Some(bad)).is_err());
    }
}
