//! 1대1 대전의 래퍼. 규칙과 롤백은 `sim_core`에 있다.

use crate::to_json;
use serde_json::{json, Value};
use sim_core::{
    duel::{button, DuelConfig, Phase, BOTH},
    duel_ai::{Agent, DuelPolicy, Pilot},
    duel_bot::{Bot, Style},
    duel_net::{Advance, Session, MAX_AHEAD, MAX_PACKET},
    duel_win::{DuelWin, WinMeter},
    skills::cooldown_left,
};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct DuelSim {
    session: Session,
    policy: Option<DuelPolicy>,
    /// 자리마다 사람 대신 누르는 쪽
    pilots: [Option<Pilot>; 2],
    meter: Option<WinMeter>,
}

#[wasm_bindgen]
impl DuelSim {
    /// `me`는 내 자리(0 왼쪽, 1 오른쪽). 상대도 같은 경기를 다른 자리로 만든다.
    #[wasm_bindgen(constructor)]
    pub fn new(me: u32) -> DuelSim {
        let me = me as usize & 1;
        DuelSim {
            session: Session::new(Arc::new(DuelConfig::builtin()), me),
            policy: None,
            pilots: [None, None],
            meter: None,
        }
    }

    /// 두 사람의 규칙이 같은지 견주는 값
    pub fn rules() -> u32 {
        DuelConfig::rules_hash()
    }

    /// 온라인 대전 1프레임. 0 진행함, 1 상대를 기다림, 2 잠깐 쉼, 3 계산이 어긋남.
    /// 1과 2에서는 버튼을 쓰지 않았다.
    pub fn advance(&mut self, buttons: u32) -> u32 {
        let code = match self.session.advance(buttons as u16) {
            Advance::Moved => 0,
            Advance::Waiting => 1,
            Advance::Resting => 2,
            Advance::Desync => 3,
        };
        self.measure();
        code
    }

    pub fn packet(&self) -> Vec<u8> {
        let mut buf = [0; MAX_PACKET];
        let n = self.session.write_packet(&mut buf);
        buf[..n].to_vec()
    }

    /// 상대가 보낸 것. 읽을 수 없으면 버리고 `false`
    pub fn receive(&mut self, data: &[u8]) -> bool {
        self.session.receive(data)
    }

    /// 한 컴퓨터에서 둘이 할 때의 1프레임
    pub fn tick_local(&mut self, left: u32, right: u32) {
        self.session.advance_local([left as u16, right as u16]);
        self.measure();
    }

    /// 학습한 AI 파일을 읽는다.
    pub fn load_ai(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.policy = Some(DuelPolicy::from_bytes(bytes)?);
        Ok(())
    }

    /// 예상 승률 파일을 읽는다. 경기를 시작하기 전에 부른다.
    pub fn load_win(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.meter = Some(WinMeter::new(DuelWin::from_bytes(bytes)?));
        Ok(())
    }

    /// 왼쪽이 이번 라운드를 이길 확률(0~1). 승률 파일을 읽지 않았으면 음수
    pub fn win_chance(&self) -> f32 {
        self.meter.as_ref().map_or(-1.0, WinMeter::shown)
    }

    /// 자리를 누가 맡는지 정한다. 0 사람, 1 봇, 2 AI. AI 파일을 읽지 않았으면 `false`.
    /// `late`는 상대를 늦게 보는 프레임이다. AI는 판단할 때마다 `late`부터 `late + spread`까지에서 새로 뽑는다.
    pub fn set_pilot(&mut self, seat: u32, kind: u32, late: u32, spread: u32, seed: u32) -> bool {
        let seat = seat as usize & 1;
        let pilot = match (kind, &self.policy) {
            (0, _) => None,
            (1, _) => Some(Pilot::Bot(Box::new(Bot::new(
                Style::Mix,
                seat,
                late as usize,
                seed as u64,
            )))),
            (2, Some(policy)) => {
                let mut agent = Agent::new(policy.clone(), seat, late, seed as u64);
                agent.spread = spread;
                Some(Pilot::Agent(Box::new(agent)))
            }
            _ => return false,
        };
        self.pilots[seat] = pilot;
        true
    }

    /// `set_pilot`으로 정한 대로 1프레임. 사람이 맡은 자리만 `buttons`를 쓴다.
    pub fn tick_play(&mut self, buttons: u32) {
        let Session { cfg, state, .. } = &self.session;
        let watching = self.pilots.iter().all(Option::is_some);
        let again = state.phase == Phase::Done && !watching;
        let both = BOTH.map(|i| match &mut self.pilots[i] {
            Some(pilot) => pilot.buttons(cfg, state) | if again { button::AGAIN } else { 0 },
            None => buttons as u16,
        });
        self.session.advance_local(both);
        self.measure();
    }

    /// 지금 모습과, 아직 바뀔 수 있는 동안의 사건 `[프레임, 사건]`
    pub fn snapshot(&self) -> String {
        let s = &self.session.state;
        let events: Vec<Value> = (s.frame.saturating_sub(MAX_AHEAD + 2)..=s.frame)
            .filter_map(|f| self.session.state_at(f))
            .flat_map(|s| s.events().map(|e| json!([s.frame, e])))
            .collect();
        to_json(&json!({
            "frame": s.frame,
            "settled": self.session.settled(),
            "phase": s.phase,
            "left": s.left,
            "wins": s.wins,
            "round": s.round,
            "again": s.again,
            "winner": s.winner(),
            "pips": s.pips,
            "regen": s.regen,
            "down": BOTH.map(|i| s.down(&self.session.cfg, i)),
            "chain": s.chain.map(|c| c > 0),
            "guarding": BOTH.map(|i| s.guarding(&self.session.cfg, i)),
            "players": BOTH.map(|i| &s.bodies[i].player),
            "events": events,
        }))
    }

    /// `i`번 플레이어가 스킬마다 지금 쓸 수 있는지
    pub fn usable(&self, i: u32) -> Vec<u8> {
        let s = &self.session.state;
        let open = s.phase == Phase::Fight;
        self.per_skill(|cfg, k| (open && s.can_use(cfg, i as usize & 1, k)) as u8)
    }

    pub fn cooldowns(&self, i: u32) -> Vec<u32> {
        let w = &self.session.state.bodies[i as usize & 1];
        self.per_skill(|cfg, k| cooldown_left(&cfg.core, w, k))
    }

    /// 대전의 수치 (`data/duel.json`)
    pub fn rules_json(&self) -> String {
        to_json(&self.session.cfg.def)
    }

    /// 지금까지 다시 계산한 프레임 수와 가장 깊이 되돌아간 프레임 수
    pub fn rollbacks(&self) -> Vec<u32> {
        vec![self.session.redone, self.session.deepest]
    }

    pub fn checksum(&self) -> u32 {
        self.session.state.checksum()
    }
}

impl DuelSim {
    fn measure(&mut self) {
        if let Some(meter) = &mut self.meter {
            meter.update(&self.session);
        }
    }

    fn per_skill<T>(&self, f: impl Fn(&DuelConfig, u8) -> T) -> Vec<T> {
        let cfg = &self.session.cfg;
        (0..cfg.def.class.skills.len() as u8)
            .map(|k| f(cfg, k))
            .collect()
    }
}
