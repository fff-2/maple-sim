//! 대전을 배우는 환경의 시험. 여기가 틀리면 학습이 통째로 헛일이 된다.
use sim_core::duel::{button::*, Duel, DuelConfig, DuelEvent, Phase, BOTH};
use sim_core::duel_ai::{play_round, sample, Agent, DuelInfo, DuelPolicy, Pilot, OBS_VERSION};
use sim_core::duel_bot::{Bot, Style, Wake};
use sim_core::duel_env::*;
use sim_core::world::SimRng;
use sim_core::SkillPhase;
use std::sync::Arc;

const LATES: [u32; 5] = [0, 12, 16, 20, 24];
const FORMAL: EnvOpts = EnvOpts {
    gamma: 0.995,
    late: [16, 16],
    varied: 0.0,
};

fn cfg() -> Arc<DuelConfig> {
    Arc::new(DuelConfig::builtin())
}

/// 거리가 `gap`인 채로 싸움을 시작한 직후
fn fight_at(gap: f32) -> Duel {
    let mut d = Duel::new(cfg());
    d.s.left = 1;
    d.tick([0; 2]);
    assert_eq!(d.s.phase, Phase::Fight);
    d.s.bodies[0].player.x = 500.0 - gap * 0.5;
    d.s.bodies[1].player.x = 500.0 + gap * 0.5;
    d
}

fn seat(d: &Duel, me: usize, late: u32) -> Seat {
    let mut seat = Seat::new(me, late);
    seat.begin_round(&d.cfg, &d.s);
    seat
}

fn obs(seat: &Seat) -> [f32; DUEL_OBS] {
    let mut out = [0.0; DUEL_OBS];
    seat.obs(&mut out);
    out
}

fn now(seat: &Seat) -> Vec<f32> {
    let mut out = [0.0; DUEL_FULL];
    seat.full(&mut out);
    out[DUEL_OBS..].to_vec()
}

/// 이름표로 찾은 칸
fn field(name: &str) -> std::ops::Range<usize> {
    let all = duel_obs_layout();
    let f = all.iter().find(|f| f.name == name).expect("없는 이름");
    f.start..f.start + f.len
}

fn skill(d: &Duel, id: &str) -> u8 {
    let skills = &d.cfg.def.class.skills;
    skills.iter().position(|s| s.id == id).unwrap() as u8
}

fn casts(events: &[DuelEvent], by: u8, skill: u8) -> usize {
    let same = |e: &&DuelEvent| **e == DuelEvent::Cast { who: by, skill };
    events.iter().filter(same).count()
}

fn is_hit(e: &DuelEvent, victim: u8) -> bool {
    matches!(e, DuelEvent::Hit { who, .. } if *who == victim)
}

fn is_block(e: &DuelEvent) -> bool {
    matches!(e, DuelEvent::Block { .. })
}

/// 0번이 `plan`대로 판단하고 1번은 `foe`를 누른다. `plan`이 끝날 때까지의 사건
fn drive(d: &mut Duel, seat: &mut Seat, plan: &[u8], foe: u16) -> Vec<DuelEvent> {
    let mut all = Vec::new();
    for a in plan {
        seat.choose(*a);
        for _ in 0..SKIP {
            d.tick([seat.buttons(), foe]);
            seat.see(&d.cfg, &d.s);
            all.extend(d.s.events().copied());
        }
    }
    all
}

// ---- 1. 새지 않음 ----

/// 0번은 같은 행동을 하고 1번의 버튼만 `split`틱부터 다르다.
/// 처음 달라진 모습이 `late`틱 지나기 전에는 0번이 보는 것이 비트까지 같아야 한다. 두 경기의 사건을 돌려준다.
fn leak_free(
    start: &Duel,
    late: u32,
    acts: &dyn Fn(u32) -> u8,
    foes: [&dyn Fn(u32) -> u16; 2],
    split: u32,
    ticks: u32,
) -> [Vec<DuelEvent>; 2] {
    let mut games = [start.clone(), start.clone()];
    let mut seats = BOTH.map(|k| seat(&games[k], 0, late));
    let mut events = [Vec::new(), Vec::new()];
    let mut apart: Option<u32> = None;
    let mut told = false;
    for t in 0..ticks {
        for k in BOTH {
            if t % SKIP == 0 {
                seats[k].choose(acts(t / SKIP));
            }
            let foe = foes[if t < split { 0 } else { k }](t);
            let mine = seats[k].buttons();
            games[k].tick([mine, foe]);
            seats[k].see(&start.cfg, &games[k].s);
            events[k].extend(games[k].s.events().copied());
        }
        if games[0].s.phase != Phase::Fight || games[1].s.phase != Phase::Fight {
            break;
        }
        let differs = now(&seats[0]) != now(&seats[1]);
        if differs && apart.is_none() {
            apart = Some(t);
        }
        let [a, b] = BOTH.map(|k| obs(&seats[k]).map(f32::to_bits));
        if apart.is_none_or(|f| t < f + late) {
            assert_eq!(a, b, "늦음 {late}: {t}틱, 갈라진 때 {apart:?}");
        } else {
            told |= a != b;
        }
    }
    let apart = apart.expect("두 경기가 갈라지지 않았다");
    assert!(told || apart + late >= ticks, "나중에는 보여야 한다");
    events
}

