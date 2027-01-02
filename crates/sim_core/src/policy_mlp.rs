//! 학습된 정책망(MLP) 추론. 외부 ML 크레이트 없이 관측과 마스크로 액션을 고른다.
//!
//! 파일은 `maple-rl`의 `export_actor.py`가 만든다.
//! `"MLP1"`, 머리말 길이(u32), 머리말(JSON), 그다음 신경망마다 층마다 가중치(출력 × 입력)와 편향(f16).
//! 숫자는 모두 리틀 엔디언이다. 은닉층은 Tanh이고, 신경망이 여럿이면 행동 확률을 평균 낸다.
//!
//! 승률 예측(`WinModel`)도 같은 형식이고 맨 앞만 `"WIN1"`이다. `win_chance.py`가 만든다.

use crate::env::{SimEnv, OBS_DIM};
use crate::types::{ActionId, ActionMask, NUM_ACTIONS, TICK_HZ};
use serde::{Deserialize, Serialize};
use std::ops::RangeInclusive;

const MAGIC: &[u8] = b"MLP1";
const WIN_MAGIC: &[u8] = b"WIN1";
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

/// 파일 형식과 추론에서 공통인 부분. 대전의 정책(`duel_ai`)도 쓴다.
#[derive(Clone)]
pub(crate) struct Mlp {
    nets: Vec<Vec<Layer>>,
    /// 층의 입력과 출력을 번갈아 담는다
    buf: [Vec<f32>; 2],
}

const SHORT: &str = "정책 파일이 잘렸다";

/// 파일을 머리말(JSON)과 가중치로 나눈다.
pub(crate) fn split_head<'a>(
    bytes: &'a [u8],
    magic: &[u8],
) -> Result<(&'a [u8], &'a [u8]), String> {
    let rest = bytes.strip_prefix(magic).ok_or("정책 파일이 아니다")?;
    let (len, rest) = rest.split_first_chunk::<4>().ok_or(SHORT)?;
    let split = rest.split_at_checked(u32::from_le_bytes(*len) as usize);
    Ok(split.ok_or(SHORT)?)
}

