mod common;
use common::*;
use sim_core::*;
use std::sync::Arc;

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.01 * b.abs().max(0.1)
}

#[test]
fn divide_takes_30_frames() {
    let mut e = dummy();
    press(&mut e, ActionId::MainAttack);
    assert_eq!(phase(&e), Some(SkillPhase::Startup));
    wait(&mut e, 4);
    assert_eq!(dealt(&e, "강화 디바이드"), 0.0, "선딜 중에는 피해가 없다");
    wait(&mut e, 1);
    assert_eq!(phase(&e), Some(SkillPhase::Active));
    assert!(dealt(&e, "강화 디바이드") > 0.0);
    wait(&mut e, 4);
    assert_eq!(phase(&e), Some(SkillPhase::Recovery));
    // 660ms × 0.75(공격속도 8단계) = 495ms ≈ 30프레임
    wait(&mut e, 20);
    assert_eq!(phase(&e), None);
}

fn divide_in_recovery() -> SimEnv {
    let mut e = dummy();
    press(&mut e, ActionId::MainAttack);
    wait_until(&mut e, 60, |e| phase(e) == Some(SkillPhase::Recovery));
    e
}

/// 글린트는 시전을 끊지 않고 함께 나가므로, 후딜 중에 바로 움직일 수 있다.
#[test]
fn dash_moves_during_divide_recovery() {
    let mut e = divide_in_recovery();
    let x = e.world.player.x;
    assert!(can(&e, ActionId::Dash));
    press(&mut e, ActionId::Dash);
    assert_eq!(current(&e), Some("divide"));
    wait(&mut e, 13);
    let moved = e.world.player.x - x;
    assert!((255.0..285.0).contains(&moved), "{moved}");
    assert!(!can(&e, ActionId::Dash), "쿨타임 0.45초");
    wait(&mut e, 13);
    assert!(can(&e, ActionId::Dash));
}

#[test]
fn divide_recovery_cancels_into_guard_with_iframe() {
    let mut e = divide_in_recovery();
    press(&mut e, ActionId::Guard);
    assert_eq!(current(&e), Some("dike"));
    assert!(e.world.player.iframe > 0);
}

#[test]
fn divide_recovery_rejects_other_skills() {
    let mut e = divide_in_recovery();
    for a in [
        ActionId::MainAttack,
        ActionId::Burst,
        ActionId::SemiBurst,
        ActionId::Combo,
        ActionId::Jump,
    ] {
        assert!(!can(&e, a), "{a:?}");
        press(&mut e, a);
        assert_eq!(current(&e), Some("divide"), "{a:?}");
    }
}

#[test]
fn guard_cancels_divide_in_every_phase() {
    for p in [
        SkillPhase::Startup,
        SkillPhase::Active,
        SkillPhase::Recovery,
    ] {
        let mut e = dummy();
        press(&mut e, ActionId::MainAttack);
        wait_until(&mut e, 60, |e| phase(e) == Some(p));
        press(&mut e, ActionId::Guard);
        assert_eq!(current(&e), Some("dike"), "{p:?}");
    }
}

/// 점프 공격 중에도 볼트(플래시 점프)와 윗볼트를 쓸 수 있다.
#[test]
fn air_moves_work_during_attack() {
    let mut e = dummy();
    press(&mut e, ActionId::Jump);
    wait(&mut e, 5);
    press(&mut e, ActionId::MainAttack);
    assert!(can(&e, ActionId::Jump) && can(&e, ActionId::UpJump));
    press(&mut e, ActionId::Jump);
    assert_eq!(current(&e), Some("divide"));
    assert_eq!(e.world.player.vx, 650.0);
    let mut e = dummy();
    press(&mut e, ActionId::MainAttack);
    assert!(!can(&e, ActionId::Jump), "지상 시전 중에는 점프할 수 없다");
}

/// 시전 중에는 몸을 돌리지 못하지만, 볼트는 누른 방향으로 나간다.
#[test]
fn flash_jump_follows_the_held_direction() {
    let mut e = dummy();
    press(&mut e, ActionId::Jump);
    press(&mut e, ActionId::MainAttack);
    let facing = e.world.player.facing;
    e.tick(InputFrame {
        move_dir: -facing as i8,
        trigger: Some(ActionId::Jump),
        ..InputFrame::default()
    });
    assert_eq!(e.world.player.vx, -facing * 650.0);
}

/// 대시도 시전 중에 누른 방향으로 나간다. 공격하던 방향은 그대로다.
#[test]
fn dash_follows_the_held_direction() {
    for class in ["basic", "adele"] {
        let cfg = Config::builtin(class, None, EnvDef::default()).unwrap();
        for attacking in [true, false] {
            let mut e = SimEnv::new(Arc::new(cfg.clone()), 1);
            let facing = e.world.player.facing;
            if attacking {
                press(&mut e, ActionId::MainAttack);
            }
            let x = e.world.player.x;
            let back = InputFrame {
                move_dir: -facing as i8,
                ..InputFrame::default()
            };
            e.tick(InputFrame {
                trigger: Some(ActionId::Dash),
                ..back
            });
            for _ in 0..13 {
                e.tick(back);
            }
            let moved = (e.world.player.x - x) * -facing;
            assert!((255.0..285.0).contains(&moved), "{class} {moved}");
            let kept = e.world.player.facing == facing;
            assert_eq!(kept, attacking, "{class}: 시전 중에만 몸을 돌리지 못한다");
        }
    }
}

