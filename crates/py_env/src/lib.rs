//! 학습용 Python 바인딩. 전투 여러 개를 Rust 스레드에서 한 번에 진행한다.

mod duel;

use numpy::ndarray::Array2;
use numpy::{
    IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods,
};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList};
use rayon::prelude::*;
use sim_core::lookahead::Lookahead;
use sim_core::policy_mlp::MlpPolicy;
use sim_core::scripted::full_dps_action;
use sim_core::world::SimRng;
use sim_core::{
    ActionId, AltarStart, Config, CooldownCut, EnvDef, Outcome, RedStart, RewardDef, SimEnv,
    WornStart, NUM_ACTIONS as N_ACT, OBS_DIM as N_OBS, TICK_HZ,
};
use std::collections::VecDeque;
use std::sync::Arc;

type Obs = [f32; N_OBS];

const MAX_SKULLS: u32 = 5;

/// 끝난 전투의 기록. 자동으로 다시 시작하기 전에 남긴다.
struct Finished {
    seed: u64,
    obs: Obs,
    outcome: Outcome,
    seconds: f64,
    boss_hp: f32,
    start_hp: f64,
    /// 시작할 때의 해골 수
    skulls: u32,
    /// 목숨 연습이면 시작할 때의 해골 수
    level: Option<usize>,
    few_skulls: Option<u32>,
    /// 제단 연습이면 시작할 때 모자랐던 촛불 수
    altar_missing: Option<u32>,
    /// 다시 하기면 원래 죽기 몇 초 전에서 시작했는지
    retry: Option<f64>,
    /// 다시 하기의 결과가 정해져 중간에 끊었는지
    truncated: bool,
    tally: Tally,
}

/// 전투 하나에서 일어난 일의 횟수. 보상식이 바뀌어도 행동을 비교할 수 있게 따로 센다.
#[derive(Clone, Copy, Default)]
struct Tally {
    thread_hits: u32,
    purifies: u32,
    /// 제단으로 회복한 HP의 합 (1.0 = 100%)
    healed: f32,
    skulls_lost: u32,
    deaths: u32,
}

/// 보스 HP가 줄어든 시점부터 시작하는 전투의 비율과, 그때의 HP 범위.
#[derive(Clone, Copy)]
struct LateStart {
    chance: f64,
    min_hp: f64,
    max_hp: f64,
}

impl LateStart {
    fn new(chance: f64, min_hp: f64, max_hp: f64) -> PyResult<Self> {
        if !(0.0..=1.0).contains(&chance) || !(0.0 < min_hp && min_hp <= max_hp && max_hp <= 1.0) {
            return Err(PyValueError::new_err(
                "late_start는 비율 0~1, HP는 0 < 최저 <= 최고 <= 1",
            ));
        }
        Ok(Self {
            chance,
            min_hp,
            max_hp,
        })
    }

    /// 시드만으로 정해지므로 같은 시드는 항상 같은 시점에서 시작한다.
    fn pick(&self, seed: u64) -> f64 {
        let mut rng = SimRng::new(seed ^ 0x6c61_7465);
        if (rng.unit() as f64) < self.chance {
            rng.range(self.min_hp as f32, self.max_hp as f32) as f64
        } else {
            1.0
        }
    }
}

/// 여기까지 싸워 온 상태. 학습된 모델의 배율 3배 전투에서 잰 분포에 맞췄다
/// (보스 HP 50%에서 해골 평균 3.4개, 20%에서 2.2개, HP는 고르게 10~100%).
fn worn(seed: u64, boss_hp: f64, damage_mult: f64) -> WornStart {
    let mut rng = SimRng::new(seed ^ 0x776f_726e);
    let dealt = 1.0 - boss_hp;
    let lost = (0..4)
        .filter(|_| (rng.unit() as f64) < 0.85 * dealt)
        .count() as u32;
    WornStart {
        player_hp: rng.range(0.1, 1.0),
        skulls: 5 - lost,
        // 배율 1배의 풀딜은 제한시간을 거의 다 쓴다. 피하느라 약 1.3배 걸린다
        time_left: 1.0 - dealt * (1.3 / damage_mult).min(1.0),
        scythe_left: rng.range(0.1, 1.0) as f64,
    }
}

/// 제단 연습으로 시작하는 전투의 비율과 단계. 단계는 더 켜야 하는 촛불 수(실에 맞아야 하는 횟수)다.
#[derive(Clone, Copy)]
struct AltarPractice {
    chance: f64,
    level: u32,
}

impl AltarPractice {
    /// 촛불이 이만큼 모자란 상태에서 실에 맞아도 지지 않으려면 필요한 해골 수
    const MIN_SKULLS: [u32; 4] = [2, 2, 3, 5];

    fn new(chance: f64, level: u32) -> PyResult<Self> {
        if !(0.0..=1.0).contains(&chance) || level as usize >= Self::MIN_SKULLS.len() {
            return Err(PyValueError::new_err("altar_start는 비율 0~1, 단계 0~3"));
        }
        Ok(Self { chance, level })
    }

    /// 시드만으로 정해진다. 절반은 지금 단계, 나머지는 잊지 않도록 더 쉬운 단계를 연습한다.
    fn pick(&self, seed: u64) -> Option<AltarStart> {
        let mut rng = SimRng::new(seed ^ 0x616c_7461);
        if rng.unit() as f64 >= self.chance {
            return None;
        }
        let missing = if self.level == 0 || rng.unit() < 0.5 {
            self.level
        } else {
            rng.int(0, self.level - 1)
        };
        // 실에 맞은 뒤 제단까지 갈 시간이 있어야 하므로, 촛불이 모자라면 HP를 더 남긴다
        let (low, high) = if missing == 0 {
            (0.15, 0.7)
        } else {
            (0.3, 0.9)
        };
        Some(AltarStart {
            player_hp: rng.range(low, high),
            skulls: rng.int(Self::MIN_SKULLS[missing as usize], 5),
            missing,
        })
    }
}

/// 목숨에 여유가 없는 채로 시작하는 전투의 비율과 해골 수. 회복하지 않으면 이기기 어렵다.
#[derive(Clone, Copy)]
struct FewSkulls {
    chance: f64,
    skulls: u32,
}

