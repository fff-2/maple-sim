//! 학습된 정책망(MLP) 추론. 외부 ML 크레이트 없이 관측과 마스크로 액션을 고른다.
//!
//! 파일은 `maple-rl`의 `export_actor.py`가 만든다.
//! `"MLP1"`, 머리말 길이(u32), 머리말(JSON), 그다음 신경망마다 층마다 가중치(출력 × 입력)와 편향(f16).
//! 숫자는 모두 리틀 엔디언이다. 은닉층은 Tanh이고, 신경망이 여럿이면 행동 확률을 평균 낸다.

use crate::env::OBS_DIM;
use crate::types::{ActionId, ActionMask, NUM_ACTIONS};
use serde::{Deserialize, Serialize};

const MAGIC: &[u8] = b"MLP1";
/// 잘못된 파일이 메모리를 지나치게 잡지 못하게 막는 크기
const MAX_WIDTH: usize = 4096;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PolicyInfo {
    /// 학습한 직업
    pub class: String,
    /// 학습한 데미지 배율
    pub damage_mult: f64,
    /// 신경망마다 층의 크기: 관측, 은닉층, 액션
    pub nets: Vec<Vec<usize>>,
}

#[derive(Clone)]
struct Layer {
    inputs: usize,
    /// 출력마다 입력 수만큼
    weights: Vec<f32>,
    bias: Vec<f32>,
}

#[derive(Clone)]
pub struct MlpPolicy {
    info: PolicyInfo,
    nets: Vec<Vec<Layer>>,
    /// 층의 입력과 출력을 번갈아 담는다
    buf: [Vec<f32>; 2],
}

impl MlpPolicy {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let short = || "정책 파일이 잘렸다".to_string();
        let rest = bytes.strip_prefix(MAGIC).ok_or("정책 파일이 아니다")?;
        let (len, rest) = rest.split_first_chunk::<4>().ok_or_else(short)?;
        let (head, body) = rest
            .split_at_checked(u32::from_le_bytes(*len) as usize)
            .ok_or_else(short)?;
        let info: PolicyInfo = serde_json::from_slice(head).map_err(|e| e.to_string())?;
        let shape_ok = |n: &Vec<usize>| {
            n.len() >= 2
                // 새 관측은 맨 뒤에 붙으므로 예전 모델은 앞부분만 본다
                && n[0] <= OBS_DIM
                && n[n.len() - 1] == NUM_ACTIONS
                && n.iter().all(|w| (1..=MAX_WIDTH).contains(w))
        };
        if info.nets.is_empty() || !info.nets.iter().all(shape_ok) {
            return Err(format!("쓸 수 없는 신경망 크기: {:?}", info.nets));
        }
        let mut values = body
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| f16_to_f32(u16::from_le_bytes(*b)));
        let mut take = |n: usize| -> Result<Vec<f32>, String> {
            let v: Vec<f32> = values.by_ref().take(n).collect();
            if v.len() == n && v.iter().all(|x| x.is_finite()) {
                Ok(v)
            } else {
                Err("정책 파일이 잘렸거나 값이 깨졌다".into())
            }
        };
        let mut nets = Vec::with_capacity(info.nets.len());
        for sizes in &info.nets {
            let mut net = Vec::with_capacity(sizes.len() - 1);
            for w in sizes.windows(2) {
                net.push(Layer {
                    inputs: w[0],
                    weights: take(w[0] * w[1])?,
                    bias: take(w[1])?,
                });
            }
            nets.push(net);
        }
        if values.next().is_some() || body.len() % 2 != 0 {
            return Err("정책 파일의 크기가 머리말과 다르다".into());
        }
        let widest = info.nets.iter().flatten().copied().max().unwrap_or(0);
        Ok(Self {
            info,
            nets,
            buf: [Vec::with_capacity(widest), Vec::with_capacity(widest)],
        })
    }

    pub fn info(&self) -> &PolicyInfo {
        &self.info
    }

    /// 쓸 수 있는 액션의 확률. 쓸 수 없는 액션은 0이다.
    pub fn probs(&mut self, obs: &[f32; OBS_DIM], mask: &ActionMask) -> [f32; NUM_ACTIONS] {
        let mut total = [0.0; NUM_ACTIONS];
        let [x, y] = &mut self.buf;
        for net in &self.nets {
            x.clear();
            x.extend_from_slice(&obs[..net[0].inputs]);
            for (i, layer) in net.iter().enumerate() {
                let hidden = i + 1 < net.len();
                y.clear();
                y.extend(
                    layer
                        .weights
                        .chunks_exact(layer.inputs)
                        .zip(&layer.bias)
                        .map(|(w, b)| {
                            let v = dot(w, x) + b;
                            if hidden {
                                tanh(v)
                            } else {
                                v
                            }
                        }),
                );
                std::mem::swap(x, y);
            }
            let allowed = || x.iter().zip(mask).filter(|(_, ok)| **ok).map(|(v, _)| *v);
            let top = allowed().fold(f32::MIN, f32::max);
            let sum: f32 = allowed().map(|v| exp(v - top)).sum();
            for ((t, v), ok) in total.iter_mut().zip(x.iter()).zip(mask) {
                if *ok {
                    *t += exp(v - top) / sum / self.nets.len() as f32;
                }
            }
        }
        total
    }

    /// 확률이 가장 높은 액션. 같으면 번호가 작은 쪽이다.
    pub fn act(&mut self, obs: &[f32; OBS_DIM], mask: &ActionMask) -> ActionId {
        let p = self.probs(obs, mask);
        let mut best = 0;
        for i in 1..NUM_ACTIONS {
            if p[i] > p[best] {
                best = i;
            }
        }
        ActionId::ALL[best]
    }
}