/// 기본 캐릭터의 대시는 땅에서만 나간다.
#[test]
fn basic_dash_needs_the_ground() {
    let cfg = Config::builtin("basic", None, EnvDef::default()).unwrap();
    let mut e = SimEnv::new(Arc::new(cfg), 1);
    assert!(can(&e, ActionId::Dash));
    press(&mut e, ActionId::Jump);
    assert!(!can(&e, ActionId::Dash), "공중에서는 쓸 수 없다");
    press(&mut e, ActionId::Dash);
    assert_eq!(e.world.player.dash_left, 0);
    while !e.world.player.grounded {
        wait(&mut e, 1);
    }
    assert!(can(&e, ActionId::Dash), "내려오면 바로 된다");
}

/// 기본 캐릭터의 대시는 글린트처럼 동작이 끝난 뒤에도 잠시 쉬어야 다시 나간다.
#[test]
fn dash_pauses_before_the_next_one() {
    for class in ["basic", "adele"] {
        let cfg = Config::builtin(class, None, EnvDef::default()).unwrap();
        let mut e = SimEnv::new(Arc::new(cfg), 1);
        let (mut starts, mut still) = (vec![], 0);
        for frame in 0..60 {
            if can(&e, ActionId::Dash) {
                starts.push(frame);
            }
            press(&mut e, ActionId::Dash);
            still += (e.world.player.dash_left == 0) as u32;
        }
        assert_eq!(starts, [0, 27, 54], "{class}");
        assert!(still > 20, "{class}: 쉬는 동안에는 나아가지 않는다");
    }
}

#[test]
fn basic_class_can_up_jump() {
    let cfg = Config::builtin("basic", None, EnvDef::default()).unwrap();
    let mut e = SimEnv::new(Arc::new(cfg), 1);
    assert!(!can(&e, ActionId::UpJump), "공중에서만");
    press(&mut e, ActionId::Jump);
    press(&mut e, ActionId::UpJump);
    assert!(e.world.player.vy > 900.0);
    assert!(!can(&e, ActionId::UpJump), "한 번만");
}

/// 윗점프 뒤에는 땅에 내려올 때까지 더 뛸 수 없다.
#[test]
fn no_jump_after_an_up_jump() {
    for class in ["basic", "adele"] {
        let cfg = Config::builtin(class, None, EnvDef::default()).unwrap();
        let mut e = SimEnv::new(Arc::new(cfg), 1);
        press(&mut e, ActionId::Jump);
        press(&mut e, ActionId::UpJump);
        assert!(!can(&e, ActionId::Jump), "{class}");
        let vx = e.world.player.vx;
        press(&mut e, ActionId::Jump);
        assert_eq!(e.world.player.vx, vx, "{class}");
        wait_until(&mut e, 200, |e| e.world.player.grounded);
        assert!(can(&e, ActionId::Jump), "{class}");
    }
}

#[test]
fn tread_plunges_from_air() {
    let mut e = dummy();
    press(&mut e, ActionId::Jump);
    press(&mut e, ActionId::UpJump);
    wait(&mut e, 20);
    let y = e.world.player.y;
    press(&mut e, ActionId::SubAttack);
    wait(&mut e, 28);
    assert!(y > 200.0 && e.world.player.grounded, "{y}");
    assert!(dealt(&e, "트레드 VI") > 0.0);
}

/// 크리에이션은 보유 에테르 100마다 검 2자루가 나간다.
#[test]
fn creation_scales_with_resource() {
    for (res, swords) in [(50.0, 0.0), (150.0, 2.0), (250.0, 4.0), (350.0, 6.0)] {
        let mut e = dummy();
        e.world.player.resource = res;
        e.world.player.stun = 0;
        let order = skill(&e, "order");
        e.world.player.cooldowns[order] = 1000;
        press(&mut e, ActionId::MainAttack);
        wait(&mut e, 6);
        let want = swords * 1020.0 / 5663.52;
        assert!((dealt(&e, "크리에이션 VI") - want).abs() < 1e-9, "{res}");
    }
}

#[test]
fn guard_activates_on_first_frame_and_lasts_60() {
    let mut e = dummy();
    press(&mut e, ActionId::Guard);
    assert_eq!(phase(&e), Some(SkillPhase::Active));
    // 발동한 프레임을 포함해 60프레임
    assert_eq!(e.world.player.iframe, 59);
    wait(&mut e, 30);
    assert!(!can(&e, ActionId::Guard), "쿨타임");
}

#[test]
fn burst_cancels_only_into_guard() {
    let mut e = dummy();
    press(&mut e, ActionId::Burst);
    let mut seen_recovery = false;
    for _ in 0..200 {
        let m = e.action_mask();
        for a in ActionId::ALL {
            let expect = matches!(a, ActionId::Idle | ActionId::Guard);
            assert_eq!(m[a as usize], expect, "{a:?} {:?}", e.world.player.act);
        }
        seen_recovery |= phase(&e) == Some(SkillPhase::Recovery);
        wait(&mut e, 1);
    }
    assert!(seen_recovery);
    press(&mut e, ActionId::Guard);
    assert_eq!(current(&e), Some("dike"));
}

#[test]
fn guard_removes_channel_damage() {
    let mut e = dummy();
    press(&mut e, ActionId::Burst);
    wait_until(&mut e, 600, |e| {
        current(e) == Some("maestro") && phase(e) == Some(SkillPhase::Active)
    });
    wait(&mut e, 40);
    press(&mut e, ActionId::Guard);
    let d = dealt(&e, "마에스트로");
    assert!(d > 0.0);
    wait(&mut e, 300);
    assert_eq!(dealt(&e, "마에스트로"), d);
}