impl FewSkulls {
    /// 해골 3개는 촛불 2개를 켜면 초록이 하나만 남아 4개보다 위험하므로 단계에서 뺀다.
    const STAGES: [u32; 3] = [2, 4, 5];

    fn new(chance: f64, skulls: u32) -> PyResult<Self> {
        if !(0.0..=1.0).contains(&chance) || !Self::STAGES.contains(&skulls) {
            return Err(PyValueError::new_err("few_skulls는 비율 0~1, 해골 2, 4, 5"));
        }
        Ok(Self { chance, skulls })
    }

    /// 시드만으로 정해진다. 절반은 지금 단계, 나머지는 잊지 않도록 더 적은 해골로 연습한다.
    /// 보스 HP는 많고 플레이어 HP는 적게 두어, 제단 없이 버티다 이기지 못하게 한다.
    fn pick(&self, seed: u64) -> Option<WornStart> {
        let mut rng = SimRng::new(seed ^ 0x6665_7773);
        if rng.unit() as f64 >= self.chance {
            return None;
        }
        let easier = Self::STAGES.iter().filter(|s| **s < self.skulls).count() as u32;
        let skulls = if easier == 0 || rng.unit() < 0.5 {
            self.skulls
        } else {
            Self::STAGES[rng.int(0, easier - 1) as usize]
        };
        Some(WornStart {
            player_hp: rng.range(0.3, 0.7),
            skulls,
            time_left: rng.range(0.8, 1.0) as f64,
            scythe_left: rng.range(0.8, 1.0) as f64,
        })
    }
}

/// 새 전투를 어떤 상태에서 시작할지.
#[derive(Clone, Copy)]
struct Starts {
    late: LateStart,
    /// 연습이 아닌 전투를 이 비율만큼 해골이 이 개수인 채로 시작한다
    skulls: (f64, u32),
    /// 연습이 아닌 전투를 이 비율만큼 해골 3개나 4개로 시작한다
    mid_skulls: f64,
    /// 후반 시작에서 목숨과 HP도 줄여 놓을 비율
    wear: f64,
    /// 줄여 놓은 전투 가운데 빨간 해골과 촛불을 채워 곧 제단이 생기게 할 비율
    wear_altar: f64,
    few: FewSkulls,
    altar: AltarPractice,
    /// 새 전투를 이 비율만큼, 실에 맞고 죽어서 빨간 해골이 쌓인 상태로 시작한다
    brink: f64,
    /// 연습이 아닌 전투를 이 비율만큼 플레이어 HP 10~100%에서 시작한다
    hurt: f64,
    /// 플레이어와 보스를 무작위 자리에 놓고 시작할 비율. 장면을 다시 할 때는 쓰지 않는다
    scatter: f64,
    /// 해골이 적은 채로 후반에서 시작할 때, 첫 낫까지 남은 시간도 고르게 뽑을 비율
    late_scythe: f64,
    /// 전체 스텝에서 죽은 장면을 다시 하는 데 쓸 비율
    retry: f64,
    /// 전체 스텝에서 골라 둔 장면을 연습하는 데 쓸 비율
    hard: f64,
}

impl Starts {
    /// 실제 규칙으로 나올 수 있는 초록, 빨간 해골의 조합 하나. 제단이 생기기까지에 따라 나눠 뽑는다.
    /// 45%는 곧 제단이 생기고, 45%는 더 맞아야 생기지만 맞을 초록이 남아 있고, 10%는 맞으면 진다.
    fn pick_brink(&self, seed: u64) -> Option<RedStart> {
        let mut rng = SimRng::new(seed ^ 0x6272_696e);
        if rng.unit() as f64 >= self.brink {
            return None;
        }
        let player_hp = if rng.unit() < 0.6 {
            rng.range(0.1, 0.4)
        } else {
            rng.range(0.4, 1.0)
        };
        let want = match rng.unit() {
            x if x < 0.45 => 0,
            x if x < 0.9 => 1,
            _ => 2,
        };
        let all = (2..=MAX_SKULLS).flat_map(|skulls| {
            (1..skulls).flat_map(move |hits| {
                (0..skulls - hits).map(move |deaths| RedStart {
                    player_hp,
                    skulls,
                    hits,
                    deaths,
                })
            })
        });
        let mut fits = all.filter(|s| {
            let missing = s.skulls.div_ceil(2).saturating_sub(s.hits);
            want == if missing == 0 {
                0
            } else {
                2 - u32::from(s.green() > missing)
            }
        });
        let last = fits.clone().count() as u32 - 1;
        fits.nth(rng.int(0, last) as usize)
    }

    /// 줄어든 채로 시작할 해골 수. `None`이면 5개 그대로다.
    fn pick_skulls(&self, seed: u64) -> Option<u32> {
        let mut rng = SimRng::new(seed ^ 0x736b_756c);
        let at = rng.unit() as f64;
        if at < self.skulls.0 {
            Some(self.skulls.1)
        } else {
            (at < self.skulls.0 + self.mid_skulls).then(|| rng.int(3, 4))
        }
    }

    /// 첫 낫까지 남은 시간의 비율. 처음부터 하는 전투는 늘 꽉 차 있다.
    fn pick_scythe(&self, seed: u64, start_hp: f64) -> f64 {
        if start_hp < 1.0 && chance(seed ^ 0x7363_7974, self.late_scythe) {
            SimRng::new(seed ^ 0x6c65_6674).range(0.05, 1.0) as f64
        } else {
            1.0
        }
    }
}

fn chance(seed: u64, p: f64) -> bool {
    (SimRng::new(seed).unit() as f64) < p
}

fn step_share(share: f64) -> PyResult<f64> {
    if !(0.0..1.0).contains(&share) {
        return Err(PyValueError::new_err(
            "retry_share와 hard_share는 0 이상 1 미만",
        ));
    }
    Ok(share)
}

/// 골라 둔 장면을 이만큼 연습하고 끊는다
const HARD_FRAMES: u32 = 20 * TICK_HZ;
/// 골라 둔 장면을 이만큼 모으고, 넘치면 오래된 것부터 버린다
const HARD_SCENES: usize = 512;

/// 시작 칸: 해골 2~5개 × 보스 HP 10칸
const CELL_SKULLS: u32 = 4;
const CELL_HP: u32 = 10;

