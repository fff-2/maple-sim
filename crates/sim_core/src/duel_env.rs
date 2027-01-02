//! 대전을 배우는 환경. 눈과 기억과 손(`Seat`)은 학습, 평가, 웹이 함께 쓴다.
//! 두 몸과 시계를 모두 `late`틱 늦게 본다. 내 몸만 봐도 공격이 맞았는지 막혔는지가 바로 드러나기 때문이다.

use crate::duel::{button::*, Duel, DuelConfig, DuelState, Phase, BOTH};
use crate::duel_bot::{Bot, Style};
use crate::env::{ArraySink, LayoutSink, ObsField, ObsSink};
use crate::skills::cooldown_left;
use crate::types::SkillPhase;
use crate::world::SimRng;
use std::sync::Arc;

/// 판단 사이의 틱
pub const SKIP: u32 = 4;
pub const DUEL_ACTS: usize = 12;
/// 한쪽에서 본 지금 모습
pub const FIGHT: usize = 2 * SIDE + 5;
/// 정책이 보는 칸
pub const DUEL_OBS: usize =
    FIGHT + 1 + OLDER.len() * 9 + RECENT * DUEL_ACTS + SITUATIONS * (CHOICES + 1);
/// 뒤에 가치망만 보는 지금 모습을 붙인 것
pub const DUEL_FULL: usize = DUEL_OBS + FIGHT;
/// `late`의 최댓값. 최근 행동 6개(24틱)가 덮는 만큼이다.
pub const MAX_LATE: u32 = RECENT as u32 * SKIP;

const SIDE: usize = 29;
const RING: usize = 64;
const RECENT: usize = 6;
/// 상대를 `late`보다 더 늦게 한 번씩 더 본다
const OLDER: [usize; 2] = [12, 24];
/// 봇이 상대의 모습을 기억해 두는 데 걸리는 시간
pub(crate) const WARM: u32 = 32;

/// 시전 칸의 순서
const CASTS: [&str; 6] = ["attack", "follow", "heavy", "dash", "guard", "roll"];
const GUARD_CAST: usize = 4;
/// `side`에서 버릇을 셀 때 읽는 칸. 시험이 이름표와 견준다.
const GROUND: usize = 7;
const CAST: usize = 9;
const ACTIVE: usize = 16;
const AGE: usize = 18;
const STUN: usize = 20;
const FELL: usize = 21;
const LOCK: usize = 23;
/// `fell` 칸을 나누는 값
const FELL_FULL: f32 = 118.0;

/// `i`에게 상대가 있는 쪽. 자리가 같으면 보는 쪽이다.
fn front(s: &DuelState, i: usize) -> f32 {
    let (p, foe) = (&s.bodies[i].player, &s.bodies[1 - i].player);
    if foe.x == p.x {
        p.facing
    } else {
        (foe.x - p.x).signum()
    }
}

/// 한 사람의 모습. 상대 쪽이 +다.
fn side<S: ObsSink>(cfg: &DuelConfig, s: &DuelState, i: usize, mine: bool, out: &mut S) {
    let w = &s.bodies[i];
    let p = &w.player;
    let skills = &cfg.def.class.skills;
    let dir = front(s, i);
    let right = cfg.def.arena_width - p.x;
    let (ahead, behind) = if dir > 0.0 {
        (right, p.x)
    } else {
        (p.x, right)
    };
    let name = |a, b| if mine { a } else { b };
    let yes = |b: bool| b as u8 as f32;
    let cast = p
        .act
        .and_then(|a| CASTS.iter().position(|c| *c == skills[a.skill as usize].id));
    let phase = p.act.map(|a| match a.phase {
        SkillPhase::Startup => 0,
        SkillPhase::Active => 1,
        SkillPhase::Recovery => 2,
    });
    let dash = skills.iter().position(|k| k.id == CASTS[3]);
    let dash_cd = dash.map_or(0, |k| cooldown_left(&cfg.core, w, k as u8));
    out.put(name("hp", "foe_hp"), p.hp / 100.0);
    out.put(name("wall_ahead", "foe_wall_ahead"), ahead / 1000.0);
    out.put(name("wall_behind", "foe_wall_behind"), behind / 1000.0);
    out.put(name("y", "foe_y"), p.y / 120.0);
    out.put(name("vx", "foe_vx"), p.vx * dir / 750.0);
    out.put(name("vy", "foe_vy"), p.vy / 700.0);
    out.put(name("looks", "foe_looks"), p.facing * dir);
    out.put(name("grounded", "foe_grounded"), yes(p.grounded));
    out.put(name("crouching", "foe_crouching"), yes(p.crouching));
    out.one_hot(name("cast", "foe_cast"), CASTS.len(), cast);
    out.one_hot(name("phase", "foe_phase"), 3, phase);
    let age = p.act.map_or(0, |a| a.age) as f32;
    out.put(name("age", "foe_age"), age / 70.0);
    let cut = p.act.and_then(|a| a.cut);
    out.put(name("cut", "foe_cut"), cut.map_or(1.0, |c| c as f32 / 40.0));
    for (name, left, full) in [
        (name("stun", "foe_stun"), p.stun, 60.0),
        (name("fell", "foe_fell"), s.fell[i], FELL_FULL),
        (name("iframe", "foe_iframe"), p.hurt_iframe, 60.0),
        (name("lock", "foe_lock"), s.lock[i], 14.0),
        (name("blocked", "foe_blocked"), s.blocked[i], 26.0),
        (name("chain", "foe_chain"), s.chain[i], 16.0),
        (name("pips", "foe_pips"), s.pips[i], 3.0),
        (name("regen", "foe_regen"), s.regen[i], 120.0),
        (name("dash_cd", "foe_dash_cd"), dash_cd, 45.0),
    ] {
        out.put(name, left as f32 / full);
    }
}

