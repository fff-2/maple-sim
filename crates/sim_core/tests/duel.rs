use sim_core::duel::{button::*, Duel, DuelConfig, DuelEvent, DuelState, Phase};
use sim_core::duel_net::{Advance, Session, CHECK_EVERY, INPUT_DELAY, MAX_AHEAD, MAX_PACKET};
use sim_core::duel_win::{DuelWin, WinMeter};
use sim_core::world::SimRng;
use sim_core::{PlayerState, SkillPhase};
use std::sync::Arc;

fn cfg() -> Arc<DuelConfig> {
    Arc::new(DuelConfig::builtin())
}

/// 준비 시간이 끝난 직후. 두 사람의 거리를 정한다.
fn fight(gap: f32) -> Duel {
    let mut d = Duel::new(cfg());
    while d.s.phase == Phase::Ready {
        d.tick([0, 0]);
    }
    let mid = d.cfg.def.arena_width * 0.5;
    d.s.bodies[0].player.x = mid - gap * 0.5;
    d.s.bodies[1].player.x = mid + gap * 0.5;
    d
}

fn player(d: &Duel, i: usize) -> &PlayerState {
    &d.s.bodies[i].player
}

/// `n`틱 동안 일어난 일
fn run(d: &mut Duel, n: u32, b: [u16; 2]) -> Vec<DuelEvent> {
    let mut all = Vec::new();
    for _ in 0..n {
        d.tick(b);
        all.extend(d.s.events().copied());
    }
    all
}

fn hits(events: &[DuelEvent], victim: u8) -> usize {
    let hit = |e: &&DuelEvent| matches!(e, DuelEvent::Hit { who, .. } if *who == victim);
    events.iter().filter(hit).count()
}

/// 사람이 누르는 것처럼 몇 틱씩 이어지는 무작위 버튼
struct Masher(SimRng, u16, u32);

impl Masher {
    fn new(seed: u64) -> Self {
        Self(SimRng::new(seed), 0, 0)
    }
    fn next(&mut self) -> u16 {
        if self.2 == 0 {
            self.2 = self.0.int(1, 14);
            self.1 = self.0.int(0, ALL as u32) as u16 & self.0.int(0, ALL as u32) as u16;
        }
        self.2 -= 1;
        self.1
    }
}

#[test]
fn nobody_moves_before_the_round_starts() {
    let mut d = Duel::new(cfg());
    let ready = d.cfg.def.ready_frames;
    run(&mut d, ready - 1, [RIGHT | ATTACK, LEFT | DASH]);
    assert_eq!(d.s.phase, Phase::Ready);
    assert_eq!([0, 1].map(|i| player(&d, i).x), d.cfg.def.spawns);
    assert_eq!([0, 1].map(|i| player(&d, i).facing), [1.0, -1.0]);
}

#[test]
fn simultaneous_attacks_hit_both() {
    let mut d = fight(150.0);
    let e = run(&mut d, 12, [ATTACK, ATTACK]);
    assert_eq!((hits(&e, 0), hits(&e, 1)), (1, 1));
    assert_eq!(player(&d, 0).hp, 95.0);
    assert_eq!(player(&d, 1).hp, 95.0);
    assert_eq!(d.s.chain, [0, 0], "서로 맞히면 2타가 없다");
}

#[test]
fn double_ko_counts_for_both() {
    let mut d = fight(150.0);
    for w in &mut d.s.bodies {
        w.player.hp = 5.0;
    }
    let e = run(&mut d, 12, [ATTACK, ATTACK]);
    assert!(e.contains(&DuelEvent::Round { winner: 2 }));
    assert_eq!(d.s.wins, [1, 1]);
}

/// 멈춤을 빼고 `n`틱을 진행한다
fn live(d: &mut Duel, n: u32, b: [u16; 2]) -> Vec<DuelEvent> {
    let mut all = Vec::new();
    for _ in 0..n {
        while d.s.stop > 0 {
            d.tick(b);
        }
        d.tick(b);
        all.extend(d.s.events().copied());
    }
    all
}

