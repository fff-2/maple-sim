use serde_json::Value;
use sim_core::{scripted::full_dps_action, Config, Outcome, SimEnv, MAX_SOURCES, NUM_ACTIONS};
use std::sync::Arc;
use wasm_viewer::{DuelSim, Sim};

fn new_sim(seed: u32) -> Sim {
    Sim::new(seed, "adele").unwrap()
}

fn parse(s: String) -> Value {
    serde_json::from_str(&s).unwrap()
}

fn len(v: &Value) -> usize {
    v.as_array().unwrap().len()
}

#[test]
fn policy_ticks_match_env_steps() {
    let cfg = Arc::new(Config::default_adele_hilla());
    for seed in 0..4 {
        let mut env = SimEnv::new(cfg.clone(), seed as u64);
        let mut sim = new_sim(seed);
        while env.outcome == Outcome::Running {
            env.step(full_dps_action(&env));
            for _ in 0..cfg.env.frame_skip {
                sim.tick_policy();
            }
            assert_eq!(
                sim.snapshot(),
                serde_json::to_string(&env.snapshot()).unwrap(),
                "seed {seed}, frame {}",
                env.world.frame
            );
        }
        assert!(env.world.frame > 600, "너무 일찍 끝나 비교가 의미 없음");
    }
}

#[test]
fn reset_and_manual_tick_restart_the_policy_decision() {
    let mut a = new_sim(3);
    for _ in 0..5 {
        a.tick_policy();
    }
    a.reset(3);
    let mut b = new_sim(3);
    for _ in 0..400 {
        a.tick_policy();
        b.tick_policy();
    }
    assert_eq!(a.snapshot(), b.snapshot());

    let mut sim = new_sim(3);
    sim.tick_policy();
    sim.tick(0, false, -1, -1, -1, false);
    let mask = sim.mask();
    sim.tick_policy();
    assert_eq!(mask[1..3], [1, 1]);
    // 다시 첫 프레임부터 판단하므로 이동이 바로 들어간다.
    assert_ne!(parse(sim.snapshot())["player"]["vx"], 0.0);
}

#[test]
fn json_has_the_documented_shape() {
    let mut sim = new_sim(1);
    assert_eq!(sim.mask().len(), NUM_ACTIONS);
    let skills = Config::default_adele_hilla().class.skills.len();
    assert_eq!(sim.skill_cooldowns(), vec![0; skills]);
    assert_eq!(sim.skill_mask().len(), skills);

    // 디바이드를 눌러 시전 중 히트박스와 이벤트를 확인한다.
    sim.tick(0, false, 5, -1, -1, false);
    let started = parse(sim.events());
    assert!(started
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["type"] == "skill_started"));
    let boxes = parse(sim.debug_boxes());
    for k in ["player", "boss", "skill"] {
        for side in ["x0", "y0", "x1", "y1"] {
            assert!(boxes[k][side].is_number(), "{k}.{side}");
        }
    }
    assert_eq!(len(&boxes["minions"]), 0);

    let snap = parse(sim.snapshot());
    assert_eq!(snap["frame"], 1);
    assert_eq!(len(&snap["damage_by_source"]), MAX_SOURCES);

    let class = parse(sim.class_json());
    let actions = parse(sim.actions_json());
    assert_eq!(len(&actions), NUM_ACTIONS);
    for (i, a) in actions.as_array().unwrap().iter().enumerate() {
        assert_eq!(a["id"], i);
        let key = a["key"].as_str().unwrap();
        match a["skill"].as_u64() {
            Some(s) => assert_eq!(
                class["action_slots"][key],
                class["skills"][s as usize]["id"]
            ),
            None => assert!(class["action_slots"][key].is_null()),
        }
    }
    let cfg = Config::default_adele_hilla();
    assert_eq!(len(&class["skills"]), cfg.class.skills.len());
    assert_eq!(
        len(&parse(sim.boss_json())["patterns"]),
        cfg.boss.patterns.len()
    );
    assert_eq!(len(&parse(sim.sources_json())), cfg.sources.len());
}

#[test]
fn events_stop_after_the_fight_ends() {
    let mut sim = new_sim(0);
    while parse(sim.snapshot())["outcome"] == "running" {
        sim.tick_policy();
    }
    let end = sim.snapshot();
    sim.tick(1, false, 5, -1, -1, false);
    assert_eq!(sim.events(), "[]");
    assert_eq!(sim.snapshot(), end);
}

#[test]
fn damage_mult_applies_from_the_next_reset() {
    let dealt = |sim: &mut Sim| {
        for _ in 0..60 {
            sim.tick_policy();
        }
        let s: serde_json::Value = serde_json::from_str(&sim.snapshot()).unwrap();
        s["boss_max_hp"].as_f64().unwrap() - s["boss"]["hp"].as_f64().unwrap()
    };
    let mut sim = new_sim(3);
    let base = dealt(&mut new_sim(3));
    assert!(base > 0.0);
    assert!(sim.set_damage_mult(2.0));
    assert_eq!(sim.damage_mult(), 1.0);
    assert!((dealt(&mut sim) - base).abs() < 1e-6);
    sim.reset(3);
    assert_eq!(sim.damage_mult(), 2.0);
    assert!((dealt(&mut sim) - 2.0 * base).abs() < 1e-6);
    assert!(!sim.set_damage_mult(0.0) && !sim.set_damage_mult(f64::NAN));
}

