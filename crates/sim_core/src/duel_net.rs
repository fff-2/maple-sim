//! 대전의 롤백. 상대의 버튼을 모르는 동안은 마지막 버튼을 계속 누른다고 보고 먼저 진행하고,
//! 나중에 온 버튼이 다르면 그 프레임으로 되돌아가 다시 계산한다. 네트워크는 바이트만 나른다.

use crate::duel::{button, DuelConfig, DuelState};
use std::sync::Arc;

/// 내 버튼이 적용되기까지의 프레임. 상대 버튼이 도착할 시간을 번다.
pub const INPUT_DELAY: u32 = 2;
/// 상대 버튼 없이 먼저 진행할 수 있는 프레임
pub const MAX_AHEAD: u32 = 8;
/// 간직하는 상태 수. 되돌아가는 거리보다 길어야 한다.
const STATES: usize = 16;
/// 간직하는 버튼 수. 확인받지 못한 버튼은 최대 `2 * (INPUT_DELAY + MAX_AHEAD)`개다.
const INPUTS: usize = 64;
pub const CHECK_EVERY: u32 = 60;
const CHECKS: usize = 8;
const HEADER: usize = 23;
const MAX_SENT: usize = 32;
pub const MAX_PACKET: usize = HEADER + MAX_SENT * 2;
/// 앞선 쪽이 한 번 쉰 뒤 다시 쉬기까지의 최소 간격과, 차이를 평균 내는 표본 수
const REST_GAP: u32 = 10;
const SAMPLES: f32 = 20.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Advance {
    Moved,
    /// 상대의 입력이 늦어 기다린다
    Waiting,
    /// 상대보다 앞서 있어 한 프레임 쉰다
    Resting,
    /// 두 컴퓨터의 계산이 달라졌다. 이어서 할 수 없다.
    Desync,
}

pub struct Session {
    pub cfg: Arc<DuelConfig>,
    me: usize,
    pub state: DuelState,
    /// 프레임 f를 계산하기 직전의 상태는 `states[f % STATES]`
    states: Box<[DuelState]>,
    mine: [u16; INPUTS],
    /// 받은 버튼. 아직 못 받은 프레임에는 짐작한 값을 적어 둔다.
    theirs: [u16; INPUTS],
    /// 상대 버튼을 이 프레임 앞까지 모두 받았다
    known: u32,
    /// 상대가 내 버튼을 이 프레임 앞까지 모두 받았다
    acked: u32,
    /// 짐작이 틀린 가장 이른 프레임
    wrong: Option<u32>,
    peer_frame: u32,
    /// 내가 앞선 정도와 상대가 앞선 정도 (프레임)
    lead: f32,
    peer_lead: f32,
    rest_in: u32,
    checks: [Option<(u32, u32)>; CHECKS],
    peer_checks: [Option<(u32, u32)>; CHECKS],
    next_check: u32,
    desync: bool,
    /// 지금까지 다시 계산한 프레임 수와 한 번에 가장 많이 되돌아간 프레임 수
    pub redone: u32,
    pub deepest: u32,
}

impl Session {
    pub fn new(cfg: Arc<DuelConfig>, me: usize) -> Self {
        let state = DuelState::new(&cfg);
        Self {
            states: vec![state.clone(); STATES].into(),
            state,
            cfg,
            me: me & 1,
            mine: [0; INPUTS],
            theirs: [0; INPUTS],
            // 처음 몇 프레임은 입력이 적용되지 않으므로 둘 다 이미 안다
            known: INPUT_DELAY,
            acked: INPUT_DELAY,
            wrong: None,
            peer_frame: 0,
            lead: 0.0,
            peer_lead: 0.0,
            rest_in: REST_GAP,
            checks: [None; CHECKS],
            peer_checks: [None; CHECKS],
            next_check: CHECK_EVERY,
            desync: false,
            redone: 0,
            deepest: 0,
        }
    }

    pub fn frame(&self) -> u32 {
        self.state.frame
    }

    /// 이 프레임까지의 결과는 더 바뀌지 않는다
    pub fn settled(&self) -> u32 {
        self.known
            .min(self.frame())
            .min(self.wrong.unwrap_or(u32::MAX))
    }

    /// 프레임 `f`까지 계산한 상태. 너무 오래됐으면 `None`
    pub fn state_at(&self, f: u32) -> Option<&DuelState> {
        if f == self.frame() {
            return Some(&self.state);
        }
        Some(&self.states[f as usize % STATES]).filter(|s| s.frame == f && f < self.frame())
    }

    /// 한 틱 진행한다. `Waiting`과 `Resting`이면 버튼은 쓰이지 않았다.
    pub fn advance(&mut self, buttons: u16) -> Advance {
        self.replay();
        self.compare();
        if self.desync {
            return Advance::Desync;
        }
        let f = self.frame();
        if f >= self.known + MAX_AHEAD {
            return Advance::Waiting;
        }
        self.rest_in = self.rest_in.saturating_sub(1);
        if self.rest_in == 0 && (self.lead - self.peer_lead) * 0.5 >= 1.0 {
            self.rest_in = REST_GAP;
            return Advance::Resting;
        }
        self.mine[(f + INPUT_DELAY) as usize % INPUTS] = buttons & button::ALL;
        self.step();
        self.compare();
        Advance::Moved
    }