/// 후딜이 `left`프레임 남았을 때 다시 공격을 누른다.
fn press_attack_at(left: u32) -> SimEnv {
    let mut e = divide_in_recovery();
    wait_until(&mut e, 60, |e| e.world.player.act.unwrap().left == left);
    press(&mut e, ActionId::MainAttack);
    e
}

#[test]
fn input_buffer_window_is_three_frames() {
    for left in 1..=3 {
        let mut e = press_attack_at(left);
        wait(&mut e, left - 1);
        assert_eq!(phase(&e), Some(SkillPhase::Startup), "left={left}");
    }
    let mut e = press_attack_at(4);
    wait(&mut e, 3);
    assert_eq!(phase(&e), None);
}

#[test]
fn mask_opens_in_buffer_window() {
    let mut e = divide_in_recovery();
    wait_until(&mut e, 60, |e| e.world.player.act.unwrap().left == 4);
    assert!(!can(&e, ActionId::MainAttack));
    wait(&mut e, 1);
    assert!(can(&e, ActionId::MainAttack));
    assert!(!can(&e, ActionId::Jump), "점프는 버퍼 대상이 아니다");
}

/// 크리에이션이 에테르 300 이상에서 최대이므로, 자동 오더는 400이 되어야 쓴다.
#[test]
fn auto_order_waits_for_a_full_gauge() {
    let mut e = dummy();
    e.world.player.resource = 399.0;
    wait(&mut e, 60);
    assert_eq!(skills::sword_count(&e.world), 0);
    e.world.player.resource = 400.0;
    e.world.player.stun = 5;
    wait(&mut e, 1);
    assert_eq!(skills::sword_count(&e.world), 0, "경직 중");
    wait(&mut e, 5);
    assert_eq!(skills::sword_count(&e.world), 2);
    assert_eq!(e.world.player.resource, 300.0);
}

/// 버프를 켜는 동안에는 크리에이션이 나가지 않으므로 검부터 채운다.
#[test]
fn burst_opens_with_as_many_swords_as_possible() {
    let mut e = dummy();
    e.world.player.resource = 400.0;
    press(&mut e, ActionId::Burst);
    wait_until(&mut e, 90, |e| current(e) == Some("grave"));
    assert!(skills::sword_count(&e.world) >= 4);
}

#[test]
fn order_replaces_the_oldest_swords_at_the_cap() {
    let mut e = dummy();
    put_swords(&mut e, 6, [0.0, 0.0]);
    for (k, s) in e.world.swords.iter_mut().flatten().enumerate() {
        s.life = 1000 + k as u32;
    }
    e.world.player.resource = 100.0;
    cast(&mut e, "order");
    let mut lives: Vec<_> = e.world.swords.iter().flatten().map(|s| s.life).collect();
    lives.sort();
    assert_eq!(lives.len(), 6);
    assert!(
        lives[0] > 1000 && lives[0] < 1004 && lives[4] > 3000,
        "{lives:?}"
    );
    e.world.add_buff(BuffInst {
        key: 0,
        damage_mult: 1.0,
        resource_gain_mult: 1.0,
        extra_swords: 2,
        left: 600,
    });
    e.world.player.resource = 100.0;
    wait(&mut e, 40);
    cast(&mut e, "order");
    assert_eq!(skills::sword_count(&e.world), 8);
}

/// 직접 플레이에서는 자동 오더를 끄고 키로 쓴다.
#[test]
fn manual_play_can_turn_auto_order_off() {
    let mut e = dummy();
    e.world.player.resource = 400.0;
    let off = InputFrame {
        skip_optional_rules: true,
        ..InputFrame::default()
    };
    for _ in 0..60 {
        e.tick(off);
    }
    assert_eq!(skills::sword_count(&e.world), 0);
    e.tick(InputFrame {
        skill: Some(skill(&e, "order") as u8),
        ..off
    });
    assert_eq!(skills::sword_count(&e.world), 2);
}

/// 오더로 끊으면 앞 스킬의 타격은 그대로 나가고 남은 동작만 83ms로 바뀐다.
#[test]
fn order_cuts_the_rest_of_the_motion() {
    // 스킬, 끊을 수 있는 프레임, 끊지 않았을 때의 길이
    for (id, from, full) in [
        ("divide", 2, 30),
        ("territory", 8, 24),
        ("marker", 18, 32),
        ("gathering", 4, 18),
        ("bloom", 8, 18),
    ] {
        let run = |at: Option<u32>| {
            let mut e = dummy();
            let x = [e.world.boss.actor.x, 100.0];
            put_swords(&mut e, 6, x);
            mark(&mut e);
            let (territory, divide) = (skill(&e, "territory"), skill(&e, "divide"));
            e.world.player.cooldowns[territory] = 0;
            e.world.player.empowered_cd[divide] = 9999;
            e.world.player.resource = 100.0;
            cast(&mut e, id);
            // 시전을 시작한 틱에 이미 1프레임이 지났다
            let mut f = 1;
            while current(&e).is_some() {
                if Some(f) == at {
                    cast(&mut e, "order");
                } else {
                    wait(&mut e, 1);
                }
                f += 1;
            }
            wait(&mut e, 120);
            let name = &e.config().class.skills[skill(&e, id)].name;
            (f, dealt(&e, name), e.world.player.resource)
        };
        let (len, dmg, res) = run(None);
        assert_eq!((len, res >= 100.0), (full, true), "{id}");
        assert!(dmg > 0.0, "{id}");
        let (cut_len, cut_dmg, res) = run(Some(from));
        assert!(
            cut_len <= (from + 6).max(8) && cut_len < len,
            "{id}: {cut_len}"
        );
        assert!(close(cut_dmg, dmg), "{id}: {cut_dmg} {dmg}");
        assert!(res < 100.0, "{id}");
        // 너무 이르면 오더가 나가지 않는다
        assert_eq!(run(Some(from - 1)).0, len, "{id}");
    }
}

