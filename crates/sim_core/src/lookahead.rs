//! 고르기 전에 시뮬레이터로 몇 초 앞을 미리 해 보는 계산. 학습에서 정책을 가르칠 답을 만들 때 쓴다.

use crate::env::SimEnv;
use crate::policy_mlp::MlpPolicy;
use crate::types::{ActionId, Outcome, NUM_ACTIONS};
use crate::world::SimRng;

/// 같은 행동을 이만큼 이어 하는 후보도 본다. 걷기는 한 번만으로는 차이가 나지 않는다.
const REPEATS: [u32; 2] = [1, 6];

#[derive(Clone, Copy, Debug)]
pub struct Lookahead {
    /// 내다보는 RL 스텝 수
    pub depth: u32,
    /// 행동마다 해 보는 미래의 수
    pub samples: u32,
}

impl Lookahead {
    /// 행동마다, 그 행동을 하고 나서 `policy`대로 싸웠을 때의 평균 보상 합계. 쓸 수 없는 행동은 `-inf`다.
    ///
    /// 표본마다 난수를 새로 뽑으므로 앞으로 나올 패턴을 미리 알지는 못한다. 행동끼리는 같은 미래로 비교한다.
    pub fn scores(&self, env: &SimEnv, policy: &mut MlpPolicy, seed: u64) -> [f32; NUM_ACTIONS] {
        let mask = env.action_mask();
        let mut out = [f32::NEG_INFINITY; NUM_ACTIONS];
        for a in ActionId::ALL.into_iter().filter(|a| mask[*a as usize]) {
            for repeat in REPEATS {
                let total: f64 = (0..u64::from(self.samples))
                    .map(|k| {
                        let mut e = env.clone();
                        e.world.rng = SimRng::new(seed.wrapping_add(k));
                        self.play(&mut e, policy, a, repeat)
                    })
                    .sum();
                let mean = (total / f64::from(self.samples)) as f32;
                out[a as usize] = out[a as usize].max(mean);
            }
        }
        out
    }

    fn play(&self, e: &mut SimEnv, policy: &mut MlpPolicy, first: ActionId, repeat: u32) -> f64 {
        let mut total = 0.0;
        for t in 0..self.depth {
            if e.outcome != Outcome::Running {
                break;
            }
            let mask = e.action_mask();
            let action = if t < repeat && mask[first as usize] {
                first
            } else {
                policy.act(&e.obs(), &mask)
            };
            total += e.step(action).reward;
        }
        total
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Config, EnvDef};
    use std::sync::Arc;

    /// 가중치가 모두 0이라 늘 번호가 가장 작은 행동(대기)을 고르는 정책
    fn idle_policy() -> MlpPolicy {
        let head = br#"{"class":"basic","damage_mult":3.0,"nets":[[1,15]]}"#;
        let mut file = b"MLP1".to_vec();
        file.extend((head.len() as u32).to_le_bytes());
        file.extend(head);
        file.extend([0; 2 * (15 + 15)]);
        MlpPolicy::from_bytes(&file).unwrap()
    }

    #[test]
    fn attacking_next_to_the_boss_scores_best() {
        let cfg = Arc::new(Config::builtin("basic", None, EnvDef::default()).unwrap());
        let mut env = SimEnv::new(cfg, 1);
        env.world.player.x = env.world.boss.actor.x - 100.0;
        env.world.player.facing = 1.0;
        let before = env.clone();
        let plan = Lookahead {
            depth: 10,
            samples: 2,
        };
        let mut policy = idle_policy();
        let s = plan.scores(&env, &mut policy, 7);
        assert_eq!(env, before);
        assert_eq!(s, plan.scores(&env, &mut policy, 7));
        let mask = env.action_mask();
        assert!(s.iter().zip(&mask).all(|(v, ok)| v.is_finite() == *ok));
        let attack = ActionId::MainAttack as usize;
        assert!((0..NUM_ACTIONS).all(|i| i == attack || s[i] < s[attack]));
    }
}
