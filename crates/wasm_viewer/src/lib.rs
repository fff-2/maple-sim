//! 브라우저용 래퍼. 게임 규칙은 전부 `sim_core`에 있고, 여기서는 입력을 넘기고 상태를 JSON으로 꺼내기만 한다.

mod duel;

pub use duel::DuelSim;

use serde_json::json;
use sim_core::{
    policy_mlp::{MlpPolicy, WinModel},
    scripted::full_dps_action,
    skills::{can_cast, cooldown_left},
    ActionId, BossDef, Config, CooldownCut, EnvDef, HoldKey, InputFrame, Level, Outcome, SimEnv,
};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

fn to_json(v: &impl serde::Serialize) -> String {
    serde_json::to_string(v).expect("상태는 항상 직렬화된다")
}

#[wasm_bindgen]
pub struct Sim {
    /// 다음 전투에 쓸 설정
    cfg: Arc<Config>,
    env: SimEnv,
    /// 정책이 고른 액션과, 그 액션으로 진행한 프레임 수
    policy_action: ActionId,
    policy_frame: u32,
    /// 마지막 틱에서 정책이 새로 고른 액션
    decided: Option<ActionId>,
    class: String,
    /// `None`이면 직업 JSON의 기본값
    cut: Option<CooldownCut>,
    level: Level,
    /// 튜토리얼에서 쓰는 보스. `None`이면 진 힐라 그대로다.
    boss: Option<BossDef>,
    /// 학습된 AI
    ai: Option<MlpPolicy>,
    /// 예상 승률
    win: Option<WinModel>,
}

