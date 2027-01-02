//! 대전의 예상 승률을 배우고 시험할 자료. 이어서 싸우는 둘은 늘 같은 방법이다.
//!
//! `play <출력> <라운드> <시드> <스레드> <방법>...`은 라운드의 순간을 모은다.
//! `check <승률 파일> <라운드> <시드> <스레드> <방법>...`은 처음부터 싸운 라운드에서 실제와 맞는지 잰다.
//! 방법은 봇의 이름이거나 `duel.export`로 뽑은 정책 파일이다.

use sim_core::duel::{button, DuelConfig, DuelState, Phase, BOTH};
use sim_core::duel_ai::{Agent, DuelPolicy, Pilot};
use sim_core::duel_bot::{Bot, Style};
use sim_core::duel_env::{fight, scatter};
use sim_core::duel_win::DuelWin;
use sim_core::world::SimRng;
use std::io::Write;

/// 모으는 순간 사이의 평균 틱
const EVERY: f32 = 120.0;

#[derive(Clone)]
enum Way {
    Bot(Style),
    Ai(DuelPolicy),
}

impl Way {
    fn read(name: &str) -> Self {
        match Style::from_name(name) {
            Some(style) => Self::Bot(style),
            None => Self::Ai(DuelPolicy::from_bytes(&std::fs::read(name).unwrap()).unwrap()),
        }
    }

    fn pilot(&self, me: usize, rng: &mut SimRng) -> Pilot {
        let seed = rng.int(0, u32::MAX - 1) as u64;
        match self {
            Self::Bot(style) => {
                let late = rng.int(14, 24) as usize;
                Pilot::Bot(Box::new(Bot::new(*style, me, late, seed)))
            }
            Self::Ai(policy) => {
                let mut agent = Agent::new(policy.clone(), me, 11, seed); // 매우 어려움과 같다
                agent.spread = 4;
                Pilot::Agent(Box::new(agent))
            }
        }
    }
}

/// 가끔 엉뚱한 버튼을 섞어 누르는 둘
struct Pair {
    pilots: [Pilot; 2],
    messy: f32,
    wild: [(u16, u32); 2],
}

impl Pair {
    fn new(ways: [&Way; 2], messy: f32, rng: &mut SimRng) -> Self {
        Self {
            pilots: BOTH.map(|i| ways[i].pilot(i, rng)),
            messy,
            wild: [(0, 0); 2],
        }
    }

    fn buttons(&mut self, cfg: &DuelConfig, s: &DuelState, rng: &mut SimRng) -> [u16; 2] {
        BOTH.map(|i| {
            let b = self.pilots[i].buttons(cfg, s);
            let (wild, left) = &mut self.wild[i];
            if *left == 0 && rng.unit() < self.messy / 8.0 {
                (*wild, *left) = (rng.int(0, button::AGAIN as u32 - 1) as u16, 8);
            }
            if *left > 0 {
                *left -= 1;
                *wild
            } else {
                b
            }
        })
    }
}

fn result(s: &DuelState) -> f32 {
    let [a, b] = s.wins;
    if a == b {
        2.0
    } else {
        (b > a) as u8 as f32
    }
}