fn blocks(events: &[DuelEvent]) -> usize {
    let block = |e: &&DuelEvent| matches!(e, DuelEvent::Block { .. });
    events.iter().filter(block).count()
}

/// 0번의 1타가 닿은 바로 그 틱까지
fn jab(d: &mut Duel, defend: u16) -> Vec<DuelEvent> {
    d.tick([ATTACK, defend]);
    let mut e = vec![];
    while e.is_empty() {
        d.tick([0, defend]);
        e.extend(d.s.events().copied());
        assert!(d.s.bodies[0].player.act.is_some(), "1타가 닿지 않았다");
    }
    e
}

#[test]
fn holding_attack_swings_once() {
    let mut d = fight(600.0);
    let e = run(&mut d, 200, [ATTACK, 0]);
    assert_eq!(e.len(), 1, "{e:?}");
}

#[test]
fn a_press_during_recovery_is_remembered_briefly() {
    for (early, casts) in [(7, 1), (8, 0)] {
        let mut d = fight(600.0);
        run(&mut d, 1, [ATTACK, 0]);
        run(&mut d, 53 - early, [0, 0]);
        let mut e = run(&mut d, 1, [ATTACK, 0]);
        e.extend(run(&mut d, 20, [0, 0]));
        assert_eq!(e.len(), casts, "{early}틱 일찍");
    }
}

/// 가장 먼 거리에서 가장 늦게 눌러도 2타가 이어지고, 벽 앞에서도 같다
#[test]
fn the_second_hit_connects_when_the_first_did() {
    for (gap, at, wait) in [(239.0, 0.0, 15), (60.0, 0.0, 0), (239.0, 370.0, 15)] {
        let mut d = fight(gap);
        for w in &mut d.s.bodies {
            w.player.x += at;
        }
        assert_eq!(hits(&jab(&mut d, 0), 1), 1);
        live(&mut d, wait, [0, 0]);
        let mut e = live(&mut d, 1, [ATTACK, 0]);
        // 막으려고 해도 경직이 먼저 끝나지 않는다
        e.extend(live(&mut d, 14, [0, GUARD]));
        assert_eq!(hits(&e, 1), 1, "{gap} {at} {wait}: {e:?}");
        assert_eq!(player(&d, 1).hp, 86.0);
    }
    let mut d = fight(150.0);
    jab(&mut d, 0);
    live(&mut d, 16, [0, 0]);
    assert!(live(&mut d, 1, [ATTACK, 0]).is_empty(), "늦으면 없다");
}

/// 연타해도 2타는 한 번만 나가고, 1타가 다시 이어지지 않는다
#[test]
fn mashing_gives_two_hits_and_no_more() {
    let mut d = fight(150.0);
    let mut e = vec![];
    for n in 0..90 {
        d.tick([if n % 2 == 0 { ATTACK } else { 0 }, 0]);
        e.extend(d.s.events().copied());
    }
    assert_eq!(hits(&e, 1), 2);
    assert_eq!(player(&d, 1).hp, 86.0);
}

#[test]
fn a_whiff_has_no_second_hit() {
    let mut d = fight(600.0);
    run(&mut d, 1, [ATTACK, 0]);
    run(&mut d, 12, [0, 0]);
    assert!(run(&mut d, 1, [ATTACK, 0]).is_empty());
}

#[test]
fn guard_has_three_uses_and_they_come_back() {
    let mut d = fight(150.0);
    for left in [2, 1, 0] {
        d.s.bodies[0].player.x = player(&d, 1).x - 150.0;
        assert_eq!(blocks(&jab(&mut d, GUARD)), 1);
        assert_eq!(d.s.pips[1], left);
        live(&mut d, 25, [0, if left > 0 { GUARD } else { 0 }]);
    }
    d.s.bodies[0].player.x = player(&d, 1).x - 150.0;
    d.s.regen[1] = 0;
    assert_eq!(hits(&jab(&mut d, GUARD), 1), 1, "남은 횟수가 없으면 맞는다");
    while player(&d, 1).stun > 0 {
        d.tick([0, 0]);
    }
    d.s.regen[1] = 0;
    let regen = d.cfg.def.guard_regen;
    live(&mut d, regen, [0, 0]);
    assert_eq!(d.s.pips[1], 1);
    live(&mut d, 300, [0, GUARD]);
    assert_eq!(d.s.pips[1], 1, "막고 있는 동안은 돌아오지 않는다");
}