fn write_fight<S: ObsSink>(cfg: &DuelConfig, s: &DuelState, me: usize, out: &mut S) {
    side(cfg, s, me, true, out);
    side(cfg, s, 1 - me, false, out);
    let far = (s.bodies[1 - me].player.x - s.bodies[me].player.x).abs();
    out.put("far", far / 1000.0);
    out.put("near", far / 300.0);
    out.put("stop", s.stop as f32 / 12.0);
    out.put("left", s.left as f32 / 3600.0);
    out.put("last_seconds", s.left.min(600) as f32 / 600.0);
}

/// `me`가 본 지금 모습. 학습, 가치망, 승률이 함께 쓴다.
pub fn fight(cfg: &DuelConfig, s: &DuelState, me: usize) -> [f32; FIGHT] {
    let mut out = [0.0; FIGHT];
    let mut sink = ArraySink {
        out: &mut out,
        len: 0,
    };
    write_fight(cfg, s, me, &mut sink);
    out
}

/// 무엇을 눌러도 같은 만큼 경직이 길게 남았으면 `false`. 학습에서만 쓴다.
pub fn live(cfg: &DuelConfig, s: &DuelState, i: usize) -> bool {
    s.bodies[i].player.stun <= SKIP + cfg.def.press
}

/// 한 틱에 본 모습
#[derive(Clone, Copy)]
struct View {
    fight: [f32; FIGHT],
    /// 상대가 있는 쪽
    front: f32,
}

impl View {
    fn of(cfg: &DuelConfig, s: &DuelState, me: usize) -> Self {
        Self {
            fight: fight(cfg, s, me),
            front: front(s, me),
        }
    }

    fn me(&self, k: usize) -> f32 {
        self.fight[k]
    }

    fn foe(&self, k: usize) -> f32 {
        self.fight[SIDE + k]
    }

    fn foe_cast(&self) -> Option<usize> {
        (0..CASTS.len()).find(|k| self.foe(CAST + k) == 1.0)
    }
}

const SITUATIONS: usize = 3;
/// 공격(2타 포함), 강공격, 막기, 대시와 구르기, 점프, 안 함
const CHOICES: usize = 6;
const BLOCKS: usize = 2;
const JUMPS: usize = 4;
const NOTHING: usize = 5;
/// 시전마다 어느 선택인지
const CHOICE_OF: [usize; CASTS.len()] = [0, 0, 1, 3, BLOCKS, 3];

/// 상대가 상황마다 무엇을 골랐는지. 늦게 보인 화면만 읽는다.
#[derive(Clone, Default)]
struct Habits {
    count: [[f32; CHOICES]; SITUATIONS],
    /// 지켜보는 상황과 남은 틱
    watch: Option<(usize, u32)>,
}