/// 내 1타가 닿는 바로 그 틱에 상대가 막기를 누른 경우와 누르지 않은 경우
#[test]
fn a_hit_and_a_block_look_the_same_until_seen() {
    for gap in [60.0, 150.0, 230.0] {
        let d = fight_at(gap);
        let strike = (0..40)
            .scan((d.clone(), seat(&d, 0, 0)), |(d, s), t| {
                if t == 0 {
                    s.choose(10);
                }
                d.tick([s.buttons(), 0]);
                let hit = d.s.events().any(|e| is_hit(e, 1));
                Some(hit)
            })
            .position(|hit| hit)
            .expect("1타가 닿지 않았다") as u32;
        for late in LATES {
            // 닿은 뒤에 이어 치든 막든 움직이든, 내 몸이 먼저 풀리는 것으로도 알 수 없어야 한다
            for after in [0, 1, 4, 5, 8, 10] {
                let acts = |k: u32| if k == 0 { 10 } else { after };
                let [hit, block] = leak_free(
                    &d,
                    late,
                    &acts,
                    [&|_| 0, &|_| GUARD],
                    strike,
                    strike + late + 30,
                );
                assert!(hit.iter().any(|e| is_hit(e, 1)) && !hit.iter().any(is_block));
                assert!(block.iter().any(is_block), "{gap} {late} {after}");
            }
        }
    }
}

/// 내 공격을 맞는 순간 뛰어 피하거나, 나를 때리거나, 벽 앞에서 막는 등 아무 때나 갈라져도 같다
#[test]
fn nothing_leaks_when_the_foe_changes_at_any_time() {
    let mut met = [0; 2];
    for seed in 0..400u64 {
        let mut rng = SimRng::new(seed);
        let mut d = fight_at(rng.range(50.0, 300.0));
        let shift = rng.range(-300.0, 300.0);
        for w in &mut d.s.bodies {
            w.player.x = (w.player.x + shift).clamp(20.0, 980.0);
        }
        let plan: Vec<u8> = (0..40).map(|_| rng.int(0, 11) as u8).collect();
        let press: Vec<[u16; 2]> = (0..40)
            .map(|_| [0; 2].map(|_| (rng.int(0, 511) & rng.int(0, 511)) as u16))
            .collect();
        let split = rng.int(1, 80);
        let late = LATES[seed as usize % LATES.len()];
        let differs =
            (split..160).any(|t| press[t as usize / 5 % 40][0] != press[t as usize / 5 % 40][1]);
        assert!(differs);
        // 버튼이 달라도 경직 중이면 모습이 같을 수 있어 길게 본다
        let [a, b] = leak_free(
            &d,
            late,
            &|k| plan[k as usize % 40],
            [&|t| press[t as usize / 5 % 40][0], &|t| {
                press[t as usize / 5 % 40][1]
            }],
            split,
            400,
        );
        for e in a.iter().chain(&b) {
            met[0] += is_hit(e, 1) as u32;
            met[1] += is_block(e) as u32;
        }
    }
    assert!(met[0] > 200 && met[1] > 20, "{met:?}");
}

/// 지금 값을 그대로 보여 주면 이 시험이 잡는지 확인한다: 늦음 0인 눈은 같은 틱에 안다
#[test]
fn the_current_view_gives_the_result_away_at_once() {
    let d = fight_at(150.0);
    let mut games = [d.clone(), d.clone()];
    let mut seats = BOTH.map(|k| seat(&games[k], 0, 16));
    for k in BOTH {
        drive(&mut games[k], &mut seats[k], &[10, 0], 0);
        let foe = if k == 0 { 0 } else { GUARD };
        drive(&mut games[k], &mut seats[k], &[0, 0, 0], foe);
    }
    // 내 몸의 칸만 봐도 다르다
    assert_ne!(now(&seats[0])[..29], now(&seats[1])[..29]);
    assert_eq!(obs(&seats[0]), obs(&seats[1]));
}

// ---- 2. 뒤집기 ----

#[test]
fn a_mirrored_match_looks_the_same() {
    let (mut crossed, mut hits, mut compared) = (0, 0, 0);
    for seed in 0..60u64 {
        let mut rng = SimRng::new(seed);
        let gap = rng.range(50.0, 500.0);
        let shift = rng.range(-200.0, 200.0);
        let mut a = fight_at(gap);
        let mut b = a.clone();
        for i in BOTH {
            let x = (a.s.bodies[i].player.x + shift).clamp(20.0, 980.0);
            a.s.bodies[i].player.x = x;
            b.s.bodies[1 - i].player.x = 1000.0 - x;
        }
        let mut left = BOTH.map(|i| seat(&a, i, 16));
        let mut right = BOTH.map(|i| seat(&b, 1 - i, 16));
        let order = |d: &Duel| d.s.bodies[1].player.x > d.s.bodies[0].player.x;
        for t in 0..1500 {
            if t % SKIP == 0 {
                for i in BOTH {
                    // 지나치는 장면이 많도록 앞으로 가는 행동을 더 고른다
                    let act = [1, 6, 8, 10][rng.int(0, 3) as usize];
                    let act = if rng.unit() < 0.5 {
                        act
                    } else {
                        rng.int(0, 11) as u8
                    };
                    left[i].choose(act);
                    right[i].choose(act);
                }
            }
            let was = order(&a);
            let [p, q] = BOTH.map(|i| left[i].buttons());
            a.tick([p, q]);
            let [p, q] = BOTH.map(|i| right[i].buttons());
            b.tick([q, p]);
            if a.s.phase != Phase::Fight {
                break;
            }
            crossed += (order(&a) != was) as u32;
            hits +=
                a.s.events()
                    .filter(|e| is_hit(e, 0) || is_hit(e, 1))
                    .count();
            // 1000 - x의 반올림이 쌓이면 지나치는 틱이 갈리므로 재고 나서 맞춰 둔다
            for i in BOTH {
                let x = 1000.0 - a.s.bodies[i].player.x;
                let p = &mut b.s.bodies[1 - i].player;
                assert!((p.x - x).abs() < 1e-3, "{} {x}", p.x);
                p.x = x;
            }
            for i in BOTH {
                left[i].see(&a.cfg, &a.s);
                right[i].see(&b.cfg, &b.s);
                let (mut x, mut y) = ([0.0; DUEL_FULL], [0.0; DUEL_FULL]);
                left[i].full(&mut x);
                right[i].full(&mut y);
                for (k, (x, y)) in x.iter().zip(&y).enumerate() {
                    assert!(
                        (x - y).abs() <= 1e-3,
                        "시드 {seed} {t}틱 {i}번 {k}칸: {x} {y}"
                    );
                }
                compared += 1;
            }
        }
    }
    assert!(
        crossed > 100 && hits > 100 && compared > 50_000,
        "{crossed} {hits} {compared}"
    );
}

