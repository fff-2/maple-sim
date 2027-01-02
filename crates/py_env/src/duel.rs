//! 대전 학습용 바인딩. 환경 `i`의 두 자리는 `2i`, `2i + 1`행이다.

use numpy::ndarray::Array2;
use numpy::{
    IntoPyArray, PyArray1, PyArray2, PyReadonlyArray1, PyReadonlyArray2, PyUntypedArrayMethods,
};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList};
use rayon::prelude::*;
use rayon::ThreadPool;
use sim_core::duel::{DuelConfig, DuelState, BOTH};
use sim_core::duel_ai::{play_round, Agent, DuelPolicy, Pilot, OBS_VERSION};
use sim_core::duel_bot::{Bot, Style};
use sim_core::duel_env::{
    DuelEnv, EnvOpts, FoeDef, RoundEnd, DUEL_ACTS, DUEL_FULL, DUEL_OBS, MAX_LATE,
};
use std::sync::Arc;

/// 스레드마다 최소한 이만큼 묶어서 맡긴다.
const CHUNK: usize = 16;
/// 봇이 기억하는 프레임보다 작아야 한다
const MAX_BOT_LATE: u32 = 31;

type Obs<'py> = Bound<'py, PyArray2<f32>>;
type Flags<'py> = Bound<'py, PyArray1<bool>>;
type Batch<'py> = (
    Obs<'py>,
    Bound<'py, PyArray1<f32>>,
    Flags<'py>,
    Flags<'py>,
    Bound<'py, PyList>,
);

fn bad(m: impl Into<String>) -> PyErr {
    PyValueError::new_err(m.into())
}

fn pool(threads: usize) -> PyResult<ThreadPool> {
    let pool = rayon::ThreadPoolBuilder::new().num_threads(threads);
    pool.build().map_err(|e| bad(e.to_string()))
}

/// 여러 대전을 한 번에 진행한다.
#[pyclass]
pub struct DuelVecSim {
    cfg: Arc<DuelConfig>,
    envs: Vec<DuelEnv>,
    foes: Vec<FoeDef>,
    seed: u64,
    /// 1번 자리를 봇이 맡는 환경의 수. 앞쪽부터다.
    bots: usize,
    opts: EnvOpts,
    pool: ThreadPool,
}

impl DuelVecSim {
    fn start(&mut self, num_envs: usize) {
        let env = |i| {
            let seed = self.seed.wrapping_add(i as u64);
            DuelEnv::new(self.cfg.clone(), seed, i < self.bots, &self.foes, self.opts)
        };
        self.envs = (0..num_envs).map(env).collect();
    }

    /// 관측과 `live`. 봇이 맡은 행은 0이다.
    fn observe(&self) -> (Array2<f32>, Vec<bool>) {
        let rows = self.envs.len() * 2;
        let mut obs = vec![0.0f32; rows * DUEL_FULL];
        let mut live = vec![false; rows];
        self.pool.install(|| {
            self.envs
                .par_iter()
                .zip(obs.par_chunks_mut(2 * DUEL_FULL))
                .zip(live.par_chunks_mut(2))
                .with_min_len(CHUNK)
                .for_each(|((env, obs), live)| {
                    let seats = if env.with_bot() { 1 } else { 2 };
                    let rows = obs.as_chunks_mut::<DUEL_FULL>().0;
                    for (i, row) in rows.iter_mut().enumerate().take(seats) {
                        env.seats[i].full(row);
                        live[i] = env.live(i);
                    }
                });
        });
        let obs = Array2::from_shape_vec((rows, DUEL_FULL), obs).expect("관측 크기");
        (obs, live)
    }
}

#[pymethods]
impl DuelVecSim {
    #[new]
    #[pyo3(signature = (num_envs, seed = 0, bots = 0, gamma = 0.995, late = (16, 16), varied = 0.4, threads = 0))]
    fn new(
        num_envs: usize,
        seed: u64,
        bots: usize,
        gamma: f32,
        late: (u32, u32),
        varied: f32,
        threads: usize,
    ) -> PyResult<Self> {
        if num_envs == 0 || bots > num_envs {
            return Err(bad("num_envs는 1 이상, bots는 num_envs 이하"));
        }
        if !(0.0..=1.0).contains(&gamma) || !(0.0..=1.0).contains(&varied) {
            return Err(bad("gamma와 varied는 0~1"));
        }
        if late.0 > late.1 || late.1 > MAX_LATE {
            return Err(bad(format!("late는 0 <= 최저 <= 최고 <= {MAX_LATE}")));
        }
        let mut sim = Self {
            cfg: Arc::new(DuelConfig::builtin()),
            envs: Vec::new(),
            foes: vec![FoeDef {
                style: Style::Mix,
                late: [20, 20],
                weight: 1.0,
            }],
            seed,
            bots,
            opts: EnvOpts {
                gamma,
                late: [late.0, late.1],
                varied,
            },
            pool: pool(threads)?,
        };
        sim.start(num_envs);
        Ok(sim)
    }