/// 1타를 막으면 막은 쪽이 먼저 움직이고, 2타까지 막으면 반격이 확실히 맞는다
#[test]
fn a_blocked_second_hit_is_punished() {
    for gap in [60.0, 150.0, 239.0] {
        let mut d = fight(gap);
        jab(&mut d, GUARD);
        let mut e = live(&mut d, 12, [ATTACK, GUARD]);
        assert_eq!(blocks(&e), 1, "{e:?}");
        // 때린 쪽은 풀리자마자 막으려 한다. 멀면 대시로 다가가 때린다.
        let far = player(&d, 1).x - player(&d, 0).x > 235.0;
        let mut n = 0;
        while hits(&e, 0) == 0 && n < 60 {
            let b = match n {
                0..14 => 0,
                14 if far => LEFT | DASH,
                _ if n % 2 == 0 => ATTACK,
                _ => 0,
            };
            e.extend(live(&mut d, 1, [GUARD, b]));
            n += 1;
        }
        assert_eq!((hits(&e, 0), hits(&e, 1)), (1, 0), "{gap}: {e:?}");
    }
}

#[test]
fn a_blocker_moves_first() {
    let mut d = fight(150.0);
    jab(&mut d, GUARD);
    live(&mut d, 14, [0, 0]);
    let e = live(&mut d, 12, [ATTACK, ATTACK]);
    assert_eq!((hits(&e, 0), hits(&e, 1)), (1, 0));
}

#[test]
fn letting_go_of_an_unused_guard_takes_a_moment() {
    let mut d = fight(150.0);
    run(&mut d, 20, [0, GUARD]);
    assert!(d.s.guarding(&d.cfg, 1));
    d.tick([0, 0]);
    assert!(!d.s.guarding(&d.cfg, 1) && player(&d, 1).act.is_some());
    run(&mut d, 8, [0, 0]);
    assert!(player(&d, 1).act.is_none());
}

#[test]
fn both_bodies_and_the_clock_stop_on_a_hit() {
    let mut d = fight(150.0);
    jab(&mut d, 0);
    let (left, x, stun) = (d.s.left, player(&d, 1).x, player(&d, 1).stun);
    let stop = d.cfg.def.moves.attack.stop;
    run(&mut d, stop, [RIGHT, LEFT]);
    assert_eq!(
        (d.s.left, player(&d, 1).x, player(&d, 1).stun),
        (left, x, stun)
    );
    d.tick([0, 0]);
    assert!(d.s.left < left && player(&d, 1).x > x);
}

#[test]
fn heavy_breaks_guard() {
    let mut d = fight(150.0);
    d.tick([HEAVY, GUARD]);
    let e = run(&mut d, 32, [0, GUARD]);
    assert_eq!(hits(&e, 1), 1);
    assert_eq!(player(&d, 1).hp, 80.0);
    assert_eq!(d.s.pips[1], 3);
}

#[test]
fn five_heavies_knock_out() {
    let mut d = fight(150.0);
    let mut n = 0;
    while d.s.phase == Phase::Fight {
        let p = &mut d.s.bodies[1].player;
        if p.stun == 0 && p.hurt_iframe == 0 {
            (p.x, p.vx) = (560.0, 0.0);
            d.s.bodies[0].player.x = 450.0;
        }
        d.tick([if d.s.frame % 2 == 0 { HEAVY } else { 0 }, 0]);
        n +=
            d.s.events()
                .filter(|e| matches!(e, DuelEvent::Hit { .. }))
                .count();
    }
    assert_eq!(n, 5);
    assert_eq!(d.s.wins, [1, 0]);
}

