//! 전역 할당자를 바꾸므로 테스트를 이 파일에 하나만 둔다.
use sim_core::duel::{DuelConfig, DuelState, BOTH};
use sim_core::duel_ai::{play_round, Agent, DuelInfo, DuelPolicy, Pilot, OBS_VERSION};
use sim_core::duel_bot::{Bot, Style};
use sim_core::duel_env::{DuelEnv, EnvOpts, FoeDef, DUEL_ACTS, DUEL_FULL, DUEL_OBS};
use sim_core::world::SimRng;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::Arc;

thread_local!(static COUNT: Cell<u64> = const { Cell::new(0) });

struct Counting;
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let _ = COUNT.try_with(|c| c.set(c.get() + 1));
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        System.dealloc(p, l)
    }
}
#[global_allocator]
static A: Counting = Counting;

#[test]
fn steps_rounds_and_policies_do_not_allocate() {
    let cfg = Arc::new(DuelConfig::builtin());
    let foes = Style::ALL.map(|style| FoeDef {
        style,
        late: [14, 24],
        weight: 1.0,
    });
    let opts = EnvOpts {
        gamma: 0.995,
        late: [12, 20],
        varied: 0.4,
    };
    let mut envs = [false, true].map(|bot| DuelEnv::new(cfg.clone(), 1, bot, &foes, opts));
    let info = DuelInfo {
        rules: 0,
        obs: OBS_VERSION,
        late: 16,
        nets: vec![vec![DUEL_OBS, DUEL_ACTS]],
    };
    let head = serde_json::to_vec(&info).unwrap();
    let mut file = b"DUE1".to_vec();
    file.extend((head.len() as u32).to_le_bytes());
    file.extend(head);
    file.resize(file.len() + 2 * (DUEL_OBS + 1) * DUEL_ACTS, 0);
    let policy = DuelPolicy::from_bytes(&file).unwrap();
    let mut pilots = [
        Pilot::Agent(Box::new(Agent::new(policy, 0, 16, 1))),
        Pilot::Bot(Box::new(Bot::new(Style::Mix, 1, 20, 2))),
    ];
    let mut s = DuelState::new(&cfg);
    let mut rng = SimRng::new(0);
    let mut full = [0.0; DUEL_FULL];

    let before = COUNT.with(Cell::get);
    assert!(before > 0, "카운터가 동작하는지 확인");
    let mut rounds = 0;
    for _ in 0..20_000 {
        for env in &mut envs {
            let acts = BOTH.map(|_| rng.int(0, DUEL_ACTS as u32 - 1) as u8);
            rounds += env.step(acts, &foes).1.is_some() as u32;
            for seat in &env.seats {
                seat.full(&mut full);
            }
        }
    }
    for _ in 0..5 {
        play_round(&cfg, &mut s, &mut pilots);
    }
    let after = COUNT.with(Cell::get);
    assert!(rounds > 50, "{rounds}");
    assert_eq!(after - before, 0);
}