    /// 한 컴퓨터에서 둘이 할 때. 두 버튼을 모두 알므로 되돌아갈 일이 없다.
    pub fn advance_local(&mut self, buttons: [u16; 2]) {
        let i = self.frame() as usize % INPUTS;
        self.mine[i] = buttons[self.me];
        self.theirs[i] = buttons[1 - self.me];
        self.known = self.frame() + 1;
        self.step();
    }

    fn step(&mut self) {
        let f = self.state.frame;
        self.states[f as usize % STATES].clone_from(&self.state);
        let i = f as usize % INPUTS;
        if f >= self.known {
            self.theirs[i] = self.theirs[(self.known - 1) as usize % INPUTS];
        }
        let mut both = [0; 2];
        both[self.me] = self.mine[i];
        both[1 - self.me] = self.theirs[i];
        self.state.tick(&self.cfg, both);
    }

    /// 짐작이 틀렸으면 그 프레임부터 다시 계산한다
    fn replay(&mut self) {
        let Some(from) = self.wrong.take() else {
            return;
        };
        let now = self.frame();
        if from >= now {
            return;
        }
        self.redone += now - from;
        self.deepest = self.deepest.max(now - from);
        self.state.clone_from(&self.states[from as usize % STATES]);
        while self.frame() < now {
            self.step();
        }
    }

    /// 확정된 프레임의 상태를 상대의 것과 견준다
    fn compare(&mut self) {
        while self.next_check <= self.settled() {
            let f = self.next_check;
            if let Some(s) = self.state_at(f) {
                self.checks[(f / CHECK_EVERY) as usize % CHECKS] = Some((f, s.checksum()));
            }
            self.next_check += CHECK_EVERY;
        }
        for (a, b) in self.checks.iter().zip(&self.peer_checks) {
            if let (Some((f, x)), Some((g, y))) = (a, b) {
                self.desync |= f == g && x != y;
            }
        }
    }

    /// 상대에게 보낼 것을 적고 길이를 돌려준다. 상대가 받았다고 알린 적 없는 버튼은 매번 다시 보낸다.
    pub fn write_packet(&self, out: &mut [u8; MAX_PACKET]) -> usize {
        let end = self.frame() + INPUT_DELAY;
        let count = (end - self.acked.min(end)).min(MAX_SENT as u32);
        let last = self.next_check - CHECK_EVERY;
        let (at, sum) = self.checks[(last / CHECK_EVERY) as usize % CHECKS].unwrap_or((0, 0));
        let lead = self.lead.round().clamp(-100.0, 100.0) as i8;
        let words = [self.acked, self.known, self.frame(), at, sum];
        for (bytes, w) in out.as_chunks_mut::<4>().0.iter_mut().zip(words) {
            *bytes = w.to_le_bytes();
        }
        out[20] = lead as u8;
        out[21] = count as u8;
        out[22] = (count as u8) ^ 0x5a;
        for k in 0..count as usize {
            let b = self.mine[(self.acked as usize + k) % INPUTS];
            out[HEADER + k * 2..][..2].copy_from_slice(&b.to_le_bytes());
        }
        HEADER + count as usize * 2
    }

    /// 상대가 보낸 것을 읽는다. 형식이나 범위가 맞지 않으면 버리고 `false`
    pub fn receive(&mut self, data: &[u8]) -> bool {
        if data.len() < HEADER {
            return false;
        }
        let word = |i: usize| {
            u32::from_le_bytes([
                data[i * 4],
                data[i * 4 + 1],
                data[i * 4 + 2],
                data[i * 4 + 3],
            ])
        };
        let [start, acked, frame, at, sum] = [0, 1, 2, 3, 4].map(word);
        let count = data[21] as usize;
        let now = self.frame();
        let near = |f: u32| f <= now + INPUTS as u32;
        if data[22] != data[21] ^ 0x5a
            || count > MAX_SENT
            || data.len() != HEADER + count * 2
            || !near(start)
            || !near(frame)
            || acked > now + INPUT_DELAY
        {
            return false;
        }
        self.acked = self.acked.max(acked);
        if frame > self.peer_frame {
            self.peer_frame = frame;
            let lead = now as f32 - frame as f32;
            self.lead += (lead - self.lead) / SAMPLES;
            self.peer_lead += ((data[20] as i8) as f32 - self.peer_lead) / SAMPLES;
        }
        for k in 0..count {
            let f = start + k as u32;
            // 한번 받은 버튼은 다시 받아도 바꾸지 않는다. 너무 앞선 것은 나중에 다시 온다.
            if f != self.known || f >= now + (INPUTS - STATES) as u32 {
                continue;
            }
            let b =
                u16::from_le_bytes([data[HEADER + k * 2], data[HEADER + k * 2 + 1]]) & button::ALL;
            let i = f as usize % INPUTS;
            if f < now && self.theirs[i] != b {
                self.wrong = Some(self.wrong.map_or(f, |w| w.min(f)));
            }
            self.theirs[i] = b;
            self.known += 1;
        }
        if at > 0 && at % CHECK_EVERY == 0 {
            self.peer_checks[(at / CHECK_EVERY) as usize % CHECKS] = Some((at, sum));
        }
        true
    }
}