#[test]
fn attacking_ends_the_grace_after_a_hit() {
    let mut d = fight(150.0);
    d.s.fell[1] = 60; // 막 일어났다
    run(&mut d, 33, [HEAVY, 0]);
    assert!(player(&d, 1).hurt_iframe > 0);
    while player(&d, 1).stun > 0 {
        d.tick([0, 0]);
    }
    assert!(player(&d, 1).hurt_iframe > 0);
    d.tick([0, ATTACK]);
    assert_eq!(player(&d, 1).hurt_iframe, 0);
}

#[test]
fn there_is_only_one_jump() {
    let peak = |again: u16| {
        let mut d = fight(600.0);
        run(&mut d, 10, [JUMP | RIGHT, 0]);
        d.tick([RIGHT, 0]);
        d.tick([again | RIGHT, 0]);
        let mut top = player(&d, 0).y;
        for _ in 0..25 {
            d.tick([RIGHT, 0]);
            top = top.max(player(&d, 0).y);
        }
        (top, player(&d, 0).x)
    };
    assert_eq!(peak(0), peak(JUMP));
    assert_eq!(peak(0), peak(JUMP | UP));
}

/// 0번이 뛰고 `press`틱째에 공격을 누른다. 1번은 `defend`를 누르고 있는다.
fn leap(press: u32, defend: u16) -> (Duel, Vec<DuelEvent>) {
    let mut d = fight(150.0);
    d.tick([JUMP, defend]);
    let mut e = run(&mut d, press - 2, [0, defend]);
    e.extend(run(&mut d, 1, [ATTACK, defend]));
    while player(&d, 0)
        .act
        .is_some_and(|a| a.phase != SkillPhase::Recovery)
    {
        d.tick([0, defend]);
        e.extend(d.s.events().copied());
    }
    (d, e)
}

#[test]
fn a_falling_attack_hits_once_and_misses_a_crouching_foe() {
    for (press, standing, crouching) in [(5, 0, 0), (20, 0, 0), (28, 1, 0), (30, 1, 0)] {
        let (d, e) = leap(press, 0);
        assert_eq!(hits(&e, 1), standing, "{press} 선 상대");
        assert_eq!(d.s.chain[0], 0, "2타가 없다");
        assert_eq!(
            hits(&leap(press, DOWN).1, 1),
            crouching,
            "{press} 엎드린 상대"
        );
    }
}

#[test]
fn a_crouching_foe_is_hit_from_the_ground() {
    for button in [ATTACK, HEAVY] {
        let mut d = fight(150.0);
        d.tick([button, DOWN]);
        assert_eq!(hits(&run(&mut d, 30, [0, DOWN]), 1), 1);
    }
}

#[test]
fn a_blocked_leap_is_punished() {
    let (mut d, e) = leap(28, GUARD);
    assert_eq!(blocks(&e), 1);
    live(&mut d, 14, [GUARD, 0]);
    let e = live(&mut d, 12, [GUARD, ATTACK]);
    assert_eq!(hits(&e, 0), 1, "{e:?}");
}

/// 막은 뒤 오래 누르고 있으면 뗄 때의 빈틈이 돌아온다
#[test]
fn letting_go_is_free_only_right_after_a_block() {
    for (held, free) in [(0, true), (20, true), (30, false)] {
        let mut d = fight(150.0);
        jab(&mut d, GUARD);
        live(&mut d, held, [0, GUARD]);
        live(&mut d, 16u32.saturating_sub(held).max(1), [0, 0]);
        assert_eq!(player(&d, 1).act.is_none(), free, "{held}");
    }
}

#[test]
fn no_attack_during_a_dash() {
    let mut d = fight(900.0);
    d.tick([DASH | RIGHT, 0]);
    let from = player(&d, 0).x;
    let e = run(&mut d, 6, [0, 0]);
    assert!(e.is_empty());
    let e = run(&mut d, 4, [0, 0]);
    assert!(e.is_empty());
    let e = run(&mut d, 7, [ATTACK, 0]);
    assert!(e.is_empty(), "{e:?}");
    let went = player(&d, 0).x - from;
    assert!((150.0..180.0).contains(&went), "{went}");
    assert_eq!(run(&mut d, 1, [ATTACK, 0]).len(), 1, "기억한 공격이 나간다");
}

