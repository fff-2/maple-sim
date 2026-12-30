//! 고르기 전에 시뮬레이터로 몇 초 앞을 미리 해 보는 계산. 학습에서 정책을 가르칠 답을 만들 때 쓴다.

use crate::env::SimEnv;
use crate::policy_mlp::MlpPolicy;
use crate::types::{ActionId, ActionMask, Outcome, NUM_ACTIONS};

#[derive(Clone, Copy, Debug)]
pub struct Lookahead {
    /// 내다보는 RL 스텝 수
    pub depth: u32,
    /// 행동마다 해 보는 미래의 수
    pub samples: u32,
}

impl Lookahead {
    /// 행동마다, 그 행동을 하고 나서 `policy`대로 싸웠을 때의 할인한 보상 합계의 평균. 쓸 수 없는 행동은 `-inf`다.
    ///
    /// 행동마다 같은 수의 미래를 평균 낸다. 이어 하는 길이를 바꿔 가며 좋은 쪽을 고르면, 결과가 들쭉날쭉한 행동이
    /// 운 좋은 쪽으로 뽑혀 실제보다 좋아 보인다(걷기가 공격보다 나아 보였다).
    ///
    /// 표본마다 난수와 숨은 시각을 새로 뽑으므로 앞으로 나올 패턴을 미리 알지는 못한다. 행동끼리는 같은 미래로 비교한다.
    pub fn scores(&self, env: &SimEnv, policy: &mut MlpPolicy, seed: u64) -> [f32; NUM_ACTIONS] {
        self.scores_with(env, policy, seed, &env.action_mask(), |_, _| {})
    }

    /// `scores`와 같지만 `among`에 든 행동만 해 본다. 전투가 끝나지 않은 채 멈춘 미래마다 `end(행동, 마지막 장면)`을 부른다. 그 뒤의 가치를 더할 때 쓴다.
    pub fn scores_with(
        &self,
        env: &SimEnv,
        policy: &mut MlpPolicy,
        seed: u64,
        among: &ActionMask,
        mut end: impl FnMut(ActionId, &SimEnv),
    ) -> [f32; NUM_ACTIONS] {
        let can = env.action_mask();
        let mask: ActionMask = std::array::from_fn(|a| can[a] && among[a]);
        let mut out = [f32::NEG_INFINITY; NUM_ACTIONS];
        for a in ActionId::ALL.into_iter().filter(|a| mask[*a as usize]) {
            let total: f64 = (0..u64::from(self.samples))
                .map(|k| {
                    let mut e = env.clone();
                    e.imagine(seed.wrapping_add(k));
                    let total = self.play(&mut e, policy, a);
                    if e.outcome == Outcome::Running {
                        end(a, &e);
                    }
                    total
                })
                .sum();
            out[a as usize] = (total / f64::from(self.samples)) as f32;
        }
        out
    }

    fn play(&self, e: &mut SimEnv, policy: &mut MlpPolicy, first: ActionId) -> f64 {
        let gamma = e.config().env.reward.shaping_gamma;
        let (mut total, mut weight) = (0.0, 1.0);
        for t in 0..self.depth {
            if e.outcome != Outcome::Running {
                break;
            }
            let mask = e.action_mask();
            let action = if t == 0 {
                first
            } else {
                policy.act(&e.obs(), &mask)
            };
            total += weight * e.step(action).reward;
            weight *= gamma;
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
        let mut ends = 0;
        let same = plan.scores_with(&env, &mut policy, 7, &mask, |a, e| {
            assert!(mask[a as usize] && e.world.frame > env.world.frame);
            ends += 1;
        });
        assert_eq!(s, same);
        assert_eq!(ends, 2 * mask.iter().filter(|ok| **ok).count());
        let attack = ActionId::MainAttack as usize;
        assert!((0..NUM_ACTIONS).all(|i| i == attack || s[i] < s[attack]));
    }
}