/// 지나친 뒤에는 앞이 바뀌고, 그 전에 고른 앞뒤 행동도 함께 뒤집힌다
#[test]
fn recent_actions_turn_around_after_crossing() {
    let mut d = fight_at(60.0);
    let mut s = seat(&d, 0, 4);
    let recent = field("recent");
    drive(&mut d, &mut s, &[8], 0); // 앞으로 대시해 지나친다
    assert_eq!(obs(&s)[recent.start + 8], 1.0);
    drive(&mut d, &mut s, &[0, 0, 0], 0);
    assert!(d.s.bodies[0].player.x > d.s.bodies[1].player.x, "지나쳤다");
    let old = recent.start + 3 * DUEL_ACTS;
    assert_eq!(
        obs(&s)[old..old + DUEL_ACTS].iter().position(|v| *v == 1.0),
        Some(9)
    );
    // 이제 앞은 왼쪽이다
    s.choose(1);
    assert_eq!(s.buttons(), LEFT);
}

// ---- 3. 보상 ----

#[test]
fn rewards_add_up_to_the_result() {
    let foes = [FoeDef {
        style: Style::Mix,
        late: [20, 20],
        weight: 1.0,
    }];
    let mut results = [0; 3];
    for (seed, with_bot) in (0..40u64).flat_map(|s| [(s, false), (s, true)]) {
        let opts = EnvOpts {
            varied: 0.7,
            ..FORMAL
        };
        let mut env = DuelEnv::new(cfg(), seed, with_bot, &foes, opts);
        let mut rng = SimRng::new(seed + 99);
        for _ in 0..3 {
            let hp = BOTH.map(|i| env.duel.s.bodies[i].player.hp as f64);
            let start = 0.5 * (hp[0] - hp[1]) / 100.0;
            let (mut total, mut weight, mut steps) = (0.0f64, 1.0f64, 0);
            let end = loop {
                let acts = BOTH.map(|_| rng.int(0, 11) as u8);
                let (r, end) = env.step(acts, &foes);
                total += weight * r as f64;
                steps += 1;
                if let Some(end) = end {
                    break end;
                }
                weight *= 0.995f32 as f64;
            };
            let won = [1.0, -1.0, 0.0][end.winner as usize];
            results[end.winner as usize] += 1;
            assert!(
                (total - (weight * won - start)).abs() < 1e-4,
                "{steps} {end:?}"
            );
            assert!((steps - 1) * SKIP < end.frames && end.frames <= steps * SKIP);
            let by_hp = match end.hp {
                [a, b] if a == b => 2,
                [a, b] => (b > a) as u8,
            };
            assert_eq!(end.winner, by_hp);
            assert_eq!(end.foe.is_some(), with_bot);
        }
    }
    assert!(results[0] > 5 && results[1] > 5, "{results:?}");
}

/// 같은 경기를 자리를 바꿔 치르면 0번의 보상이 부호만 반대다
#[test]
fn the_two_rewards_are_opposite() {
    let mut pair = BOTH.map(|_| DuelEnv::new(cfg(), 0, false, &[], FORMAL));
    let mut rng = SimRng::new(5);
    let mut rounds = 0;
    while rounds < 6 {
        // 동점도 나오도록 자주 때린다
        let acts = BOTH.map(|_| {
            if rng.unit() < 0.5 {
                10
            } else {
                rng.int(0, 11) as u8
            }
        });
        let (r, e) = pair[0].step(acts, &[]);
        let (q, f) = pair[1].step([acts[1], acts[0]], &[]);
        assert_eq!(r, -q);
        assert_eq!(e.map(|e| e.frames), f.map(|e| e.frames));
        rounds += e.is_some() as u32;
    }
}

/// 시간이 다 되어도 진짜 끝이고, HP가 같으면 0이다
#[test]
fn a_timeout_is_an_end() {
    for (hp, won) in [
        ([50.0, 50.0], 0.0),
        ([60.0, 50.0], 1.0),
        ([40.0, 50.0], -1.0),
    ] {
        let mut env = DuelEnv::new(cfg(), 0, false, &[], FORMAL);
        env.duel.s.left = 6;
        for i in BOTH {
            env.duel.s.bodies[i].player.hp = hp[i];
        }
        assert!(env.step([0; 2], &[]).1.is_none());
        let (r, end) = env.step([0; 2], &[]);
        let end = end.unwrap();
        assert!(end.timeout() && end.frames == 6, "{end:?}");
        assert!((r - (won - 0.5 * (hp[0] - hp[1]) / 100.0)).abs() < 1e-6);
        // 다음 라운드는 준비 없이 정식 시작이다
        let s = &env.duel.s;
        assert_eq!((s.phase, s.left, s.round), (Phase::Fight, 3600, 1));
        assert_eq!(BOTH.map(|i| s.bodies[i].player.x), env.duel.cfg.def.spawns);
        assert_eq!(BOTH.map(|i| s.bodies[i].player.hp), [100.0; 2]);
    }
}

// ---- 4. 행동 ----

#[test]
fn attacking_twice_gives_the_second_hit() {
    for (foe, gap) in [(0, 150.0), (GUARD, 150.0), (0, 230.0), (GUARD, 230.0)] {
        let mut d = fight_at(gap);
        let mut s = seat(&d, 0, 16);
        let e = drive(&mut d, &mut s, &[10; 9], foe);
        let (attack, follow) = (skill(&d, "attack"), skill(&d, "follow"));
        assert_eq!(
            (casts(&e, 0, attack), casts(&e, 0, follow)),
            (1, 1),
            "{foe} {gap}"
        );
        let landed = e.iter().filter(|e| is_hit(e, 1) || is_block(e)).count();
        assert_eq!(landed, 2);
    }
}