    #[getter]
    fn num_envs(&self) -> usize {
        self.envs.len()
    }

    /// 봇 상대를 (이름, 늦음 최저, 최고, 비중)으로 정한다. 다음에 시작하는 경기부터 쓴다.
    fn set_foes(&mut self, foes: Vec<(String, u32, u32, f32)>) -> PyResult<()> {
        let foes = foes
            .into_iter()
            .map(|(name, lo, hi, weight)| {
                let style =
                    Style::from_name(&name).ok_or_else(|| bad(format!("없는 봇: {name}")))?;
                if lo > hi || hi > MAX_BOT_LATE {
                    return Err(bad(format!("늦음은 0 <= 최저 <= 최고 <= {MAX_BOT_LATE}")));
                }
                if !(weight.is_finite() && weight >= 0.0) {
                    return Err(bad("비중은 0 이상"));
                }
                Ok(FoeDef {
                    style,
                    late: [lo, hi],
                    weight,
                })
            })
            .collect::<PyResult<Vec<_>>>()?;
        if foes.iter().all(|f| f.weight == 0.0) {
            return Err(bad("비중이 있는 봇이 하나는 있어야 한다"));
        }
        self.foes = foes;
        Ok(())
    }

    /// 모든 환경을 처음 시드로 새로 시작한다.
    fn reset_batch<'py>(&mut self, py: Python<'py>) -> (Obs<'py>, Flags<'py>) {
        let (obs, live) = py.detach(|| {
            self.start(self.envs.len());
            self.observe()
        });
        (obs.into_pyarray(py), live.into_pyarray(py))
    }

    fn step_batch<'py>(
        &mut self,
        py: Python<'py>,
        actions: PyReadonlyArray1<'py, i64>,
    ) -> PyResult<Batch<'py>> {
        let n = self.envs.len();
        let bot_row = |i: usize| i % 2 == 1 && i / 2 < self.bots;
        let actions = actions
            .as_array()
            .iter()
            .enumerate()
            .map(|(i, &a)| match u8::try_from(a) {
                _ if bot_row(i) => Some(0),
                Ok(a) if (a as usize) < DUEL_ACTS => Some(a),
                _ => None,
            })
            .collect::<Option<Vec<u8>>>()
            .filter(|a| a.len() == 2 * n)
            .ok_or_else(|| bad(format!("행동은 0~{} 사이 값 {}개", DUEL_ACTS - 1, 2 * n)))?;
        let (results, obs, live) = py.detach(|| {
            let mut results: Vec<(f32, Option<RoundEnd>)> = Vec::with_capacity(n);
            let (envs, foes) = (&mut self.envs, &self.foes);
            self.pool.install(|| {
                envs.par_iter_mut()
                    .zip(actions.as_chunks::<2>().0)
                    .with_min_len(CHUNK)
                    .map(|(env, a)| env.step(*a, foes))
                    .collect_into_vec(&mut results);
            });
            let (obs, live) = self.observe();
            (results, obs, live)
        });
        let mut rewards = Vec::with_capacity(2 * n);
        let mut dones = Vec::with_capacity(2 * n);
        let episodes = PyList::empty(py);
        for (i, (reward, end)) in results.iter().enumerate() {
            rewards.extend([*reward, if i < self.bots { 0.0 } else { -reward }]);
            dones.extend([end.is_some(); 2]);
            let Some(end) = end else { continue };
            let d = PyDict::new(py);
            d.set_item("env", i)?;
            d.set_item("winner", end.winner)?;
            d.set_item("frames", end.frames)?;
            d.set_item("hp", (end.hp[0], end.hp[1]))?;
            d.set_item("timeout", end.timeout())?;
            d.set_item("foe", end.foe.map(Style::name))?;
            d.set_item("varied", end.varied)?;
            d.set_item("match_over", end.match_over)?;
            episodes.append(d)?;
        }
        Ok((
            obs.into_pyarray(py),
            rewards.into_pyarray(py),
            dones.into_pyarray(py),
            live.into_pyarray(py),
            episodes,
        ))
    }
}

