//! JSON 로드, 문자열 참조 해석, 검증. 파일은 읽지 않고 문자열만 받는다.

use crate::types::*;
use std::fmt;

/// 내장 직업의 JSON. 새 직업은 여기에 한 줄 더한다. 첫 번째가 기본 직업이다.
const CLASSES: [&str; 2] = [
    include_str!("../../../data/class_basic.json"),
    include_str!("../../../data/actions.json"),
];
const DEFAULT_BOSS: &str = include_str!("../../../data/boss_verus_hilla.json");

#[derive(Debug)]
pub enum ConfigError {
    Json(serde_json::Error),
    Invalid(String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ConfigError::Json(e) => write!(f, "JSON 오류: {e}"),
            ConfigError::Invalid(m) => write!(f, "설정 오류: {m}"),
        }
    }
}

impl std::error::Error for ConfigError {}

impl From<serde_json::Error> for ConfigError {
    fn from(e: serde_json::Error) -> Self {
        ConfigError::Json(e)
    }
}

/// 검증을 마친 설정. 문자열 참조는 인덱스로 풀려 있다.
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub class: ClassDef,
    pub boss: BossDef,
    pub env: EnvDef,
    /// 액션 → 스킬 인덱스
    pub slots: [Option<u8>; NUM_ACTIONS],
    /// 스킬별 시퀀스 (스킬 인덱스)
    pub sequences: Vec<Vec<u8>>,
    /// 스킬별 `requires` (스킬 인덱스)
    pub requires: Vec<Vec<u8>>,
    /// 스킬별 `cancels`, `during` (스킬 인덱스)
    pub cancels: Vec<Vec<u8>>,
    pub during: Vec<Vec<u8>>,
    /// 스킬별 `cut_by`: (끊는 스킬, 시작 프레임)
    pub cuts: Vec<Vec<(u8, u32)>>,
    /// `auto_rules`와 같은 순서의 스킬 인덱스
    pub auto_skills: Vec<u8>,
    /// `auto_rules`와 같은 순서의 `while_buff`
    pub auto_buffs: Vec<Option<u8>>,
    /// 데미지 집계 이름
    pub sources: Vec<String>,
}

fn bad<T>(msg: impl Into<String>) -> Result<T, ConfigError> {
    Err(ConfigError::Invalid(msg.into()))
}

fn ensure(ok: bool, msg: impl FnOnce() -> String) -> Result<(), ConfigError> {
    if ok {
        Ok(())
    } else {
        Err(ConfigError::Invalid(msg()))
    }
}

/// 0보다 큰 유한한 수. NaN도 걸러낸다.
fn pos(v: f64) -> bool {
    v.is_finite() && v > 0.0
}

fn unit(v: f32) -> bool {
    (0.0..=1.0).contains(&v)
}

impl Config {
    /// 기본 구성: 아델 × 진 힐라
    pub fn default_adele_hilla() -> Self {
        Self::builtin("adele", None, EnvDef::default()).expect("내장 설정은 테스트로 검증된다")
    }

    /// 고를 수 있는 직업
    pub fn classes() -> Vec<ClassDef> {
        CLASSES
            .iter()
            .map(|json| serde_json::from_str(json).expect("내장 설정은 테스트로 검증된다"))
            .collect()
    }

    /// 내장 직업 × 진 힐라. `cut`이 없으면 직업 JSON의 쿨타임 감소를 쓴다.
    pub fn builtin(
        class_id: &str,
        cut: Option<CooldownCut>,
        env: EnvDef,
    ) -> Result<Self, ConfigError> {
        let Some(mut class) = Self::classes().into_iter().find(|c| c.id == class_id) else {
            return bad(format!("없는 직업 '{class_id}'"));
        };
        if cut.is_some() {
            class.cooldown_cut = cut;
        }
        Self::new(class, serde_json::from_str(DEFAULT_BOSS)?, env)
    }