impl Habits {
    fn see(&mut self, cfg: &DuelConfig, was: &View, now: &View) {
        if let Some((k, left)) = self.watch {
            if let Some(c) = Self::choice(was, now) {
                self.add(k, c);
            } else if left > 1 {
                self.watch = Some((k, left - 1));
            } else {
                let guarding = now.foe_cast() == Some(GUARD_CAST) && now.foe(ACTIVE) == 1.0;
                self.add(k, if guarding { BLOCKS } else { NOTHING });
            }
        }
        let ends = |k: usize| was.foe(k) > 0.0 && now.foe(k) == 0.0;
        // 겹치면 새 상황이 앞의 것을 지운다
        // 일어난 직후 1타에 맞은 경직도 `fell`이 남은 채 풀린다. 막 일어났을 때는 `again`이 거의 그대로다.
        let risen = (cfg.def.down.again - 2) as f32 / FELL_FULL;
        if ends(STUN) && now.foe(FELL) >= risen {
            self.watch = Some((0, 24)); // 상대가 일어남
        }
        if was.me(FELL) == 0.0 && now.me(FELL) > 0.0 {
            self.watch = Some((1, 90)); // 상대가 나를 쓰러뜨림
        }
        if ends(LOCK) {
            self.watch = Some((2, 24)); // 내 공격을 막음
        }
    }

    /// 이번 틱에 새로 시작한 행동
    fn choice(was: &View, now: &View) -> Option<usize> {
        let cast = now.foe_cast();
        if let Some(c) = cast {
            if cast != was.foe_cast() || now.foe(AGE) < was.foe(AGE) {
                return Some(CHOICE_OF[c]);
            }
        }
        let jumped = was.foe(GROUND) == 1.0 && now.foe(GROUND) == 0.0 && now.foe(STUN) == 0.0;
        jumped.then_some(JUMPS)
    }

    fn add(&mut self, situation: usize, choice: usize) {
        self.watch = None;
        let row = &mut self.count[situation];
        for c in row.iter_mut() {
            *c *= 0.9;
        }
        row[choice] += 1.0;
    }

    fn write<S: ObsSink>(&self, out: &mut S) {
        let total = self.count.map(|row| row.iter().sum::<f32>());
        for (row, n) in self.count.iter().zip(total) {
            for c in row {
                out.put("habits", if n > 0.0 { c / n } else { 0.0 });
            }
        }
        for n in total {
            out.put("habits_known", n / (n + 3.0));
        }
    }
}

/// 앞뒤를 바꾼 행동
fn turned(action: u8) -> u8 {
    match action {
        1 => 2,
        2 => 1,
        6 => 7,
        7 => 6,
        8 => 9,
        9 => 8,
        a => a,
    }
}

/// 행동의 버튼. 첫 틱과 나머지 틱
fn hand(action: u8, front: f32) -> [u16; 2] {
    let (to, away) = if front > 0.0 {
        (RIGHT, LEFT)
    } else {
        (LEFT, RIGHT)
    };
    match action {
        1 => [to; 2],
        2 => [away; 2],
        3 => [DOWN; 2],
        4 => [GUARD; 2],
        5 => [JUMP; 2],
        6 => [JUMP | to; 2],
        7 => [JUMP | away; 2],
        8 => [DASH | to; 2],
        9 => [DASH | away; 2],
        // 떼었다 눌러야 다음에 또 나간다. 앞을 눌러 등지고 있으면 돌아선다.
        10 => [ATTACK | to, to],
        11 => [HEAVY | to, to],
        _ => [0; 2],
    }
}

/// 한 자리의 눈과 기억과 손
#[derive(Clone)]
pub struct Seat {
    me: usize,
    late: usize,
    /// 버릇을 세는 데 마지막으로 쓴 모습이 몇 틱 전인지. `late`가 바뀌어도 한 틱을 두 번 세거나 빠뜨리지 않는다.
    behind: usize,
    ring: [View; RING],
    /// 마지막으로 본 칸
    at: usize,
    /// 최근에 고른 행동과 그때의 앞. 최신부터
    recent: [Option<(u8, f32)>; RECENT],
    habits: Habits,
    hand: [u16; 2],
}

impl Seat {
    /// 새 경기. `late`는 `MAX_LATE`까지
    pub fn new(me: usize, late: u32) -> Self {
        let blank = View {
            fight: [0.0; FIGHT],
            front: 1.0,
        };
        Self {
            me,
            late: late.min(MAX_LATE) as usize,
            behind: late.min(MAX_LATE) as usize,
            ring: [blank; RING],
            at: 0,
            recent: [None; RECENT],
            habits: Habits::default(),
            hand: [0; 2],
        }
    }

    /// 라운드의 첫 모습. 버릇만 남긴다.
    pub fn begin_round(&mut self, cfg: &DuelConfig, s: &DuelState) {
        self.ring = [View::of(cfg, s, self.me); RING];
        self.behind = self.late;
        self.recent = [None; RECENT];
        self.habits.watch = None;
        self.hand = [0; 2];
    }

