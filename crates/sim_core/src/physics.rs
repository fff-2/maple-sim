//! 60Hz 고정 틱 이동과 충돌. 삼각함수를 쓰지 않아 플랫폼 간 결과가 같다.

use crate::config::Config;
use crate::types::*;
use crate::world::World;
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Aabb {
    pub x0: f32,
    pub x1: f32,
    pub y0: f32,
    pub y1: f32,
}

impl Aabb {
    pub fn overlaps(&self, o: &Aabb) -> bool {
        self.x0 <= o.x1 && o.x0 <= self.x1 && self.y0 <= o.y1 && o.y0 <= self.y1
    }

    /// 선분 (ax,ay)-(bx,by)와의 교차 (Liang–Barsky). 선 굵기는 박스를 `pad`만큼 넓혀 근사한다.
    pub fn hits_segment(&self, ax: f32, ay: f32, bx: f32, by: f32, pad: f32) -> bool {
        let (dx, dy) = (bx - ax, by - ay);
        let (mut t0, mut t1) = (0.0f32, 1.0f32);
        for (p, q) in [
            (-dx, ax - (self.x0 - pad)),
            (dx, (self.x1 + pad) - ax),
            (-dy, ay - (self.y0 - pad)),
            (dy, (self.y1 + pad) - ay),
        ] {
            if p == 0.0 {
                if q < 0.0 {
                    return false;
                }
            } else {
                let r = q / p;
                if p < 0.0 {
                    t0 = t0.max(r);
                } else {
                    t1 = t1.min(r);
                }
                if t0 > t1 {
                    return false;
                }
            }
        }
        true
    }
}

/// 이동·점프가 가능한 상태인지 (시전·경직·돌진 중이 아님).
pub fn is_free(w: &World) -> bool {
    w.player.act.is_none() && w.player.stun == 0 && w.player.dash_left == 0
}

/// 공중 이동기는 일반 스킬 시전 중에도 쓸 수 있다. 매크로 시퀀스 중에는 안 된다.
fn can_air_move(w: &World) -> bool {
    w.player.stun == 0
        && w.player.dash_left == 0
        && w.player.float_left == 0
        && w.player.act.is_none_or(|a| a.step.is_none())
}

pub fn can_jump(cfg: &Config, w: &World) -> bool {
    if w.player.grounded {
        is_free(w)
    } else {
        // 윗점프까지 쓰면 땅에 내려올 때까지 더 뛸 수 없다
        cfg.class.physics.flash_jump_vy > 0.0
            && can_air_move(w)
            && !w.player.air_jump_used
            && !w.player.up_jump_used
    }
}

/// 윗볼트는 공중에서만 나간다 (점프한 뒤 위 + 점프).
pub fn can_up_jump(cfg: &Config, w: &World) -> bool {
    cfg.class.physics.up_jump_velocity > 0.0
        && !w.player.grounded
        && can_air_move(w)
        && !w.player.up_jump_used
}

/// 새 속도를 합친다. 같은 방향으로 이미 더 빠르면 유지, 반대 방향이면 더한다.
fn merge_speed(cur: f32, add: f32) -> f32 {
    let dir = if add == 0.0 { 0.0 } else { add.signum() };
    if dir == 0.0 || dir * cur >= add.abs() {
        cur
    } else if dir * cur < 0.0 {
        cur + add
    } else {
        add
    }
}

fn approach(cur: f32, target: f32, step: f32) -> f32 {
    if cur < target {
        (cur + step).min(target)
    } else {
        (cur - step).max(target)
    }
}