/// 벽에 몰려도 두 번째로 쓰러지면 거리가 벌어진다
#[test]
fn a_cornered_player_gets_room() {
    for (victim_x, attacker_x) in [(980.0, 880.0), (20.0, 120.0)] {
        let mut d = fight(100.0);
        d.s.bodies[0].player.x = attacker_x;
        d.s.bodies[1].player.x = victim_x;
        d.s.bodies[0].player.facing = (victim_x - attacker_x).signum();
        d.s.bodies[1].player.facing = (attacker_x - victim_x).signum();
        d.s.fell[1] = 70;
        let mut e = jab(&mut d, 0);
        e.extend(live(&mut d, 41, [ATTACK, 0]));
        assert_eq!(hits(&e, 1), 2);
        let gap = (player(&d, 0).x - player(&d, 1).x).abs();
        assert!(gap > 300.0, "{gap}");
    }
}

/// 강공격으로 1번을 쓰러뜨리고, 1번이 움직일 수 있기 `early`틱 전까지 진행한다
fn knocked(gap: f32, early: u32) -> Duel {
    let mut d = fight(gap);
    d.tick([HEAVY, 0]);
    while d.s.down(&d.cfg, 1) == 0 {
        d.tick([0, 0]);
    }
    while player(&d, 1).stun > early {
        d.tick([0, 0]);
    }
    d
}

/// 어디서 쓰러뜨려도 같은 거리에서 일어나고, 때린 쪽이 8틱 먼저 움직인다
#[test]
fn a_fall_ends_at_the_same_distance() {
    for (gap, at) in [(60.0, 0.0), (190.0, 0.0), (150.0, 420.0)] {
        let mut d = fight(gap);
        for w in &mut d.s.bodies {
            w.player.x += at;
        }
        d.tick([HEAVY, 0]);
        while d.s.down(&d.cfg, 1) == 0 {
            d.tick([0, 0]);
        }
        let mut first = None;
        while player(&d, 1).stun > 0 {
            d.tick([0, 0]);
            if first.is_none() && player(&d, 0).act.is_none() {
                first = Some(player(&d, 1).stun);
            }
        }
        let now = player(&d, 1).x - player(&d, 0).x;
        assert!((now - 180.0).abs() < 8.0, "{gap} {at}: {now}");
        assert!(matches!(first, Some(7..=9)), "{first:?}");
    }
}

/// 누워 있는 동안은 맞지 않고, 바로 친 1타는 일어나며 친 1타를 이긴다. 막으면 막힌다.
#[test]
fn pressing_beats_a_wake_up_attack_but_not_a_block() {
    for (wake, hurt, blocked) in [(ATTACK, 1, 0), (0, 1, 0), (GUARD, 0, 1)] {
        let mut d = knocked(150.0, 8);
        let held = if wake == GUARD { GUARD } else { 0 };
        let mut e = run(&mut d, 1, [ATTACK, held]);
        e.extend(run(&mut d, 2, [0, held]));
        e.extend(run(&mut d, 1, [0, wake]));
        e.extend(run(&mut d, 20, [0, held]));
        assert_eq!((hits(&e, 1), blocks(&e)), (hurt, blocked), "{wake}: {e:?}");
        assert_eq!(hits(&e, 0), 0, "{wake}: {e:?}");
    }
}

/// 일어나며 친 1타는 강공격을 끊는다
#[test]
fn a_wake_up_attack_beats_a_heavy() {
    let mut d = knocked(150.0, 8);
    let mut e = run(&mut d, 5, [HEAVY, 0]);
    e.extend(run(&mut d, 1, [0, ATTACK]));
    e.extend(run(&mut d, 30, [0, 0]));
    assert_eq!((hits(&e, 0), hits(&e, 1)), (1, 0), "{e:?}");
}