    pub fn from_json(class: &str, boss: &str, env: EnvDef) -> Result<Self, ConfigError> {
        Self::new(
            serde_json::from_str(class)?,
            serde_json::from_str(boss)?,
            env,
        )
    }

    pub fn new(mut class: ClassDef, mut boss: BossDef, env: EnvDef) -> Result<Self, ConfigError> {
        validate_class(&class)?;
        for v in [env.mist_damage, env.downed_damage].into_iter().flatten() {
            ensure(unit(v), || "mist_damage와 downed_damage는 0~1".into())?;
        }
        if let (Some(v), Some(mist)) = (env.mist_damage, &mut boss.mist) {
            mist.damage_per_second = v;
        }
        if env.no_mist {
            boss.mist = None;
        }
        if let Some(v) = env.downed_damage {
            let falls = |m: &&mut MinionDef| m.downed_touch_damage > 0.0;
            for m in boss.minions.iter_mut().filter(falls) {
                m.downed_touch_damage = v;
            }
        }
        ensure(env.hit_damage >= 0.0 && env.hit_damage.is_finite(), || {
            "hit_damage는 0 이상".into()
        })?;
        strengthen(&mut boss, env.hit_damage);
        validate_boss(&boss)?;
        ensure(env.frame_skip >= 1, || "frame_skip은 1 이상".into())?;

        ensure(pos(env.damage_mult), || "damage_mult는 양수".into())?;
        ensure((0.0..=1.0).contains(&env.random_threads), || {
            "random_threads는 0~1".into()
        })?;
        let gamma = env.reward.shaping_gamma;
        ensure(gamma > 0.0 && gamma <= 1.0, || {
            "shaping_gamma는 0 초과 1 이하".into()
        })?;
        link_patterns(&mut boss)?;
        if let Some(cut) = class.cooldown_cut.take() {
            for s in class.skills.iter_mut().filter(|s| !s.no_cooldown_cut) {
                s.cooldown = reduced_cooldown(s.cooldown, &cut);
                if let Some(c) = &mut s.charges {
                    c.recharge = reduced_cooldown(c.recharge, &cut);
                }
            }
        }
        if let Some(frames) = env.guard_cooldown {
            ensure(frames > 0, || "guard_cooldown은 1 이상".into())?;
            let id = class.action_slots.get(&ActionId::Guard);
            let plain = |s: &&mut SkillDef| Some(&s.id) == id && s.hold.is_none();
            for s in class.skills.iter_mut().filter(plain) {
                s.cooldown = frames;
            }
        }

        let find = |id: &str, whence: &str| -> Result<u8, ConfigError> {
            match class.skills.iter().position(|s| s.id == id) {
                Some(i) => Ok(i as u8),
                None => bad(format!("{whence}: 없는 스킬 '{id}'")),
            }
        };

        let mut slots = [None; NUM_ACTIONS];
        for (action, id) in &class.action_slots {
            ensure(action.is_skill(), || {
                format!("{action:?}에는 스킬을 연결할 수 없음")
            })?;
            slots[*action as usize] = Some(find(id, "action_slots")?);
        }

        let mut sequences = Vec::with_capacity(class.skills.len());
        for s in &class.skills {
            let mut seq = Vec::with_capacity(s.sequence.len());
            for id in &s.sequence {
                let i = find(id, &s.id)?;
                ensure(class.skills[i as usize].sequence.is_empty(), || {
                    format!("{}: 시퀀스 안에 시퀀스 '{id}'", s.id)
                })?;
                seq.push(i);
            }
            sequences.push(seq);
        }

        let link = |ids: fn(&SkillDef) -> &Vec<String>| {
            class
                .skills
                .iter()
                .map(|s| ids(s).iter().map(|id| find(id, &s.id)).collect())
                .collect::<Result<Vec<Vec<u8>>, _>>()
        };
        let requires = link(|s| &s.requires)?;
        let cancels = link(|s| &s.cancels)?;
        let during = link(|s| &s.during)?;
        let cuts = class
            .skills
            .iter()
            .map(|s| {
                s.cut_by
                    .iter()
                    .map(|c| {
                        let k = find(&c.skill, &s.id)?;
                        let by = &class.skills[k as usize];
                        ensure(by.startup == 0 && by.sequence.is_empty(), || {
                            format!(
                                "{}: cut_by '{}'는 바로 발동하는 스킬이어야 함",
                                s.id, c.skill
                            )
                        })?;
                        Ok((k, c.from))
                    })
                    .collect()
            })
            .collect::<Result<Vec<_>, ConfigError>>()?;
        for (s, d) in class.skills.iter().zip(&during) {
            ensure(
                d.iter().all(|&k| class.skills[k as usize].hold.is_some()),
                || format!("{}: during은 hold 스킬만 가리킬 수 있음", s.id),
            )?;
        }

        let mut auto_skills = Vec::with_capacity(class.auto_rules.len());
        let mut auto_buffs = Vec::with_capacity(class.auto_rules.len());
        for r in &class.auto_rules {
            let i = find(&r.skill, "auto_rules")?;
            let s = &class.skills[i as usize];
            ensure(s.sequence.is_empty(), || {
                format!("auto_rules: '{}'는 시퀀스", s.id)
            })?;
            ensure(s.cooldown > 0, || {
                format!("auto_rules: '{}'에 쿨타임이 필요함", s.id)
            })?;
            ensure(!r.require_in_range || s.hitbox.is_some(), || {
                format!("auto_rules: '{}'에 hitbox가 필요함", s.id)
            })?;
            auto_skills.push(i);
            auto_buffs.push(match &r.while_buff {
                Some(id) => Some(find(id, "while_buff")?),
                None => None,
            });
        }

        let mut sources: Vec<String> = Vec::new();
        let unit_percent = class.unit_percent;
        for s in &mut class.skills {
            let SkillDef {
                name,
                effects,
                hold,
                ..
            } = s;
            let end = hold.iter_mut().flat_map(|h| &mut h.end_effects);
            for e in effects.iter_mut().chain(end) {
                for_each_dmg(e, &mut |d| {
                    let label = d.label.as_deref().unwrap_or(name.as_str());
                    let idx = sources.iter().position(|x| x == label).unwrap_or_else(|| {
                        sources.push(label.to_string());
                        sources.len() - 1
                    });
                    d.src = idx as u8;
                    d.base = d.percent * d.hits as f64 * d.final_mult / unit_percent;
                });
            }
        }
        ensure(sources.len() <= MAX_SOURCES, || {
            format!("데미지 종류는 최대 {MAX_SOURCES}개")
        })?;

        Ok(Config {
            class,
            boss,
            env,
            slots,
            sequences,
            requires,
            cancels,
            during,
            cuts,
            auto_skills,
            auto_buffs,
            sources,
        })
    }