/// 맞은 것을 늦게 보고 나서 2타를 골라도 이어진다. 어느 박자로 판단하든 같다.
#[test]
fn a_hit_can_be_confirmed_by_sight() {
    let hurt = field("foe_stun");
    for beat in 0..SKIP {
        let mut d = fight_at(150.0);
        d.tick([ATTACK | RIGHT, 0]);
        for _ in 0..beat {
            d.tick([0; 2]);
        }
        let mut s = seat(&d, 0, 16);
        let mut all = Vec::new();
        for _ in 0..12 {
            let act = if obs(&s)[hurt.clone()][0] > 0.0 {
                10
            } else {
                0
            };
            all.extend(drive(&mut d, &mut s, &[act], 0));
        }
        assert_eq!(casts(&all, 0, skill(&d, "follow")), 1, "{beat}");
    }
}

#[test]
fn guarding_again_keeps_the_guard_up() {
    let mut d = fight_at(600.0);
    let mut s = seat(&d, 0, 16);
    let mut e = Vec::new();
    for n in 0..25 {
        s.choose(4);
        for t in 0..SKIP {
            d.tick([s.buttons(), 0]);
            s.see(&d.cfg, &d.s);
            e.extend(d.s.events().copied());
            assert!(d.s.guarding(&d.cfg, 0), "{n} {t}");
        }
    }
    assert_eq!(casts(&e, 0, skill(&d, "guard")), 1);
}

/// 막은 적 없는 막기를 뗀 뒤에는 한 번 누른 공격이 사라질 수 있다. 되풀이하면 나간다.
#[test]
fn attacking_after_an_unused_guard_comes_out() {
    for guards in 1..6 {
        let mut d = fight_at(600.0);
        let mut s = seat(&d, 0, 16);
        drive(&mut d, &mut s, &vec![4; guards], 0);
        let e = drive(&mut d, &mut s, &[10; 4], 0);
        assert_eq!(casts(&e, 0, skill(&d, "attack")), 1, "막기 {guards}번");
    }
}

/// 2타를 맞고 쓰러진 0번이 일어나기 `early`틱 전
fn knocked(early: u32) -> Duel {
    let mut d = fight_at(150.0);
    while d.s.down(&d.cfg, 0) == 0 {
        let b = if d.s.frame.is_multiple_of(2) {
            ATTACK
        } else {
            0
        };
        d.tick([0, b]);
    }
    while d.s.stop > 0 || d.s.bodies[0].player.stun > early {
        d.tick([0; 2]);
    }
    d
}

/// 판단이 어느 박자에 오든 한 번만 골라도, 미리부터 계속 골라도 구른다
#[test]
fn a_roll_comes_out_on_every_beat() {
    for dash in [8, 9] {
        for beat in 0..SKIP {
            for plan in [&[dash, 0, 0, 0][..], &[dash; 7]] {
                let early = beat + if plan.len() == 7 { 12 } else { 0 };
                let mut d = knocked(early);
                let back = (d.s.bodies[0].player.x - d.s.bodies[1].player.x).signum();
                let mut s = seat(&d, 0, 16);
                let (roll, mut e) = (skill(&d, "roll"), Vec::new());
                let mut iframe = false;
                for a in plan {
                    e.extend(drive(&mut d, &mut s, &[*a], 0));
                    iframe |= d.s.bodies[0].player.hurt_iframe > 0;
                }
                assert_eq!(casts(&e, 0, roll), 1, "{dash} {beat} {}", plan.len());
                assert_eq!(casts(&e, 0, skill(&d, "dash")), 0);
                assert!(iframe);
                let gap = d.s.bodies[0].player.x - d.s.bodies[1].player.x;
                assert!(gap * back > 300.0, "때린 쪽에서 멀어진다: {gap}");
            }
        }
    }
}

/// 뛰면서 때릴 수 있는 틈은 6틱쯤이라 판단 한 번은 꼭 들어간다
#[test]
fn leaping_attacks_connect() {
    // 점프한 뒤 공격을 누를 수 있는 박자
    let mut hit = Vec::new();
    for (jump, gap) in [(5, 150.0), (6, 300.0)] {
        for wait in 4..11 {
            let mut d = fight_at(gap);
            let mut s = seat(&d, 0, 16);
            let mut plan = vec![jump];
            plan.extend(vec![0; wait - 1]);
            plan.extend([10, 0, 0, 0, 0]);
            let e = drive(&mut d, &mut s, &plan, 0);
            let leapt = |e: &DuelEvent| matches!(e, DuelEvent::Hit { who: 1, damage, .. } if *damage == 6.0);
            if e.iter().any(leapt) {
                hit.push((jump, wait));
            }
        }
    }
    assert!([(5, 7), (6, 7)].iter().all(|h| hit.contains(h)), "{hit:?}");
}

#[test]
fn attacks_turn_around_to_the_foe() {
    for (act, id) in [(10, "attack"), (11, "heavy")] {
        for swap in [false, true] {
            let mut d = fight_at(150.0);
            if swap {
                let [a, b] = &mut d.s.bodies;
                std::mem::swap(&mut a.player.x, &mut b.player.x);
            } else {
                d.s.bodies[0].player.facing = -1.0;
            }
            let x = d.s.bodies[0].player.x;
            let mut s = seat(&d, 0, 16);
            let e = drive(&mut d, &mut s, &[act, 0, 0, 0, 0, 0, 0, 0, 0], 0);
            assert_eq!(casts(&e, 0, skill(&d, id)), 1);
            assert_eq!(e.iter().filter(|e| is_hit(e, 1)).count(), 1, "{id} {swap}");
            // 강공격은 쓰러뜨리며 자리를 옮긴다
            if act == 10 {
                assert!((d.s.bodies[0].player.x - x).abs() < 5.0, "걷지 않는다");
            }
        }
    }
}

