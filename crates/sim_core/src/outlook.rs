//! 행동마다, 지금 하면 이미 보이는 것에 언제 닿는가. 자기 몸만 앞으로 움직여 보고 보스와 난수는 건드리지 않는다.
//! 아직 보이지 않는 실, 다음 패턴처럼 화면으로 알 수 없는 것은 넣지 않는다.

use crate::boss;
use crate::config::Config;
use crate::env::ObsSink;
use crate::physics::{self, Aabb};
use crate::skills;
use crate::types::*;
use crate::world::World;

/// 살펴보는 행동. 왼쪽과 오른쪽은 계속 걷고 엎드리기는 계속 엎드린다. 나머지는 한 번 누르고 손을 뗀다.
pub const LOOK_ACTIONS: [ActionId; 8] = [
    ActionId::Idle,
    ActionId::MoveLeft,
    ActionId::MoveRight,
    ActionId::Jump,
    ActionId::UpJump,
    ActionId::MainAttack,
    ActionId::Dash,
    ActionId::Crouch,
];
/// 앞으로 보는 프레임. 실의 예고 79와 판정 11을 덮는다.
pub const LOOK_FRAMES: u32 = 90;
/// 도망갈 자리를 찾는 간격과 한쪽 칸 수
const STEP_ASIDE: f32 = 28.0;
const ASIDE: i32 = 8;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Outlook {
    /// 실에 닿기까지의 프레임
    pub thread: Option<u32>,
    /// 공격 범위나 투사체에 닿기까지의 프레임
    pub attack: Option<u32>,
    /// 독 안개 안에 있는 프레임 수
    pub mist: u32,
    /// 동작이 끝난 자리에 실이 온다면, 옆으로 피하고도 남는 프레임(모자라면 음수). 안전하면 `None`
    pub slack: Option<f32>,
}

/// 보이는 위험. 실은 궤적이 보이는 것만 담는다.
struct Hazards {
    threads: [Option<Thread>; MAX_THREADS],
    /// 실에 다시 맞을 수 있을 때까지 남은 프레임
    immunity: u32,
    zones: [Option<(ZoneView, u32)>; MAX_ZONES],
}

impl Hazards {
    fn any(&self, w: &World) -> bool {
        self.threads.iter().any(Option::is_some)
            || self.zones.iter().any(Option::is_some)
            || w.projectiles.iter().any(Option::is_some)
            || w.mists.iter().any(Option::is_some)
    }

    fn thread_hits(&self, t: u32, body: &Aabb, pad: f32) -> bool {
        t + 1 >= self.immunity
            && self.threads.iter().flatten().any(|th| {
                (th.delay..th.delay + th.active).contains(&t)
                    && body.hits_segment(th.x_top, th.top, th.x_bottom, 0.0, pad)
            })
    }

    fn attack_hits(&self, t: u32, w: &World, body: &Aabb) -> bool {
        let (x, y) = (w.player.x, w.player.y);
        let mut zones = self.zones.iter().flatten();
        let ahead = (t + 1) as f32 * DT;
        zones.any(|(z, end)| (z.frames_to_hit..*end).contains(&t) && z.contains(x, y))
            || w.projectiles.iter().flatten().any(|p| {
                let (x, y) = (p.x + p.vx * ahead, p.y + p.vy * ahead);
                body.overlaps(&Aabb {
                    x0: x - p.half_width,
                    x1: x + p.half_width,
                    y0: y - p.half_height,
                    y1: y + p.half_height,
                })
            })
    }

    /// `t`에 `x`의 땅에 서면, 가장 가까운 안전한 자리까지 걸어도 몇 프레임이 남는가.
    fn slack(&self, cfg: &Config, t: u32, x: f32, pad: f32) -> Option<f32> {
        let half = cfg.class.body.width * 0.5;
        let first = |x: f32| {
            let body = Aabb {
                x0: x - half,
                x1: x + half,
                y0: 0.0,
                y1: cfg.class.body.height,
            };
            let all = self.threads.iter().flatten();
            all.filter(|th| th.delay + th.active > t.max(self.immunity.saturating_sub(1)))
                .filter(|th| body.hits_segment(th.x_top, th.top, th.x_bottom, 0.0, pad))
                .map(|th| th.delay)
                .min()
        };
        let left = first(x)?.saturating_sub(t) as f32;
        let inside = |x: &f32| (half..=cfg.boss.arena_width - half).contains(x);
        let aside = (1..=ASIDE).map(|k| k as f32 * STEP_ASIDE).find(|d| {
            let mut sides = [x - d, x + d].into_iter().filter(inside);
            sides.any(|x| first(x).is_none())
        });
        let far = (ASIDE + 1) as f32 * STEP_ASIDE;
        Some(left - aside.unwrap_or(far) / (cfg.class.physics.walk_speed * DT))
    }
}