    pub fn skill_index(&self, id: &str) -> Option<usize> {
        self.class.skills.iter().position(|s| s.id == id)
    }
}

/// 5초 이하가 된 쿨타임은 초 감소를 받지 않고,
/// 10초 아래로는 1초당 5%씩만 줄며 5초 밑으로 내려가지 않는다.
fn reduced_cooldown(frames: u32, cut: &CooldownCut) -> u32 {
    const FLOOR: f64 = 5.0;
    const SOFT: f64 = 10.0;
    let hz = TICK_HZ as f64;
    let mut c = frames as f64 / hz * (1.0 - cut.percent / 100.0);
    if cut.seconds > 0.0 && c > FLOOR {
        let full = (c - SOFT).clamp(0.0, cut.seconds);
        c -= full;
        let rest = cut.seconds - full;
        if rest > 0.0 {
            c = c.min(SOFT) * (1.0 - 0.05 * rest);
        }
        c = c.max(FLOOR);
    }
    (c * hz).round() as u32
}

fn for_each_dmg(e: &mut Effect, f: &mut dyn FnMut(&mut Dmg)) {
    match e {
        Effect::Damage { dmg, empowered, .. } => {
            f(dmg);
            if let Some(emp) = empowered {
                f(&mut emp.dmg);
            }
        }
        Effect::PerSwordDamage { dmg, .. }
        | Effect::GatherSwords { dmg, .. }
        | Effect::Field { dmg, .. }
        | Effect::Shards { dmg, .. }
        | Effect::SummonSwords { dmg, .. } => f(dmg),
        Effect::Dash { .. }
        | Effect::Plunge { .. }
        | Effect::Iframe { .. }
        | Effect::DamageReduction { .. }
        | Effect::Buff { .. }
        | Effect::Mark { .. }
        | Effect::Blink { .. }
        | Effect::Teleport { .. }
        | Effect::Stance { .. }
        | Effect::Cleanse { .. }
        | Effect::Barrier { .. }
        | Effect::Bind { .. } => {}
    }
}