#[test]
fn cooldown_cut_applies_from_next_reset_and_keeps_the_multiplier() {
    let mut sim = new_sim(1);
    let storm = Config::default_adele_hilla().skill_index("storm").unwrap();
    assert!(sim.set_damage_mult(2.0));
    let before = sim.full_cooldowns()[storm];
    assert!(sim.set_cooldown_cut(0.0, 0.0));
    assert_eq!(sim.full_cooldowns()[storm], before);
    sim.reset(1);
    assert_eq!(sim.full_cooldowns()[storm], 3600);
    assert_eq!(sim.damage_mult(), 2.0);
    assert!(sim.set_cooldown_cut(5.0, 2.0) && sim.set_damage_mult(1.0));
    sim.reset(1);
    assert_eq!(sim.full_cooldowns()[storm], 3300);
    for (p, s) in [(-1.0, 0.0), (100.0, 0.0), (0.0, 20.0), (f64::NAN, 0.0)] {
        assert!(!sim.set_cooldown_cut(p, s), "{p} {s}");
    }
}

#[test]
fn class_can_be_chosen() {
    let ids: Vec<_> = parse(Sim::classes_json())
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(ids, ["basic", "adele"]);
    let mut s = new_sim(1);
    assert!(!s.set_class("nobody"));
    assert!(s.set_class("basic"));
    assert_eq!(parse(s.class_json())["id"], "adele", "다음 전투부터");
    s.reset(1);
    assert_eq!(parse(s.class_json())["id"], "basic");
    assert_eq!(s.skill_mask().len(), 3);
    assert!(Sim::new(1, "nobody").is_err());
}

#[test]
fn a_custom_boss_uses_only_the_patterns_it_is_given() {
    let mut boss = parse(new_sim(1).boss_json());
    for p in boss["patterns"].as_array_mut().unwrap() {
        let only = p["id"] == "green_wave";
        p["weight"] = (only as u32).into();
        if only {
            p["min_phase"] = 0.into();
        }
    }
    let mut sim = Sim::with_boss(1, "basic", &boss.to_string()).unwrap();
    let mut seen = 0;
    for _ in 0..1200 {
        sim.tick(0, false, -1, -1, -1, false);
        let actor = &parse(sim.snapshot())["boss"]["actor"];
        if actor["phase"] == "telegraph" {
            let used = actor["pattern"].as_u64().unwrap() as usize;
            assert_eq!(boss["patterns"][used]["id"], "green_wave");
            seen += 1;
        }
    }
    assert!(seen > 0);
    // 고치지 않은 보스면 보통 전투와 같다
    let mut plain = Sim::new(3, "basic").unwrap();
    let mut same = Sim::with_boss(3, "basic", &plain.boss_json()).unwrap();
    for _ in 0..900 {
        plain.tick_policy();
        same.tick_policy();
    }
    assert_eq!(plain.snapshot(), same.snapshot());
    assert!(Sim::with_boss(1, "basic", "{}").is_err());
}

/// 익스트림 모드는 다음 전투부터 적용되고, 직업이나 배율을 바꿔도 남으며, 끄면 원래 규칙으로 돌아간다.
#[test]
fn extreme_mode_makes_everything_hurt_more_and_threads_random() {
    let mist = |s: &Sim| {
        parse(s.boss_json())["mist"]["damage_per_second"]
            .as_f64()
            .unwrap()
    };
    // 공격, 투사체, 소환수의 공격, 영혼 조각의 피해를 차례로
    fn hits(v: &Value, out: &mut Vec<f64>) {
        match v {
            Value::Object(m) => {
                for (k, v) in m {
                    match v.as_f64() {
                        Some(d) if k == "damage" => out.push(d),
                        _ => hits(v, out),
                    }
                }
            }
            Value::Array(a) => a.iter().for_each(|v| hits(v, out)),
            _ => {}
        }
    }
    let all_hits = |s: &Sim| {
        let mut out = vec![];
        hits(&parse(s.boss_json()), &mut out);
        out
    };
    let mut sim = new_sim(1);
    let normal = mist(&sim);
    let normal_hits = all_hits(&sim);
    assert!(normal_hits.iter().filter(|d| **d > 0.0).count() >= 14);
    assert!(sim.set_level("extreme"));
    assert_eq!(mist(&sim), normal);
    assert!(sim.set_class("basic") && sim.set_damage_mult(1.5));
    sim.reset(1);
    assert!((mist(&sim) - normal * 3.0).abs() < 1e-6);
    for (hard, plain) in all_hits(&sim).iter().zip(&normal_hits) {
        assert!((hard - plain * 1.5).abs() < 1e-6, "{plain} → {hard}");
    }

    let mut plain = Sim::new(1, "basic").unwrap();
    let mut different = false;
    for _ in 0..1200 {
        sim.tick(0, false, -1, -1, -1, false);
        plain.tick(0, false, -1, -1, -1, false);
        let threads = |s: &Sim| parse(s.snapshot())["gimmick"].to_string();
        different |= threads(&sim) != threads(&plain);
    }
    assert!(different);

    sim.set_level("hard");
    sim.set_damage_mult(1.0);
    sim.reset(5);
    let same = Sim::new(5, "basic").unwrap();
    assert_eq!(sim.snapshot(), same.snapshot());
    assert_eq!(mist(&sim), normal);
    assert_eq!(all_hits(&sim), normal_hits);
}