/// 대시는 누른 것을 기억하지 않으므로, 쿨타임이 판단 중간에 끝나도 나가려면 4틱 내내 눌러야 한다
#[test]
fn a_dash_comes_out_when_the_cooldown_ends_mid_step() {
    let mut d = fight_at(600.0);
    let dash = skill(&d, "dash");
    d.tick([DASH | LEFT, 0]);
    let cooldown = |d: &Duel| d.s.bodies[0].player.cooldowns[dash as usize];
    while cooldown(&d) > SKIP - 1 {
        d.tick([0; 2]);
    }
    for left in (1..SKIP).rev() {
        assert_eq!(cooldown(&d), left);
        let mut once = d.clone();
        let mut s = seat(&once, 0, 16);
        let e = drive(&mut once, &mut s, &[8], 0);
        assert_eq!(casts(&e, 0, dash), 1, "쿨타임 {left}");
        d.tick([0; 2]);
    }
}

#[test]
fn every_action_does_its_own_thing() {
    let after = |act: u8| {
        let mut d = fight_at(400.0);
        let mut s = seat(&d, 0, 16);
        let e = drive(&mut d, &mut s, &[act], 0);
        (d.s.bodies[0].player.clone(), e)
    };
    let x = 300.0;
    assert!(after(1).0.x > x && after(2).0.x < x);
    assert!(after(3).0.crouching);
    assert!(after(4)
        .0
        .act
        .is_some_and(|a| a.phase == SkillPhase::Active));
    for (act, way) in [(5, 0.0), (6, 1.0), (7, -1.0)] {
        let p = after(act).0;
        assert!(
            !p.grounded && p.vx * way >= 0.0 && (p.vx == 0.0) == (way == 0.0),
            "{act}"
        );
    }
    assert!(after(8).0.x > x + 30.0 && after(9).0.x < x - 30.0);
    assert!(after(0).1.is_empty() && after(0).0.x == x);
}

// ---- 5. 무엇을 눌러도 같은 판단 ----

/// `live`가 거짓이면 12개 행동의 4틱 뒤가 모두 같고, 그 뒤 가만히 있어도 계속 같다
#[test]
fn a_dead_step_gives_the_same_result_for_every_action() {
    let (mut dead, mut stopped, mut downed) = (0, 0, 0);
    for seed in 0..60u64 {
        let mut d = fight_at(200.0);
        let mut bots = [
            Bot::new(
                [Style::Mix, Style::Jump, Style::Turtle][seed as usize % 3],
                0,
                16,
                seed,
            ),
            Bot::new(
                [Style::Charge, Style::Mix, Style::Heavy][seed as usize % 3],
                1,
                16,
                seed + 500,
            ),
        ];
        let mut s = seat(&d, 0, 16);
        for t in 0..1200 {
            let b = BOTH.map(|i| bots[i].buttons(&d.cfg, &d.s));
            d.tick(b);
            if d.s.phase != Phase::Fight {
                break;
            }
            s.see(&d.cfg, &d.s);
            if live(&d.cfg, &d.s, 0) || t % 3 != 0 {
                continue;
            }
            dead += 1;
            stopped += (d.s.stop > 0) as u32;
            downed += (d.s.down(&d.cfg, 0) > 0) as u32;
            let foe: Vec<u16> = {
                let mut rng = SimRng::new(t as u64);
                (0..3)
                    .map(|_| {
                        [ATTACK | LEFT, HEAVY | RIGHT, DASH | LEFT, GUARD][rng.int(0, 3) as usize]
                    })
                    .collect()
            };
            let result = |act: u8| {
                let (mut d, mut s) = (d.clone(), s.clone());
                let mut looks = Vec::new();
                for (k, a) in [act, 0, 0].into_iter().enumerate() {
                    drive(&mut d, &mut s, &[a], foe[k]);
                    for w in &mut d.s.bodies {
                        w.player.holding = false; // 막기 버튼을 누르고 있는지일 뿐이다
                    }
                    looks.push((d.s.bodies.clone(), now(&s), d.s.pips, d.s.left));
                }
                looks
            };
            let idle = result(0);
            for act in 1..DUEL_ACTS as u8 {
                assert!(result(act) == idle, "시드 {seed} {t}틱 행동 {act}");
            }
        }
    }
    assert!(
        dead > 500 && stopped > 50 && downed > 200,
        "{dead} {stopped} {downed}"
    );
}

/// 경직이 곧 풀리면 고른 것이 달라진다. 이때를 학습에서 빼면 안 된다.
#[test]
fn the_last_chance_before_waking_is_live() {
    for early in 0..=8 {
        let d = knocked(early);
        assert!(live(&d.cfg, &d.s, 0), "{early}");
    }
    let d = knocked(13);
    assert!(!live(&d.cfg, &d.s, 0) && live(&d.cfg, &d.s, 1));
}

// ---- 6. 버릇 ----

/// 늘 막으며 일어나는 봇을 몇 경기 지켜본 눈. 늦음은 16부터 `16 + spread`까지에서 바뀐다.
fn watched(spread: u32) -> (Seat, u32) {
    let mut rng = SimRng::new(4);
    let mut d = Duel::new(cfg());
    d.s.left = 40;
    let mut bots = [
        Bot::new(Style::Charge, 0, 16, 1),
        Bot::new(Style::Mix, 1, 16, 2),
    ];
    bots[1].wake = Some(Wake::Guard);
    let mut s = Seat::new(0, 16);
    let (mut wakes, mut was) = (0, Phase::Ready);
    for t in 0..12_000 {
        if t % 4 == 0 {
            s.set_late(16 + rng.int(0, spread));
        }
        let down = d.s.down(&d.cfg, 1);
        let b = BOTH.map(|i| bots[i].buttons(&d.cfg, &d.s));
        d.tick(b.map(|b| b | AGAIN));
        match (was, d.s.phase) {
            (Phase::Ready, Phase::Fight) => s.begin_round(&d.cfg, &d.s),
            (Phase::Fight, Phase::Fight) => s.see(&d.cfg, &d.s),
            _ => {}
        }
        was = d.s.phase;
        wakes += (down == 1 && d.s.down(&d.cfg, 1) == 0) as u32;
    }
    (s, wakes)
}