fn validate_class(c: &ClassDef) -> Result<(), ConfigError> {
    ensure(pos(c.unit_percent), || "unit_percent는 양수".into())?;
    ensure(
        pos(c.body.width as f64) && pos(c.body.height as f64),
        || "직업 body는 양수".into(),
    )?;
    ensure(
        c.cooldown_cut
            .as_ref()
            .is_none_or(|c| (0.0..100.0).contains(&c.percent) && (0.0..20.0).contains(&c.seconds)),
        || "cooldown_cut 범위 오류".into(),
    )?;
    ensure(pos(c.physics.gravity as f64), || "gravity는 양수".into())?;
    ensure(
        c.crouch_height > 0.0 && c.crouch_height <= c.body.height,
        || "crouch_height 범위 오류".into(),
    )?;
    ensure(
        c.resource.max.is_finite() && (0.0..=c.resource.max).contains(&c.resource.start),
        || "resource 범위 오류".into(),
    )?;
    ensure(
        c.resource.max == 0.0 || c.resource.regen_interval > 0,
        || "regen_interval은 1 이상".into(),
    )?;
    ensure(c.max_swords as usize <= MAX_SWORDS, || {
        format!("max_swords는 최대 {MAX_SWORDS}")
    })?;
    ensure(c.skills.len() <= MAX_SKILLS, || {
        format!("스킬은 최대 {MAX_SKILLS}개")
    })?;
    for (i, s) in c.skills.iter().enumerate() {
        let id = &s.id;
        ensure(c.skills[..i].iter().all(|o| o.id != *id), || {
            format!("스킬 id 중복 '{id}'")
        })?;
        ensure(s.cost >= 0.0 && s.cost <= c.resource.max, || {
            format!("{id}: cost 범위 오류")
        })?;
        ensure(
            !s.free_cast || (s.sequence.is_empty() && s.cooldown > 0),
            || format!("{id}: free_cast에는 쿨타임이 필요하고 시퀀스일 수 없음"),
        )?;
        if s.sequence.is_empty() {
            ensure(!s.effects.is_empty(), || format!("{id}: 효과가 없음"))?;
        } else {
            ensure(s.effects.is_empty() && s.cost == 0.0, || {
                format!("{id}: 시퀀스에는 effects/cost를 둘 수 없음")
            })?;
            ensure(s.cooldown > 0, || format!("{id}: 시퀀스에 쿨타임이 필요함"))?;
        }
        if let Some(h) = &s.hold {
            ensure(s.active > 0 && h.max >= s.active, || {
                format!("{id}: hold는 active 이상이어야 함")
            })?;
        }
        ensure(
            s.charges
                .as_ref()
                .is_none_or(|c| c.max > 0 && c.recharge > 0),
            || format!("{id}: charges는 1 이상"),
        )?;
        let end = s.hold.iter().flat_map(|h| &h.end_effects);
        for e in s.effects.iter().chain(end) {
            validate_effect(id, s, e)?;
        }
    }
    Ok(())
}