#[wasm_bindgen]
impl Sim {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32, class: &str) -> Result<Sim, String> {
        let cfg = Config::builtin(class, None, EnvDef::default()).map_err(|e| e.to_string())?;
        Ok(Sim::from_config(seed, class, cfg))
    }

    /// 보스 설정을 바꾼 전투. 패턴 도감에서 패턴 하나만 되풀이하게 할 때 쓴다.
    /// `boss`는 `boss_json`이 돌려준 것을 고친 JSON이다. 직업, 배율, 쿨타임 감소를 바꾸면 원래 보스로 돌아간다.
    pub fn with_boss(seed: u32, class: &str, boss: &str) -> Result<Sim, String> {
        let boss = serde_json::from_str(boss).map_err(|e| e.to_string())?;
        let class_def = Config::classes()
            .into_iter()
            .find(|c| c.id == class)
            .ok_or_else(|| format!("없는 직업 '{class}'"))?;
        let cfg = Config::new(class_def, boss, EnvDef::default()).map_err(|e| e.to_string())?;
        Ok(Sim::from_config(seed, class, cfg))
    }

    pub fn reset(&mut self, seed: u32) {
        self.env = SimEnv::new(self.cfg.clone(), seed as u64);
        self.policy_frame = 0;
    }

    /// 플레이어 데미지 배율. 다음 `reset`부터 적용된다. 쓸 수 없는 값이면 `false`.
    pub fn set_damage_mult(&mut self, mult: f64) -> bool {
        self.rebuild(&self.class.clone(), mult, self.cut.clone())
    }

    /// 직업. 다음 `reset`부터 적용된다. 없는 직업이면 `false`.
    pub fn set_class(&mut self, id: &str) -> bool {
        self.rebuild(id, self.cfg.env.damage_mult, self.cut.clone())
    }

    /// 재사용 대기시간 감소(퍼센트, 초). 다음 `reset`부터 적용된다. 쓸 수 없는 값이면 `false`.
    pub fn set_cooldown_cut(&mut self, percent: f64, seconds: f64) -> bool {
        let cut = CooldownCut { percent, seconds };
        self.rebuild(&self.class.clone(), self.cfg.env.damage_mult, Some(cut))
    }

    /// 난이도: `easy`, `hard`, `extreme`. 다음 `reset`부터 적용된다. 없는 난이도면 `false`.
    pub fn set_level(&mut self, id: &str) -> bool {
        let Some(level) = Level::from_id(id) else {
            return false;
        };
        self.level = level;
        self.rebuild(
            &self.class.clone(),
            self.cfg.env.damage_mult,
            self.cut.clone(),
        )
    }

    /// 보스를 바꾼다. `boss`는 `boss_json`이 돌려준 것을 고친 JSON이고, 빈 글이면 원래 보스로 돌아간다.
    /// 직업, 난이도, 배율은 그대로다. 다음 `reset`부터 적용된다. 쓸 수 없는 보스면 `false`.
    pub fn set_boss(&mut self, boss: &str) -> bool {
        let before = self.boss.take();
        if !boss.is_empty() {
            let Ok(def) = serde_json::from_str(boss) else {
                self.boss = before;
                return false;
            };
            self.boss = Some(def);
        }
        let mult = self.cfg.env.damage_mult;
        let ok = self.rebuild(&self.class.clone(), mult, self.cut.clone());
        if !ok {
            self.boss = before;
        }
        ok
    }

    /// 진행 중인 전투의 스킬별 쿨타임(감소를 적용한 값).
    pub fn full_cooldowns(&self) -> Vec<u32> {
        self.per_skill(|cfg, i| {
            let s = &cfg.class.skills[i as usize];
            s.cooldown.max(s.charges.as_ref().map_or(0, |c| c.recharge))
        })
    }

    /// 진행 중인 전투의 데미지 배율.
    pub fn damage_mult(&self) -> f64 {
        self.env.config().env.damage_mult
    }

    /// 직접 플레이 1프레임. `trigger`는 액션 번호, `skill`은 직접 시전할 스킬 번호,
    /// `hold`는 키를 계속 누르고 있는 스킬 번호. 없으면 -1. `float`는 체공하는 스킬의 키를 누르고 있는지.
    pub fn tick(
        &mut self,
        move_dir: i32,
        crouch: bool,
        trigger: i32,
        skill: i32,
        hold: i32,
        float: bool,
    ) {
        // 관전으로 돌아가면 정책이 바로 다시 판단한다.
        self.policy_frame = 0;
        self.advance(InputFrame {
            move_dir: move_dir.signum() as i8,
            crouch,
            trigger: usize::try_from(trigger).ok().and_then(ActionId::from_index),
            skill: u8::try_from(skill).ok(),
            hold: u8::try_from(hold).ok().map(HoldKey::Skill),
            float,
        });
    }

    /// 규칙 기반 정책으로 1프레임. `frame_skip`번 부르면 `SimEnv::step` 한 번과 같다.
    pub fn tick_policy(&mut self) {
        if self.policy_frame == 0 {
            self.policy_action = self.env.masked(full_dps_action(&self.env));
        }
        self.advance_policy();
    }

    /// 학습된 AI의 정책 파일을 읽고, 학습한 조건을 `{class, damage_mult, nets}`로 돌려준다.
    pub fn load_ai(&mut self, bytes: &[u8]) -> Result<String, String> {
        let policy = MlpPolicy::from_bytes(bytes)?;
        let info = to_json(policy.info());
        self.ai = Some(policy);
        Ok(info)
    }

    /// 승률 예측 파일을 읽고, 배운 조건을 `{class, damage_mult, nets}`로 돌려준다.
    pub fn load_win(&mut self, bytes: &[u8]) -> Result<String, String> {
        let model = WinModel::from_bytes(bytes)?;
        let info = to_json(model.info());
        self.win = Some(model);
        Ok(info)
    }

    /// 지금부터 학습된 AI가 싸우면 이길 확률(0~1). 파일이 없거나 배우지 않은 직업, 난이도(이지)면 -1.
    pub fn win_chance(&mut self) -> f32 {
        let cfg = self.env.config();
        match &mut self.win {
            Some(m) if m.info().class == cfg.class.id && !cfg.env.no_mist => m.chance(&self.env),
            _ => -1.0,
        }
    }

    /// 학습된 AI로 1프레임. 정책 파일이 없거나 배우지 않은 직업이면 가만히 있는다.
    pub fn tick_ai(&mut self) {
        if self.policy_frame == 0 {
            let class = &self.env.config().class.id;
            self.policy_action = match &mut self.ai {
                Some(p) if p.info().class == *class => {
                    p.act(&self.env.obs(), &self.env.action_mask())
                }
                _ => ActionId::Idle,
            };
        }
        self.advance_policy();
    }

    /// 마지막 `tick_ai`나 `tick_policy`에서 새로 고른 액션 번호. 앞에서 고른 것을 이어 가는 중이면 -1.
    pub fn decided_action(&self) -> i32 {
        self.decided.map_or(-1, |a| a as i32)
    }

    pub fn snapshot(&self) -> String {
        to_json(&self.env.snapshot())
    }

    /// 마지막 틱에서 일어난 일.
    pub fn events(&self) -> String {
        to_json(&self.env.world.events.iter().collect::<Vec<_>>())
    }

    pub fn mask(&self) -> Vec<u8> {
        self.env.action_mask().map(u8::from).to_vec()
    }

    pub fn debug_boxes(&self) -> String {
        to_json(&self.env.debug_boxes())
    }

    /// 스킬별로 지금 직접 시전할 수 있는지.
    pub fn skill_mask(&self) -> Vec<u8> {
        self.per_skill(|cfg, i| can_cast(cfg, &self.env.world, i) as u8)
    }

    /// 스킬별 남은 쿨타임. 함께 필요한 스킬(`requires`)의 쿨타임을 포함한다.
    pub fn skill_cooldowns(&self) -> Vec<u32> {
        self.per_skill(|cfg, i| cooldown_left(cfg, &self.env.world, i))
    }

    /// 고를 수 있는 직업: `[{id, name, description}]`. 첫 번째가 기본 직업이다.
    pub fn classes_json() -> String {
        let list: Vec<_> = Config::classes()
            .into_iter()
            .map(|c| json!({"id": c.id, "name": c.name, "description": c.description}))
            .collect();
        to_json(&list)
    }

    // 아래 네 가지는 진행 중인 전투의 설정이다.

    pub fn class_json(&self) -> String {
        to_json(&self.env.config().class)
    }

    pub fn boss_json(&self) -> String {
        to_json(&self.env.config().boss)
    }

    pub fn sources_json(&self) -> String {
        to_json(&self.env.config().sources)
    }

    pub fn actions_json(&self) -> String {
        let slots = self.env.config().slots;
        let actions: Vec<_> = ActionId::ALL
            .iter()
            .map(|&a| json!({"id": a as u8, "key": a, "skill": slots[a as usize]}))
            .collect();
        to_json(&actions)
    }
}