/// 이지는 독 안개와 쓰러진 잔영의 피해가 없고 무적기 쿨타임이 10초다. 나머지 보스 수치는 하드와 같다.
#[test]
fn easy_mode_removes_poison_and_shortens_the_guard() {
    let guard = |s: &Sim, id: &str| {
        let class = parse(s.class_json());
        let skills = class["skills"].as_array().unwrap();
        skills.iter().find(|s| s["id"] == id).unwrap().clone()
    };
    let mut sim = new_sim(1);
    let hard = parse(sim.boss_json());
    assert!(!sim.set_level("normal"));
    assert!(sim.set_level("easy"));
    // 쿨타임 감소를 바꿔도 10초다. 다이크는 그대로 둔다.
    assert!(sim.set_class("adele"));
    sim.reset(1);
    assert!(guard(&sim, "dike")["cooldown"].as_u64().unwrap() > 3000);
    assert!(sim.set_class("basic") && sim.set_cooldown_cut(6.0, 5.0));
    sim.reset(1);
    assert_eq!(guard(&sim, "guard")["cooldown"], 600);
    let mut easy = parse(sim.boss_json());
    assert!(easy["mist"].is_null());
    let echo = |boss: &Value| boss["minions"][0]["downed_touch_damage"].as_f64().unwrap();
    assert!(echo(&hard) > 0.0 && echo(&easy) == 0.0);
    easy["mist"] = hard["mist"].clone();
    easy["minions"][0]["downed_touch_damage"] = hard["minions"][0]["downed_touch_damage"].clone();
    assert_eq!(easy, hard);
    for _ in 0..3000 {
        sim.tick_policy();
    }
    assert!(parse(sim.snapshot())["mists"]
        .as_array()
        .unwrap()
        .iter()
        .all(Value::is_null));

    assert!(sim.set_level("hard"));
    sim.reset(5);
    let mut same = new_sim(5);
    assert!(same.set_class("basic") && same.set_cooldown_cut(6.0, 5.0));
    same.reset(5);
    assert_eq!(sim.snapshot(), same.snapshot());
    assert_eq!(parse(sim.boss_json()), hard);
    assert_eq!(guard(&sim, "guard")["cooldown"], 3600);
}

/// 튜토리얼의 보스는 난이도와 배율을 바꾸지 않고, 되돌리면 처음과 똑같은 전투가 된다.
#[test]
fn a_changed_boss_keeps_the_settings_and_can_be_undone() {
    for level in ["easy", "hard", "extreme"] {
        let mut sim = new_sim(1);
        assert!(sim.set_class("basic") && sim.set_level(level) && sim.set_damage_mult(1.5));
        sim.reset(3);
        let (boss, snapshot) = (sim.boss_json(), sim.snapshot());
        let mut changed = parse(boss.clone());
        changed["spawn_x"] = 1500.into();
        assert!(!sim.set_boss("{}"));
        sim.reset(3);
        assert_eq!(sim.boss_json(), boss);
        assert!(sim.set_boss(&changed.to_string()));
        sim.reset(3);
        assert_eq!(parse(sim.boss_json())["spawn_x"], 1500.0);
        assert_eq!(sim.damage_mult(), 1.5);
        assert!(sim.set_boss(""));
        sim.reset(3);
        assert_eq!((sim.boss_json(), sim.snapshot()), (boss, snapshot));
    }
}

#[test]
fn the_duel_ai_was_trained_with_these_rules() {
    let file = include_bytes!("../../../web/ai/duel.bin");
    let policy = sim_core::duel_ai::DuelPolicy::from_bytes(file).unwrap();
    assert_eq!(policy.info().rules, DuelSim::rules(), "다시 학습해야 한다");
}

#[test]
fn the_duel_ai_beats_the_bot_and_needs_its_file() {
    let mut sim = DuelSim::new(0);
    assert!(!sim.set_pilot(0, 2, 14, 4, 1), "파일이 없으면 맡지 않는다");
    sim.load_ai(include_bytes!("../../../web/ai/duel.bin"))
        .unwrap();
    assert!(sim.set_pilot(0, 2, 14, 4, 1) && sim.set_pilot(1, 1, 20, 0, 2));
    for _ in 0..20_000 {
        sim.tick_play(0);
    }
    let snap: serde_json::Value = serde_json::from_str(&sim.snapshot()).unwrap();
    assert_eq!(snap["phase"], "done", "관전은 다음 경기로 넘어가지 않는다");
    assert_eq!(snap["winner"], 0);
}