fn validate_effect(id: &str, s: &SkillDef, e: &Effect) -> Result<(), ConfigError> {
    let mut dmg_ok = true;
    for_each_dmg(&mut e.clone(), &mut |d| {
        dmg_ok &= pos(d.percent) && d.hits > 0 && pos(d.final_mult);
    });
    ensure(dmg_ok, || format!("{id}: 데미지 수치는 양수"))?;
    match e {
        Effect::Damage { .. } => ensure(s.hitbox.is_some(), || format!("{id}: hitbox가 필요함")),
        Effect::PerSwordDamage {
            range, delay, hold, ..
        } => ensure(*range > 0.0 && (1..=*hold).contains(delay), || {
            format!("{id}: range는 양수, delay는 1 이상 hold 이하")
        }),
        Effect::GatherSwords { speed, .. } => {
            ensure(s.hitbox.is_some(), || format!("{id}: hitbox가 필요함"))?;
            ensure(*speed > 0.0, || format!("{id}: speed는 양수"))
        }
        Effect::Field {
            interval,
            count,
            anchor,
            range,
            ..
        } => {
            ensure(*interval > 0 && *count > 0, || {
                format!("{id}: field interval/count는 1 이상")
            })?;
            ensure(*anchor == Anchor::Boss || *range > 0.0, || {
                format!("{id}: field range는 양수")
            })
        }
        Effect::Shards { count, .. } => ensure(*count > 0, || format!("{id}: count는 1 이상")),
        Effect::SummonSwords {
            count,
            life,
            interval,
            ..
        } => ensure(*count > 0 && *life > 0 && *interval > 0, || {
            format!("{id}: 검 소환 수치는 1 이상")
        }),
        Effect::Buff { frames, .. }
        | Effect::Mark { frames, .. }
        | Effect::Bind { frames, .. }
        | Effect::Dash { frames, .. }
        | Effect::Iframe { frames }
        | Effect::Stance { frames }
        | Effect::Cleanse { frames }
        | Effect::Barrier { frames, .. }
        | Effect::DamageReduction { frames, .. } => {
            ensure(*frames > 0, || format!("{id}: frames는 1 이상"))
        }
        Effect::Blink { float, float_speed } => ensure(*float > 0 && *float_speed >= 0.0, || {
            format!("{id}: float는 1 이상, float_speed는 0 이상")
        }),
        Effect::Teleport { distance } => ensure(distance.is_finite() && *distance != 0.0, || {
            format!("{id}: distance는 0이 아닌 수")
        }),
        Effect::Plunge { speed } => ensure(*speed > 0.0, || format!("{id}: speed는 양수")),
    }
}