/// 학습이 스스로 고른 연습거리. 모든 전투가 함께 쓴다.
#[derive(Default)]
struct Focus {
    /// 골라 둔 장면
    scenes: VecDeque<SimEnv>,
    /// 시작 칸마다 고를 가능성을 차례로 더한 것(마지막은 1). 비어 있으면 `Starts`를 따른다
    cells: Vec<f64>,
    /// 전투마다 고를 난도: (고를 가능성을 차례로 더한 것, 배율, 설정). 비어 있으면 처음 설정을 그대로 쓴다
    levels: Vec<(f64, f64, Arc<Config>)>,
}

impl Focus {
    fn level(&self, seed: u64) -> Option<usize> {
        let last = self.levels.len().checked_sub(1)?;
        let r = SimRng::new(seed ^ 0x6c65_7665).unit() as f64;
        Some(self.levels.partition_point(|l| l.0 <= r).min(last))
    }

    /// (해골 수, 보스 HP). 맨 위 칸은 늘 HP 100%다.
    fn pick(&self, seed: u64) -> Option<(u32, f64)> {
        self.cells.last()?;
        let mut rng = SimRng::new(seed ^ 0x6365_6c6c);
        let r = rng.unit() as f64;
        let cell = self.cells.partition_point(|c| *c <= r) as u32;
        let cell = cell.min(CELL_SKULLS * CELL_HP - 1);
        let (skulls, bin) = (cell / CELL_HP + 2, cell % CELL_HP + 1);
        let below = if bin == CELL_HP {
            0.0
        } else {
            rng.unit() as f64 * 0.9
        };
        Some((skulls, (bin as f64 - below) / CELL_HP as f64))
    }
}

/// 죽은 장면 하나. 바로 앞에서 시작해도 살지 못하면 더 앞으로 간다.
struct Failure {
    /// 죽기 5, 10, 20, 40초 이상 전의 장면. 그만큼 살지 못했으면 비어 있다
    scenes: [Option<SimEnv>; Failures::BACK.len()],
    level: usize,
    /// 원래 죽은 프레임
    died_at: u32,
}

/// 다시 하기 중인 장면
#[derive(Clone, Copy)]
struct Retry {
    /// `None`이면 죽은 장면이 아니라 밖에서 골라 준 장면
    failure: Option<usize>,
    /// 몇 초 전 장면인지
    back: f64,
    /// 이때까지 살아 있으면 성공
    until: u32,
}

/// 죽은 장면을 모아 다시 연습한다. 환경마다 따로 두어 스레드 수와 무관하게 같은 결과를 낸다.
#[derive(Default)]
struct Failures {
    recent: VecDeque<SimEnv>,
    deaths: Vec<Failure>,
    steps: u64,
    retry_steps: u64,
}

impl Failures {
    /// 장면을 남기는 간격. 75스텝 = 5초
    const EVERY: u64 = 75;
    const RECENT: usize = 10;
    const BACK: [u32; 4] = [5, 10, 20, 40];
    const DEATHS: usize = 8;
    /// 원래 죽은 시점보다 이만큼 더 살면 벗어난 것으로 본다
    const GRACE: u32 = 5 * TICK_HZ;

    fn watch(&mut self, env: &SimEnv) {
        if !self.steps.is_multiple_of(Self::EVERY) || env.world.player.respawn > 0 {
            return;
        }
        if self.recent.len() == Self::RECENT {
            self.recent.pop_front();
        }
        self.recent.push_back(env.clone());
    }

    fn died(&mut self, frame: u32) {
        let scenes = Self::BACK.map(|s| {
            let old = |e: &&SimEnv| frame - e.world.frame >= s * TICK_HZ;
            self.recent.iter().rev().find(old).cloned()
        });
        self.recent.clear();
        if scenes[0].is_none() {
            return;
        }
        if self.deaths.len() == Self::DEATHS {
            self.deaths.remove(0);
        }
        self.deaths.push(Failure {
            scenes,
            level: 0,
            died_at: frame,
        });
    }

    /// 다시 하기에 쓴 스텝이 전체의 `share`보다 적으면 죽은 장면 하나를 고른다.
    fn pick(&self, seed: u64, share: f64) -> Option<(SimEnv, Retry)> {
        if self.deaths.is_empty() || self.retry_steps as f64 >= share * self.steps as f64 {
            return None;
        }
        let mut rng = SimRng::new(seed ^ 0x7265_7472);
        let i = rng.int(0, self.deaths.len() as u32 - 1) as usize;
        let f = &self.deaths[i];
        let mut env = f.scenes[f.level].clone()?;
        let retry = Retry {
            failure: Some(i),
            back: (f.died_at - env.world.frame) as f64 / TICK_HZ as f64,
            until: f.died_at + Self::GRACE,
        };
        // 외워서 피하지 못하도록 그 뒤의 전개는 새로 뽑는다
        env.world.rng = SimRng::new(seed);
        Some((env, retry))
    }

    /// 연습에 쓴 스텝이 전체의 `share`보다 적으면 골라 둔 장면 하나를 고른다.
    fn pick_hard(&self, seed: u64, share: f64, hard: &VecDeque<SimEnv>) -> Option<(SimEnv, Retry)> {
        if hard.is_empty() || self.retry_steps as f64 >= share * self.steps as f64 {
            return None;
        }
        let mut rng = SimRng::new(seed ^ 0x6861_7264);
        let mut env = hard[rng.int(0, hard.len() as u32 - 1) as usize].clone();
        let retry = Retry {
            failure: None,
            back: 0.0,
            until: env.world.frame + HARD_FRAMES,
        };
        env.world.rng = SimRng::new(seed);
        Some((env, retry))
    }

    /// 살았으면 그 장면은 끝낸다. 죽었으면 더 앞에서 시작하고, 더 앞이 없으면 버린다.
    fn tried(&mut self, retry: Retry, survived: bool) {
        let Some(i) = retry.failure else { return };
        let f = &mut self.deaths[i];
        f.level += 1;
        if survived || f.scenes.get(f.level).is_none_or(Option::is_none) {
            self.deaths.remove(i);
        }
    }
}