/// `a`를 지금 했을 때의 앞날. `w`의 플레이어는 지금 상태여야 하고, 끝나면 앞으로 간 상태가 된다.
fn follow(cfg: &Config, w: &mut World, h: &Hazards, pad: f32, a: ActionId) -> Outlook {
    let mut out = Outlook::default();
    let press = cfg.env.frame_skip;
    let keep = a.move_dir() != 0 || a == ActionId::Crouch;
    let mut landed = false;
    for t in 0..LOOK_FRAMES {
        let input = if t < press || keep {
            InputFrame::from_action(a, t == 0)
        } else {
            InputFrame::default()
        };
        move_body(cfg, w, &input);
        let body = w.player_box(cfg);
        if !skills::is_invincible(cfg, w) {
            if out.thread.is_none() && h.thread_hits(t, &body, pad) {
                out.thread = Some(t);
            }
            if out.attack.is_none() && w.player.hurt_iframe == 0 && h.attack_hits(t, w, &body) {
                out.attack = Some(t);
            }
            if let Some(d) = &cfg.boss.mist {
                let mut mists = w.mists.iter().flatten();
                out.mist += mists
                    .any(|m| (m.delay..m.delay + m.left).contains(&t) && body.overlaps(&d.area(m)))
                    as u32;
            }
        }
        skills::tick_body_timers(&mut w.player);
        if !landed && t + 1 >= press && w.player.grounded && physics::is_free(w) {
            landed = true;
            out.slack = h.slack(cfg, t + 1, w.player.x, pad);
        }
    }
    if !landed {
        out.slack = h.slack(cfg, LOOK_FRAMES, w.player.x, pad);
    }
    out
}

/// `SimEnv::advance`에서 몸의 움직임에 드는 부분만 같은 순서로 한다.
fn move_body(cfg: &Config, w: &mut World, input: &InputFrame) {
    w.player.steer = input.move_dir.signum();
    if let Some(a) = input.trigger {
        skills::handle_trigger(cfg, w, a, input.move_dir);
    }
    w.player.holding = skills::is_holding(cfg, w, input.hold);
    let free = physics::is_free(w);
    skills::tick_fsm(cfg, w);
    w.player.steer = 0;
    physics::tick(cfg, w, input, free);
}

/// 할 수 없는 행동은 `None`.
pub fn look(cfg: &Config, w: &World, gimmick: &GimmickState) -> [Option<Outlook>; 8] {
    let (threads, immunity, pad) = gimmick.visible_threads(cfg);
    let h = Hazards {
        threads,
        immunity,
        zones: boss::zone_windows(cfg, w),
    };
    let valid = |a| skills::is_action_valid(cfg, w, a);
    if !h.any(w) {
        return LOOK_ACTIONS.map(|a| valid(a).then(Outlook::default));
    }
    let mut ahead = w.clone();
    LOOK_ACTIONS.map(|a| {
        valid(a).then(|| {
            ahead.player = w.player.clone();
            follow(cfg, &mut ahead, &h, pad, a)
        })
    })
}

/// 닿기 직전이면 1, 보는 범위의 끝이면 0.2, 닿지 않으면 0. 할 수 없는 행동은 `after_thread`만 -1
pub fn write_obs<S: ObsSink>(cfg: &Config, w: &World, gimmick: &GimmickState, out: &mut S) {
    let all = look(cfg, w, gimmick);
    let near = |t: Option<u32>| t.map_or(0.0, |t| 1.0 - 0.8 * t as f32 / LOOK_FRAMES as f32);
    for o in &all {
        out.put("after_thread", o.map_or(-1.0, |o| near(o.thread)));
    }
    for o in &all {
        out.put("after_attack", o.map_or(0.0, |o| near(o.attack)));
    }
    for o in &all {
        let v = o.map_or(0.0, |o| o.mist as f32 / LOOK_FRAMES as f32);
        out.put("after_mist", v);
    }
    for o in &all {
        let v = o.map_or(0.0, |o| o.slack.map_or(1.0, |s| s / LOOK_FRAMES as f32));
        out.put("after_slack", v);
    }
}
