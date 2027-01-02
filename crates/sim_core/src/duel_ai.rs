//! 학습한 대전 정책과, 사람 대신 버튼을 누르는 쪽(`Pilot`). 평가와 웹이 함께 쓴다.
//!
//! 파일은 `maple-rl`의 `duel/export.py`가 만든다. 형식은 `policy_mlp`와 같고
//! 맨 앞은 `"DUE1"`, 머리말은 `DuelInfo`다.

use crate::duel::{DuelConfig, DuelState, Phase, BOTH};
use crate::duel_bot::Bot;
use crate::duel_env::{next_round, RoundEnd, Seat, DUEL_ACTS, DUEL_OBS, SKIP, WARM};
use crate::policy_mlp::{add_probs, split_head, Mlp};
use crate::world::SimRng;
use serde::{Deserialize, Serialize};

const MAGIC: &[u8] = b"DUE1";
/// 관측의 뜻이 바뀌면 올린다
pub const OBS_VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DuelInfo {
    /// 학습할 때의 `DuelConfig::rules_hash`
    pub rules: u32,
    pub obs: u32,
    /// 학습할 때의 늦음
    pub late: u32,
    /// 신경망마다 층의 크기
    pub nets: Vec<Vec<usize>>,
}

#[derive(Clone)]
pub struct DuelPolicy {
    info: DuelInfo,
    mlp: Mlp,
}

impl DuelPolicy {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let (head, body) = split_head(bytes, MAGIC)?;
        let info: DuelInfo = serde_json::from_slice(head).map_err(|e| e.to_string())?;
        if info.obs != OBS_VERSION {
            return Err(format!("관측 버전이 다르다: {}", info.obs));
        }
        let (inputs, outputs) = (DUEL_OBS..=DUEL_OBS, DUEL_ACTS..=DUEL_ACTS);
        let mlp = Mlp::read(&info.nets, body, inputs, outputs)?;
        Ok(Self { info, mlp })
    }

    pub fn info(&self) -> &DuelInfo {
        &self.info
    }

    pub fn probs(&mut self, obs: &[f32; DUEL_OBS]) -> [f32; DUEL_ACTS] {
        let mut total = [0.0; DUEL_ACTS];
        let nets = self.mlp.len();
        for net in 0..nets {
            let out = self.mlp.run(net, &[obs]);
            add_probs(out, &[true; DUEL_ACTS], nets, &mut total);
        }
        total
    }
}

/// 확률대로 하나를 고른다. 반올림으로 합이 1보다 작으면 마지막 것이 된다.
pub fn sample(probs: &[f32; DUEL_ACTS], rng: &mut SimRng) -> u8 {
    let mut left = rng.unit();
    for (i, p) in probs.iter().enumerate() {
        left -= p;
        if left < 0.0 {
            return i as u8;
        }
    }
    DUEL_ACTS as u8 - 1
}

/// 학습한 정책으로 싸우는 쪽. 학습 환경과 같은 박자로 판단한다.
pub struct Agent {
    policy: DuelPolicy,
    seat: Seat,
    me: usize,
    late: u32,
    /// 판단할 때마다 늦음을 `late`부터 이만큼 더한 값까지에서 새로 뽑는다. `SKIP`까지
    pub spread: u32,
    rng: SimRng,
    /// 첫 판단을 늦출 틱. 박자가 어긋난 상대와 견줄 때만 쓴다.
    pub shift: u32,
    /// 라운드가 시작된 뒤 지난 틱
    clock: Option<u32>,
    /// 행동마다 고른 횟수
    pub picked: [u32; DUEL_ACTS],
}

impl Agent {
    pub fn new(policy: DuelPolicy, me: usize, late: u32, seed: u64) -> Self {
        Self {
            policy,
            seat: Seat::new(me, late),
            me,
            late,
            spread: 0,
            rng: SimRng::new(seed),
            shift: 0,
            clock: None,
            picked: [0; DUEL_ACTS],
        }
    }

    fn buttons(&mut self, cfg: &DuelConfig, s: &DuelState) -> u16 {
        if s.phase != Phase::Fight {
            self.clock = None;
            return 0;
        }
        let clock = match self.clock {
            Some(t) => {
                self.seat.see(cfg, s);
                t + 1
            }
            None => {
                if s.round == 0 {
                    // 새 경기에서는 상대의 버릇을 잊는다
                    self.seat = Seat::new(self.me, self.late);
                }
                self.seat.begin_round(cfg, s);
                0
            }
        };
        self.clock = Some(clock);
        if clock >= self.shift && (clock - self.shift).is_multiple_of(SKIP) {
            if self.spread > 0 {
                let late = self.late + self.rng.int(0, self.spread.min(SKIP));
                self.seat.set_late(late);
            }
            let mut obs = [0.0; DUEL_OBS];
            self.seat.obs(&mut obs);
            let action = sample(&self.policy.probs(&obs), &mut self.rng);
            self.picked[action as usize] += 1;
            self.seat.choose(action);
        }
        self.seat.buttons()
    }
}

/// 사람 대신 버튼을 누르는 쪽
pub enum Pilot {
    Bot(Box<Bot>),
    Agent(Box<Agent>),
}

impl Pilot {
    /// 틱마다 한 번 부른다. 싸우는 중이 아니면 0이다.
    pub fn buttons(&mut self, cfg: &DuelConfig, s: &DuelState) -> u16 {
        match self {
            // 봇은 준비하는 동안에도 봐야 기억이 찬다
            Self::Bot(bot) => {
                let b = bot.buttons(cfg, s);
                if s.phase == Phase::Fight {
                    b
                } else {
                    0
                }
            }
            Self::Agent(agent) => agent.buttons(cfg, s),
        }
    }
}

/// 다음 라운드를 정식 시작에서 끝까지 치른다. 새로 만든 상태나 끝난 경기를 주면 새 경기의 첫 라운드다.
pub fn play_round(cfg: &DuelConfig, s: &mut DuelState, pilots: &mut [Pilot; 2]) -> RoundEnd {
    next_round(cfg, s, WARM);
    let mut play = |s: &mut DuelState| {
        let b = BOTH.map(|i| pilots[i].buttons(cfg, s));
        s.tick(cfg, b);
    };
    while s.phase == Phase::Ready {
        play(s);
    }
    let start = s.frame;
    while s.phase == Phase::Fight {
        play(s);
    }
    RoundEnd::of(cfg, s, start)
}