    /// 틱마다 부른다.
    pub fn see(&mut self, cfg: &DuelConfig, s: &DuelState) {
        self.at = (self.at + 1) % RING;
        self.ring[self.at] = View::of(cfg, s, self.me);
        self.behind += 1;
        while self.behind > self.late {
            let (was, now) = (self.index(self.behind), self.index(self.behind - 1));
            self.habits.see(cfg, &self.ring[was], &self.ring[now]);
            self.behind -= 1;
        }
    }

    /// 지금부터 늦게 볼 틱. 판단 사이에 `SKIP`보다 많이 늘리면 본 것이 과거로 돌아간다.
    pub fn set_late(&mut self, late: u32) {
        self.late = late.min(MAX_LATE) as usize;
    }

    fn index(&self, back: usize) -> usize {
        (self.at + RING - back) % RING
    }

    fn view(&self, back: usize) -> &View {
        &self.ring[self.index(back)]
    }

    /// 정책이 보는 칸. `DuelState`를 받지 않아 지금 모습이 샐 수 없다.
    pub fn obs(&self, out: &mut [f32; DUEL_OBS]) {
        let (seen, rest) = out.split_at_mut(FIGHT);
        seen.copy_from_slice(&self.view(self.late).fight);
        self.write_memory(&mut ArraySink { out: rest, len: 0 });
    }

    /// 뒤에 가치망만 보는 지금 모습을 붙인다.
    pub fn full(&self, out: &mut [f32; DUEL_FULL]) {
        let (obs, now) = out.split_first_chunk_mut().expect("DUEL_OBS < DUEL_FULL");
        self.obs(obs);
        now.copy_from_slice(&self.view(0).fight);
    }

    fn write_memory<S: ObsSink>(&self, out: &mut S) {
        out.put("late", self.late as f32 / 24.0);
        for more in OLDER {
            let v = self.view(self.late + more);
            out.put("older_far", v.me(2 * SIDE));
            out.put("older_y", v.foe(3));
            out.put("older_vx", v.foe(4));
            out.one_hot("older_cast", CASTS.len(), v.foe_cast());
        }
        let front = self.view(self.late).front;
        for r in self.recent {
            let action = r.map(|(a, f)| if f == front { a } else { turned(a) });
            out.one_hot("recent", DUEL_ACTS, action.map(usize::from));
        }
        self.habits.write(out);
    }

    /// 판단할 때(`SKIP`틱마다) 부른다. 앞은 늦게 본 화면에서 정하고 다음 판단까지 바꾸지 않는다.
    pub fn choose(&mut self, action: u8) {
        let front = self.view(self.late).front;
        self.recent.rotate_right(1);
        self.recent[0] = Some((action, front));
        self.hand = hand(action, front);
    }

    /// 틱마다 한 번 부른다.
    pub fn buttons(&mut self) -> u16 {
        let [first, rest] = self.hand;
        self.hand[0] = rest;
        first
    }
}

/// 관측의 이름과 위치. `now`는 가치망만 보는 지금 모습이다.
pub fn duel_obs_layout() -> Vec<ObsField> {
    let cfg = DuelConfig::builtin();
    let mut sink = LayoutSink::default();
    write_fight(&cfg, &DuelState::new(&cfg), 0, &mut sink);
    Seat::new(0, 0).write_memory(&mut sink);
    sink.put_all("now", &[0.0; FIGHT]);
    sink.fields
}

/// 다음 라운드(경기가 끝났으면 새 경기)의 시작 전 상태. 준비 시간은 `ready`틱으로 줄인다.
pub(crate) fn next_round(cfg: &DuelConfig, s: &mut DuelState, ready: u32) {
    let mut next = DuelState::new(cfg);
    if !match_over(cfg, s) {
        (next.frame, next.wins, next.round) = (s.frame, s.wins, s.round);
    }
    next.left = ready;
    *s = next;
}

pub(crate) fn match_over(cfg: &DuelConfig, s: &DuelState) -> bool {
    s.wins.iter().any(|w| *w >= cfg.def.wins)
}

/// 봇 상대 하나. `late`의 범위와 뽑힐 비중
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FoeDef {
    pub style: Style,
    pub late: [u32; 2],
    pub weight: f32,
}