/// 평가에서 싸우는 쪽: 봇의 이름이나 내보낸 정책 파일의 내용
#[derive(FromPyObject)]
pub enum Fighter {
    Name(String),
    File(Vec<u8>),
}

enum Plan {
    Bot(Style, Option<u32>),
    Policy(Box<DuelPolicy>),
}

impl Plan {
    /// `Tap6`처럼 뒤에 붙은 수는 연타하는 주기다.
    fn of(f: Fighter, late: u32) -> PyResult<Self> {
        let most = match &f {
            Fighter::Name(_) => MAX_BOT_LATE,
            Fighter::File(_) => MAX_LATE,
        };
        if late > most {
            return Err(bad(format!("늦음은 {most} 이하")));
        }
        match f {
            Fighter::File(bytes) => {
                let policy = DuelPolicy::from_bytes(&bytes).map_err(bad)?;
                Ok(Self::Policy(Box::new(policy)))
            }
            Fighter::Name(name) => {
                let period = name.strip_prefix("Tap").and_then(|n| n.parse().ok());
                let style = match period {
                    Some(0) => None,
                    Some(_) => Some(Style::Tap),
                    None => Style::from_name(&name),
                };
                let style = style.ok_or_else(|| bad(format!("없는 봇: {name}")))?;
                Ok(Self::Bot(style, period))
            }
        }
    }

    fn pilot(&self, me: usize, late: u32, spread: u32, seed: u64, shift: u32) -> Pilot {
        match self {
            Self::Bot(style, period) => {
                let mut bot = Bot::new(*style, me, late as usize, seed);
                bot.period = period.unwrap_or(bot.period);
                Pilot::Bot(Box::new(bot))
            }
            Self::Policy(policy) => {
                let mut agent = Agent::new((**policy).clone(), me, late, seed);
                agent.shift = shift;
                agent.spread = spread;
                Pilot::Agent(Box::new(agent))
            }
        }
    }
}

/// 평가의 합. 모두 `a`가 본 것이고, 자리와 행동만 `[a, b]`나 `[왼쪽, 오른쪽]`이다.
#[derive(Default)]
struct Score {
    /// `a`의 승, 패, 무
    results: [u32; 3],
    timeouts: u32,
    /// `a`가 왼쪽, 오른쪽일 때의 점수와 판 수
    seats: [(f64, u32); 2],
    picked: [[u64; DUEL_ACTS]; 2],
    frames: Vec<u32>,
}

impl Score {
    fn add(&mut self, end: &RoundEnd, a_seat: usize) {
        let result = match end.winner {
            2 => 2,
            w => (w as usize != a_seat) as usize,
        };
        self.results[result] += 1;
        self.timeouts += end.timeout() as u32;
        let seat = &mut self.seats[a_seat];
        seat.0 += [1.0, 0.0, 0.5][result];
        seat.1 += 1;
        self.frames.push(end.frames);
    }

    fn count(&mut self, who: usize, pilot: &Pilot) {
        if let Pilot::Agent(agent) = pilot {
            for (sum, n) in self.picked[who].iter_mut().zip(agent.picked) {
                *sum += n as u64;
            }
        }
    }

    fn merge(mut self, o: Self) -> Self {
        for k in 0..3 {
            self.results[k] += o.results[k];
        }
        self.timeouts += o.timeouts;
        for i in BOTH {
            self.seats[i].0 += o.seats[i].0;
            self.seats[i].1 += o.seats[i].1;
            for (sum, n) in self.picked[i].iter_mut().zip(o.picked[i]) {
                *sum += n;
            }
        }
        self.frames.extend(o.frames);
        self
    }
}