#[test]
fn a_habit_is_learned_and_forgotten_in_a_new_match() {
    let (s, wakes) = watched(0);
    assert!(wakes >= 10, "{wakes}");
    let o = obs(&s);
    let (habits, known) = (field("habits"), field("habits_known"));
    let wake = &o[habits.clone()][..6];
    assert!(wake[2] > 0.9, "일어날 때 막기: {wake:?}");
    assert!(o[known.clone()][0] > 0.5);
    let fresh = obs(&seat(&Duel::new(cfg()), 0, 16));
    assert!(fresh[habits.start..known.end].iter().all(|v| *v == 0.0));
}

/// 늦음이 그때그때 달라져도 같은 일을 두 번 세거나 빠뜨리지 않는다
#[test]
fn habits_do_not_depend_on_changing_delays() {
    let (habits, known) = (field("habits"), field("habits_known"));
    let [a, b] = [0, 4].map(|spread| obs(&watched(spread).0)[habits.start..known.end].to_vec());
    assert!(a.iter().any(|v| *v > 0.0));
    // 라운드가 끝날 때 아직 못 본 몇 틱만큼은 다를 수 있다
    assert!(
        a.iter().zip(&b).all(|(a, b)| (a - b).abs() < 0.005),
        "{a:?} {b:?}"
    );
}

/// 선택마다 직접 만들어 센다
#[test]
fn each_choice_is_counted_where_it_belongs() {
    let habits = field("habits");
    // 쓰러진 1번이 일어나며 누르는 버튼과 세어질 칸
    for (press, choice) in [
        (ATTACK, 0),
        (HEAVY, 1),
        (GUARD, 2),
        (DASH, 3),
        (JUMP, 4),
        (0, 5),
        (LEFT, 5),
        (DOWN, 5),
    ] {
        let mut d = fight_at(150.0);
        let mut s = seat(&d, 0, 16);
        let mut t = 0;
        while d.s.down(&d.cfg, 1) == 0 {
            d.tick([if t % 2 == 0 { ATTACK } else { 0 }, 0]);
            s.see(&d.cfg, &d.s);
            t += 1;
        }
        while d.s.bodies[1].player.stun > 0 || d.s.stop > 0 {
            d.tick([0; 2]);
            s.see(&d.cfg, &d.s);
        }
        for _ in 0..16 + 24 {
            d.tick([0, press]);
            s.see(&d.cfg, &d.s);
        }
        let want: [f32; 6] = std::array::from_fn(|k| (k == choice) as u8 as f32);
        assert_eq!(obs(&s)[habits.clone()][..6], want, "{press}");
    }
    // 내 1타를 막고 나서 곧바로 때린다
    let mut d = fight_at(150.0);
    let mut s = seat(&d, 0, 16);
    let e = drive(&mut d, &mut s, &[10, 0, 0, 0], GUARD);
    assert!(e.iter().any(is_block));
    while d.s.lock[1] > 0 {
        drive(&mut d, &mut s, &[0], GUARD);
    }
    drive(&mut d, &mut s, &[0; 2], ATTACK);
    drive(&mut d, &mut s, &[0; 10], 0);
    assert_eq!(
        obs(&s)[habits.clone()][12..],
        [1.0, 0.0, 0.0, 0.0, 0.0, 0.0]
    );
    // 나를 쓰러뜨린 1번이 강공격으로 이어 간다
    let mut d = fight_at(150.0);
    let mut s = seat(&d, 0, 16);
    let mut t = 0;
    while d.s.down(&d.cfg, 0) == 0 {
        d.tick([0, if t % 2 == 0 { ATTACK } else { 0 }]);
        s.see(&d.cfg, &d.s);
        t += 1;
    }
    for t in 0..100 {
        d.tick([0, if t % 9 < 4 && t < 60 { HEAVY } else { 0 }]);
        s.see(&d.cfg, &d.s);
    }
    assert_eq!(obs(&s)[habits][6..12], [0.0, 1.0, 0.0, 0.0, 0.0, 0.0]);
}

/// 일어난 직후 1타만 맞은 경직이 풀리는 것은 일어난 것이 아니다
#[test]
fn a_jab_right_after_waking_is_not_another_wake() {
    let mut d = fight_at(150.0);
    let mut s = seat(&d, 0, 16);
    let mut tick = |d: &mut Duel, b: u16| {
        d.tick([b, 0]);
        s.see(&d.cfg, &d.s);
    };
    let mut t = 0;
    while d.s.down(&d.cfg, 1) == 0 {
        tick(&mut d, if t % 2 == 0 { ATTACK } else { 0 });
        t += 1;
    }
    while d.s.bodies[1].player.stun > 0 || d.s.stop > 0 {
        tick(&mut d, 0);
    }
    // 일어난 것을 세는 창(24틱)이 끝난 뒤에 풀리도록 때린다
    for _ in 0..12 {
        tick(&mut d, 0);
    }
    d.s.bodies[0].player.x = d.s.bodies[1].player.x - 150.0;
    tick(&mut d, ATTACK | RIGHT);
    while d.s.bodies[1].player.stun == 0 {
        tick(&mut d, 0);
    }
    while d.s.bodies[1].player.stun > 0 {
        tick(&mut d, 0);
    }
    assert!(d.s.fell[1] > 0, "아직 다시 쓰러지지 않는 시간이다");
    for _ in 0..16 + 30 {
        tick(&mut d, 0);
    }
    let known = obs(&s)[field("habits_known")][0];
    assert!((known - 0.25).abs() < 1e-6, "한 번만 센다: {known}");
}