impl Sim {
    fn from_config(seed: u32, class: &str, cfg: Config) -> Sim {
        let cfg = Arc::new(cfg);
        Sim {
            env: SimEnv::new(cfg.clone(), seed as u64),
            cfg,
            policy_action: ActionId::Idle,
            policy_frame: 0,
            decided: None,
            class: class.into(),
            cut: None,
            level: Level::Hard,
            boss: None,
            ai: None,
            win: None,
        }
    }

    fn rebuild(&mut self, class: &str, damage_mult: f64, cut: Option<CooldownCut>) -> bool {
        let mut env = EnvDef {
            damage_mult,
            ..self.cfg.env.clone()
        };
        env.set_level(self.level);
        let made = match &self.boss {
            None => Config::builtin(class, cut.clone(), env),
            Some(boss) => {
                let Some(mut def) = Config::classes().into_iter().find(|c| c.id == class) else {
                    return false;
                };
                if cut.is_some() {
                    def.cooldown_cut = cut.clone();
                }
                Config::new(def, boss.clone(), env)
            }
        };
        let Ok(cfg) = made else {
            return false;
        };
        self.cfg = Arc::new(cfg);
        self.class = class.into();
        self.cut = cut;
        true
    }

    fn per_skill<T>(&self, f: impl Fn(&Config, u8) -> T) -> Vec<T> {
        let cfg = self.env.config();
        (0..cfg.class.skills.len() as u8)
            .map(|i| f(cfg, i))
            .collect()
    }

    /// 정책이 고른 액션으로 1프레임. 다음 판단까지 남은 프레임을 센다.
    fn advance_policy(&mut self) {
        let first = self.policy_frame == 0;
        self.decided = first.then_some(self.policy_action);
        self.policy_frame = (self.policy_frame + 1) % self.env.config().env.frame_skip;
        self.advance(InputFrame::from_action(self.policy_action, first));
    }

    fn advance(&mut self, input: InputFrame) {
        if self.env.outcome == Outcome::Running {
            self.env.tick(input);
        } else {
            // 끝난 뒤에는 코어가 멈추므로, 마지막 이벤트가 매 프레임 반복되지 않게 비운다.
            self.env.world.events.clear();
        }
    }
}
