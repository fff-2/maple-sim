//! 봇끼리 대전을 시켜 한 가지 방법만으로 이길 수 있는지 본다.
//! 사용법: cargo run --release -p sim_core --example duel_balance [짝마다 판 수]
use sim_core::duel::{Duel, DuelConfig, DuelEvent, Phase, BOTH};
use sim_core::duel_bot::{Bot, Press, Style, Wake};
use std::sync::Arc;

/// 싸우는 방법과, 일어날 때와 쓰러뜨린 뒤에 늘 하는 행동
type Plan = (Style, Option<Wake>, Option<Press>);

fn name((style, wake, press): Plan) -> String {
    match (wake, press) {
        (Some(w), _) => format!("일어{w:?}"),
        (_, Some(p)) => format!("눌러{p:?}"),
        _ => format!("{style:?}"),
    }
}

#[derive(Default)]
struct Tally {
    wins: [f64; 2],
    frames: Vec<u32>,
    timeouts: u32,
    double: u32,
    /// 먼저 맞힌 쪽이 이긴 라운드
    first: f64,
    /// 스킬마다 준 피해
    dealt: [f32; 8],
    /// 맞은 쪽이 한 번도 움직이지 못하고 이어서 맞은 수와 피해의 최댓값
    combo: (u32, f32),
    /// 쓰러뜨린 뒤 다음 피해를 준 쪽: 쓰러졌던 쪽, 쓰러뜨린 쪽
    next: [u32; 2],
}

/// 한 라운드씩 치른다. 자리는 판마다 바꾼다.
fn play(cfg: &Arc<DuelConfig>, plans: [Plan; 2], late: [usize; 2], games: u64) -> Tally {
    let mut t = Tally::default();
    for g in 0..games {
        let swap = (g % 2) as usize;
        let mut d = Duel::new(cfg.clone());
        let mut bots = BOTH.map(|i| {
            let (style, wake, press) = plans[i ^ swap];
            let mut bot = Bot::new(style, i, late[i ^ swap], g * 2 + i as u64);
            (bot.wake, bot.press) = (wake, press);
            bot
        });
        let mut downer: Option<usize> = None;
        let mut first = None;
        let mut run = [(0, 0.0); 2];
        while d.s.phase != Phase::Rest {
            let b = [bots[0].buttons(cfg, &d.s), bots[1].buttons(cfg, &d.s)];
            let left = d.s.left;
            let stunned = BOTH.map(|i| d.s.bodies[i].player.stun > 0);
            d.tick(b);
            for e in d.s.events() {
                match *e {
                    DuelEvent::Hit {
                        who, skill, damage, ..
                    } => {
                        let v = who as usize;
                        if let Some(a) = downer.take() {
                            t.next[(a != v) as usize] += 1;
                        }
                        if d.s.down(cfg, v) > 0 {
                            downer = Some(1 - v);
                        }
                        let (n, sum) = if stunned[v] { run[v] } else { (0, 0.0) };
                        run[v] = (n + 1, sum + damage);
                        t.combo = (t.combo.0.max(n + 1), t.combo.1.max(sum + damage));
                        t.dealt[skill as usize] += damage;
                        first = first.or(Some(1 - v));
                    }
                    DuelEvent::Round { winner } => {
                        match winner {
                            2 => t.wins = t.wins.map(|w| w + 0.5),
                            w => t.wins[w as usize ^ swap] += 1.0,
                        }
                        t.first += match (winner, first) {
                            (2, _) | (_, None) => 0.5,
                            (w, Some(f)) => (w as usize == f) as u8 as f64,
                        };
                        t.frames.push(cfg.def.round_frames - left);
                        t.timeouts += (left == 1) as u32;
                        t.double += BOTH.iter().all(|&i| d.s.bodies[i].player.hp == 0.0) as u32;
                    }
                    _ => {}
                }
            }
        }
    }
    t
}

fn main() {
    let games = std::env::args()
        .nth(1)
        .map_or(400, |a| a.parse().expect("판 수"));
    let cfg = Arc::new(DuelConfig::builtin());
    use Style::*;
    let plan = |s: Style| -> Plan { (s, None, None) };
    let mut cases = Vec::new();
    for late in [0, 18, 24] {
        let alone = [
            Mix, Blind, Rush, Mash, Poke, Jump, Turtle, Counter, Wall, Charge, Whiff, Heavy, Flee,
        ];
        cases.extend(alone.map(|s| ([plan(s), plan(Mix)], [late; 2])));
        cases.extend(
            [
                [Heavy, Turtle],
                [Mash, Turtle],
                [Mash, Counter],
                [Rush, Counter],
                [Heavy, Counter],
                [Wall, Heavy],
                [Jump, Counter],
                [Rush, Heavy],
                [Rush, Mash],
                [Poke, Mash],
                [Poke, Counter],
            ]
            .map(|p| (p.map(plan), [late; 2])),
        );
        let wakes = [
            Wake::Guard,
            Wake::Attack,
            Wake::Roll,
            Wake::Heavy,
            Wake::Still,
        ];
        cases.extend(wakes.map(|w| ([(Mix, Some(w), None), plan(Mix)], [late; 2])));
        let presses = [
            Press::Attack,
            Press::Heavy,
            Press::Chase,
            Press::Guard,
            Press::Back,
        ];
        cases.extend(presses.map(|p| ([(Mix, None, Some(p)), plan(Mix)], [late; 2])));
    }
    cases.push(([plan(Mix), plan(Mix)], [14, 24]));
    let results: Vec<Tally> = std::thread::scope(|scope| {
        let jobs: Vec<_> = cases
            .iter()
            .map(|&(pair, late)| {
                let cfg = &cfg;
                scope.spawn(move || play(cfg, pair, late, games))
            })
            .collect();
        jobs.into_iter().map(|j| j.join().unwrap()).collect()
    });
    println!("늦음   왼쪽 : 오른쪽    승률  라운드  시간초과  동시KO  선타승  최대연속   1타/2타/강 피해  공세 이음");
    for ((pair, late), mut t) in cases.iter().zip(results) {
        t.frames.sort();
        let n = games as f64;
        let all: f32 = t.dealt.iter().sum::<f32>().max(1.0);
        println!(
            "{:>2}/{:<2} {:>7} : {:<7} {:>5.1}% {:>5.1}초 {:>6.1}% {:>6.1}% {:>6.1}%  {}타 {:>2}  {:>3.0}/{:>2.0}/{:>2.0}%  {:>3.0}%",
            late[0],
            late[1],
            name(pair[0]),
            name(pair[1]),
            t.wins[0] / n * 100.0,
            t.frames[t.frames.len() / 2] as f64 / 60.0,
            t.timeouts as f64 / n * 100.0,
            t.double as f64 / n * 100.0,
            t.first / n * 100.0,
            t.combo.0,
            t.combo.1,
            t.dealt[0] / all * 100.0,
            t.dealt[1] / all * 100.0,
            t.dealt[2] / all * 100.0,
            t.next[1] as f32 / (t.next[0] + t.next[1]).max(1) as f32 * 100.0,
        );
    }
}