/// 게더링→블로섬 매크로 도중에도 오더로 끊을 수 있고, 남은 단계는 이어진다.
#[test]
fn order_cut_keeps_the_sequence_going() {
    let run = |order: bool| {
        let mut e = dummy();
        let x = [e.world.boss.actor.x, 100.0];
        put_swords(&mut e, 6, x);
        mark(&mut e);
        e.world.player.resource = 100.0;
        press(&mut e, ActionId::Combo);
        wait_until(&mut e, 60, |e| {
            current(e) == Some("gathering") && phase(e) == Some(SkillPhase::Active)
        });
        if order {
            cast(&mut e, "order");
        }
        let mut f = 0;
        while e.world.player.act.is_some() {
            wait(&mut e, 1);
            f += 1;
        }
        wait(&mut e, 100);
        assert!(dealt(&e, "블로섬 VI") > 0.0);
        f
    };
    assert!(run(true) + 5 < run(false));
}

/// 계획서의 비율표와 JSON에서 계산한 값이 같은지.
#[test]
fn damage_ratios_match_source_table() {
    let cfg = Config::default_adele_hilla();
    let mut found = std::collections::BTreeMap::<&str, Vec<f64>>::new();
    for s in &cfg.class.skills {
        let end = s.hold.iter().flat_map(|h| &h.end_effects);
        for e in s.effects.iter().chain(end) {
            let mut add = |d: &Dmg| {
                found
                    .entry(&cfg.sources[d.src as usize])
                    .or_default()
                    .push(d.base)
            };
            match e {
                Effect::Damage { dmg, empowered, .. } => {
                    add(dmg);
                    if let Some(x) = empowered {
                        add(&x.dmg);
                    }
                }
                Effect::PerSwordDamage { dmg, .. }
                | Effect::GatherSwords { dmg, .. }
                | Effect::Shards { dmg, .. }
                | Effect::SummonSwords { dmg, .. } => add(dmg),
                Effect::Field { dmg, count, .. } => {
                    let mut d = dmg.clone();
                    d.base *= *count as f64;
                    add(&d);
                }
                _ => {}
            }
        }
    }
    let total = |n: &str| found[n].iter().sum::<f64>();
    // 원본 수치 (타당 % × 타수 × 최종 데미지)
    for (name, want) in [
        ("디바이드 VI", 874.0 * 6.0 * 1.08),
        ("강화 디바이드", 660.0 * 21.0 * 1.08),
        ("트레드 VI", 815.0 * 6.0 * 1.08),
        ("오더 VI", 800.0 * 2.0),
        ("크리에이션 VI", 1020.0 * 2.0),
        ("샤드 VI", 320.0 * 15.0),
        ("테리토리 VI", 1275.0 * 60.0 * 1.04),
        ("게더링 VI", 1190.0 * 4.0),
        ("블로섬 VI", 1270.0 * 8.0),
        ("루인", (1012.0 * 72.0 + 1485.0 * 72.0) * 1.6),
        ("마커 VI", 2900.0 * 6.0),
        ("그레이브", 220.0 * 10.0),
        ("스콜", 700.0 * 12.0),
        ("리스토어", 1980.0 * 30.0 * 1.6),
        ("에테르 뤼페", 1225.0 * 350.0 + 942.0 * 195.0),
        ("마에스트로", 1370.0 * (290.0 + 14.0 * 57.0)),
        ("아인하이트", 5390.0 * 15.0 * 22.0),
        ("스틱스", 1530.0 * 8.0),
        ("솔 헤카테", 855.0 * 24.0),
    ] {
        let want = want / 5663.52;
        assert!(
            close(total(name), want),
            "{name}: {} != {want}",
            total(name)
        );
    }
}

#[test]
fn empowered_divide_every_six_seconds() {
    let mut e = dummy();
    e.world.player.resource = 0.0;
    let mut hits = 0;
    let mut last = 0.0;
    let mut frames = vec![];
    for f in 0..800 {
        press(&mut e, ActionId::MainAttack);
        let d = dealt(&e, "강화 디바이드");
        if d > last {
            hits += 1;
            frames.push(f);
            last = d;
        }
    }
    assert_eq!(hits, 3, "{frames:?}");
    assert!(frames.windows(2).all(|w| w[1] - w[0] >= 360));
}

/// 좌표 `at`에 멈춰 있는 피해 없는 검 `n`개.
fn put_swords(e: &mut SimEnv, n: usize, at: [f32; 2]) {
    e.world.player.resource = 0.0;
    // 게더링→블로섬 매크로에서 테리토리를 뺀다
    let territory = skill(e, "territory");
    e.world.player.cooldowns[territory] = 9999;
    for s in &mut e.world.swords[..n] {
        *s = Some(Sword {
            x: at[0],
            y: at[1],
            life: 9999,
            timer: 9999,
            interval: 68,
            ..Sword::default()
        });
    }
}