/// 정식 시작에서 `rounds`판을 치른다. 늘 있는 두 라운드씩 새 경기로 하고 경기마다 자리를 바꾼다.
#[pyfunction]
#[pyo3(signature = (a, b, rounds, late_a = 16, late_b = 16, seed = 0, shift_b = 0, threads = 0, spread = 0))]
#[allow(clippy::too_many_arguments)]
pub fn duel_eval<'py>(
    py: Python<'py>,
    a: Fighter,
    b: Fighter,
    rounds: u32,
    late_a: u32,
    late_b: u32,
    seed: u64,
    shift_b: u32,
    threads: usize,
    spread: u32,
) -> PyResult<Bound<'py, PyDict>> {
    if rounds == 0 {
        return Err(bad("rounds는 1 이상"));
    }
    let plans = [Plan::of(a, late_a)?, Plan::of(b, late_b)?];
    let (late, shift) = ([late_a, late_b], [0, shift_b]);
    let pool = pool(threads)?;
    let cfg = DuelConfig::builtin();
    let play = |game: u32| {
        let a_seat = (game % 2) as usize;
        let mut pilots = BOTH.map(|i| {
            let who = i ^ a_seat;
            let seed = seed.wrapping_add(game as u64 * 2 + who as u64);
            plans[who].pilot(i, late[who], spread, seed, shift[who])
        });
        let (mut s, mut score) = (DuelState::new(&cfg), Score::default());
        for _ in 0..(rounds - game * 2).min(2) {
            score.add(&play_round(&cfg, &mut s, &mut pilots), a_seat);
        }
        for i in BOTH {
            score.count(i ^ a_seat, &pilots[i]);
        }
        score
    };
    let score = py.detach(|| {
        pool.install(|| {
            let games = (0..rounds.div_ceil(2)).into_par_iter().map(play);
            let all: Vec<Score> = games.collect();
            all.into_iter().fold(Score::default(), Score::merge)
        })
    });
    let [wins, losses, draws] = score.results;
    let rate = |(won, n): (f64, u32)| (n > 0).then_some(won / n as f64);
    let share = |picked: &[u64; DUEL_ACTS]| {
        let all: u64 = picked.iter().sum();
        (all > 0).then(|| picked.map(|n| n as f64 / all as f64).to_vec())
    };
    let d = PyDict::new(py);
    d.set_item("rounds", rounds)?;
    d.set_item("wins", wins)?;
    d.set_item("draws", draws)?;
    d.set_item("losses", losses)?;
    d.set_item("timeouts", score.timeouts)?;
    d.set_item("rate", (wins as f64 + draws as f64 * 0.5) / rounds as f64)?;
    d.set_item("seat_rates", (rate(score.seats[0]), rate(score.seats[1])))?;
    d.set_item("actions_a", share(&score.picked[0]))?;
    d.set_item("actions_b", share(&score.picked[1]))?;
    d.set_item("frames", score.frames.into_pyarray(py))?;
    Ok(d)
}

/// 내보낸 정책의 행동 확률(행 × 12). torch와 견줄 때 쓴다.
#[pyfunction]
pub fn duel_probs<'py>(
    py: Python<'py>,
    policy: Vec<u8>,
    obs: PyReadonlyArray2<'py, f32>,
) -> PyResult<Obs<'py>> {
    let mut policy = DuelPolicy::from_bytes(&policy).map_err(bad)?;
    if obs.shape()[1] != DUEL_OBS {
        return Err(bad(format!("관측은 {DUEL_OBS}칸")));
    }
    let mut out = Array2::zeros((obs.shape()[0], DUEL_ACTS));
    for (row, mut out) in obs.as_array().outer_iter().zip(out.outer_iter_mut()) {
        let probs = policy.probs(&std::array::from_fn(|i| row[i]));
        for (to, p) in out.iter_mut().zip(probs) {
            *to = p;
        }
    }
    Ok(out.into_pyarray(py))
}

/// 대전 관측의 (이름, 시작 칸, 칸 수). `now`부터는 가치망만 본다.
#[pyfunction]
pub fn duel_obs_layout() -> Vec<(&'static str, usize, usize)> {
    let fields = sim_core::duel_env::duel_obs_layout().into_iter();
    fields.map(|f| (f.name, f.start, f.len)).collect()
}

/// 규칙(`data/duel.json`)이 같은지 견주는 값. 정책 파일의 머리말에 적는다.
#[pyfunction]
pub fn duel_rules() -> u32 {
    DuelConfig::rules_hash()
}

pub fn register(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add("DUEL_OBS", DUEL_OBS)?;
    m.add("DUEL_FULL", DUEL_FULL)?;
    m.add("DUEL_ACTS", DUEL_ACTS)?;
    m.add("DUEL_OBS_VERSION", OBS_VERSION)?;
    m.add("DUEL_BOTS", Style::ALL.map(Style::name))?;
    m.add_function(wrap_pyfunction!(duel_eval, m)?)?;
    m.add_function(wrap_pyfunction!(duel_probs, m)?)?;
    m.add_function(wrap_pyfunction!(duel_obs_layout, m)?)?;
    m.add_function(wrap_pyfunction!(duel_rules, m)?)?;
    m.add_class::<DuelVecSim>()
}