fn validate_boss(b: &BossDef) -> Result<(), ConfigError> {
    ensure(pos(b.hp), || "보스 hp는 양수".into())?;
    ensure(b.time_limit_frames > 0, || {
        "time_limit_frames는 1 이상".into()
    })?;
    ensure(
        pos(b.arena_width as f64)
            && (0.0..=b.arena_width).contains(&b.spawn_x)
            && (0.0..=b.arena_width).contains(&b.player_spawn_x),
        || "맵 폭이 잘못됐거나 스폰 위치가 맵 밖".into(),
    )?;
    ensure(
        b.idle_frames[0] > 0 && b.idle_frames[0] <= b.idle_frames[1],
        || "idle_frames 범위 오류".into(),
    )?;
    ensure(
        b.phase_thresholds.len() < 4
            && b.phase_thresholds.iter().all(|t| unit(*t))
            && b.phase_thresholds.windows(2).all(|w| w[0] > w[1]),
        || "phase_thresholds는 0~1 내림차순 최대 3개".into(),
    )?;
    validate_patterns(&b.id, &b.patterns, ZONES_PER_PATTERN)?;
    ensure(b.minions.len() <= MAX_MINION_KINDS, || {
        format!("소환수는 {MAX_MINION_KINDS}종류까지")
    })?;
    for (i, m) in b.minions.iter().enumerate() {
        let id = &m.id;
        ensure(b.minions[..i].iter().all(|o| o.id != *id), || {
            format!("소환수 id 중복 '{id}'")
        })?;
        ensure(
            m.max_alive > 0 && m.max_alive as usize <= MAX_MINIONS,
            || format!("{id}: max_alive는 1~{MAX_MINIONS}"),
        )?;
        ensure(m.hp.is_none_or(pos) && m.lifetime != Some(0), || {
            format!("{id}: hp/lifetime은 양수")
        })?;
        ensure(m.hp.is_some() || m.lifetime.is_some(), || {
            format!("{id}: 처치할 수 없다면 lifetime이 필요함")
        })?;
        ensure(m.revives == 0 || m.downed_frames > 0, || {
            format!("{id}: 부활하려면 downed_frames가 필요함")
        })?;
        ensure(
            m.idle_frames[0] > 0 && m.idle_frames[0] <= m.idle_frames[1],
            || format!("{id}: idle_frames 범위 오류"),
        )?;
        ensure(m.patterns.iter().all(|p| p.summon.is_none()), || {
            format!("{id}: 소환수는 소환할 수 없음")
        })?;
        validate_patterns(id, &m.patterns, 1)?;
    }
    if let Some(m) = &b.mist {
        ensure(
            unit(m.on_player_chance)
                && m.interval > 0
                && m.duration > 0
                && (m.telegraph + m.duration).div_ceil(m.interval) as usize <= MAX_MISTS,
            || "mist 주기나 확률이 잘못됐거나 동시에 너무 많이 깔림".into(),
        )?;
    }
    match &b.gimmick {
        GimmickDef::None => Ok(()),
        GimmickDef::VerusHilla(g) => validate_hilla(g, b.arena_width),
    }
}

fn validate_patterns(owner: &str, ps: &[PatternDef], max_zones: usize) -> Result<(), ConfigError> {
    ensure(!ps.is_empty() && ps.len() <= MAX_PATTERNS, || {
        format!("{owner}: 패턴은 1~{MAX_PATTERNS}개")
    })?;
    ensure(ps.iter().any(|p| p.min_phase == 0 && p.weight > 0), || {
        format!("{owner}: 처음부터 쓸 패턴이 필요함")
    })?;
    for p in ps {
        ensure(p.telegraph > 0 && p.active > 0 && p.recovery > 0, || {
            format!("{}: 프레임은 1 이상", p.id)
        })?;
        ensure(p.zones.len() <= max_zones, || {
            format!("{}: zone은 최대 {max_zones}개", p.id)
        })?;
        ensure(p.zones.iter().all(|z| z.min < z.max), || {
            format!("{}: zone min < max", p.id)
        })?;
        ensure(
            unit(p.damage) && p.shots.iter().all(|s| unit(s.damage)),
            || format!("{}: damage는 0~1", p.id),
        )?;
        ensure(p.shots.iter().all(|s| s.after < p.active), || {
            format!("{}: shot after는 active보다 작아야 함", p.id)
        })?;
    }
    Ok(())
}

/// 보스와 소환수의 공격, 투사체, 영혼 조각의 피해를 `mult`배로 한다. HP 전부(1.0)를 넘지 않는다.
fn strengthen(boss: &mut BossDef, mult: f32) {
    let scale = |damage: &mut f32| *damage = (*damage * mult).min(1.0);
    let minions = boss.minions.iter_mut().flat_map(|m| &mut m.patterns);
    for p in boss.patterns.iter_mut().chain(minions) {
        scale(&mut p.damage);
        p.shots.iter_mut().for_each(|s| scale(&mut s.damage));
    }
    if let GimmickDef::VerusHilla(d) = &mut boss.gimmick {
        scale(&mut d.threads.fragments.damage);
    }
}