fn summon_all(e: &mut SimEnv) {
    for _ in 0..3 {
        e.world.player.resource = 100.0;
        cast(e, "order");
        wait(e, 40);
    }
    assert_eq!(skills::sword_count(&e.world), 6);
    let territory = skill(e, "territory");
    e.world.player.cooldowns[territory] = 9999;
}

const BLOOM: f64 = 1270.0 * 8.0 / 5663.52;
const GATHER: f64 = 1190.0 * 4.0 / 5663.52;

fn mark(e: &mut SimEnv) {
    e.world.boss.mark_left = 36_000;
}

#[test]
fn bloom_scales_with_swords_and_needs_one() {
    let e = {
        let mut e = dummy();
        e.world.player.resource = 0.0;
        e
    };
    assert!(!can(&e, ActionId::Combo), "검이 없으면 사용 불가");
    for (n, times) in [(1, 1.0), (6, 4.75)] {
        let mut e = dummy();
        let at = [e.world.boss.actor.x, 100.0];
        put_swords(&mut e, n, at);
        cast(&mut e, "bloom");
        wait(&mut e, 70);
        assert_eq!(dealt(&e, "블로섬 VI"), 0.0, "아직 터지지 않음");
        wait(&mut e, 15);
        assert!(close(dealt(&e, "블로섬 VI"), BLOOM * times));
    }
}

/// 흩어진 검은 제자리에서 터지므로, 보스 근처에 있는 검만 맞는다.
#[test]
fn bloom_only_hits_near_each_sword() {
    let mut e = dummy();
    let bx = e.world.boss.actor.x;
    put_swords(&mut e, 6, [bx - 201.0, 100.0]);
    for s in e.world.swords[..2].iter_mut().flatten() {
        s.x = bx - 199.0;
    }
    cast(&mut e, "bloom");
    wait(&mut e, 90);
    assert!(close(dealt(&e, "블로섬 VI"), BLOOM * 1.75));
}

/// 그레이브 표식이 있으면 검이 보스에게 모여 블로섬이 모두 맞는다.
#[test]
fn gathering_brings_every_sword_to_the_marked_boss() {
    let mut e = dummy();
    let bx = e.world.boss.actor.x;
    e.world.player.x = bx - 450.0;
    put_swords(&mut e, 6, [bx + 400.0, 100.0]);
    mark(&mut e);
    press(&mut e, ActionId::Combo);
    wait(&mut e, 110);
    assert!(close(dealt(&e, "게더링 VI"), GATHER * 6.0));
    assert!(close(dealt(&e, "블로섬 VI"), BLOOM * 4.75));
}

/// 표식이 없으면 플레이어에게 모이므로, 보스와 떨어져 있으면 블로섬이 빗나간다.
#[test]
fn unmarked_gathering_returns_to_the_player() {
    for (dist, times) in [(450.0, 0.0), (190.0, 4.75)] {
        let mut e = dummy();
        let bx = e.world.boss.actor.x;
        e.world.player.x = bx - dist;
        put_swords(&mut e, 6, [bx + 400.0, 100.0]);
        press(&mut e, ActionId::Combo);
        wait(&mut e, 20);
        assert_eq!(e.world.swords[0].unwrap().x, bx - dist);
        wait(&mut e, 90);
        assert!(
            close(dealt(&e, "게더링 VI"), GATHER * 6.0),
            "길목의 보스는 맞는다"
        );
        assert!(close(dealt(&e, "블로섬 VI"), BLOOM * times), "{dist}");
    }
}

#[test]
fn returning_swords_cannot_bloom() {
    let mut e = dummy();
    let at = [e.world.boss.actor.x, 100.0];
    put_swords(&mut e, 6, at);
    for s in e.world.swords[..3].iter_mut().flatten() {
        s.gather = Some([0.0, 100.0]);
    }
    cast(&mut e, "bloom");
    wait(&mut e, 90);
    assert!(close(dealt(&e, "블로섬 VI"), BLOOM * 2.5), "세 자루만 터짐");
}

/// 모이고 터지는 동안에는 검의 지속시간이 줄지 않는다.
#[test]
fn sword_life_pauses_during_gathering_and_bloom() {
    let mut e = dummy();
    let at = [e.world.boss.actor.x, 100.0];
    put_swords(&mut e, 1, at);
    mark(&mut e);
    let life = |e: &SimEnv| e.world.swords[0].unwrap().life;
    press(&mut e, ActionId::Combo);
    wait(&mut e, 180);
    let paused = 181 - (9999 - life(&e));
    assert!((100..=130).contains(&paused), "{paused}");
}

/// 평소의 검은 보스를 뚫고 나갔다 돌아온다. 그래서 바로 쓴 블로섬은 일부만 맞고,
/// 게더링을 먼저 쓰면 항상 전부 맞는다. 검의 타격 간격은 그대로다.
#[test]
fn swords_swing_out_so_gathering_first_pays_off() {
    let (mut alone, mut combo) = (0.0, 0.0);
    for start in 0..17 {
        for with in [false, true] {
            let mut e = dummy();
            summon_all(&mut e);
            wait(&mut e, 100 + start * 4);
            mark(&mut e);
            if with {
                press(&mut e, ActionId::Combo);
            } else {
                cast(&mut e, "bloom");
            }
            wait(&mut e, 120);
            let d = dealt(&e, "블로섬 VI");
            if with {
                assert!(close(d, BLOOM * 4.75), "{start}: {d}");
                combo += d;
            } else {
                alone += d;
            }
        }
    }
    let ratio = alone / combo;
    assert!((0.3..0.6).contains(&ratio), "{ratio}");

    let mut e = dummy();
    summon_all(&mut e);
    let mut hits = vec![];
    let mut far: f32 = 0.0;
    for f in 0..900 {
        let before = dealt(&e, "오더 VI");
        wait(&mut e, 1);
        let s = e.world.swords[0];
        if f > 200 {
            far = far.max((s.unwrap().x - e.world.boss.actor.x).abs());
        }
        if dealt(&e, "오더 VI") > before {
            hits.push(f);
        }
    }
    assert!((350.0..=400.0).contains(&far), "{far}");
    assert!(hits.len() > 20);
}