/// 환경에서도 버릇은 라운드를 넘어 남고 경기가 바뀌면 지워진다
#[test]
fn the_environment_keeps_habits_for_one_match() {
    let foes = [FoeDef {
        style: Style::Mix,
        late: [16, 16],
        weight: 1.0,
    }];
    let (habits, known) = (field("habits"), field("habits_known"));
    let (mut kept, mut cleared) = (0, 0);
    for seed in 0..6 {
        let mut env = DuelEnv::new(cfg(), seed, true, &foes, FORMAL);
        let mut rng = SimRng::new(seed);
        for _ in 0..8 {
            let end = loop {
                let act = if rng.unit() < 0.6 {
                    10
                } else {
                    rng.int(0, 11) as u8
                };
                if let (_, Some(end)) = env.step([act, 0], &foes) {
                    break end;
                }
            };
            let o = obs(&env.seats[0]);
            let empty = o[habits.start..known.end].iter().all(|v| *v == 0.0);
            assert!(
                o[field("recent")].iter().all(|v| *v == 0.0),
                "최근 행동은 비운다"
            );
            if end.match_over {
                assert!(empty);
                cleared += 1;
            } else {
                kept += !empty as u32;
            }
        }
    }
    assert!(kept > 5 && cleared > 5, "{kept} {cleared}");
}

/// 버릇이 남는 동안에는 상대도 같아야 한다
#[test]
fn the_environment_keeps_the_same_bot_for_one_match() {
    let foes = Style::ALL.map(|style| FoeDef {
        style,
        late: [14, 24],
        weight: 1.0,
    });
    let (mut same, mut matches, mut changed) = (0, 0, 0);
    for seed in 0..20 {
        let mut env = DuelEnv::new(cfg(), seed, true, &foes, FORMAL);
        let mut rng = SimRng::new(seed);
        let mut was: Option<RoundEnd> = None;
        for _ in 0..12 {
            let end = loop {
                if let (_, Some(end)) = env.step([rng.int(0, 11) as u8, 0], &foes) {
                    break end;
                }
            };
            match was {
                Some(w) if w.match_over => {
                    matches += 1;
                    changed += (w.foe != end.foe) as u32;
                }
                Some(w) => {
                    assert_eq!(w.foe, end.foe, "{seed}");
                    same += 1;
                }
                None => {}
            }
            was = Some(end);
        }
    }
    assert!(
        same > 50 && matches > 50 && changed * 10 > matches * 7,
        "{same} {matches} {changed}"
    );
}

// ---- 7. 결정론과 시작 ----

/// 보상과 관측을 모두 모은다
fn record(seed: u64, with_bot: bool, steps: u32) -> Vec<u32> {
    let foes = Style::ALL.map(|style| FoeDef {
        style,
        late: [14, 24],
        weight: 1.0,
    });
    let opts = EnvOpts {
        late: [12, 20],
        varied: 0.4,
        ..FORMAL
    };
    let mut env = DuelEnv::new(cfg(), seed, with_bot, &foes, opts);
    let mut rng = SimRng::new(seed);
    let mut log = Vec::new();
    for _ in 0..steps {
        let (r, _) = env.step(BOTH.map(|_| rng.int(0, 11) as u8), &foes);
        let mut o = [0.0; DUEL_FULL];
        env.seats[0].full(&mut o);
        assert!(o.iter().all(|v| (-1.0..=1.0).contains(v)));
        log.push(r.to_bits());
        log.push(env.duel.s.checksum());
        log.extend(o.map(f32::to_bits));
    }
    log
}

#[test]
fn the_same_seed_gives_the_same_match() {
    for with_bot in [false, true] {
        assert!(record(3, with_bot, 3000) == record(3, with_bot, 3000));
        assert!(record(3, with_bot, 300) != record(4, with_bot, 300));
    }
}

#[test]
fn varied_starts_stay_in_range() {
    let opts = EnvOpts {
        varied: 1.0,
        ..FORMAL
    };
    let (mut gaps, mut worn) = (Vec::new(), 0);
    for seed in 0..500 {
        let env = DuelEnv::new(cfg(), seed, false, &[], opts);
        let s = &env.duel.s;
        let [a, b] = BOTH.map(|i| s.bodies[i].player.clone());
        assert!(a.x >= 20.0 && b.x <= 980.0 && (a.facing, b.facing) == (1.0, -1.0));
        gaps.push(b.x - a.x);
        assert!((60..=3600).contains(&s.left) && s.phase == Phase::Fight);
        assert!([a.hp, b.hp].iter().all(|h| (2.0..=100.0).contains(h)));
        worn += (s.left < 3600) as u32;
    }
    let (lo, hi) = gaps
        .iter()
        .fold((1e9f32, 0f32), |(l, h), g| (l.min(*g), h.max(*g)));
    assert!(
        (59.9..80.0).contains(&lo) && (880.0..900.1).contains(&hi),
        "{lo} {hi}"
    );
    assert!((330..420).contains(&worn), "{worn}");
}

/// 환경의 봇은 준비 없이 시작해도 상대의 자리를 안다
#[test]
fn a_bot_knows_where_the_foe_is_from_the_start() {
    let foes = [FoeDef {
        style: Style::Rush,
        late: [20, 20],
        weight: 1.0,
    }];
    let mut env = DuelEnv::new(cfg(), 0, true, &foes, FORMAL);
    let x = env.duel.s.bodies[1].player.x;
    for _ in 0..4 {
        env.step([0, 0], &foes);
    }
    assert!(
        env.duel.s.bodies[1].player.x < x - 20.0,
        "왼쪽의 상대에게 다가온다"
    );
}

// ---- 8. 정책과 `Pilot` ----

/// 값이 작은 난수인 가짜 신경망
fn fake(seed: u64, nets: usize) -> Vec<u8> {
    let sizes = vec![DUEL_OBS, 16, DUEL_ACTS];
    let info = DuelInfo {
        rules: DuelConfig::rules_hash(),
        obs: OBS_VERSION,
        late: 16,
        nets: vec![sizes; nets],
    };
    let head = serde_json::to_vec(&info).unwrap();
    let mut out = b"DUE1".to_vec();
    out.extend((head.len() as u32).to_le_bytes());
    out.extend(head);
    let mut rng = SimRng::new(seed);
    for _ in 0..nets * ((DUEL_OBS + 1) * 16 + 17 * DUEL_ACTS) {
        // 지수 11~14: 크기 0.06~1
        let bits = rng.int(11, 14) << 10 | rng.int(0, 1023) | rng.int(0, 1) << 15;
        out.extend((bits as u16).to_le_bytes());
    }
    out
}