struct Slot {
    env: SimEnv,
    seed: u64,
    start_hp: f64,
    skulls: u32,
    /// `set_levels`로 고른 난도의 번호
    level: Option<usize>,
    few_skulls: Option<u32>,
    /// 제단 연습이면 시작할 때 모자랐던 촛불 수
    altar_missing: Option<u32>,
    retry: Option<Retry>,
    failures: Failures,
    /// `mark_scenes`를 부른 순간의 장면
    mark: Option<SimEnv>,
    start_frame: u32,
    tally: Tally,
}

impl Slot {
    fn new(cfg: Arc<Config>, seed: u64, starts: Starts) -> Self {
        let mut slot = Self {
            env: SimEnv::new(cfg, seed),
            seed,
            start_hp: 1.0,
            skulls: MAX_SKULLS,
            level: None,
            few_skulls: None,
            altar_missing: None,
            retry: None,
            failures: Failures::default(),
            mark: None,
            start_frame: 0,
            tally: Tally::default(),
        };
        slot.reset(seed, starts, &Focus::default());
        slot
    }

    fn reset(&mut self, seed: u64, starts: Starts, focus: &Focus) {
        self.seed = seed;
        self.altar_missing = None;
        self.few_skulls = None;
        self.skulls = MAX_SKULLS;
        self.failures.recent.clear();
        self.level = focus.level(seed);
        if let Some(i) = self.level {
            self.env.set_config(focus.levels[i].2.clone());
        }
        let scene = (self.failures.pick(seed, starts.retry))
            .or_else(|| self.failures.pick_hard(seed, starts.hard, &focus.scenes));
        self.retry = scene.as_ref().map(|s| s.1);
        let fresh = scene.is_none();
        if let Some((mut env, _)) = scene {
            env.set_config(self.env.shared_config()); // 보상은 지금 설정을 따른다
            if let Some(i) = self.level {
                env.world.player_damage_mult = focus.levels[i].1;
            }
            self.env = env;
            self.start_hp = self.env.world.boss_hp_ratio(self.env.config()) as f64;
        } else if let Some((skulls, hp)) = focus.pick(seed) {
            (self.skulls, self.start_hp) = (skulls, hp);
            self.env.reset_at(seed, hp);
            self.env.start_worn(WornStart {
                player_hp: 1.0,
                skulls,
                time_left: hp,
                scythe_left: 1.0,
            });
            // 해골 수와 보스 HP는 고른 칸을 따르고, 제단 연습은 그 위에 겹친다
            if let Some(a) = starts.altar.pick(seed) {
                self.altar_missing = Some(a.missing);
                self.env.start_near_altar(AltarStart { skulls, ..a });
            }
        } else {
            // 목숨 연습은 남은 시간과 같은 비율의 보스 HP에서 시작한다
            let brink = starts.pick_brink(seed);
            let few = starts.few.pick(seed).filter(|_| brink.is_none());
            self.start_hp = few.map_or_else(|| starts.late.pick(seed), |f| f.time_left);
            self.env.reset_at(seed, self.start_hp);
            let alone = few.is_none() && brink.is_none();
            let altar = starts.altar.pick(seed).filter(|_| alone);
            self.altar_missing = altar.map(|a| a.missing);
            if let Some(b) = brink {
                self.skulls = b.green() + b.hits;
                self.altar_missing = Some(b.skulls.div_ceil(2).saturating_sub(b.hits));
                self.env.start_with_red(b);
            } else if let Some(f) = few {
                self.few_skulls = Some(f.skulls);
                self.skulls = f.skulls;
                self.env.start_worn(f);
            } else if let Some(a) = altar {
                self.skulls = a.skulls;
                self.env.start_near_altar(a);
            } else if self.start_hp < 1.0 && chance(seed ^ 0x7765_6172, starts.wear) {
                let mult = self.env.config().env.damage_mult;
                let start = worn(seed, self.start_hp, mult);
                self.skulls = start.skulls;
                self.env.start_worn(start);
                if chance(seed ^ 0x7265_6421, starts.wear_altar) {
                    self.env.start_near_altar(AltarStart {
                        player_hp: start.player_hp,
                        skulls: start.skulls,
                        missing: 0,
                    });
                }
            } else if let Some(skulls) = starts.pick_skulls(seed) {
                self.skulls = skulls;
                self.env.start_worn(WornStart {
                    player_hp: 1.0,
                    skulls: self.skulls,
                    time_left: self.start_hp,
                    scythe_left: starts.pick_scythe(seed, self.start_hp),
                });
            }
        }
        let practice = self.altar_missing.is_some() || self.few_skulls.is_some();
        if fresh && !practice && chance(seed ^ 0x6875_7274, starts.hurt) {
            self.env.world.player.hp = SimRng::new(seed ^ 0x6c6f_7768).range(0.1, 1.0);
        }
        if fresh && chance(seed ^ 0x7363_6174, starts.scatter) {
            let mut rng = SimRng::new(seed ^ 0x706c_6163);
            self.env.place(rng.unit(), rng.unit());
        }
        self.start_frame = self.env.world.frame;
        self.tally = Tally::default();
    }

    fn count(&mut self, respawning: bool) {
        let w = &self.env.world;
        let t = &mut self.tally;
        t.thread_hits += w.stats.reddened;
        t.skulls_lost += w.stats.lost;
        t.purifies += w.stats.altars;
        t.healed += w.stats.healed;
        t.deaths += (!respawning && w.player.respawn > 0) as u32;
    }