/// 일어나기 직전에 누른 대시도, 늦지 않게 누른 대시도 구르기가 된다. 어느 쪽을 눌러도 뒤로 간다.
#[test]
fn a_roll_goes_away_from_the_attacker_and_dodges() {
    let roll = cfg().def.class.skills.iter().position(|k| k.id == "roll");
    for (early, way) in [(5, 0), (0, 0), (0, LEFT), (0, RIGHT), (3, LEFT)] {
        let mut d = knocked(150.0, 8);
        let mut e = run(&mut d, 1, [ATTACK, 0]);
        let from = player(&d, 1).x;
        while player(&d, 1).stun > early {
            e.extend(run(&mut d, 1, [0, 0]));
        }
        e.extend(run(&mut d, 1, [0, DASH | way]));
        e.extend(run(&mut d, 30, [0, way]));
        let p = player(&d, 1);
        assert_eq!(p.act.map(|a| a.skill as usize), roll, "{early} {way}");
        assert!(p.x > from + 200.0, "{early} {way}: {}", p.x - from);
        assert_eq!(hits(&e, 1), 0, "{early} {way}: {e:?}");
    }
    // 서 있을 때의 대시는 그대로다
    let mut d = fight(600.0);
    d.tick([0, DASH]);
    assert_ne!(player(&d, 1).act.map(|a| a.skill as usize), roll);
}

/// 일어나자마자 다시 쓰러지면 멀리 날아가고, 그다음에는 처음부터 센다
#[test]
fn a_second_fall_throws_far() {
    let mut d = knocked(150.0, 8);
    let e = run(&mut d, 60, [HEAVY, 0]);
    assert_eq!(hits(&e, 1), 1);
    assert_eq!(d.s.fell[1], 0);
    let gap = player(&d, 1).x - player(&d, 0).x;
    assert!(gap > 300.0, "{gap}");
}

/// 서로 동시에 쓰러뜨리면 아무도 따라붙지 않고 함께 일어난다
#[test]
fn falling_together_is_even() {
    let mut d = fight(150.0);
    let e = run(&mut d, 45, [HEAVY, HEAVY]);
    assert_eq!((hits(&e, 0), hits(&e, 1)), (1, 1));
    assert_eq!(player(&d, 0).stun, player(&d, 1).stun);
    let mid = d.cfg.def.arena_width;
    assert!((player(&d, 0).x + player(&d, 1).x - mid).abs() < 0.1);
}

/// 공중에서 맞으면 1타에도 쓰러진다
#[test]
fn an_airborne_foe_falls_to_a_jab() {
    let mut d = fight(150.0);
    d.s.bodies[1].player.y = 30.0;
    d.s.bodies[1].player.grounded = false;
    d.s.bodies[1].player.vy = 200.0;
    let e = jab(&mut d, 0);
    assert_eq!(hits(&e, 1), 1);
    assert!(d.s.down(&d.cfg, 1) > 0 && d.s.chain[0] == 0);
}

#[test]
fn the_match_ends_and_starts_again_when_both_ask() {
    let mut d = fight(150.0);
    for _ in 0..2 {
        while d.s.phase != Phase::Fight {
            d.tick([0, 0]);
        }
        d.s.bodies[1].player.hp = 0.0;
        d.tick([0, 0]);
    }
    while d.s.phase == Phase::Rest {
        d.tick([AGAIN, AGAIN]);
    }
    assert_eq!((d.s.phase, d.s.winner()), (Phase::Done, Some(0)));
    run(&mut d, 5, [AGAIN, 0]);
    assert_eq!(d.s.phase, Phase::Done);
    d.tick([0, AGAIN]);
    assert_eq!((d.s.phase, d.s.wins), (Phase::Ready, [0, 0]));
}

