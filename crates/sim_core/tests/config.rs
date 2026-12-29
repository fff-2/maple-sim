use sim_core::*;

const CLASS: &str = include_str!("../../../data/actions.json");
const BOSS: &str = include_str!("../../../data/boss_verus_hilla.json");

fn load(class: &str, boss: &str) -> Result<Config, ConfigError> {
    Config::from_json(class, boss, EnvDef::default())
}

/// 한 곳만 바꾼 JSON이 거부되는지, 이유가 맞는지.
fn rejects(src: &str, from: &str, to: &str, reason: &str) {
    assert!(src.contains(from), "치환할 문자열이 없음: {from}");
    let edited = src.replacen(from, to, 1);
    let r = if src == CLASS {
        load(&edited, BOSS)
    } else {
        load(CLASS, &edited)
    };
    let msg = r.expect_err(reason).to_string();
    assert!(msg.contains(reason), "'{reason}' 없음: {msg}");
}

#[test]
fn defaults_load() {
    load(CLASS, BOSS).unwrap();
}

#[test]
fn bad_class_json_is_rejected() {
    rejects(
        CLASS,
        r#""guard": "dike""#,
        r#""guard": "nope""#,
        "없는 스킬 'nope'",
    );
    rejects(
        CLASS,
        r#""guard": "dike""#,
        r#""jump": "divide""#,
        "연결할 수 없음",
    );
    rejects(CLASS, r#""interval": 68"#, r#""interval": 0"#, "1 이상");
    rejects(
        CLASS,
        r#""max_swords": 6"#,
        r#""max_swords": 9"#,
        "max_swords",
    );
    rejects(CLASS, r#""recovery": 20"#, r#""recovry": 20"#, "recovry");
    rejects(CLASS, r#""percent": 874"#, r#""percent": -1"#, "양수");
    rejects(
        CLASS,
        r#"["territory", "gathering", "bloom"]"#,
        r#"["burst"]"#,
        "시퀀스 안에 시퀀스",
    );
    rejects(
        CLASS,
        r#""unit_percent": 5663.52"#,
        r#""unit_percent": 0"#,
        "unit_percent",
    );
}

#[test]
fn bad_boss_json_is_rejected() {
    rejects(BOSS, r#""frames": 9000"#, r#""frames": 0"#, "scythe");
    rejects(BOSS, r#""hp": 10000"#, r#""hp": 0"#, "hp");
    rejects(
        BOSS,
        r#""volley_cooldown": 192"#,
        r#""volley_cooldown": 60"#,
        "겹치거나",
    );
    rejects(
        BOSS,
        r#""follow_up": "bind_swing""#,
        r#""follow_up": "nope""#,
        "없는 패턴",
    );
    rejects(
        BOSS,
        r#""summon": "greed_echo""#,
        r#""summon": "nope""#,
        "없는 패턴 또는 소환수",
    );
    rejects(BOSS, r#""lifetime": 1140"#, r#""lifetime": 0"#, "lifetime");
    rejects(BOSS, "[0.75, 0.5, 0.25]", "[0.25, 0.5]", "phase_thresholds");
}

/// 새 직업은 코드 수정 없이 JSON만으로 추가할 수 있다.
#[test]
fn new_class_and_boss_need_only_json() {
    let mut class: serde_json::Value = serde_json::from_str(CLASS).unwrap();
    class["id"] = "warrior".into();
    class["action_slots"] = serde_json::json!({ "main_attack": "slash" });
    class["unit_percent"] = 5244.into();
    class["skills"] = serde_json::json!([{
        "id": "slash", "name": "베기", "startup": 3, "active": 2, "recovery": 10,
        "hitbox": { "front": 200, "back": 0, "up": 80, "down": 40 },
        "effects": [{ "type": "damage", "dmg": { "percent": 5244, "hits": 1 } }]
    }]);
    class["auto_rules"] = serde_json::json!([]);
    let mut boss: serde_json::Value = serde_json::from_str(BOSS).unwrap();
    boss["gimmick"] = serde_json::json!({ "type": "none" });
    boss["player_spawn_x"] = 1100.into();
    let cfg = load(&class.to_string(), &boss.to_string()).unwrap();
    let mut e = SimEnv::new(std::sync::Arc::new(cfg), 0);
    for _ in 0..4 {
        e.step(ActionId::MainAttack);
    }
    assert!(e.world.boss.hp < e.config().boss.hp);
    assert_eq!(e.obs().len(), OBS_DIM);
}