    /// 한 스텝 진행한다. 끝나면 기록을 남기고 `stride`만큼 떨어진 시드로 다시 시작한다.
    ///
    /// 합쳐지면 안 된다. rayon이 일을 나누는 재귀 함수에 합쳐지면 한 단계마다 스택을 약 96KB씩 써서,
    /// 전투가 많을 때 스택이 넘친다.
    #[inline(never)]
    fn step(
        &mut self,
        action: ActionId,
        stride: u64,
        starts: Starts,
        focus: &Focus,
    ) -> (f32, Option<Finished>) {
        let respawning = self.env.world.player.respawn > 0;
        let r = self.env.step(action);
        self.count(respawning);
        let died = !respawning && self.env.world.player.respawn > 0
            || matches!(r.outcome, Outcome::Dead | Outcome::DecaOut);
        let running = r.outcome == Outcome::Running;
        let mut decided = false;
        // 비율을 0으로 낮춰도 하던 다시 하기는 끝까지 한다
        if starts.retry > 0.0 || starts.hard > 0.0 || self.retry.is_some() {
            let (frame, f) = (self.env.world.frame, &mut self.failures);
            f.steps += 1;
            if let Some(retry) = self.retry {
                f.retry_steps += 1;
                decided = died || !running || frame >= retry.until;
                if decided {
                    f.tried(retry, !died);
                }
            } else if starts.retry == 0.0 {
                // 죽은 장면은 쓰지 않으므로 모으지 않는다
            } else if died {
                f.died(frame);
            } else if running {
                f.watch(&self.env);
            }
        }
        if running && !decided {
            return (r.reward as f32, None);
        }
        let done = Finished {
            seed: self.seed,
            obs: self.env.obs(),
            outcome: r.outcome,
            seconds: (self.env.world.frame - self.start_frame) as f64 / TICK_HZ as f64,
            boss_hp: self.env.world.boss_hp_ratio(self.env.config()),
            start_hp: self.start_hp,
            skulls: self.skulls,
            level: self.level,
            few_skulls: self.few_skulls,
            altar_missing: self.altar_missing,
            retry: self.retry.map(|r| r.back),
            truncated: running,
            tally: self.tally,
        };
        self.reset(self.seed.wrapping_add(stride), starts, focus);
        (r.reward as f32, Some(done))
    }
}

fn outcome_name(o: Outcome) -> &'static str {
    match o {
        Outcome::Running => "running",
        Outcome::Clear => "clear",
        Outcome::Dead => "dead",
        Outcome::DecaOut => "deca_out",
        Outcome::Timeout => "timeout",
    }
}

type Batch<'py> = (
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray1<f32>>,
    Bound<'py, PyArray1<bool>>,
    Bound<'py, PyArray2<bool>>,
    Bound<'py, PyList>,
);

/// 난도를 바꿀 때 다시 만들 설정의 바탕
struct Base {
    job: String,
    cut: Option<CooldownCut>,
    env: EnvDef,
}

#[pyclass]
struct VecSim {
    base: Base,
    slots: Vec<Slot>,
    starts: Starts,
    focus: Focus,
    pool: rayon::ThreadPool,
}

impl VecSim {
    /// 스레드마다 최소한 이만큼 묶어서 맡긴다. 한 스텝이 1µs 정도라 잘게 나누면 손해다.
    const CHUNK: usize = 16;

    fn observe(&self) -> (Array2<f32>, Array2<bool>) {
        let n = self.slots.len();
        let mut obs = vec![0.0f32; n * N_OBS];
        let mut mask = vec![false; n * N_ACT];
        self.pool.install(|| {
            self.slots
                .par_iter()
                .zip(obs.par_chunks_mut(N_OBS))
                .zip(mask.par_chunks_mut(N_ACT))
                .with_min_len(Self::CHUNK)
                .for_each(|((s, o), m)| {
                    o.copy_from_slice(&s.env.obs());
                    m.copy_from_slice(&s.env.action_mask());
                });
        });
        (
            Array2::from_shape_vec((n, N_OBS), obs).expect("관측 크기"),
            Array2::from_shape_vec((n, N_ACT), mask).expect("마스크 크기"),
        )
    }
}