fn casts(e: &mut SimEnv, a: ActionId, frames: u32) -> Vec<String> {
    let mut out = vec![];
    press(e, a);
    for _ in 0..frames {
        for ev in e.world.events.iter() {
            if let Event::SkillStarted { skill } = ev {
                out.push(e.config().class.skills[*skill as usize].id.clone());
            }
        }
        wait(e, 1);
    }
    out
}

#[test]
fn burst_runs_in_order_and_skips_cooldowns() {
    let mut e = dummy();
    let full = casts(&mut e, ActionId::Burst, 1700);
    let seq = e.config().class.skills[skill(&e, "burst")].sequence.clone();
    // 검이 없으면 블로섬은 건너뛴다
    let want: Vec<_> = seq
        .iter()
        .filter(|s| *s != "bloom" && *s != "gathering")
        .cloned()
        .collect();
    assert_eq!(full, want);
    // 게임의 시퀀스 기능처럼 버프는 거의 동작 없이 켜진다
    let mut e = dummy();
    press(&mut e, ActionId::Burst);
    wait_until(&mut e, 60, |e| current(e) == Some("grave"));
    assert_eq!(e.world.player.buffs.iter().flatten().count(), 5);

    let mut e = dummy();
    for id in ["maestro", "einheit", "ruin", "grave"] {
        let i = skill(&e, id);
        e.world.player.cooldowns[i] = 100_000;
    }
    let ran = casts(&mut e, ActionId::Burst, 1700);
    let want: Vec<_> = want
        .into_iter()
        .filter(|s| !["maestro", "einheit", "ruin", "grave"].contains(&s.as_str()))
        .collect();
    assert_eq!(ran, want);
}

#[test]
fn semi_burst_bundles_buffs_and_waits_for_ruin() {
    let mut e = dummy();
    assert_eq!(
        casts(&mut e, ActionId::SemiBurst, 400),
        ["grave", "styx", "storm", "marker", "ruin"]
    );
    let mut e = dummy();
    let ruin = skill(&e, "ruin");
    e.world.player.cooldowns[ruin] = 100;
    assert!(
        !can(&e, ActionId::SemiBurst),
        "루인이 없으면 낭비하지 않는다"
    );
    wait(&mut e, 100);
    assert!(can(&e, ActionId::SemiBurst));
}

#[test]
fn marker_hits_more_when_centered() {
    let hit = |offset: f32| {
        let mut e = dummy();
        e.world.player.x = e.world.boss.actor.x + offset;
        cast(&mut e, "marker");
        wait(&mut e, 80);
        (dealt(&e, "마커 VI") / 3.0723).round() as u32
    };
    assert!(hit(0.0) > hit(200.0));
    assert!(hit(200.0) > 0);
    assert_eq!(hit(400.0), 0);
}

/// 극딜과 준극딜에 묶여 나가는 스킬은 AI가 따로 고르는 행동에 없다.
#[test]
fn burst_skills_are_not_separate_actions() {
    let e = dummy();
    let cfg = e.config();
    for only in ["marker", "ruin", "einheit", "maestro"] {
        let i = Some(skill(&e, only) as u8);
        assert!(!cfg.slots.contains(&i), "{only}");
    }
    assert!(can(&e, ActionId::Burst) && can(&e, ActionId::SemiBurst));
}

/// AI도 페더로 디바이드를 끊고 물러난다.
#[test]
fn retreat_action_is_the_feather() {
    let mut e = divide_in_recovery();
    e.world.player.resource = 50.0;
    assert!(can(&e, ActionId::Retreat));
    press(&mut e, ActionId::Retreat);
    assert_eq!(current(&e), Some("feather"));
    let mut e = dummy();
    e.world.player.resource = 20.0;
    assert!(!can(&e, ActionId::Retreat), "에테르가 모자라다");
}

/// 직접 플레이는 시퀀스에 묶인 스킬도 하나씩 쓸 수 있고, 규칙은 액션으로 쓸 때와 같다.
#[test]
fn skills_can_be_cast_directly() {
    let mut e = dummy();
    cast(&mut e, "storm");
    assert_eq!(current(&e), Some("storm"));
    cast(&mut e, "infinite");
    assert_eq!(current(&e), Some("storm"), "시전 중에는 끊지 못한다");
    cast(&mut e, "dike");
    assert_eq!(current(&e), Some("dike"), "다이크는 언제나 끊는다");

    let (mut a, mut b) = (dummy(), dummy());
    press(&mut a, ActionId::MainAttack);
    cast(&mut b, "divide");
    assert!(a == b);
}

