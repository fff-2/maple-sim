//! 학습용 Python 바인딩. 전투 여러 개를 Rust 스레드에서 한 번에 진행한다.

use numpy::ndarray::Array2;
use numpy::{IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList};
use rayon::prelude::*;
use sim_core::scripted::full_dps_action;
use sim_core::{
    ActionId, Config, CooldownCut, EnvDef, Outcome, SimEnv, NUM_ACTIONS as N_ACT, OBS_DIM as N_OBS,
    TICK_HZ,
};
use std::sync::Arc;

type Obs = [f32; N_OBS];

/// 끝난 전투의 기록. 자동으로 다시 시작하기 전에 남긴다.
struct Finished {
    seed: u64,
    obs: Obs,
    outcome: Outcome,
    seconds: f64,
    boss_hp: f32,
}

struct Slot {
    env: SimEnv,
    seed: u64,
}

impl Slot {
    /// 한 스텝 진행한다. 끝나면 기록을 남기고 `stride`만큼 떨어진 시드로 다시 시작한다.
    fn step(&mut self, action: ActionId, stride: u64) -> (f32, Option<Finished>) {
        let r = self.env.step(action);
        if r.outcome == Outcome::Running {
            return (r.reward as f32, None);
        }
        let done = Finished {
            seed: self.seed,
            obs: self.env.obs(),
            outcome: r.outcome,
            seconds: self.env.world.frame as f64 / TICK_HZ as f64,
            boss_hp: self.env.world.boss_hp_ratio(self.env.config()),
        };
        self.seed = self.seed.wrapping_add(stride);
        self.env.reset(self.seed);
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

#[pyclass]
struct VecSim {
    slots: Vec<Slot>,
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
    #[pyo3(signature = (num_envs, seed=0, damage_mult=1.0, cooldown_cut=None, threads=None))]
    fn new(
        num_envs: usize,
        seed: u64,
        damage_mult: f64,
        cooldown_cut: Option<(f64, f64)>,
        threads: Option<usize>,
    ) -> PyResult<Self> {
        if num_envs == 0 {
            return Err(PyValueError::new_err("num_envs는 1 이상"));
        }
        let env = EnvDef {
            damage_mult,
            ..Config::default_adele_hilla().env
        };
        let cut = cooldown_cut.map(|(percent, seconds)| CooldownCut { percent, seconds });
        let cfg =
            Config::adele_hilla(cut, env).map_err(|e| PyValueError::new_err(e.to_string()))?;
        let cfg = Arc::new(cfg);
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads.unwrap_or(0))
            .build()
            .map_err(|e| PyValueError::new_err(e.to_string()))?;
        let slots = (0..num_envs as u64)
            .map(|i| {
                let seed = seed.wrapping_add(i);
                Slot {
                    env: SimEnv::new(cfg.clone(), seed),
                    seed,
                }
            })
            .collect();
        Ok(Self { slots, pool })
    }

    #[getter]
    fn num_envs(&self) -> usize {
        self.slots.len()
    }

    #[pyo3(signature = (seed=None))]
    fn reset_batch<'py>(
        &mut self,
        py: Python<'py>,
        seed: Option<u64>,
    ) -> (Bound<'py, PyArray2<f32>>, Bound<'py, PyArray2<bool>>) {
        let stride = self.slots.len() as u64;
        for (i, s) in self.slots.iter_mut().enumerate() {
            s.seed = match seed {
                Some(base) => base.wrapping_add(i as u64),
                None => s.seed.wrapping_add(stride),
            };
            s.env.reset(s.seed);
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
            let slots = &mut self.slots;
            self.pool.install(|| {
                slots
                    .par_iter_mut()
                    .zip(&actions)
                    .with_min_len(Self::CHUNK)
                    .map(|(s, &a)| s.step(a, n as u64))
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
            d.set_item("truncated", f.outcome == Outcome::Timeout)?;
            d.set_item("seconds", f.seconds)?;
            d.set_item("boss_hp", f.boss_hp)?;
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

    fn scripted_actions<'py>(&self, py: Python<'py>) -> Bound<'py, PyArray1<i64>> {
        let actions: Vec<i64> = self
            .slots
            .iter()
            .map(|s| full_dps_action(&s.env) as i64)
            .collect();
        actions.into_pyarray(py)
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
    m.add_class::<VecSim>()
}