#[pymethods]
impl VecSim {
    #[new]
    #[pyo3(signature = (num_envs, seed=0, damage_mult=1.0, job="basic", cooldown_cut=None, gamma=None, skull_lost=None, killed=None, defeat=None, hp_value=None, heal_bonus=None, survive=None, late_start=(0.0, 1.0), late_wear=0.0, late_altar=0.0, altar_start=(0.0, 0), few_skulls=(0.0, 2), skulls=(0.0, 2), mid_skulls=0.0, brink=0.0, hurt=0.0, retry_share=0.0, hard_share=0.0, random_threads=0.0, random_start=0.0, mist_damage=None, downed_damage=None, hit_damage=1.0, damage_reward=None, candle_progress=None, late_scythe=0.0, threads=None))]
    #[allow(clippy::too_many_arguments)] // Python에서는 이름으로 넘긴다
    fn new(
        num_envs: usize,
        seed: u64,
        damage_mult: f64,
        job: &str,
        cooldown_cut: Option<(f64, f64)>,
        gamma: Option<f64>,
        skull_lost: Option<f64>,
        killed: Option<f64>,
        defeat: Option<f64>,
        hp_value: Option<f64>,
        heal_bonus: Option<f64>,
        survive: Option<f64>,
        late_start: (f64, f64),
        late_wear: f64,
        late_altar: f64,
        altar_start: (f64, u32),
        few_skulls: (f64, u32),
        skulls: (f64, u32),
        mid_skulls: f64,
        brink: f64,
        hurt: f64,
        retry_share: f64,
        hard_share: f64,
        random_threads: f64,
        random_start: f64,
        mist_damage: Option<f32>,
        downed_damage: Option<f32>,
        hit_damage: f32,
        damage_reward: Option<f64>,
        candle_progress: Option<f64>,
        late_scythe: f64,
        threads: Option<usize>,
    ) -> PyResult<Self> {
        if num_envs == 0 {
            return Err(PyValueError::new_err("num_envs는 1 이상"));
        }
        if ![late_wear, late_altar]
            .iter()
            .all(|v| (0.0..=1.0).contains(v))
        {
            return Err(PyValueError::new_err("late_wear와 late_altar는 0~1"));
        }
        if !(0.0..=1.0).contains(&skulls.0) || !(1..=MAX_SKULLS).contains(&skulls.1) {
            return Err(PyValueError::new_err("skulls는 비율 0~1, 해골 1~5"));
        }
        if !(0.0..=1.0 - skulls.0).contains(&mid_skulls) {
            return Err(PyValueError::new_err(
                "skulls와 mid_skulls의 비율은 더해서 1 이하",
            ));
        }
        let starts = Starts {
            skulls,
            mid_skulls,
            brink,
            hurt,
            wear: late_wear,
            wear_altar: late_altar,
            late: LateStart::new(late_start.0, late_start.1, 1.0)?,
            altar: AltarPractice::new(altar_start.0, altar_start.1)?,
            few: FewSkulls::new(few_skulls.0, few_skulls.1)?,
            retry: step_share(retry_share)?,
            hard: step_share(hard_share)?,
            scatter: random_start,
            late_scythe,
        };
        if ![brink, hurt].iter().all(|p| (0.0..=1.0).contains(p)) {
            return Err(PyValueError::new_err("brink와 hurt는 0~1"));
        }
        if !(0.0..=1.0).contains(&late_scythe) {
            return Err(PyValueError::new_err("late_scythe는 0~1"));
        }
        if !(0.0..=1.0).contains(&random_threads) {
            return Err(PyValueError::new_err("random_threads는 0~1"));
        }
        if !(0.0..=1.0).contains(&random_start) {
            return Err(PyValueError::new_err("random_start는 0~1"));
        }
        let mut env = EnvDef {
            damage_mult,
            random_threads,
            mist_damage,
            downed_damage,
            hit_damage,
            ..Config::default_adele_hilla().env
        };
        if let Some(v) = survive {
            if !(v.is_finite() && v > 0.0) {
                return Err(PyValueError::new_err("survive는 0보다 커야 함"));
            }
            // 클리어하면 남은 시간도 버틴 것으로 친다. 아니면 보스를 잡지 않으려고 한다
            let steps = Config::default_adele_hilla().boss.time_limit_frames / env.frame_skip;
            env.reward = RewardDef {
                damage_total: 0.0,
                time_per_step: v / steps as f64,
                skull_lost: 0.0,
                clear: 0.0,
                clear_time_bonus: v,
                death: 0.0,
                timeout: 0.0,
                ..env.reward
            };
        }
        if let Some(g) = gamma {
            env.reward.shaping_gamma = g;
        }
        if let Some(v) = skull_lost {
            if !(v.is_finite() && v <= 0.0) {
                return Err(PyValueError::new_err("skull_lost는 0 이하"));
            }
            env.reward.skull_lost = v;
        }
        if let Some(v) = candle_progress {
            if !(0.0..=0.6).contains(&v) {
                return Err(PyValueError::new_err("candle_progress는 0~0.6"));
            }
            env.reward.candle_progress = v;
        }
        if let Some(v) = damage_reward {
            if !(v.is_finite() && v >= 0.0) {
                return Err(PyValueError::new_err("damage_reward는 0 이상"));
            }
            env.reward.damage_total = v;
        }
        if let Some(v) = killed {
            if !(v.is_finite() && v <= 0.0) {
                return Err(PyValueError::new_err("killed는 0 이하"));
            }
            env.reward.killed = v;
        }
        if let Some(v) = defeat {
            if !(v.is_finite() && v <= 0.0) {
                return Err(PyValueError::new_err("defeat는 0 이하"));
            }
            env.reward.death = v;
            env.reward.timeout = v;
        }
        if let Some(v) = hp_value {
            if !(v.is_finite() && v >= 0.0) {
                return Err(PyValueError::new_err("hp_value는 0 이상"));
            }
            env.reward.hp_value = v;
        }
        if let Some(v) = heal_bonus {
            if !(v.is_finite() && v >= 0.0) {
                return Err(PyValueError::new_err("heal_bonus는 0 이상"));
            }
            env.reward.heal_bonus = v;
        }
        let cut = cooldown_cut.map(|(percent, seconds)| CooldownCut { percent, seconds });
        let base = Base {
            job: job.to_string(),
            cut: cut.clone(),
            env: env.clone(),
        };
        let cfg =
            Config::builtin(job, cut, env).map_err(|e| PyValueError::new_err(e.to_string()))?;
        let cfg = Arc::new(cfg);
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads.unwrap_or(0))
            .build()
            .map_err(|e| PyValueError::new_err(e.to_string()))?;
        let slots = (0..num_envs as u64)
            .map(|i| Slot::new(cfg.clone(), seed.wrapping_add(i), starts))
            .collect();
        Ok(Self {
            base,
            slots,
            starts,
            focus: Focus::default(),
            pool,
        })
    }

    #[getter]
    fn num_envs(&self) -> usize {
        self.slots.len()
    }

    /// 다음에 시작하는 전투부터 적용한다. 진행 중인 전투는 그대로 둔다.
    #[pyo3(signature = (chance, min_hp, max_hp=1.0))]
    fn set_late_start(&mut self, chance: f64, min_hp: f64, max_hp: f64) -> PyResult<()> {
        self.starts.late = LateStart::new(chance, min_hp, max_hp)?;
        Ok(())
    }

    /// 제단 연습의 비율과 단계(모자란 촛불 수)를 바꾼다. 다음에 시작하는 전투부터 적용한다.
    fn set_altar_start(&mut self, chance: f64, level: u32) -> PyResult<()> {
        self.starts.altar = AltarPractice::new(chance, level)?;
        Ok(())
    }

    /// 목숨 연습의 비율과 해골 수를 바꾼다. 다음에 시작하는 전투부터 적용한다.
    fn set_few_skulls(&mut self, chance: f64, skulls: u32) -> PyResult<()> {
        self.starts.few = FewSkulls::new(chance, skulls)?;
        Ok(())
    }

    /// 제단 회복의 추가 보상을 바꾼다. 진행 중인 전투에도 바로 적용한다.
    fn set_heal_bonus(&mut self, bonus: f64) -> PyResult<()> {
        if !(bonus >= 0.0 && bonus.is_finite()) {
            return Err(PyValueError::new_err("heal_bonus는 0 이상"));
        }
        if !self.focus.levels.is_empty() {
            return Err(PyValueError::new_err("set_levels와 함께 쓸 수 없음"));
        }
        let Some(first) = self.slots.first() else {
            return Ok(());
        };
        let mut cfg = first.env.config().clone();
        cfg.env.reward.heal_bonus = bonus;
        let cfg = Arc::new(cfg);
        for s in &mut self.slots {
            s.env.set_config(cfg.clone());
        }
        Ok(())
    }

    /// 죽은 장면을 다시 하는 데 쓸 스텝의 비율을 바꾼다. 진행 중인 전투는 그대로 둔다.
    fn set_retry_share(&mut self, share: f64) -> PyResult<()> {
        self.starts.retry = step_share(share)?;
        Ok(())
    }

    /// 골라 둔 장면을 연습하는 데 쓸 스텝의 비율을 바꾼다. 진행 중인 전투는 그대로 둔다.
    fn set_hard_share(&mut self, share: f64) -> PyResult<()> {
        self.starts.hard = step_share(share)?;
        Ok(())
    }

    /// 시작 칸(해골 2~5개 × 보스 HP 10칸)마다 고를 비중을 정한다. 다음에 시작하는 전투부터 다른 시작 설정 대신 쓴다.
    fn set_start_cells(&mut self, weights: Vec<f64>) -> PyResult<()> {
        let total: f64 = weights.iter().sum();
        let fits = weights.len() == (CELL_SKULLS * CELL_HP) as usize;
        if !(fits && total.is_finite() && total > 0.0 && weights.iter().all(|w| *w >= 0.0)) {
            return Err(PyValueError::new_err(
                "비중은 0 이상 40개, 합은 0보다 커야 함",
            ));
        }
        let mut sum = 0.0;
        self.focus.cells = (weights.iter())
            .map(|w| {
                sum += w / total;
                sum
            })
            .collect();
        Ok(())
    }

    /// 전투마다 고를 난도를 (비중, 데미지 배율, 독 안개의 초당 피해, 쓰러진 잔영의 피해)로 정한다.
    /// 다음에 시작하는 전투부터 적용한다.
    fn set_levels(&mut self, levels: Vec<(f64, f64, f32, f32)>) -> PyResult<()> {
        let total: f64 = levels.iter().map(|l| l.0).sum();
        if !(total.is_finite() && total > 0.0 && levels.iter().all(|l| l.0 >= 0.0)) {
            return Err(PyValueError::new_err("비중은 0 이상, 합은 0보다 커야 함"));
        }
        let base = &self.base;
        let mut sum = 0.0;
        self.focus.levels = (levels.iter())
            .map(|&(weight, damage_mult, mist, downed)| {
                let env = EnvDef {
                    damage_mult,
                    mist_damage: Some(mist),
                    downed_damage: Some(downed),
                    ..base.env.clone()
                };
                let cfg = Config::builtin(&base.job, base.cut.clone(), env)
                    .map_err(|e| PyValueError::new_err(e.to_string()))?;
                sum += weight / total;
                Ok((sum, damage_mult, Arc::new(cfg)))
            })
            .collect::<PyResult<_>>()?;
        Ok(())
    }

    /// 전투마다 지금 장면을 남긴다. 다시 부르면 덮어쓴다.
    fn mark_scenes(&mut self) {
        for s in &mut self.slots {
            s.mark = Some(s.env.clone());
        }
    }

    /// 남겨 둔 장면 가운데 이 전투들의 것을 연습할 장면으로 모은다. 최근 512개만 쓴다.
    fn keep_scenes(&mut self, battles: Vec<usize>) -> PyResult<()> {
        if battles.iter().any(|i| *i >= self.slots.len()) {
            return Err(PyValueError::new_err("없는 전투 번호"));
        }
        for i in battles {
            if let Some(scene) = self.slots[i].mark.take() {
                if self.focus.scenes.len() == HARD_SCENES {
                    self.focus.scenes.pop_front();
                }
                self.focus.scenes.push_back(scene);
            }
        }
        Ok(())
    }

    #[pyo3(signature = (seed=None))]
    fn reset_batch<'py>(
        &mut self,
        py: Python<'py>,
        seed: Option<u64>,
    ) -> (Bound<'py, PyArray2<f32>>, Bound<'py, PyArray2<bool>>) {
        let stride = self.slots.len() as u64;
        let starts = self.starts;
        self.focus.scenes.clear();
        for (i, s) in self.slots.iter_mut().enumerate() {
            let seed = match seed {
                Some(base) => base.wrapping_add(i as u64),
                None => s.seed.wrapping_add(stride),
            };
            s.failures = Failures::default();
            s.mark = None;
            s.reset(seed, starts, &self.focus);
        }
        let (obs, mask) = py.detach(|| self.observe());
        (obs.into_pyarray(py), mask.into_pyarray(py))
    }

    fn step_batch<'py>(
        &mut self,
        py: Python<'py>,
        actions: PyReadonlyArray1<'py, i64>,
    ) -> PyResult<Batch<'py>> {
        let n = self.slots.len();
        let actions = actions
            .as_array()
            .iter()
            .map(|&a| usize::try_from(a).ok().and_then(ActionId::from_index))
            .collect::<Option<Vec<_>>>()
            .filter(|a| a.len() == n)
            .ok_or_else(|| {
                PyValueError::new_err(format!("행동은 0~{} 사이 값 {n}개", N_ACT - 1))
            })?;
        let (results, obs, mask) = py.detach(|| {
            let mut results = Vec::with_capacity(n);
            let (slots, starts, focus) = (&mut self.slots, self.starts, &self.focus);
            self.pool.install(|| {
                slots
                    .par_iter_mut()
                    .zip(&actions)
                    .with_min_len(Self::CHUNK)
                    .map(|(s, &a)| s.step(a, n as u64, starts, focus))
                    .collect_into_vec(&mut results);
            });
            let (obs, mask) = self.observe();
            (results, obs, mask)
        });
        let episodes = PyList::empty(py);
        for (i, (_, done)) in results.iter().enumerate() {
            let Some(f) = done else { continue };
            let d = PyDict::new(py);
            d.set_item("env", i)?;
            d.set_item("seed", f.seed)?;
            d.set_item("obs", PyArray1::from_slice(py, &f.obs))?;
            d.set_item("outcome", outcome_name(f.outcome))?;
            d.set_item("seconds", f.seconds)?;
            d.set_item("boss_hp", f.boss_hp)?;
            d.set_item("start_hp", f.start_hp)?;
            d.set_item("skulls", f.skulls)?;
            d.set_item("level", f.level)?;
            d.set_item("few_skulls", f.few_skulls)?;
            d.set_item("altar_missing", f.altar_missing)?;
            d.set_item("retry", f.retry)?;
            d.set_item("truncated", f.truncated)?;
            d.set_item("thread_hits", f.tally.thread_hits)?;
            d.set_item("purifies", f.tally.purifies)?;
            d.set_item("healed", f.tally.healed)?;
            d.set_item("skulls_lost", f.tally.skulls_lost)?;
            d.set_item("deaths", f.tally.deaths)?;
            episodes.append(d)?;
        }
        let rewards: Vec<f32> = results.iter().map(|r| r.0).collect();
        let dones: Vec<bool> = results.iter().map(|r| r.1.is_some()).collect();
        Ok((
            obs.into_pyarray(py),
            rewards.into_pyarray(py),
            dones.into_pyarray(py),
            mask.into_pyarray(py),
            episodes,
        ))
    }

    /// 고른 전투마다 행동별로 `depth`스텝 앞까지 미리 해 본 할인 보상 합의 평균.
    /// `among`(전투 × 행동)을 주면 그 행동만 해 보고 나머지는 `-inf`다.
    #[pyo3(signature = (policy, envs, depth, samples, seed = 0, among = None))]
    #[allow(clippy::too_many_arguments)]
    fn look_ahead<'py>(
        &self,
        py: Python<'py>,
        policy: &[u8],
        envs: PyReadonlyArray1<'py, i64>,
        depth: u32,
        samples: u32,
        seed: u64,
        among: Option<PyReadonlyArray2<'py, bool>>,
    ) -> PyResult<Bound<'py, PyArray2<f32>>> {
        let plan = Lookahead { depth, samples };
        let (scores, _) = self.try_ahead(py, policy, &envs, plan, seed, among.as_ref(), false)?;
        Ok(scores.into_pyarray(py))
    }

    /// `look_ahead`의 점수와, 끝나지 않고 멈춘 미래마다 (고른 전투의 순번, 행동)과 마지막 관측.
    #[pyo3(signature = (policy, envs, depth, samples, seed = 0))]
    fn look_ahead_ends<'py>(
        &self,
        py: Python<'py>,
        policy: &[u8],
        envs: PyReadonlyArray1<'py, i64>,
        depth: u32,
        samples: u32,
        seed: u64,
    ) -> PyResult<Ends<'py>> {
        let plan = Lookahead { depth, samples };
        let (scores, ends) = self.try_ahead(py, policy, &envs, plan, seed, None, true)?;
        let n: usize = ends.iter().map(|e| e.0.len()).sum();
        let (mut at, mut obs) = (Vec::with_capacity(2 * n), Vec::with_capacity(n * N_OBS));
        for (i, (actions, seen)) in ends.into_iter().enumerate() {
            at.extend(actions.iter().flat_map(|a| [i as i64, *a]));
            obs.extend(seen);
        }
        let at = Array2::from_shape_vec((n, 2), at).expect("순번 크기");
        let obs = Array2::from_shape_vec((n, N_OBS), obs).expect("관측 크기");
        Ok((
            scores.into_pyarray(py),
            at.into_pyarray(py),
            obs.into_pyarray(py),
        ))
    }

    fn scripted_actions<'py>(&self, py: Python<'py>) -> Bound<'py, PyArray1<i64>> {
        let actions: Vec<i64> = self
            .slots
            .iter()
            .map(|s| full_dps_action(&s.env) as i64)
            .collect();
        actions.into_pyarray(py)
    }
}