/// 패턴의 `summon`, `follow_up` 문자열을 인덱스로 바꾼다.
fn link_patterns(b: &mut BossDef) -> Result<(), ConfigError> {
    let kinds: Vec<String> = b.minions.iter().map(|m| m.id.clone()).collect();
    let lists =
        std::iter::once(&mut b.patterns).chain(b.minions.iter_mut().map(|m| &mut m.patterns));
    for list in lists {
        let ids: Vec<String> = list.iter().map(|p| p.id.clone()).collect();
        let find = |names: &[String], id: &Option<String>| match id {
            None => Ok(None),
            Some(id) => match names.iter().position(|n| n == id) {
                Some(i) => Ok(Some(i as u8)),
                None => bad(format!("없는 패턴 또는 소환수 '{id}'")),
            },
        };
        for p in list {
            p.summon_idx = find(&kinds, &p.summon)?;
            p.follow_idx = find(&ids, &p.follow_up)?;
        }
    }
    Ok(())
}

fn validate_hilla(g: &VerusHillaDef, arena: f32) -> Result<(), ConfigError> {
    ensure(g.skulls > 0, || "skulls는 1 이상".into())?;
    ensure(g.candle_fraction > 0.0 && g.candle_fraction <= 1.0, || {
        "candle_fraction은 0 초과 1 이하".into()
    })?;
    let t = &g.threads;
    ensure(
        t.volley_roll > 0 && t.volley_chance > 0.0 && t.volley_chance <= 1.0,
        || "volley_roll/volley_chance 범위 오류".into(),
    )?;
    ensure(t.telegraph > 0 && t.active > 0, || {
        "실 telegraph/active는 1 이상".into()
    })?;
    ensure(!t.volleys.is_empty(), || "실 순서표가 필요함".into())?;
    ensure(
        t.volleys
            .iter()
            .flatten()
            .all(|&[hand, c]| hand < t.hands.len() && c < t.configs.len()),
        || "실 순서표가 없는 손이나 배치를 가리킴".into(),
    )?;
    // 이전 다발이 끝나기 전에 다음 다발이 나오면 고정 배열이 넘칠 수 있다.
    let count = |v: &Vec<[usize; 2]>| v.iter().map(|&[_, c]| t.configs[c].len()).sum::<usize>();
    let most = t.volleys.iter().map(count).max().unwrap_or(0);
    let longest = t.volleys.iter().map(Vec::len).max().unwrap_or(0) as u32;
    ensure(
        most <= MAX_THREADS && t.volley_cooldown > t.telegraph + t.active + t.hand_gap * longest,
        || "실 다발이 겹치거나 용량을 넘음".into(),
    )?;
    ensure(
        pos(t.top as f64) && unit(t.fragments.damage) && pos(t.fragments.fall_speed as f64),
        || "실 top/fragments 범위 오류".into(),
    )?;
    let a = &g.altar;
    ensure(
        a.taps > 0 && a.lifetime > 0 && pos(a.radius as f64) && unit(a.heal),
        || "제단 수치 오류".into(),
    )?;
    ensure(a.margin >= 0.0 && a.margin * 2.0 < arena, || {
        "제단 margin 오류".into()
    })?;
    ensure(
        !g.scythe.is_empty()
            && g.scythe.iter().all(|s| s.frames > 0)
            && g.scythe.windows(2).all(|w| w[0].hp_above > w[1].hp_above)
            && g.scythe.last().is_some_and(|s| s.hp_above <= 0.0),
        || "scythe는 hp_above 내림차순이고 마지막은 0".into(),
    )
}
