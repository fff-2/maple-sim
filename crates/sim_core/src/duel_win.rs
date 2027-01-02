//! 대전의 예상 승률: 실력이 비슷한 두 사람이 지금부터 이어서 싸울 때 이번 라운드를 이길 확률. 화면 표시에만 쓴다.
//!
//! 파일은 `maple-rl`의 `duel/win.py`가 만든다. 형식은 `duel_ai`와 같고 맨 앞만 `"DWN1"`이다.

use crate::duel::{DuelConfig, DuelState, Phase, BOTH};
use crate::duel_ai::OBS_VERSION;
use crate::duel_env::{fight, FIGHT};
use crate::duel_net::Session;
use crate::policy_mlp::{add_probs, split_head, Mlp};
use serde::{Deserialize, Serialize};

const MAGIC: &[u8] = b"DWN1";
const EXTRA: usize = 3;
/// 새로 계산하는 간격 (프레임)
const EVERY: u32 = 12;
/// 한 번에 새 값으로 다가가는 비율
const EASE: f32 = 0.5;

#[derive(Serialize, Deserialize)]
struct Head {
    /// 배울 때의 `DuelConfig::rules_hash`
    rules: u32,
    obs: u32,
    nets: Vec<Vec<usize>>,
}

#[derive(Clone)]
pub struct DuelWin(Mlp);

impl DuelWin {
    /// 다른 규칙으로 배운 파일은 읽지 않는다.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let (head, body) = split_head(bytes, MAGIC)?;
        let head: Head = serde_json::from_slice(head).map_err(|e| e.to_string())?;
        if (head.rules, head.obs) != (DuelConfig::rules_hash(), OBS_VERSION) {
            return Err("다른 규칙으로 배운 승률 파일이다".into());
        }
        let inputs = FIGHT + EXTRA;
        Mlp::read(&head.nets, body, inputs..=inputs, 2..=2).map(Self)
    }

    /// 이번 라운드를 0번이 이길, 1번이 이길, 비길 확률
    pub fn round(&mut self, cfg: &DuelConfig, s: &DuelState) -> [f32; 3] {
        let hp = BOTH.map(|i| s.bodies[i].player.hp);
        let time = s.left as f32 / cfg.def.round_frames as f32;
        let seen = BOTH.map(|i| {
            let h = (hp[i] - hp[1 - i]) / 100.0;
            (
                fight(cfg, s, i),
                [h, h * (1.0 - time), h / (0.1 + time) / 10.0],
            )
        });
        let mut total = [0.0; 3];
        let nets = self.0.len();
        for net in 0..nets {
            let out = [0, 1].map(|i| {
                let (fight, extra) = &seen[i];
                let out = self.0.run(net, &[fight, extra]);
                [out[0], out[1]]
            });
            let logits = [out[0][0], out[1][0], out[0][1] + out[1][1]];
            add_probs(&logits, &[true; 3], nets, &mut total);
        }
        total
    }

    /// 0번이 이번 라운드를 이길 확률. 비기는 것은 반으로 센다.
    /// 라운드가 시작하기 전에는 반반이고, 끝난 뒤에는 결과다.
    pub fn chance(&mut self, cfg: &DuelConfig, s: &DuelState) -> f32 {
        match s.phase {
            Phase::Ready => 0.5,
            Phase::Fight => {
                let [win, _, draw] = self.round(cfg, s);
                win + draw * 0.5
            }
            Phase::Rest | Phase::Done => {
                let [a, b] = BOTH.map(|i| s.bodies[i].player.hp);
                if a == b {
                    0.5
                } else {
                    (a > b) as u8 as f32
                }
            }
        }
    }
}

/// 화면에 적을 값. 더 바뀌지 않는 프레임만 읽어, 롤백에도 흔들리지 않고 두 컴퓨터의 값이 같다.
pub struct WinMeter {
    model: DuelWin,
    /// 다음에 계산할 프레임
    next: u32,
    shown: f32,
}

impl WinMeter {
    pub fn new(model: DuelWin) -> Self {
        Self {
            model,
            next: 0,
            shown: 0.5,
        }
    }

    /// 틱마다 부른다.
    pub fn update(&mut self, session: &Session) {
        while self.next <= session.settled() {
            if let Some(s) = session.state_at(self.next) {
                let new = self.model.chance(&session.cfg, s);
                // 라운드의 시작과 끝은 바로 적는다
                let now = s.phase != Phase::Fight;
                self.shown += (new - self.shown) * if now { 1.0 } else { EASE };
            }
            self.next += EVERY;
        }
    }

    /// 0번이 이길 확률
    pub fn shown(&self) -> f32 {
        self.shown
    }
}