/// 자리를 바꿔도 결과가 똑같이 뒤바뀐다
#[test]
fn player_numbers_do_not_matter() {
    for seed in 0..60 {
        let (mut a, mut b) = (fight(560.0), fight(560.0));
        b.s.bodies.swap(0, 1);
        let mut m = [Masher::new(seed), Masher::new(seed + 1000)];
        for f in 0..3000 {
            let [x, y] = [m[0].next(), m[1].next()];
            a.tick([x, y]);
            b.tick([y, x]);
            if a.s.phase != Phase::Fight {
                break;
            }
            for i in [0, 1] {
                assert_eq!(player(&a, i), player(&b, 1 - i), "시드 {seed}, 프레임 {f}");
                let p = player(&a, i);
                assert!(p.x.is_finite() && p.y.is_finite() && p.hp.is_finite());
            }
        }
    }
}

/// 가짜 네트워크: 지연, 흔들림, 유실, 중복, 순서 바뀜
struct Net {
    rng: SimRng,
    queue: Vec<(u32, usize, Vec<u8>)>,
    delay: [u32; 2],
    loss: f32,
}

impl Net {
    fn send(&mut self, now: u32, to: usize, data: &[u8]) {
        for _ in 0..if self.rng.unit() < 0.05 { 2 } else { 1 } {
            if self.rng.unit() >= self.loss {
                let at = now + self.rng.int(self.delay[0], self.delay[1]);
                self.queue.push((at, to, data.to_vec()));
            }
        }
    }
    fn deliver(&mut self, now: u32, peers: &mut [Session; 2]) {
        self.queue.retain(|(at, to, data)| {
            if *at <= now {
                assert!(peers[*to].receive(data));
            }
            *at > now
        });
    }
}

fn send(net: &mut Net, now: u32, peers: &[Session; 2], from: usize) {
    let mut buf = [0; MAX_PACKET];
    let n = peers[from].write_packet(&mut buf);
    net.send(now, 1 - from, &buf[..n]);
}

/// 네트워크가 나빠도 두 쪽의 확정된 상태는, 입력을 모두 알고 한 번에 계산한 것과 같다
#[test]
fn rollback_matches_a_straight_run() {
    let cases = [
        ([0, 0], 0.0, 0),
        ([2, 4], 0.02, 0),
        ([3, 9], 0.1, 5),
        ([6, 7], 0.3, 40),
        ([10, 16], 0.05, 20),
    ];
    for (case, (delay, loss, late_start)) in cases.into_iter().enumerate() {
        let seed = case as u64;
        let mut peers = [0, 1].map(|i| Session::new(cfg(), i));
        let mut net = Net {
            rng: SimRng::new(seed),
            queue: vec![],
            delay,
            loss,
        };
        let mut mash = [Masher::new(seed + 50), Masher::new(seed + 90)];
        let mut sent: [Vec<u16>; 2] = [0, 1].map(|_| vec![0; INPUT_DELAY as usize]);
        let model = DuelWin::from_bytes(include_bytes!("../../../web/ai/duel_win.bin")).unwrap();
        let mut meters = [0, 1].map(|_| WinMeter::new(model.clone()));
        // 승률이 바뀐 차례
        let mut shown: [Vec<f32>; 2] = Default::default();
        for now in 0..9000 {
            net.deliver(now, &mut peers);
            for i in [0, 1] {
                // 한쪽은 늦게 시작하고, 시계도 조금 느리다
                if i == 1 && (now < late_start || now % 97 == 0) {
                    continue;
                }
                let b = mash[i].next();
                match peers[i].advance(b) {
                    Advance::Moved => sent[i].push(b),
                    Advance::Desync => panic!("{case}: 어긋남"),
                    _ => {}
                }
                meters[i].update(&peers[i]);
                let v = meters[i].shown();
                if shown[i].last() != Some(&v) {
                    shown[i].push(v);
                }
                send(&mut net, now, &peers, i);
            }
        }
        let both = shown[0].len().min(shown[1].len());
        assert!(
            both > 100 && shown[0][..both] == shown[1][..both],
            "{case}: 승률이 다르다"
        );
        let settled = peers[0].settled().min(peers[1].settled());
        assert!(settled > 4000, "{case}: {settled}");
        // 마지막으로 서로의 입력을 모두 받으면 같은 상태가 된다
        let mut d = Duel::new(cfg());
        let mut checks = 0;
        for f in 0..settled {
            for p in &peers {
                if let Some(s) = p.state_at(f).filter(|_| f < p.settled()) {
                    assert_eq!(s.checksum(), d.s.checksum(), "{case}: 프레임 {f}");
                    assert!(*s == d.s);
                    checks += 1;
                }
            }
            d.tick([sent[0][f as usize], sent[1][f as usize]]);
        }
        assert!(checks >= 2, "{case}");
        let gap = peers[0].frame().abs_diff(peers[1].frame());
        assert!(gap <= MAX_AHEAD + INPUT_DELAY, "{case}: {gap}");
        assert!(peers[0].deepest <= MAX_AHEAD && peers[1].deepest <= MAX_AHEAD);
        if delay[1] > INPUT_DELAY {
            assert!(peers[0].redone > 0);
        }
    }
}