impl Mlp {
    /// `shapes`는 머리말에 적힌 신경망마다의 층 크기
    pub(crate) fn read(
        shapes: &[Vec<usize>],
        body: &[u8],
        inputs: RangeInclusive<usize>,
        outputs: RangeInclusive<usize>,
    ) -> Result<Self, String> {
        let shape_ok = |n: &Vec<usize>| {
            n.len() >= 2
                && inputs.contains(&n[0])
                && outputs.contains(&n[n.len() - 1])
                && n.iter().all(|w| (1..=MAX_WIDTH).contains(w))
        };
        if shapes.is_empty() || !shapes.iter().all(shape_ok) {
            return Err(format!("쓸 수 없는 신경망 크기: {shapes:?}"));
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
        let mut nets = Vec::with_capacity(shapes.len());
        for sizes in shapes {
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
        let widest = shapes.iter().flatten().copied().max().unwrap_or(0);
        Ok(Self {
            nets,
            buf: [Vec::with_capacity(widest), Vec::with_capacity(widest)],
        })
    }

    /// 신경망의 수
    pub(crate) fn len(&self) -> usize {
        self.nets.len()
    }

    /// `net`번 신경망의 입력 수
    fn inputs(&self, net: usize) -> usize {
        self.nets[net][0].inputs
    }

    /// `net`번 신경망의 출력. 입력은 이어 붙여 쓴다.
    pub(crate) fn run(&mut self, net: usize, input: &[&[f32]]) -> &[f32] {
        let [x, y] = &mut self.buf;
        x.clear();
        for part in input {
            x.extend_from_slice(part);
        }
        forward(&self.nets[net], x, y);
        x
    }
}

/// 허용된 출력의 확률에 `1 / nets`을 곱해 `total`에 더한다.
pub(crate) fn add_probs(out: &[f32], mask: &[bool], nets: usize, total: &mut [f32]) {
    let allowed = || out.iter().zip(mask).filter(|(_, ok)| **ok).map(|(v, _)| *v);
    let top = allowed().fold(f32::MIN, f32::max);
    let sum: f32 = allowed().map(|v| exp(v - top)).sum();
    for ((t, v), ok) in total.iter_mut().zip(out).zip(mask) {
        if *ok {
            *t += exp(v - top) / sum / nets as f32;
        }
    }
}

#[derive(Clone)]
pub struct MlpPolicy {
    info: PolicyInfo,
    mlp: Mlp,
}

impl MlpPolicy {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        // 새 관측과 새 행동은 맨 뒤에 붙으므로 예전 모델은 앞부분만 보고 고른다
        Self::parse(bytes, MAGIC, OBS_DIM, 1..=NUM_ACTIONS)
    }

    fn parse(
        bytes: &[u8],
        magic: &[u8],
        inputs: usize,
        outputs: RangeInclusive<usize>,
    ) -> Result<Self, String> {
        let (head, body) = split_head(bytes, magic)?;
        let info: PolicyInfo = serde_json::from_slice(head).map_err(|e| e.to_string())?;
        let mlp = Mlp::read(&info.nets, body, 1..=inputs, outputs)?;
        Ok(Self { info, mlp })
    }

    pub fn info(&self) -> &PolicyInfo {
        &self.info
    }

    /// 쓸 수 있는 액션의 확률. 쓸 수 없는 액션은 0이다.
    pub fn probs(&mut self, obs: &[f32; OBS_DIM], mask: &ActionMask) -> [f32; NUM_ACTIONS] {
        let mut total = [0.0; NUM_ACTIONS];
        for net in 0..self.mlp.len() {
            let n = self.mlp.inputs(net);
            let out = self.mlp.run(net, &[&obs[..n]]);
            add_probs(out, mask, self.info.nets.len(), &mut total);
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

/// `x`에 담긴 입력을 끝까지 계산해 `x`에 돌려놓는다.
fn forward(net: &[Layer], x: &mut Vec<f32>, y: &mut Vec<f32>) {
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
}

/// 관측 뒤에 붙는 전투 조건의 수
pub const WIN_EXTRA: usize = 3;
/// 데미지 배율 1.0에서 쉬지 않고 때려 보스를 잡는 데 걸리는 초
const FULL_KILL_SECONDS: f32 = 585.0;

/// 관측만으로는 알 수 없는 전투 조건: 익스트림인지, 데미지 배율의 로그,
/// 쉬지 않고 때린다고 할 때 시간이 얼마나 남거나 모자라는지(100초 단위).
pub fn win_extra(env: &SimEnv) -> [f32; WIN_EXTRA] {
    let def = &env.config().env;
    let mult = (def.damage_mult as f32).max(0.01);
    let limit = env.config().boss.time_limit_frames;
    let left = limit.saturating_sub(env.world.frame) as f32 / TICK_HZ as f32;
    let need = env.world.boss_hp_ratio(env.config()) * FULL_KILL_SECONDS / mult;
    [
        (def.hit_damage > 1.0) as u8 as f32,
        mult.ln(),
        ((left - need) / 100.0).clamp(-3.0, 3.0),
    ]
}

/// 지금부터 학습된 AI가 싸우면 이길 확률을 맞히는 신경망. 화면 표시에만 쓴다.
#[derive(Clone)]
pub struct WinModel(MlpPolicy);

impl WinModel {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let model = MlpPolicy::parse(bytes, WIN_MAGIC, OBS_DIM + WIN_EXTRA, 1..=1)?;
        if (0..model.mlp.len()).any(|i| model.mlp.inputs(i) <= WIN_EXTRA) {
            return Err("관측이 없는 승률 파일이다".into());
        }
        Ok(Self(model))
    }

    pub fn info(&self) -> &PolicyInfo {
        &self.0.info
    }

    /// 0~1. 신경망이 여럿이면 평균 낸다.
    pub fn chance(&mut self, env: &SimEnv) -> f32 {
        let (obs, extra) = (env.obs(), win_extra(env));
        let mlp = &mut self.0.mlp;
        let mut total = 0.0;
        for net in 0..mlp.len() {
            let seen = mlp.inputs(net) - WIN_EXTRA;
            let out = mlp.run(net, &[&obs[..seen], &extra]);
            total += 1.0 / (1.0 + exp(-out[0]));
        }
        total / mlp.len() as f32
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
        file_of(MAGIC, sizes, nets, values)
    }

    fn file_of(magic: &[u8], sizes: &[usize], nets: usize, values: &[u16]) -> Vec<u8> {
        let info = PolicyInfo {
            class: "basic".into(),
            damage_mult: 3.0,
            nets: vec![sizes.to_vec(); nets],
        };
        let head = serde_json::to_vec(&info).unwrap();
        let count: usize = sizes.windows(2).map(|w| (w[0] + 1) * w[1]).sum::<usize>() * nets;
        let mut out = magic.to_vec();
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
    fn win_chance_follows_the_conditions() {
        use crate::{config::Config, types::EnvDef, types::Level};
        let n = OBS_DIM + WIN_EXTRA;
        // 익스트림과 배율만 보는 한 층짜리 신경망
        let mut values = vec![0u16; n + 1];
        (values[n - 3], values[n - 2]) = (0xc000, 0x3c00); // -2, 1
        let mut model = WinModel::from_bytes(&file_of(WIN_MAGIC, &[n, 1], 2, &values)).unwrap();
        let mut chance = |mult: f64, level: Level| {
            let mut def = EnvDef {
                damage_mult: mult,
                ..EnvDef::default()
            };
            def.set_level(level);
            let cfg = Config::builtin("basic", None, def).unwrap();
            model.chance(&SimEnv::new(std::sync::Arc::new(cfg), 0))
        };
        assert!((chance(1.0, Level::Hard) - 0.5).abs() < 1e-6);
        assert!((chance(3.0, Level::Hard) - 0.75).abs() < 1e-5);
        assert!((chance(1.0, Level::Extreme) - 1.0 / (1.0 + 2f32.exp())).abs() < 1e-5);
        // 정책 파일과 승률 파일은 서로 바꿔 읽지 못한다
        assert!(WinModel::from_bytes(&file(&[4, 3, NUM_ACTIONS], 1, &[0])).is_err());
        assert!(MlpPolicy::from_bytes(&file_of(WIN_MAGIC, &[n, 1], 1, &[0])).is_err());
        assert!(WinModel::from_bytes(&file_of(WIN_MAGIC, &[WIN_EXTRA, 1], 1, &[0])).is_err());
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
            &[4, 3, NUM_ACTIONS + 1],
            &[4, 0, NUM_ACTIONS],
        ] {
            assert!(MlpPolicy::from_bytes(&file(sizes, 1, &[0x3c00])).is_err());
        }
        assert!(MlpPolicy::from_bytes(&file(&[4, 3, NUM_ACTIONS], 1, &[0x7e00])).is_err());
    }

    /// 행동이 늘기 전에 배운 모델은 아는 행동 안에서만 고른다.
    #[test]
    fn older_models_with_fewer_actions_still_work() {
        let mut p = MlpPolicy::from_bytes(&file(&[4, 3, 15], 1, &[0x3c00])).unwrap();
        let mut mask = [true; NUM_ACTIONS];
        let probs = p.probs(&[0.0; OBS_DIM], &mask);
        assert!((probs[..15].iter().sum::<f32>() - 1.0).abs() < 1e-5);
        assert!(probs[15..].iter().all(|x| *x == 0.0));
        mask[..14].fill(false);
        assert_eq!(p.act(&[0.0; OBS_DIM], &mask), ActionId::SubAttack);
    }
}