fn agent(me: usize, seed: u64) -> Agent {
    Agent::new(
        DuelPolicy::from_bytes(&fake(seed, 2)).unwrap(),
        me,
        16,
        seed,
    )
}

#[test]
fn a_policy_file_must_fit_exactly() {
    let good = fake(1, 1);
    let mut p = DuelPolicy::from_bytes(&good).unwrap();
    let probs = p.probs(&std::array::from_fn(|i| (i as f32 * 0.7).sin()));
    assert!((probs.iter().sum::<f32>() - 1.0).abs() < 1e-5 && probs.iter().all(|p| *p > 0.0));
    assert!(DuelPolicy::from_bytes(&good[..good.len() - 2]).is_err());
    assert!(DuelPolicy::from_bytes(b"MLP1").is_err());
    let swap = |from: &str, to: &str| {
        assert_eq!(from.len(), to.len());
        let at = good
            .windows(from.len())
            .position(|w| w == from.as_bytes())
            .unwrap();
        let mut bad = good.clone();
        bad[at..at + from.len()].copy_from_slice(to.as_bytes());
        DuelPolicy::from_bytes(&bad).is_err()
    };
    assert!(swap("[175,", "[174,") && swap("\"obs\":1", "\"obs\":2") && swap(",12]", ",11]"));
}

#[test]
fn sampling_follows_the_probabilities() {
    let mut probs = [0.0; DUEL_ACTS];
    (probs[2], probs[10]) = (0.25, 0.75);
    let mut rng = SimRng::new(0);
    let mut n = [0; DUEL_ACTS];
    for _ in 0..10_000 {
        n[sample(&probs, &mut rng) as usize] += 1;
    }
    assert!(
        (2300..2700).contains(&n[2]) && n[2] + n[10] == 10_000,
        "{n:?}"
    );
}

/// 웹과 평가에서 쓰는 `Pilot`의 버튼이 학습 환경과 한 틱도 다르지 않다
#[test]
fn a_pilot_plays_exactly_like_the_environment() {
    for seed in 0..4 {
        let mut pilots = BOTH.map(|i| Pilot::Agent(Box::new(agent(i, seed * 2 + i as u64))));
        let mut d = Duel::new(cfg());
        let mut env = DuelEnv::new(cfg(), seed, false, &[], FORMAL);
        let mut policies =
            BOTH.map(|i| DuelPolicy::from_bytes(&fake(seed * 2 + i as u64, 2)).unwrap());
        let mut rngs = BOTH.map(|i| SimRng::new(seed * 2 + i as u64));
        for round in 0..4 {
            let end = play_round(&d.cfg, &mut d.s, &mut pilots);
            let mirror = loop {
                let acts =
                    BOTH.map(|i| sample(&policies[i].probs(&obs(&env.seats[i])), &mut rngs[i]));
                if let (_, Some(end)) = env.step(acts, &[]) {
                    break end;
                }
            };
            assert_eq!(end, mirror, "{seed} {round}");
        }
    }
}

/// 준비와 휴식까지 있는 진짜 경기 3,600틱. 같은 씨앗이면 체크섬이 같고, 싸우지 않을 때는 누르지 않는다.
#[test]
fn a_whole_match_of_pilots_repeats() {
    let run = || {
        let mut d = Duel::new(cfg());
        let mut pilots = [
            Pilot::Agent(Box::new(agent(0, 7))),
            Pilot::Bot(Box::new(Bot::new(Style::Mix, 1, 20, 8))),
        ];
        (0..3600)
            .map(|_| {
                let b = BOTH.map(|i| pilots[i].buttons(&d.cfg, &d.s));
                assert!(d.s.phase == Phase::Fight || b == [0; 2]);
                d.tick(b);
                (b, d.s.checksum())
            })
            .collect::<Vec<_>>()
    };
    let log = run();
    assert!(log == run());
    assert!(log.iter().filter(|(b, _)| b[0] != 0).count() > 500);
}

// ---- 봇 ----

#[test]
fn tap_and_random_bots_press_as_described() {
    for style in Style::ALL {
        assert_eq!(Style::from_name(&style.name()), Some(style));
    }
    for seed in 0..20 {
        let mut d = fight_at(500.0);
        let mut bot = Bot::new(Style::Tap, 1, 16, seed);
        assert!((6..=16).contains(&bot.period));
        let (mut presses, mut reached) = (Vec::new(), false);
        for t in 0..400 {
            let b = bot.buttons(&d.cfg, &d.s);
            let gap = d.s.bodies[1].player.x - d.s.bodies[0].player.x;
            assert!(b & !(LEFT | RIGHT | ATTACK) == 0);
            if t > 16 && !reached {
                assert!(b == LEFT || gap < 220.0, "{gap}");
            }
            reached |= b & ATTACK != 0;
            if b & ATTACK != 0 {
                presses.push(t);
            }
            d.tick([0, b]);
            // 늦게 본 거리가 달라지지 않게 붙들어 둔다
            if reached {
                d.s.bodies[0].player.x = 400.0;
                d.s.bodies[1].player.x = 550.0;
                d.s.bodies[0].player.hp = 100.0;
            }
        }
        assert!(presses.len() > 10);
        assert!(
            presses
                .windows(2)
                .skip(3)
                .all(|w| w[1] - w[0] == bot.period),
            "{presses:?}"
        );
    }
    let mut bot = Bot::new(Style::Random, 0, 16, 3);
    let d = fight_at(500.0);
    let seen = (0..5000).fold(0, |all, _| all | bot.buttons(&d.cfg, &d.s));
    assert_eq!(seen, ALL & !AGAIN);
}
