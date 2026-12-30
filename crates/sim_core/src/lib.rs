//! 60Hz 결정론적 2D 보스전 코어. Python, WASM, 그래픽 의존성을 넣지 않는다.

pub mod boss;
pub mod config;
pub mod env;
pub mod gimmicks;
pub mod lookahead;
pub mod outlook;
pub mod physics;
pub mod policy_mlp;
pub mod scripted;
pub mod skills;
pub mod types;
pub mod world;

pub use config::{Config, ConfigError};
pub use env::{obs_layout, ObsField, SimEnv, OBS_DIM};
pub use types::*;