pub fn jump(cfg: &Config, w: &mut World, move_dir: i8) {
    let ph = &cfg.class.physics;
    let p = &mut w.player;
    p.crouching = false;
    if p.grounded {
        p.vy = ph.jump_velocity;
        p.grounded = false;
        let dir = move_dir.signum() as f32;
        let boost = ph.jump_boost * ph.walk_speed;
        if dir != 0.0 && dir * p.vx < boost {
            p.vx = (p.vx + dir * boost).clamp(-ph.walk_speed, ph.walk_speed);
        }
    } else {
        p.air_jump_used = true;
        // 시전 중이라 몸을 돌리지 못해도 누른 방향으로 날아간다.
        let dir = if move_dir == 0 {
            p.facing
        } else {
            move_dir.signum() as f32
        };
        p.vx = merge_speed(p.vx, dir * ph.flash_jump_vx);
        p.vy = merge_speed(p.vy, ph.flash_jump_vy);
    }
}

/// 가로 속도는 그대로 두고 위로 솟는다.
pub fn up_jump(cfg: &Config, w: &mut World) {
    let p = &mut w.player;
    p.up_jump_used = true;
    p.vy = merge_speed(p.vy, cfg.class.physics.up_jump_velocity);
}

fn ground_speed(ph: &PhysicsDef, v: f32, dir: f32) -> f32 {
    let friction = ph.ground_friction * DT;
    let mut v = v;
    if v.abs() > ph.walk_speed {
        v = v.signum() * (v.abs() - friction).max(ph.walk_speed);
    }
    if dir == 0.0 {
        approach(v, 0.0, friction)
    } else if dir * v < ph.walk_speed {
        dir * (dir * v + ph.ground_accel * DT).min(ph.walk_speed)
    } else {
        v
    }
}

fn air_speed(ph: &PhysicsDef, v: f32, dir: f32) -> f32 {
    if dir == 0.0 || dir * v >= ph.air_speed {
        v
    } else {
        approach(v, dir * ph.air_speed, ph.air_accel * DT)
    }
}

fn fall_speed(ph: &PhysicsDef, vy: f32) -> f32 {
    let down = -vy;
    -if down > ph.max_fall_speed {
        (down - ph.over_fall_drag * DT).max(ph.max_fall_speed)
    } else {
        (down + ph.gravity * DT).min(ph.max_fall_speed)
    }
}

/// 플레이어를 한 틱 이동시킨다. 위치는 전후 속도의 평균으로 적분한다.
pub fn tick(cfg: &Config, w: &mut World, input: &InputFrame, free: bool) {
    let ph = &cfg.class.physics;
    let p = &mut w.player;
    p.crouching = input.crouch && free && p.grounded;
    let dir = if free && !p.crouching {
        input.move_dir.signum() as f32
    } else {
        0.0
    };
    if dir != 0.0 {
        p.facing = dir;
    }

    if !input.float {
        p.float_left = 0;
    }
    let (vx0, vy0) = (p.vx, p.vy);
    let hw = cfg.class.body.width * 0.5;
    if p.dash_left > 0 {
        p.x += p.dash_vx * DT;
        p.vy = 0.0;
        p.dash_left -= 1;
        p.vx = 0.0;
    } else if p.float_left > 0 {
        // 제자리에 떠서 천천히 움직인다
        p.vx = dir * p.float_speed;
        p.vy = 0.0;
        p.x += p.vx * DT;
    } else {
        if p.grounded {
            p.vx = ground_speed(ph, p.vx, dir);
        } else {
            p.vx = air_speed(ph, p.vx, dir);
            p.vy = fall_speed(ph, p.vy);
            p.y += (vy0 + p.vy) * 0.5 * DT;
        }
        p.x += (vx0 + p.vx) * 0.5 * DT;
    }
    p.x = p.x.clamp(hw, cfg.boss.arena_width - hw);
    if !p.grounded && p.y <= 0.0 && p.vy <= 0.0 {
        p.y = 0.0;
        p.vy = 0.0;
        p.vx = p.vx.clamp(-ph.walk_speed, ph.walk_speed);
        p.grounded = true;
        p.air_jump_used = false;
        p.up_jump_used = false;
    }
    if p.stun > 0 {
        p.stun -= 1;
        p.sealed &= p.stun > 0;
    }
}