impl FoeDef {
    fn pick(foes: &[Self], rng: &mut SimRng) -> Self {
        let mut left = rng.unit() * foes.iter().map(|f| f.weight).sum::<f32>();
        for f in foes {
            left -= f.weight;
            if left < 0.0 {
                return *f;
            }
        }
        *foes
            .iter()
            .rfind(|f| f.weight > 0.0)
            .expect("봇 상대가 없다")
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EnvOpts {
    /// 학습의 할인율과 같아야 한다
    pub gamma: f32,
    /// 배우는 쪽의 늦음. 자리마다 경기마다 뽑는다.
    pub late: [u32; 2],
    /// 정식이 아닌 자리에서 시작하는 라운드의 비율
    pub varied: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoundEnd {
    /// 비기면 2
    pub winner: u8,
    /// 싸운 프레임. 맞는 순간의 멈춤도 센다.
    pub frames: u32,
    pub hp: [f32; 2],
    pub foe: Option<Style>,
    pub varied: bool,
    pub match_over: bool,
}

impl RoundEnd {
    /// 방금 라운드가 끝난 상태에서. `start`는 싸우기 시작한 프레임
    pub(crate) fn of(cfg: &DuelConfig, s: &DuelState, start: u32) -> Self {
        let hp = BOTH.map(|i| s.bodies[i].player.hp);
        Self {
            winner: if hp[0] == hp[1] {
                2
            } else {
                (hp[1] > hp[0]) as u8
            },
            frames: s.frame - start,
            hp,
            foe: None,
            varied: false,
            match_over: match_over(cfg, s),
        }
    }

    /// 둘 다 쓰러지지 않고 시간이 끝났다
    pub fn timeout(&self) -> bool {
        self.hp.iter().all(|h| *h > 0.0)
    }
}

pub struct DuelEnv {
    pub duel: Duel,
    pub seats: [Seat; 2],
    /// 1번 자리를 맡은 봇. 묵은 기억이 남지 않게 라운드마다 새로 만든다.
    bot: Option<Bot>,
    /// 그 봇의 종류와 늦음. 버릇을 배울 수 있게 한 경기 동안 바꾸지 않는다.
    foe: Option<(Style, usize)>,
    with_bot: bool,
    rng: SimRng,
    opts: EnvOpts,
    varied: bool,
    start: u32,
}

impl DuelEnv {
    /// `foes`는 `with_bot`일 때만 쓰고, 경기를 시작할 때 하나를 뽑는다.
    pub fn new(
        cfg: Arc<DuelConfig>,
        seed: u64,
        with_bot: bool,
        foes: &[FoeDef],
        opts: EnvOpts,
    ) -> Self {
        let mut env = Self {
            duel: Duel::new(cfg),
            seats: BOTH.map(|i| Seat::new(i, 0)),
            bot: None,
            foe: None,
            with_bot,
            rng: SimRng::new(seed),
            opts,
            varied: false,
            start: 0,
        };
        env.start_round(foes);
        env
    }

    pub fn with_bot(&self) -> bool {
        self.with_bot
    }

    pub fn live(&self, i: usize) -> bool {
        live(&self.duel.cfg, &self.duel.s, i)
    }

    /// 0번의 HP가 앞선 만큼의 점수
    fn lead(&self) -> f32 {
        let [a, b] = BOTH.map(|i| self.duel.s.bodies[i].player.hp);
        0.5 * (a - b) / 100.0
    }

    /// 두 자리의 행동으로 `SKIP`틱. 봇이 맡은 자리의 행동은 쓰지 않는다.
    /// 0번의 보상을 돌려주고 1번은 그 부호를 바꾼 것이다. 라운드가 끝났으면 다음 라운드를 이미 시작했다.
    pub fn step(&mut self, actions: [u8; 2], foes: &[FoeDef]) -> (f32, Option<RoundEnd>) {
        let before = self.lead();
        let learners = if self.with_bot { 1 } else { 2 };
        for (seat, a) in self.seats[..learners].iter_mut().zip(actions) {
            seat.choose(a);
        }
        let cfg = self.duel.cfg.clone();
        for _ in 0..SKIP {
            let mut buttons = BOTH.map(|i| self.seats[i].buttons());
            if let Some(bot) = &mut self.bot {
                buttons[1] = bot.buttons(&cfg, &self.duel.s);
            }
            self.duel.tick(buttons);
            for seat in &mut self.seats[..learners] {
                seat.see(&cfg, &self.duel.s);
            }
            if self.duel.s.phase != Phase::Fight {
                let end = RoundEnd {
                    foe: self.foe.map(|(style, _)| style),
                    varied: self.varied,
                    ..RoundEnd::of(&cfg, &self.duel.s, self.start)
                };
                self.start_round(foes);
                return ([1.0, -1.0, 0.0][end.winner as usize] - before, Some(end));
            }
        }
        (self.opts.gamma * self.lead() - before, None)
    }

    fn start_round(&mut self, foes: &[FoeDef]) {
        let cfg = self.duel.cfg.clone();
        let rng = &mut self.rng;
        let s = &mut self.duel.s;
        next_round(&cfg, s, if self.with_bot { WARM } else { 1 });
        if s.round == 0 {
            let [lo, hi] = self.opts.late;
            self.seats = BOTH.map(|i| Seat::new(i, rng.int(lo, hi)));
            self.foe = self.with_bot.then(|| {
                let foe = FoeDef::pick(foes, rng);
                (foe.style, rng.int(foe.late[0], foe.late[1]) as usize)
            });
        }
        self.varied = rng.unit() < self.opts.varied;
        let mut left = cfg.def.round_frames;
        if self.varied {
            left = scatter(&cfg, s, rng);
        }
        self.bot = self
            .foe
            .map(|(style, late)| Bot::new(style, 1, late, rng.int(0, u32::MAX) as u64));
        while s.phase == Phase::Ready {
            // 준비하는 동안 봇의 기억이 지금 모습으로 찬다
            if let Some(bot) = &mut self.bot {
                bot.buttons(&cfg, s);
            }
            s.tick(&cfg, [0; 2]);
        }
        s.left = left;
        self.start = s.frame;
        for seat in &mut self.seats {
            seat.begin_round(&cfg, s);
        }
    }
}

/// 싸우던 중의 아무 상황으로 바꾼다. 거리와 자리는 늘 무작위이고, 넷 중 셋은 체력, 남은 시간,
/// 막기, 대시의 쿨타임도 바꾼다. 남은 시간을 돌려준다. 학습과 예상 승률의 자료가 함께 쓴다.
pub fn scatter(cfg: &DuelConfig, s: &mut DuelState, rng: &mut SimRng) -> u32 {
    let gap = rng.range(60.0, 900.0);
    let edge = (gap + cfg.def.class.body.width) * 0.5;
    let mid = rng.range(edge, cfg.def.arena_width - edge);
    s.bodies[0].player.x = mid - gap * 0.5;
    s.bodies[1].player.x = mid + gap * 0.5;
    if rng.unit() < 0.25 {
        return cfg.def.round_frames;
    }
    let dash = cfg.def.class.skills.iter().position(|k| k.id == CASTS[3]);
    let even = rng.unit() < 0.25;
    let hp = rng.int(2, 100) as f32;
    for i in BOTH {
        let p = &mut s.bodies[i].player;
        p.hp = if even { hp } else { rng.int(2, 100) as f32 };
        if let Some(k) = dash.filter(|_| rng.unit() < 0.5) {
            p.cooldowns[k] = rng.int(0, 45);
        }
        s.pips[i] = rng.int(0, cfg.def.guard_pips);
        if s.pips[i] < cfg.def.guard_pips {
            s.regen[i] = rng.int(0, cfg.def.guard_regen - 1);
        }
    }
    rng.int(60, cfg.def.round_frames)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offsets_match_the_names() {
        let fields = duel_obs_layout();
        let at = |name: &str| fields.iter().find(|f| f.name == name).unwrap().start;
        for (name, k) in [
            ("foe_y", 3),
            ("foe_vx", 4),
            ("foe_grounded", GROUND),
            ("foe_cast", CAST),
            ("foe_phase", ACTIVE - 1),
            ("foe_age", AGE),
            ("foe_stun", STUN),
            ("foe_fell", FELL),
            ("foe_lock", LOCK),
        ] {
            assert_eq!(at(name), SIDE + k, "{name}");
        }
        assert_eq!((at("fell"), at("far")), (FELL, 2 * SIDE));
        assert_eq!((at("late"), at("now")), (FIGHT, DUEL_OBS));
        assert_eq!((FIGHT, DUEL_OBS, DUEL_FULL), (63, 175, 238));
        assert_eq!(fields.iter().map(|f| f.len).sum::<usize>(), DUEL_FULL);
        let cfg = DuelConfig::builtin();
        for (k, id) in CASTS.iter().enumerate() {
            assert!(cfg.def.class.skills.iter().any(|s| s.id == *id), "{k} {id}");
        }
    }
}