/// 8개씩 나눠 더해 자동 벡터화되게 한다. 더하는 순서가 정해져 있어 어디서나 결과가 같다.
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut sum = [0.0f32; 8];
    let ((a8, a_rest), (b8, b_rest)) = (a.as_chunks::<8>(), b.as_chunks::<8>());
    let tail: f32 = a_rest.iter().zip(b_rest).map(|(x, y)| x * y).sum();
    for (x, y) in a8.iter().zip(b8) {
        for i in 0..8 {
            sum[i] += x[i] * y[i];
        }
    }
    sum.iter().sum::<f32>() + tail
}

/// 표준 라이브러리의 `exp`, `tanh`는 네이티브와 WASM의 결과가 달라 사칙연산만으로 계산한다.
fn exp(x: f32) -> f32 {
    use std::f32::consts::{LN_2, LOG2_E};
    let x = x.clamp(-87.0, 88.0);
    let k = (x * LOG2_E).round();
    let r = x - k * LN_2;
    let p = 1.0
        + r * (1.0
            + r * (1.0 / 2.0
                + r * (1.0 / 6.0 + r * (1.0 / 24.0 + r * (1.0 / 120.0 + r * (1.0 / 720.0))))));
    p * f32::from_bits(((k as i32 + 127) as u32) << 23)
}

fn tanh(x: f32) -> f32 {
    let e = exp(2.0 * x.clamp(-10.0, 10.0));
    (e - 1.0) / (e + 1.0)
}

fn f16_to_f32(h: u16) -> f32 {
    let sign = if h >> 15 == 1 { -1.0 } else { 1.0 };
    let (e, m) = ((h >> 10) & 31, (h & 1023) as f32);
    let scale = |e: i32| f32::from_bits(((e + 127) as u32) << 23);
    sign * match e {
        0 => m * scale(-24),
        31 if m == 0.0 => f32::INFINITY,
        31 => f32::NAN,
        _ => (1024.0 + m) * scale(e as i32 - 25),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 층 크기가 `sizes`이고 값이 모두 `values`를 되풀이한 파일
    fn file(sizes: &[usize], nets: usize, values: &[u16]) -> Vec<u8> {
        let info = PolicyInfo {
            class: "basic".into(),
            damage_mult: 3.0,
            nets: vec![sizes.to_vec(); nets],
        };
        let head = serde_json::to_vec(&info).unwrap();
        let count: usize = sizes.windows(2).map(|w| (w[0] + 1) * w[1]).sum::<usize>() * nets;
        let mut out = MAGIC.to_vec();
        out.extend((head.len() as u32).to_le_bytes());
        out.extend(head);
        for v in values.iter().cycle().take(count) {
            out.extend(v.to_le_bytes());
        }
        out
    }

    #[test]
    fn math_is_accurate() {
        for i in -2000..=2000 {
            let x = i as f32 * 0.01;
            assert!((tanh(x) - x.tanh()).abs() < 1e-6, "tanh({x})");
            assert!((exp(x) / x.exp() - 1.0).abs() < 2e-6, "exp({x})");
        }
        for (h, f) in [
            (0x3c00, 1.0),
            (0xc000, -2.0),
            (0x3555, 0.333_251_95),
            (0, 0.0),
        ] {
            assert_eq!(f16_to_f32(h), f);
        }
        assert_eq!(f16_to_f32(1), 2f32.powi(-24));
        assert!(!f16_to_f32(0x7c00).is_finite() && !f16_to_f32(0x7e00).is_finite());
    }

    #[test]
    fn picks_only_allowed_actions() {
        // 1.0, -0.5, 0.25, 0.0, 0.75
        let bytes = file(
            &[OBS_DIM - 3, 7, NUM_ACTIONS],
            2,
            &[0x3c00, 0xb800, 0x3400, 0, 0x3a00],
        );
        let mut policy = MlpPolicy::from_bytes(&bytes).unwrap();
        let obs = std::array::from_fn(|i| (i as f32 * 0.37).sin());
        for only in 0..NUM_ACTIONS {
            let mask = std::array::from_fn(|i| i == only || i == 0);
            let p = policy.probs(&obs, &mask);
            assert!((p.iter().sum::<f32>() - 1.0).abs() < 1e-5);
            assert!(p.iter().zip(&mask).all(|(p, ok)| *ok || *p == 0.0));
            assert!(mask[policy.act(&obs, &mask) as usize]);
        }
    }

    #[test]
    fn rejects_broken_files() {
        let good = file(&[4, 3, NUM_ACTIONS], 1, &[0x3c00]);
        assert!(MlpPolicy::from_bytes(&good).is_ok());
        assert!(MlpPolicy::from_bytes(&good[..good.len() - 2]).is_err());
        assert!(MlpPolicy::from_bytes(&good[..6]).is_err());
        assert!(MlpPolicy::from_bytes(&[good.clone(), vec![0, 0]].concat()).is_err());
        assert!(MlpPolicy::from_bytes(b"<!doctype html>").is_err());
        for sizes in [
            &[OBS_DIM + 1, NUM_ACTIONS][..],
            &[4, 3],
            &[4, 0, NUM_ACTIONS],
        ] {
            assert!(MlpPolicy::from_bytes(&file(sizes, 1, &[0x3c00])).is_err());
        }
        assert!(MlpPolicy::from_bytes(&file(&[4, 3, NUM_ACTIONS], 1, &[0x7e00])).is_err());
    }
}