#[test]
fn a_different_result_is_noticed() {
    let mut peers = [0, 1].map(|i| Session::new(cfg(), i));
    let mut net = Net {
        rng: SimRng::new(1),
        queue: vec![],
        delay: [1, 2],
        loss: 0.0,
    };
    peers[1].state.pips[0] = 2;
    for now in 0..CHECK_EVERY * 2 {
        net.deliver(now, &mut peers);
        for i in [0, 1] {
            let r = peers[i].advance(0);
            send(&mut net, now, &peers, i);
            if r == Advance::Desync {
                return;
            }
        }
    }
    panic!("어긋난 것을 알아채지 못함");
}

#[test]
fn it_waits_when_nothing_arrives_and_ignores_broken_packets() {
    let mut s = Session::new(cfg(), 0);
    let moved = (0..100)
        .filter(|_| s.advance(RIGHT) == Advance::Moved)
        .count();
    assert_eq!(moved as u32, INPUT_DELAY + MAX_AHEAD);
    let mut rng = SimRng::new(3);
    let before = s.state.clone();
    for _ in 0..20_000 {
        let n = rng.int(0, MAX_PACKET as u32 + 4) as usize;
        let junk: Vec<u8> = (0..n).map(|_| rng.int(0, 255) as u8).collect();
        s.receive(&junk);
    }
    assert!(s.state == before);
}

/// 자리를 바꾸면 승률도 뒤집히고, 체력이 많을수록 높다. 이긴 라운드는 상관없다
#[test]
fn win_chance_is_fair_and_sensible() {
    let cfg = cfg();
    let bytes = include_bytes!("../../../web/ai/duel_win.bin");
    let mut win = DuelWin::from_bytes(bytes).unwrap();
    assert!(DuelWin::from_bytes(&bytes[..bytes.len() - 2]).is_err());
    let mut s = DuelState::new(&cfg);
    assert_eq!(win.chance(&cfg, &s), 0.5);
    (s.phase, s.left) = (Phase::Fight, cfg.def.round_frames / 3);
    let mut at = |wins: [u8; 2], hp: [f32; 2]| {
        s.wins = wins;
        for i in [0, 1] {
            s.bodies[i].player.hp = hp[i];
        }
        win.chance(&cfg, &s)
    };
    // 둘은 마주 선 거울이라 체력만 바꾸면 자리를 바꾼 것과 같다
    for [a, b] in [[80.0, 30.0], [20.0, 90.0], [5.0, 60.0]] {
        assert!((at([0, 0], [a, b]) + at([0, 0], [b, a]) - 1.0).abs() < 1e-5);
    }
    assert!(at([0, 0], [90.0, 30.0]) > at([0, 0], [60.0, 60.0]));
    assert_eq!(at([1, 0], [60.0, 60.0]), at([0, 0], [60.0, 60.0]));
    (s.phase, s.bodies[1].player.hp) = (Phase::Rest, 0.0);
    assert_eq!(win.chance(&cfg, &s), 1.0);
}