fn play(cfg: &DuelConfig, ways: &[Way], id: u32, seed: u64) -> Vec<f32> {
    let mut rng = SimRng::new(seed + id as u64);
    let any = |rng: &mut SimRng| rng.int(0, ways.len() as u32 - 1) as usize;
    let way = any(&mut rng);
    let messy = rng.unit() * 0.15;
    let mut same = Pair::new([&ways[way]; 2], messy, &mut rng);
    let (x, y) = (any(&mut rng), any(&mut rng));
    let mut other = Pair::new([&ways[x], &ways[y]], 0.15, &mut rng);
    // 이 틱까지는 다른 둘이 싸운다. 봇은 넘겨받기 전에도 보고 있어야 기억이 찬다
    let given = if rng.unit() < 0.5 {
        rng.int(1, 2400)
    } else {
        0
    };
    // 열에 일곱은 아무 상황에서나 시작한다
    let varied = rng.unit() < 0.7;
    let mut s = DuelState::new(cfg);
    let (mut rows, mut t) = (Vec::new(), 0);
    while matches!(s.phase, Phase::Ready | Phase::Fight) {
        let ready = s.phase == Phase::Ready;
        let mine = ready || t < given;
        let hand = if mine {
            let b = other.buttons(cfg, &s, &mut rng);
            if t + 32 >= given && matches!(ways[way], Way::Bot(_)) {
                same.buttons(cfg, &s, &mut rng);
            }
            b
        } else {
            same.buttons(cfg, &s, &mut rng)
        };
        if !ready {
            if t >= given && (t == given || rng.unit() < 1.0 / EVERY) {
                rows.extend([id as f32, 0.0, (way + 10 * varied as usize) as f32]);
                rows.extend(BOTH.iter().flat_map(|i| fight(cfg, &s, *i)));
            }
            t += 1;
        }
        s.tick(cfg, hand);
        if ready && s.phase == Phase::Fight && varied {
            s.left = scatter(cfg, &mut s, &mut rng);
        }
    }
    let end = result(&s);
    for row in rows.as_chunks_mut::<WIDTH>().0 {
        row[1] = end;
    }
    rows
}

const WIDTH: usize = 3 + 2 * sim_core::duel_env::FIGHT;

/// 라운드 하나의 (승률, 결과). 결과는 이기면 1, 비기면 0.5
fn check(cfg: &DuelConfig, ways: &[Way], win: &mut DuelWin, id: u32, seed: u64) -> Vec<f32> {
    let mut rng = SimRng::new(seed + id as u64);
    let way = &ways[id as usize % ways.len()];
    let mut pair = Pair::new([way; 2], 0.0, &mut rng);
    let mut s = DuelState::new(cfg);
    let mut rows = Vec::new();
    while matches!(s.phase, Phase::Ready | Phase::Fight) {
        if s.phase == Phase::Fight && rng.unit() < 1.0 / EVERY {
            rows.extend([id as f32, win.chance(cfg, &s), 0.0]);
        }
        let b = pair.buttons(cfg, &s, &mut rng);
        s.tick(cfg, b);
    }
    let end = [1.0, 0.0, 0.5][result(&s) as usize];
    for row in rows.as_chunks_mut::<3>().0 {
        row[2] = end;
    }
    rows
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [kind, file, n, seed, threads, names @ ..] = &args[..] else {
        panic!("사용법은 파일의 맨 위에 있다");
    };
    let (n, seed): (u32, u64) = (n.parse().unwrap(), seed.parse().unwrap());
    let threads: u32 = threads.parse().unwrap();
    let cfg = DuelConfig::builtin();
    let ways: Vec<Way> = names.iter().map(|n| Way::read(n)).collect();
    let win =
        (kind == "check").then(|| DuelWin::from_bytes(&std::fs::read(file).unwrap()).unwrap());
    let parts: Vec<Vec<f32>> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads)
            .map(|k| {
                let (cfg, ways, mut win) = (&cfg, &ways, win.clone());
                scope.spawn(move || {
                    (k..n)
                        .step_by(threads as usize)
                        .flat_map(|id| match &mut win {
                            Some(win) => check(cfg, ways, win, id, seed),
                            None => play(cfg, ways, id, seed),
                        })
                        .collect()
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().unwrap()).collect()
    });
    if kind == "play" {
        let mut out = std::io::BufWriter::new(std::fs::File::create(file).unwrap());
        for x in parts.iter().flatten() {
            out.write_all(&x.to_le_bytes()).unwrap();
        }
        return;
    }
    println!("| 예상 | 순간 | 평균 예상 | 실제 |\n|---|---|---|---|");
    let rows: Vec<&[f32; 3]> = parts.iter().flat_map(|p| p.as_chunks().0).collect();
    for k in 0..10 {
        let bin: Vec<_> = rows
            .iter()
            .filter(|r| ((r[1] * 10.0) as usize).min(9) == k)
            .collect();
        let mean = |c: usize| bin.iter().map(|r| r[c]).sum::<f32>() / bin.len() as f32 * 100.0;
        println!(
            "| {}~{}% | {} | {:.1}% | {:.1}% |",
            k * 10,
            k * 10 + 10,
            bin.len(),
            mean(1),
            mean(2)
        );
    }
}