#[test]
fn automatic_and_unknown_skills_cannot_be_cast() {
    for id in ["creation", "shard"] {
        let e = dummy();
        assert!(!skills::can_cast(e.config(), &e.world, skill(&e, id) as u8));
    }
    let (mut a, mut b) = (dummy(), dummy());
    wait(&mut a, 1);
    b.tick(InputFrame {
        skill: Some(200),
        ..InputFrame::default()
    });
    assert!(a == b);
}

/// 쿨타임 감소 -6%, -5초와 -5%, -2초의 결과.
#[test]
fn cooldown_reduction_matches_the_game() {
    let raw: ClassDef = serde_json::from_str(include_str!("../../../data/actions.json")).unwrap();
    let boss = Config::default_adele_hilla().boss;
    let seconds = |percent, seconds, id: &str| {
        let mut c = raw.clone();
        c.cooldown_cut = Some(CooldownCut { percent, seconds });
        let c = Config::new(c, boss.clone(), EnvDef::default()).unwrap();
        c.class.skills[c.skill_index(id).unwrap()].cooldown as f64 / 60.0
    };
    for (id, more, less) in [
        ("maestro", 333.4, 340.0),
        ("ruefe", 107.8, 112.0),
        ("storm", 51.4, 55.0),
        ("bloom", 9.55, 12.25),
        ("gathering", 8.14, 9.7),
        ("feather", 5.64, 6.84),
        ("creation", 1.5, 1.5),
    ] {
        assert!((seconds(6.0, 5.0, id) - more).abs() < 0.02, "{id}");
        assert!((seconds(5.0, 2.0, id) - less).abs() < 0.02, "{id}");
    }
    // 이미 줄인 설정을 다시 읽어도 두 번 줄지 않는다
    let once = Config::default_adele_hilla();
    let twice = Config::new(once.class.clone(), once.boss.clone(), EnvDef::default()).unwrap();
    assert!(once == twice);
}

#[test]
fn maestro_ignores_attack_speed() {
    let mut e = dummy();
    cast(&mut e, "maestro");
    wait(&mut e, 441);
    assert_eq!(current(&e), Some("maestro"), "7.38초");
    wait(&mut e, 2);
    assert_eq!(current(&e), None);
}

/// 다이크는 누르는 동안 이어지고, 일찍 떼면 남은 1초마다 쿨타임 3.5초를 돌려받는다.
#[test]
fn guard_lasts_while_held() {
    let left = |e: &SimEnv| e.world.player.cooldowns[skill(e, "dike")];
    let mut tap = dummy();
    cast(&mut tap, "dike");
    wait(&mut tap, 30);
    assert_eq!(current(&tap), None);
    // 51.4초에서 9초분(31.5초)을 뺀 값
    assert!((19 * 60..20 * 60).contains(&left(&tap)), "{}", left(&tap));

    let mut e = dummy();
    cast(&mut e, "dike");
    hold(&mut e, "dike", 300);
    assert_eq!(phase(&e), Some(SkillPhase::Active));
    assert_eq!(e.world.damage_mult(), 0.6);
    hold(&mut e, "dike", 320);
    assert_eq!(current(&e), None, "최대 10초");
    assert_eq!(e.world.damage_mult(), 1.0);
    assert_eq!(left(&e), 3084 - 621);

    // RL은 가드 액션을 계속 고르면 유지된다
    let mut e = dummy();
    for _ in 0..30 {
        assert!(can(&e, ActionId::Guard));
        e.step(ActionId::Guard);
    }
    assert_eq!(current(&e), Some("dike"));
    e.step(ActionId::Idle);
    assert_eq!(phase(&e), Some(SkillPhase::Recovery));
    assert!(!can(&e, ActionId::Guard));
}

/// 에테르 뤼페는 손을 떼면 바로 마무리 타격으로 넘어가고, 유지하는 동안 게더링과 블로섬을 쓸 수 있다.
#[test]
fn ruefe_releases_early_and_allows_sword_skills() {
    let run = |frames: u32| {
        let mut e = dummy();
        cast(&mut e, "ruefe");
        hold(&mut e, "ruefe", frames);
        wait(&mut e, 80);
        dealt(&e, "에테르 뤼페")
    };
    let finish = 942.0 * 13.0 * 15.0 / 5663.52;
    let full = finish + 1225.0 * 350.0 / 5663.52;
    assert!(close(run(260), full), "{} {full}", run(260));
    let short = run(60);
    assert!(short > finish && short < full * 0.7, "{short}");

    let mut e = dummy();
    cast(&mut e, "ruefe");
    hold(&mut e, "ruefe", 30);
    let at = [e.world.boss.actor.x, 100.0];
    put_swords(&mut e, 6, at);
    cast(&mut e, "gathering");
    assert_eq!(current(&e), Some("ruefe"));
    assert!(dealt(&e, "게더링 VI") > 0.0);
    assert!(!skills::can_cast(
        e.config(),
        &e.world,
        skill(&e, "storm") as u8
    ));
}

/// 스톰은 검 2자루마다 타수가 늘고, 검이 없어도 최소 2타는 나간다.
#[test]
fn storm_scales_with_swords() {
    let run = |n: usize| {
        let mut e = dummy();
        for s in &mut e.world.swords[..n] {
            *s = Some(Sword {
                x: 0.0,
                y: 0.0,
                speed: 0.0,
                life: 9999,
                timer: 9999,
                interval: 60,
                base: 0.0,
                src: 0,
                ..Sword::default()
            });
        }
        cast(&mut e, "storm");
        wait(&mut e, 60);
        dealt(&e, "스톰")
    };
    let one = run(0);
    assert!(one > 0.0);
    for (n, times) in [(2, 1.0), (3, 1.0), (4, 2.0), (6, 3.0), (8, 4.0)] {
        assert!(close(run(n), one * times), "{n}");
    }
}