/// 멈춘 미래들의 행동과 마지막 관측
type Stopped = (Vec<i64>, Vec<f32>);
type Ends<'py> = (
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<i64>>,
    Bound<'py, PyArray2<f32>>,
);

impl VecSim {
    #[allow(clippy::too_many_arguments)]
    fn try_ahead(
        &self,
        py: Python<'_>,
        policy: &[u8],
        envs: &PyReadonlyArray1<'_, i64>,
        plan: Lookahead,
        seed: u64,
        among: Option<&PyReadonlyArray2<'_, bool>>,
        keep_ends: bool,
    ) -> PyResult<(Array2<f32>, Vec<Stopped>)> {
        let policy = MlpPolicy::from_bytes(policy).map_err(PyValueError::new_err)?;
        if plan.depth == 0 || plan.samples == 0 {
            return Err(PyValueError::new_err("depth와 samples는 1 이상"));
        }
        let picked = envs
            .as_array()
            .iter()
            .map(|&i| usize::try_from(i).ok().and_then(|i| self.slots.get(i)))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| PyValueError::new_err("없는 전투 번호"))?;
        let n = picked.len();
        let among = match among {
            Some(m) if m.shape() != [n, N_ACT] => {
                return Err(PyValueError::new_err("among은 고른 전투 × 행동"));
            }
            Some(m) => m
                .as_array()
                .outer_iter()
                .map(|r| std::array::from_fn(|a| r[a]))
                .collect(),
            None => vec![[true; N_ACT]; n],
        };
        let mut out = vec![0.0f32; n * N_ACT];
        let mut ends = vec![Stopped::default(); n];
        py.detach(|| {
            self.pool.install(|| {
                picked
                    .par_iter()
                    .zip(out.par_chunks_mut(N_ACT))
                    .zip(&mut ends)
                    .enumerate()
                    .for_each_init(
                        || policy.clone(),
                        |p, (i, ((s, o), kept))| {
                            let seed = seed.wrapping_add((i as u64) << 20);
                            let scores = plan.scores_with(&s.env, p, seed, &among[i], |a, e| {
                                if keep_ends {
                                    kept.0.push(a as i64);
                                    kept.1.extend(e.obs());
                                }
                            });
                            o.copy_from_slice(&scores);
                        },
                    );
            });
        });
        let out = Array2::from_shape_vec((n, N_ACT), out).expect("점수 크기");
        Ok((out, ends))
    }
}

/// 관측 벡터의 (이름, 시작 칸, 칸 수).
#[pyfunction]
fn obs_layout() -> Vec<(&'static str, usize, usize)> {
    sim_core::obs_layout(&Arc::new(Config::default_adele_hilla()))
        .into_iter()
        .map(|f| (f.name, f.start, f.len))
        .collect()
}

#[pymodule]
fn maple_sim(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add("OBS_DIM", N_OBS)?;
    m.add("NUM_ACTIONS", N_ACT)?;
    let names: Vec<String> = ActionId::ALL.iter().map(|a| format!("{a:?}")).collect();
    m.add("ACTIONS", names)?;
    m.add_function(wrap_pyfunction!(obs_layout, m)?)?;
    duel::register(m)?;
    m.add_class::<VecSim>()
}