#[test]
fn feather_cancels_divide_backwards() {
    let mut e = divide_in_recovery();
    e.world.player.resource = 50.0;
    let (x, facing) = (e.world.player.x, e.world.player.facing);
    cast(&mut e, "feather");
    assert_eq!(current(&e), Some("feather"));
    assert_eq!(e.world.player.resource, 20.0);
    let back = (x - e.world.player.x) * facing;
    assert!(
        (419.0..421.0).contains(&back),
        "누른 프레임에 바로 옮겨 간다: {back}"
    );
    wait(&mut e, 16);
    assert_eq!(current(&e), Some("feather"), "동작은 0.3초 이어진다");
    wait(&mut e, 3);
    let back = (x - e.world.player.x) * facing;
    assert!((419.0..421.0).contains(&back), "{back}");
    assert_eq!(e.world.player.facing, facing);
}

#[test]
fn feather_stops_at_the_wall() {
    let mut e = dummy();
    let hw = e.config().class.body.width * 0.5;
    e.world.player.x = 100.0;
    e.world.player.facing = 1.0;
    e.world.player.resource = 50.0;
    cast(&mut e, "feather");
    assert_eq!(e.world.player.x, hw);
}

#[test]
fn nova_has_two_charges() {
    let mut e = dummy();
    let nova = skill(&e, "erda_nova") as u8;
    let ready = |e: &SimEnv| skills::can_cast(e.config(), &e.world, nova);
    cast(&mut e, "erda_nova");
    assert!(!ready(&e));
    wait(&mut e, 60);
    assert!(ready(&e), "두 번째 충전");
    cast(&mut e, "erda_nova");
    wait(&mut e, 60);
    assert!(!ready(&e));
    // 100초 → 94초 - 5초 = 89초마다 하나씩 찬다
    wait(&mut e, 89 * 60 - 120);
    assert!(ready(&e));
}

/// 상시 버프가 켜져 있을 때만 추가 공격이 나간다.
#[test]
fn buff_procs_need_their_buff() {
    let run = |buff: Option<&str>| {
        let mut e = dummy();
        if let Some(b) = buff {
            cast(&mut e, b);
            wait(&mut e, 60);
        }
        press(&mut e, ActionId::MainAttack);
        wait(&mut e, 40);
        (
            dealt(&e, "오라 웨폰 검기") > 0.0,
            dealt(&e, "매직 서킷 스톰") > 0.0,
        )
    };
    assert_eq!(run(None), (false, false));
    assert_eq!(run(Some("aura_weapon")), (true, false));
    assert_eq!(run(Some("overdrive")), (false, true));
}

#[test]
fn blink_teleports_from_the_ground() {
    let mut e = dummy();
    let x = e.world.player.x;
    cast(&mut e, "blink");
    assert_ne!(e.world.player.x, x);
    assert!((20.0..=1772.0).contains(&e.world.player.x));
    assert_eq!(e.world.player.float_left, 0);
}

/// 점프한 뒤 블링크를 누르고 있는 상태로 만든다.
fn floating() -> SimEnv {
    let mut e = dummy();
    press(&mut e, ActionId::Jump);
    wait(&mut e, 15);
    let i = skill(&e, "blink") as u8;
    e.tick(InputFrame {
        skill: Some(i),
        ..FLOAT
    });
    e
}
const FLOAT: InputFrame = InputFrame {
    move_dir: 0,
    crouch: false,
    trigger: None,
    skill: None,
    hold: None,
    float: true,
    skip_optional_rules: false,
};

#[test]
fn blink_floats_in_the_air_while_held() {
    let mut e = floating();
    let (x, y) = (e.world.player.x, e.world.player.y);
    assert!(y > 50.0);
    assert!(!can(&e, ActionId::Jump), "떠 있는 동안 점프 불가");
    for _ in 0..60 {
        e.tick(FLOAT);
    }
    assert_eq!((e.world.player.x, e.world.player.y), (x, y));
    // 천천히 움직이고 공격도 할 수 있다
    for _ in 0..60 {
        e.tick(InputFrame {
            move_dir: 1,
            ..FLOAT
        });
    }
    assert!((e.world.player.x - x - 80.0).abs() < 1.0);
    let before = e.world.boss.hp;
    let divide = skill(&e, "divide") as u8;
    e.tick(InputFrame {
        skill: Some(divide),
        ..FLOAT
    });
    for _ in 0..30 {
        e.tick(FLOAT);
    }
    assert!(e.world.boss.hp < before);
    assert_eq!(e.world.player.y, y);
    // 모두 합쳐 5초가 지나면 떨어진다
    for _ in 0..145 {
        e.tick(FLOAT);
    }
    assert_eq!(e.world.player.y, y);
    for _ in 0..60 {
        e.tick(FLOAT);
    }
    assert!(e.world.player.grounded);
    assert!(e.world.player.cooldowns[skill(&e, "blink")] > 0);
}

#[test]
fn releasing_blink_ends_the_float() {
    let mut e = floating();
    let y = e.world.player.y;
    wait(&mut e, 5);
    assert!(e.world.player.y < y);
    // 다시 눌러도 이어지지 않는다
    e.tick(FLOAT);
    assert_eq!(e.world.player.float_left, 0);
}
