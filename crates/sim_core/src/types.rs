//! 공용 계약: 액션, 설정(JSON 스키마), 런타임 상태, 스냅샷.
//!
//! 규칙: 시간은 전부 정수 프레임(60Hz), 거리는 px, 속도는 px/s.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const TICK_HZ: u32 = 60;
pub const DT: f32 = 1.0 / 60.0;

pub const NUM_ACTIONS: usize = 27;
pub const MAX_SKILLS: usize = 48;
pub const MAX_SOURCES: usize = 32;
pub const MAX_SWORDS: usize = 8;
pub const MAX_FIELDS: usize = 40;
pub const MAX_BUFFS: usize = 8;
pub const MAX_PATTERNS: usize = 12;
/// 패턴 하나가 가질 수 있는 공격 범위
pub const ZONES_PER_PATTERN: usize = 2;
pub const MAX_MINIONS: usize = 4;
/// 보스 2 + 소환수마다 1
pub const MAX_ZONES: usize = ZONES_PER_PATTERN + MAX_MINIONS;
pub const MAX_PROJECTILES: usize = 16;
pub const MAX_MISTS: usize = 4;
pub const MAX_THREADS: usize = 24;
/// 보스 하나가 부르는 소환수의 종류
pub const MAX_MINION_KINDS: usize = 4;
pub const MAX_EVENTS: usize = 64;

// ───────────────────────────── 액션 ─────────────────────────────

/// 직업과 무관하게 의미가 고정된 입력 슬롯. 어떤 스킬이 나갈지는 직업 JSON의 `action_slots`가 정한다.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum ActionId {
    Idle = 0,
    MoveLeft = 1,
    MoveRight = 2,
    /// 지상 점프, 공중 1회 플래시 점프
    Jump = 3,
    UpJump = 4,
    /// 아델: 디바이드
    MainAttack = 5,
    /// 아델: 글린트 (시전 중에도 사용 가능한 짧은 돌진)
    Dash = 6,
    /// 아델: 다이크
    Guard = 7,
    /// 아델: 극딜 시퀀스 (버프만 켠다)
    Burst = 8,
    /// 보스 기믹 상호작용 (진 힐라: 제단)
    Interact = 9,
    /// `Skill1`부터는 직업마다 다른 스킬. 번호는 배운 모델이 쓰므로 바꾸지 않고 맨 뒤에 더한다.
    Skill1 = 10,
    Skill2 = 11,
    /// 아델: 페더 (뒤로 순간이동)
    Retreat = 12,
    /// 누르고 있는 동안 엎드리기. 높이 나는 투사체를 피한다.
    Crouch = 13,
    /// 아델: 트레드
    SubAttack = 14,
    Skill3 = 15,
    Skill4 = 16,
    Skill5 = 17,
    Skill6 = 18,
    Skill7 = 19,
    Skill8 = 20,
    Skill9 = 21,
    Skill10 = 22,
    Skill11 = 23,
    Skill12 = 24,
    Skill13 = 25,
    Skill14 = 26,
}

impl ActionId {
    pub const ALL: [ActionId; NUM_ACTIONS] = [
        ActionId::Idle,
        ActionId::MoveLeft,
        ActionId::MoveRight,
        ActionId::Jump,
        ActionId::UpJump,
        ActionId::MainAttack,
        ActionId::Dash,
        ActionId::Guard,
        ActionId::Burst,
        ActionId::Interact,
        ActionId::Skill1,
        ActionId::Skill2,
        ActionId::Retreat,
        ActionId::Crouch,
        ActionId::SubAttack,
        ActionId::Skill3,
        ActionId::Skill4,
        ActionId::Skill5,
        ActionId::Skill6,
        ActionId::Skill7,
        ActionId::Skill8,
        ActionId::Skill9,
        ActionId::Skill10,
        ActionId::Skill11,
        ActionId::Skill12,
        ActionId::Skill13,
        ActionId::Skill14,
    ];

    pub fn from_index(i: usize) -> Option<ActionId> {
        Self::ALL.get(i).copied()
    }

    /// 스킬을 연결할 수 있는 슬롯인지 (이동·점프·상호작용은 코어 내장).
    pub fn is_skill(self) -> bool {
        !matches!(
            self,
            ActionId::Idle
                | ActionId::MoveLeft
                | ActionId::MoveRight
                | ActionId::Jump
                | ActionId::UpJump
                | ActionId::Interact
                | ActionId::Crouch
        )
    }

    /// 누르고 있는 동안 유지되는 이동 방향.
    pub fn move_dir(self) -> i8 {
        match self {
            ActionId::MoveLeft => -1,
            ActionId::MoveRight => 1,
            _ => 0,
        }
    }
}

pub type ActionMask = [bool; NUM_ACTIONS];

/// 1프레임 입력. 직접 플레이는 이동과 스킬을 동시에 넣을 수 있다.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct InputFrame {
    /// -1, 0, 1
    pub move_dir: i8,
    pub crouch: bool,
    /// 이번 프레임에 새로 눌린 단발 입력
    pub trigger: Option<ActionId>,
    /// 직접 플레이용: 액션 슬롯을 거치지 않고 시전할 스킬 번호. RL은 쓰지 않는다.
    pub skill: Option<u8>,
    /// 누르고 있는 스킬. 다이크처럼 누르는 동안 이어지는 스킬을 유지한다.
    pub hold: Option<HoldKey>,
    /// 체공하는 스킬의 키를 누르고 있는지. 떠 있는 동안 다른 스킬도 쓸 수 있어 `hold`와 따로 둔다.
    pub float: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum HoldKey {
    Action(ActionId),
    Skill(u8),
}

impl InputFrame {
    /// 이동과 엎드리기는 누르고 있는 입력, 나머지는 `first`일 때만 들어가는 단발 입력.
    pub fn from_action(a: ActionId, first: bool) -> Self {
        let held = a.move_dir() != 0 || a == ActionId::Crouch || a == ActionId::Idle;
        InputFrame {
            move_dir: a.move_dir(),
            crouch: a == ActionId::Crouch,
            trigger: (first && !held).then_some(a),
            skill: None,
            hold: a.is_skill().then_some(HoldKey::Action(a)),
            float: false,
        }
    }
}

/// serde는 32칸이 넘는 배열을 바로 직렬화하지 못한다.
fn as_slice<T: Serialize, S: serde::Serializer>(v: &[T], s: S) -> Result<S::Ok, S::Error> {
    s.collect_seq(v)
}

// ───────────────────────────── 직업 설정 ─────────────────────────────

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Body {
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhysicsDef {
    pub gravity: f32,
    pub max_fall_speed: f32,
    /// 최대 낙하 속도를 넘었을 때(내려찍기) 초당 줄어드는 속도
    pub over_fall_drag: f32,
    pub walk_speed: f32,
    pub ground_accel: f32,
    pub ground_friction: f32,
    /// 공중에서 방향키로 낼 수 있는 속도. 메이플은 공중 조작이 거의 안 된다.
    pub air_speed: f32,
    pub air_accel: f32,
    pub jump_velocity: f32,
    /// 방향키를 누르고 점프할 때 더해지는 속도 (걷기 속도 대비)
    pub jump_boost: f32,
    /// 공중 점프. `flash_jump_vy`가 0이면 쓸 수 없다
    pub flash_jump_vx: f32,
    pub flash_jump_vy: f32,
    /// 0이면 쓸 수 없다
    pub up_jump_velocity: f32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceDef {
    pub name: String,
    pub max: f32,
    pub start: f32,
    pub regen_amount: f32,
    pub regen_interval: u32,
}

/// 원본 수치. `base`와 `src`는 로드할 때 계산된다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Dmg {
    pub percent: f64,
    pub hits: u32,
    #[serde(default = "one_f64")]
    pub final_mult: f64,
    /// 데미지 집계용 이름. 없으면 스킬 이름을 쓴다.
    #[serde(default)]
    pub label: Option<String>,
    #[serde(skip)]
    pub base: f64,
    #[serde(skip)]
    pub src: u8,
}

fn one_f64() -> f64 {
    1.0
}

/// 바라보는 방향 기준 플레이어 중심에서의 거리.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hitbox {
    pub front: f32,
    pub back: f32,
    pub up: f32,
    pub down: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Empowered {
    pub cooldown: u32,
    pub dmg: Dmg,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PerResource {
    pub amount: f32,
    pub max: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Anchor {
    /// 시전한 위치에 고정
    Cast,
    /// 플레이어를 따라다님
    Player,
    /// 보스를 추적 (항상 적중)
    Boss,
}

/// 스킬이 판정 프레임에 진입할 때 일어나는 일. 새 동작 방식이 필요하면 여기에 추가한다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Effect {
    /// 히트박스 즉시 타격. `empowered`가 준비됐으면 그 수치로 대체된다.
    Damage {
        dmg: Dmg,
        #[serde(default)]
        empowered: Option<Empowered>,
        /// 있으면 보유 자원 `amount`마다 1회분, 최대 `max`회분
        #[serde(default)]
        per_resource: Option<PerResource>,
    },
    /// 검마다 제자리에 멈췄다가 `delay` 뒤에 터진다. 보스의 중심이 검에서 `range` 안에 있어야 맞으며,
    /// 맞힌 검 가운데 두 번째부터 `repeat_mult`를 적용한다. 모이러 가는 중인 검은 터지지 않는다.
    PerSwordDamage {
        dmg: Dmg,
        repeat_mult: f64,
        range: f32,
        delay: u32,
        /// 멈춰 있는 시간. 이동하거나 멈춘 동안에는 검의 지속시간이 줄지 않는다.
        hold: u32,
    },
    /// 검을 일직선으로 불러 모은다. 지나가는 길에 있는 적을 검마다 한 번씩 때린다.
    /// 표식이 있는 보스가 `seek` 안에 있으면 보스에게, 아니면 플레이어에게 모인다.
    GatherSwords {
        dmg: Dmg,
        seek: Hitbox,
        speed: f32,
        hold: u32,
    },
    /// 지속 타격 (장판, 소환물, 채널링 궁극기)
    Field {
        dmg: Dmg,
        anchor: Anchor,
        #[serde(default)]
        range: f32,
        delay: u32,
        interval: u32,
        count: u32,
        /// 시전이 캔슬되면 함께 사라짐
        #[serde(default)]
        channel: bool,
        /// 시전할 때 나와 있는 검 2자루마다 `dmg`를 한 번씩 (최소 한 번)
        #[serde(default)]
        per_sword_pair: bool,
    },
    /// 플레이어 주변에 일정 간격으로 떨어지는 조각. 보스와 겹친 조각만 적중.
    Shards {
        dmg: Dmg,
        count: u32,
        spacing: f32,
        half_width: f32,
        delay: u32,
    },
    SummonSwords {
        dmg: Dmg,
        count: u32,
        life: u32,
        interval: u32,
        speed: f32,
        /// 적을 뚫고 지나갔다가 돌아올 때 가장 멀어지는 거리
        swing: f32,
    },
    /// 음수면 뒤로 물러난다
    Dash {
        speed: f32,
        frames: u32,
    },
    /// 보는 방향으로 `distance`만큼 순간이동한다. 음수면 뒤로 간다. 지나친 자리의 공격에는 닿지 않는다
    Teleport {
        distance: f32,
    },
    /// 지상에서는 맵의 무작위 위치로 순간이동하고, 공중에서는 키를 누르는 동안 최대 `float`프레임 떠 있는다
    Blink {
        float: u32,
        float_speed: f32,
    },
    /// 공중이면 아래로 내려찍기
    Plunge {
        speed: f32,
    },
    Iframe {
        frames: u32,
    },
    DamageReduction {
        mult: f32,
        frames: u32,
    },
    Buff {
        damage_mult: f64,
        resource_gain_mult: f32,
        extra_swords: u32,
        frames: u32,
    },
    /// 보스가 받는 피해 증가 표식
    Mark {
        damage_mult: f64,
        frames: u32,
    },
    Bind {
        frames: u32,
        /// 바인드 저항과 무관하게 묶고 저항도 남기지 않음
        #[serde(default)]
        ignore_resist: bool,
    },
    /// 밀려나지 않고 상태 이상에 걸리지 않음 (실은 제외)
    Stance {
        frames: u32,
    },
    /// 걸린 상태 이상을 풀고 잠시 면역 (실은 제외)
    Cleanse {
        frames: u32,
    },
    /// 피해를 받을 때마다 그 피해의 `ratio`만큼 보호막이 생김
    Barrier {
        ratio: f32,
        frames: u32,
    },
}

/// 누르고 있는 동안 판정 단계가 이어지는 스킬. `active`가 최소 시간이다.
/// 시퀀스 안에서는 항상 끝까지 유지한다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HoldDef {
    /// 판정 단계의 최대 길이
    pub max: u32,
    /// 일찍 뗐을 때 남은 시간 1초마다 (1초 미만은 버림) 줄어드는 쿨타임
    #[serde(default)]
    pub refund: u32,
    /// 손을 떼거나 시간이 다 됐을 때 일어나는 일
    #[serde(default)]
    pub end_effects: Vec<Effect>,
}

/// 모아 두고 쓰는 스킬
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChargeDef {
    pub max: u32,
    pub recharge: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SkillDef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub startup: u32,
    #[serde(default)]
    pub active: u32,
    #[serde(default)]
    pub recovery: u32,
    #[serde(default)]
    pub cooldown: u32,
    /// 재사용 대기시간 감소를 받지 않음 (타격 시 자동으로 나가는 스킬의 간격 등)
    #[serde(default)]
    pub no_cooldown_cut: bool,
    #[serde(default)]
    pub charges: Option<ChargeDef>,
    #[serde(default)]
    pub hold: Option<HoldDef>,
    #[serde(default)]
    pub cost: f32,
    #[serde(default)]
    pub min_swords: u32,
    #[serde(default)]
    pub hitbox: Option<Hitbox>,
    /// 선딜·후딜 중 이 스킬을 끊을 수 있는 액션
    #[serde(default)]
    pub cancelable_by: Vec<ActionId>,
    /// 판정 중을 포함한 모든 단계를 끊고 나갈 수 있음
    #[serde(default)]
    pub cancels_all: bool,
    /// 다른 스킬을 끊지 않고 시전 중에 함께 나감 (시퀀스 중에는 불가)
    #[serde(default)]
    pub free_cast: bool,
    /// 땅에 있을 때만 쓸 수 있음
    #[serde(default)]
    pub ground_only: bool,
    /// 이 스킬을 쓰는 도중 다른 스킬로 남은 동작을 끊을 수 있는 시점.
    /// 앞 스킬의 타격은 그대로 나가고, 남은 동작이 끊은 스킬의 동작 길이로 바뀐다.
    #[serde(default)]
    pub cut_by: Vec<CutDef>,
    /// 시퀀스로 이어 쓸 때의 전체 동작 길이. 게임의 시퀀스 기능은 버프를 거의 동작 없이 켠다.
    #[serde(default)]
    pub sequence_frames: Option<u32>,
    /// 이 스킬들의 선딜·후딜은 끊고 나갈 수 있음
    #[serde(default)]
    pub cancels: Vec<String>,
    /// 이 스킬들을 유지하는 동안 동작 없이 함께 쓸 수 있음
    #[serde(default)]
    pub during: Vec<String>,
    /// 상태 이상 중에도 쓸 수 있음 (실은 제외)
    #[serde(default)]
    pub usable_while_stunned: bool,
    #[serde(default)]
    pub super_armor: bool,
    #[serde(default)]
    pub iframe_while_casting: bool,
    #[serde(default)]
    pub resource_on_hit: f32,
    /// 적중 시 `on_trigger_hit` 자동 규칙을 발동시킴
    #[serde(default)]
    pub is_trigger: bool,
    /// 이 스킬들의 쿨타임도 모두 끝나야 시작할 수 있음 (시퀀스의 핵심 단계)
    #[serde(default)]
    pub requires: Vec<String>,
    #[serde(default)]
    pub effects: Vec<Effect>,
    /// 비어 있지 않으면 매크로: 준비된 스킬만 순서대로 시전
    #[serde(default)]
    pub sequence: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoTrigger {
    Always,
    OnTriggerHit,
    /// 직접 쓴 스킬이 보스에게 맞았을 때
    OnHit,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutoRule {
    pub skill: String,
    pub trigger: AutoTrigger,
    #[serde(default)]
    pub min_resource: f32,
    /// 경직(행동 불가) 중에는 발동하지 않음. 일반 스킬 시전 중에는 발동한다.
    #[serde(default)]
    pub require_unlocked: bool,
    #[serde(default)]
    pub require_in_range: bool,
    /// 이 스킬의 버프가 켜져 있을 때만 발동
    #[serde(default)]
    pub while_buff: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CutDef {
    pub skill: String,
    /// 시전을 시작하고 이 프레임부터
    pub from: u32,
}

/// 재사용 대기시간 감소: 퍼센트를 먼저 빼고 초를 뺀다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CooldownCut {
    pub percent: f64,
    pub seconds: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClassDef {
    #[serde(rename = "_notes", default)]
    pub notes: Vec<String>,
    pub id: String,
    pub name: String,
    /// 직업 선택 화면의 한 줄 설명
    #[serde(default)]
    pub description: String,
    /// 데미지 1.0에 해당하는 총 퍼센트 (주력기 1회)
    pub unit_percent: f64,
    pub input_buffer_frames: u32,
    /// 로드할 때 스킬 쿨타임에 적용하고 비운다
    #[serde(default)]
    pub cooldown_cut: Option<CooldownCut>,
    pub max_swords: u32,
    pub body: Body,
    pub crouch_height: f32,
    pub hurt_iframe_frames: u32,
    pub physics: PhysicsDef,
    /// 없으면 자원을 쓰지 않는 직업
    #[serde(default)]
    pub resource: ResourceDef,
    pub action_slots: BTreeMap<ActionId, String>,
    pub skills: Vec<SkillDef>,
    pub auto_rules: Vec<AutoRule>,
}

// ───────────────────────────── 보스 설정 ─────────────────────────────

/// 보스가 바라보는 방향 기준 구간. 음수는 등 뒤.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Zone {
    pub min: f32,
    pub max: f32,
    /// `min` 쪽 끝의 높이. 발이 이 위에 있으면 회피
    pub height: f32,
    /// `max` 쪽 끝의 높이. 없으면 `height`와 같음
    #[serde(default)]
    pub height_max: Option<f32>,
}

/// 판정 시작 순간 발사되는 투사체.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShotDef {
    /// 판정 시작부터 발사까지의 프레임 (`active`보다 작아야 함)
    #[serde(default)]
    pub after: u32,
    /// 보스 중심에서 나아가는 방향으로 떨어진 출발 거리
    #[serde(default)]
    pub offset: f32,
    /// 바라보는 방향 기준 속도
    pub vx: f32,
    pub y: f32,
    pub half_width: f32,
    pub half_height: f32,
    pub damage: f32,
    pub stun: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TeleportAt {
    /// 예고가 시작될 때 플레이어 위치로
    Telegraph,
    /// 예고가 끝난 뒤 플레이어 위치로
    Active,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PatternDef {
    pub id: String,
    pub name: String,
    pub telegraph: u32,
    pub active: u32,
    pub recovery: u32,
    /// 0이면 스스로 나오지 않고 `follow_up`으로만 이어진다
    pub weight: u32,
    #[serde(default)]
    pub cooldown: u32,
    /// 이 페이즈(0부터)부터 사용
    #[serde(default)]
    pub min_phase: u32,
    /// 이 페이즈까지 사용
    #[serde(default)]
    pub max_phase: Option<u32>,
    #[serde(default)]
    pub zones: Vec<Zone>,
    /// 최대 HP 비율
    #[serde(default)]
    pub damage: f32,
    #[serde(default)]
    pub knockback_vx: f32,
    #[serde(default)]
    pub knockback_vy: f32,
    #[serde(default)]
    pub stun: u32,
    /// 판정 중 앞으로 이동하는 속도
    #[serde(default)]
    pub move_speed: f32,
    #[serde(default)]
    pub teleport: Option<TeleportAt>,
    #[serde(default)]
    pub shots: Vec<ShotDef>,
    /// 소환할 `minions`의 id
    #[serde(default)]
    pub summon: Option<String>,
    /// 후딜 없이 이어지는 패턴의 id
    #[serde(default)]
    pub follow_up: Option<String>,
    #[serde(skip)]
    pub summon_idx: Option<u8>,
    #[serde(skip)]
    pub follow_idx: Option<u8>,
}

/// 소환수. 보스와 같은 패턴 엔진을 쓴다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MinionDef {
    pub id: String,
    pub name: String,
    pub body: Body,
    pub walk_speed: f32,
    pub approach_distance: f32,
    pub idle_frames: [u32; 2],
    /// 없으면 처치할 수 없음
    #[serde(default)]
    pub hp: Option<f64>,
    /// 쓰러진 뒤 되살아나는 횟수
    #[serde(default)]
    pub revives: u32,
    #[serde(default)]
    pub downed_frames: u32,
    /// 쓰러져 있을 때 닿으면 받는 피해
    #[serde(default)]
    pub downed_touch_damage: f32,
    /// 없으면 계속 남음
    #[serde(default)]
    pub lifetime: Option<u32>,
    pub max_alive: u32,
    pub patterns: Vec<PatternDef>,
}

/// 주기적으로 무작위 위치에 깔리는 지속 피해 장판.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MistDef {
    pub interval: u32,
    pub telegraph: u32,
    pub duration: u32,
    pub half_width: f32,
    pub half_height: f32,
    /// 가운데 높이의 범위. 공중에도 생긴다.
    pub y_range: [f32; 2],
    pub damage_per_second: f32,
    /// 무작위 위치 대신 플레이어 위치에 깔릴 확률
    pub on_player_chance: f32,
    /// 바인드가 걸리면 깔린 안개가 사라지고 풀릴 때까지 새로 생기지 않는다
    pub bind_pauses: bool,
}

/// 실에 맞으면 손에서 떨어지는 영혼 조각.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FragmentDef {
    pub count: u32,
    /// 실에 맞고 조각이 나타나기까지의 시간
    pub delay: u32,
    pub fall_speed: f32,
    pub spread: f32,
    pub half_size: f32,
    pub damage: f32,
    pub stun: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ThreadDef {
    /// 다발 사이의 최소 간격
    pub volley_cooldown: u32,
    /// 최소 간격이 지난 뒤 이 간격마다 `volley_chance` 확률로 다음 다발을 시작한다.
    pub volley_roll: u32,
    pub volley_chance: f32,
    /// 천장에 있는 손들의 x
    pub hands: Vec<f32>,
    /// 손이 실을 내리는 배치들. 실마다 [손가락, 바닥]의 손 기준 x
    pub configs: Vec<Vec<[f32; 2]>>,
    /// 다발 순서표. 한 다발은 표 하나를 골라 [손, 배치]를 차례로 내린다.
    pub volleys: Vec<Vec<[usize; 2]>>,
    /// 손과 손 사이의 발사 간격
    pub hand_gap: u32,
    pub telegraph: u32,
    pub active: u32,
    pub top: f32,
    pub half_thickness: f32,
    pub stun: u32,
    pub hit_immunity: u32,
    pub fragments: FragmentDef,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AltarDef {
    pub spawn_delay: u32,
    pub lifetime: u32,
    pub radius: f32,
    pub taps: u32,
    pub margin: f32,
    pub min_boss_distance: f32,
    pub boss_touch_destroys: bool,
    pub heal: f32,
    /// 해제한 뒤 HP가 깎이지 않는 시간. 경직과 밀림은 그대로 받는다.
    pub hp_lock_frames: u32,
    pub buff_damage_mult: f64,
    pub buff_frames: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScythePeriod {
    /// 보스 HP 비율이 이 값보다 크면 적용 (위에서부터 검사)
    pub hp_above: f32,
    pub frames: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VerusHillaDef {
    pub skulls: u32,
    pub candle_fraction: f32,
    pub threads: ThreadDef,
    pub altar: AltarDef,
    pub scythe: Vec<ScythePeriod>,
    /// 낫 베기 연출 동안 보스가 사라져 있는 시간
    pub scythe_away: u32,
    /// 돌아온 뒤 피해를 받지 않는 시간
    pub scythe_guard: u32,
    pub bind_pauses_scythe: bool,
    pub bind_pauses_threads: bool,
}

/// 보스 고유 기믹. 새 보스는 여기에 항목을, `gimmicks/`에 파일을 추가한다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
// 설정은 하나뿐이라 크기 차이는 문제없다.
#[allow(clippy::large_enum_variant)]
pub enum GimmickDef {
    None,
    VerusHilla(VerusHillaDef),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BossDef {
    #[serde(rename = "_notes", default)]
    pub notes: Vec<String>,
    pub id: String,
    pub name: String,
    pub hp: f64,
    pub time_limit_frames: u32,
    pub body: Body,
    /// 맵 폭. x는 0..=arena_width
    pub arena_width: f32,
    pub spawn_x: f32,
    pub player_spawn_x: f32,
    pub walk_speed: f32,
    pub approach_distance: f32,
    pub idle_frames: [u32; 2],
    /// 내림차순 HP 비율. 넘길 때마다 페이즈 +1
    pub phase_thresholds: Vec<f32>,
    pub bind_resist_frames: u32,
    pub patterns: Vec<PatternDef>,
    #[serde(default)]
    pub minions: Vec<MinionDef>,
    #[serde(default)]
    pub mist: Option<MistDef>,
    /// 해골 등 목숨이 있는 보스에서 HP 0일 때의 부활. 목숨이 없으면 바로 패배한다.
    #[serde(default)]
    pub respawn: RespawnDef,
    pub gimmick: GimmickDef,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct RespawnDef {
    /// 쓰러져 있는 시간
    pub frames: u32,
    /// 일어난 뒤의 무적 시간
    pub invincible_frames: u32,
}

impl Default for RespawnDef {
    fn default() -> Self {
        Self {
            frames: 120,
            invincible_frames: 180,
        }
    }
}

// ───────────────────────────── 환경 설정 ─────────────────────────────

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct RewardDef {
    /// 보스 HP 100%를 깎았을 때의 누적 보상
    pub damage_total: f64,
    pub time_per_step: f64,
    pub skull_lost: f64,
    /// 죽을 때마다 `skull_lost`에 더하는 보상. 목숨을 회복 수단으로 쓰지 않게 하는 학습 실험용이다.
    pub killed: f64,
    pub clear: f64,
    /// 남은 시간 비율에 곱하는 추가 보너스
    pub clear_time_bonus: f64,
    pub death: f64,
    /// 제한시간 초과도 실패다
    pub timeout: f64,
    /// 상태 점수: HP 100%의 가치와 빨간 해골 하나의 가치. 스텝마다 점수의 변화량을 보상에 더한다.
    pub hp_value: f64,
    pub red_skull: f64,
    /// 촛불을 다 켜면 나쁜 상태의 점수가 이 비율만큼 줄어든다. 0이면 맞는 순간과 그 뒤의 위험이 그대로 점수에 드러난다.
    pub candle_progress: f64,
    /// 제단으로 회복한 HP 100%마다 더하는 보상. 0이 아니면 최적 정책이 바뀔 수 있다 (학습 실험용).
    pub heal_bonus: f64,
    /// 상태 점수의 할인율. 학습의 할인율과 같아야 최적 정책이 바뀌지 않는다.
    pub shaping_gamma: f64,
}

impl Default for RewardDef {
    fn default() -> Self {
        Self {
            damage_total: 100.0,
            time_per_step: -0.003,
            skull_lost: -8.0,
            killed: 0.0,
            clear: 50.0,
            clear_time_bonus: 50.0,
            death: -40.0,
            timeout: -40.0,
            hp_value: 8.0,
            red_skull: -3.0,
            candle_progress: 0.6,
            heal_bonus: 0.0,
            shaping_gamma: 0.999,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct EnvDef {
    pub frame_skip: u32,
    pub reward: RewardDef,
    /// 보스 패턴과 기믹을 끄는 허수아비 모드 (DPS 측정용)
    pub dummy_boss: bool,
    /// 플레이어 데미지 배율. 1.0은 풀딜을 해야 제한시간 안에 겨우 잡는 기준이고, 높을수록 빨리 잡는다.
    pub damage_mult: f64,
    /// 실 다발을 이 비율만큼 순서표 대신 무작위로 내린다. 실제 규칙은 0이고 학습과 익스트림 모드에서 쓴다.
    pub random_threads: f64,
    /// 독 안개의 초당 피해와 쓰러진 소환수에 닿았을 때의 피해. 비우면 보스 JSON의 값이다.
    /// 제단으로 회복하지 않으면 이기기 어려운 전투를 만드는 학습과 익스트림 모드에서 쓴다.
    pub mist_damage: Option<f32>,
    pub downed_damage: Option<f32>,
    /// 보스와 소환수의 공격, 투사체, 영혼 조각의 피해에 곱하는 값
    pub hit_damage: f32,
    /// 독 안개가 생기지 않는다.
    pub no_mist: bool,
    /// 무적기의 쿨타임(프레임). 쿨타임 감소와 상관없이 이 값이고, 비우면 직업 JSON의 값이다.
    /// 누르는 동안 이어지는 무적기(다이크)는 일찍 떼면 쿨타임이 줄어 계속 쓸 수 있게 되므로 바꾸지 않는다.
    pub guard_cooldown: Option<u32>,
}

/// 난이도
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Level {
    /// 하드에서 독 안개와 쓰러진 잔영의 피해를 없애고, 무적기를 10초마다 쓸 수 있게 한다.
    Easy,
    /// 보스 JSON의 수치 그대로
    #[default]
    Hard,
    /// 실을 무작위로 내리고, 독 안개의 피해를 3배, 쓰러진 잔영의 피해를 2배, 나머지 공격의 피해를 1.5배로 키운다.
    Extreme,
}

impl Level {
    pub fn from_id(id: &str) -> Option<Self> {
        match id {
            "easy" => Some(Self::Easy),
            "hard" => Some(Self::Hard),
            "extreme" => Some(Self::Extreme),
            _ => None,
        }
    }
}

impl EnvDef {
    /// 난이도에 걸린 값을 모두 다시 정한다.
    pub fn set_level(&mut self, level: Level) {
        let (easy, extreme) = (level == Level::Easy, level == Level::Extreme);
        self.random_threads = if extreme { 1.0 } else { 0.0 };
        self.mist_damage = extreme.then_some(0.3);
        self.downed_damage = match level {
            Level::Easy => Some(0.0),
            Level::Hard => None,
            Level::Extreme => Some(0.2),
        };
        self.hit_damage = if extreme { 1.5 } else { 1.0 };
        self.no_mist = easy;
        self.guard_cooldown = easy.then_some(10 * TICK_HZ);
    }
}

impl Default for EnvDef {
    fn default() -> Self {
        Self {
            frame_skip: 4,
            reward: RewardDef::default(),
            dummy_boss: false,
            damage_mult: 1.0,
            random_threads: 0.0,
            mist_damage: None,
            downed_damage: None,
            hit_damage: 1.0,
            no_mist: false,
            guard_cooldown: None,
        }
    }
}

// ───────────────────────────── 런타임 상태 ─────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillPhase {
    Startup,
    Active,
    Recovery,
}

/// 시전 중인 스킬.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Act {
    /// 입력으로 시작된 스킬 (시퀀스면 매크로 자체)
    pub root: u8,
    /// 현재 진행 중인 스킬 (시퀀스가 아니면 root와 같음)
    pub skill: u8,
    /// 시퀀스 내 위치
    pub step: Option<u8>,
    pub phase: SkillPhase,
    pub left: u32,
    /// 최소 시간을 넘겨 더 누르고 있던 프레임
    pub held: u32,
    /// 시작한 뒤 지난 프레임
    pub age: u32,
    /// 다른 스킬로 끊었을 때 남은 동작 프레임
    pub cut: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct BuffInst {
    /// 같은 키의 버프는 갱신된다
    pub key: u8,
    pub damage_mult: f64,
    pub resource_gain_mult: f32,
    pub extra_swords: u32,
    pub left: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PlayerState {
    pub x: f32,
    /// 발 높이
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    /// 1.0 오른쪽, -1.0 왼쪽
    pub facing: f32,
    pub grounded: bool,
    pub crouching: bool,
    pub air_jump_used: bool,
    pub up_jump_used: bool,
    /// 0..=1
    pub hp: f32,
    pub resource: f32,
    pub regen_timer: u32,
    pub act: Option<Act>,
    /// 후딜이 끝나면 나갈 스킬 번호
    pub buffered: Option<u8>,
    /// 쓰러져서 부활을 기다리는 남은 프레임
    pub respawn: u32,
    pub stun: u32,
    /// 스킬 무적
    pub iframe: u32,
    /// 보스 공격 피격 직후 무적 (실에는 적용되지 않음)
    pub hurt_iframe: u32,
    /// 맞아도 HP가 깎이지 않는 남은 프레임. 경직과 밀림은 받는다.
    pub hp_lock: u32,
    pub dash_left: u32,
    pub dash_vx: f32,
    pub reduction_mult: f32,
    pub reduction_left: u32,
    /// 누르는 동안 이어지는 스킬의 키를 이번 틱에 누르고 있는지
    pub holding: bool,
    /// 이번 틱에 누르고 있는 좌우 방향 (-1, 0, 1). 스킬을 처리하는 동안에만 쓰고 지운다.
    pub steer: i8,
    /// 남은 경직이 실 때문인지. 실은 풀거나 막을 수 없다.
    pub sealed: bool,
    pub stance_left: u32,
    /// 공중에 떠 있을 수 있는 남은 프레임과 그동안의 이동 속도
    pub float_left: u32,
    pub float_speed: f32,
    pub cleanse_left: u32,
    pub barrier_left: u32,
    pub barrier_ratio: f32,
    /// 피해를 대신 받는 보호막 (최대 HP 비율)
    pub shield: f32,
    pub buffs: [Option<BuffInst>; MAX_BUFFS],
    #[serde(serialize_with = "as_slice")]
    pub cooldowns: [u32; MAX_SKILLS],
    /// 모아 두는 스킬의 쓴 횟수와 다음 충전까지 남은 프레임
    #[serde(serialize_with = "as_slice")]
    pub charges_used: [u32; MAX_SKILLS],
    #[serde(serialize_with = "as_slice")]
    pub recharge_left: [u32; MAX_SKILLS],
    #[serde(serialize_with = "as_slice")]
    pub empowered_cd: [u32; MAX_SKILLS],
}

/// 블로섬처럼 검이 있던 자리에서 터지는 공격. 시전한 뒤 검이 사라져도 그대로 터진다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Bloom {
    /// 터질 때까지 남은 프레임
    pub left: u32,
    pub spots: [Option<[f32; 2]>; MAX_SWORDS],
    pub base: f64,
    pub src: u8,
    pub repeat_mult: f64,
    pub range: f32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Sword {
    pub x: f32,
    pub y: f32,
    pub speed: f32,
    pub life: u32,
    pub timer: u32,
    pub interval: u32,
    pub base: f64,
    pub src: u8,
    pub swing: f32,
    /// 적을 때리고 지나가는 중
    pub passing: bool,
    /// 지금까지 때린 횟수 (지나가는 방향을 정한다)
    pub turn: u8,
    /// 모일 곳. 도착하면 `hold` 동안 멈춘다.
    pub gather: Option<[f32; 2]>,
    pub hold: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Field {
    pub anchor: Anchor,
    pub x: f32,
    pub range: f32,
    pub timer: u32,
    pub interval: u32,
    pub count: u32,
    pub channel: bool,
    pub base: f64,
    pub src: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BossPhase {
    Idle,
    Telegraph,
    Active,
    Recovery,
}

/// 패턴을 쓰는 개체의 공통 상태 (보스와 소환수).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Actor {
    pub x: f32,
    pub facing: f32,
    pub phase: BossPhase,
    pub pattern: u8,
    pub left: u32,
    /// 이번 판정에서 이미 맞혔는지
    pub pattern_hit: bool,
    pub cooldowns: [u32; MAX_PATTERNS],
    /// 쉬기 시작한 뒤 지난 프레임
    pub waited: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct BossState {
    pub actor: Actor,
    pub hp: f64,
    pub bound: u32,
    pub bind_resist: u32,
    pub mark_left: u32,
    pub mark_mult: f64,
    /// 자리를 비운 남은 프레임. 공격하지도 맞지도 않는다.
    pub away: u32,
    /// 피해를 받지 않는 남은 프레임
    pub guard: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Minion {
    pub kind: u8,
    pub actor: Actor,
    pub hp: f64,
    /// 0보다 크면 쓰러진 상태
    pub downed: u32,
    pub revives: u32,
    /// 남은 수명 (`u32::MAX`면 무한)
    pub life: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Projectile {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub half_width: f32,
    pub half_height: f32,
    pub damage: f32,
    pub stun: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Mist {
    pub x: f32,
    pub y: f32,
    /// 피해가 시작되기까지 남은 프레임
    pub delay: u32,
    pub left: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Thread {
    pub x_top: f32,
    pub x_bottom: f32,
    pub top: f32,
    /// 판정 시작까지 남은 프레임
    pub delay: u32,
    /// 남은 판정 프레임
    pub active: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Altar {
    pub x: f32,
    pub taps: u32,
    pub life: u32,
}

/// 다발에서 손 하나가 내리는 실의 모양
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct HandDrop {
    pub hand: usize,
    pub config: usize,
    pub flipped: bool,
}

/// 가장 최근 다발의 손들이 실을 내리는 순서
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Volley {
    pub drops: [HandDrop; MAX_THREADS],
    pub len: usize,
    /// 순서표에서 고르지 않고 무작위로 뽑았는지
    pub random: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct VerusHillaState {
    pub green: u32,
    pub red: u32,
    pub candles: u32,
    /// 제단에 필요한 촛불 수. 정화나 낫 베기 때만 다시 정한다 (사망해도 그대로).
    pub candles_needed: u32,
    pub scythe_left: u32,
    pub scythe_period: u32,
    pub volley_left: u32,
    /// 마지막 다발(처음에는 전투 시작) 뒤로 지난 프레임
    pub volley_waited: u32,
    pub thread_immunity: u32,
    /// 영혼 조각이 떨어지기까지 남은 프레임 (0이면 없음)
    pub fragments_left: u32,
    pub threads: [Option<Thread>; MAX_THREADS],
    /// 아직 내려오지 않은 손까지 들어 있어 화면에는 보내지 않는다.
    #[serde(skip)]
    pub volley: Volley,
    pub altar: Option<Altar>,
    pub altar_delay: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
// 환경마다 하나뿐이라 크기 차이는 문제없고, Box를 쓰면 reset마다 힙 할당이 생긴다.
#[allow(clippy::large_enum_variant)]
pub enum GimmickState {
    None,
    VerusHilla(VerusHillaState),
}

/// `HitBlocked`는 맞았을 공격을 무적으로 막았다는 알림이다. `x`는 공격이 온 자리이고,
/// 닿아 있는 동안 틱마다 나온다. 화면 표시에만 쓴다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    SkillStarted { skill: u8 },
    SkillCanceled { skill: u8 },
    AutoCast { skill: u8 },
    PatternStarted { pattern: u8 },
    MinionSummoned { kind: u8 },
    PlayerHit { damage: f32 },
    HitBlocked { x: f32 },
    BossBound { frames: u32 },
    SkullReddened,
    AltarSpawned { x: f32 },
    AltarCleared { purified: u32 },
    ScytheCut { lost: u32 },
    PlayerDied,
}

/// 힙 할당 없는 이벤트 버퍼. 가득 차면 새 이벤트를 버린다 (보상은 `StepStats`로 따로 센다).
#[derive(Clone, Debug, PartialEq)]
pub struct EventBuf {
    items: [Option<Event>; MAX_EVENTS],
    len: usize,
}

impl Default for EventBuf {
    fn default() -> Self {
        Self {
            items: [None; MAX_EVENTS],
            len: 0,
        }
    }
}

impl EventBuf {
    pub fn push(&mut self, e: Event) {
        if self.len < MAX_EVENTS {
            self.items[self.len] = Some(e);
            self.len += 1;
        }
    }
    pub fn clear(&mut self) {
        self.len = 0;
    }
    pub fn iter(&self) -> impl Iterator<Item = &Event> {
        self.items[..self.len].iter().flatten()
    }
}

/// 보상 계산용 집계. `step` 시작 시 초기화된다.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct StepStats {
    pub damage: f64,
    pub reddened: u32,
    /// 영구히 잃은 해골. 낫과 사망을 모두 센다.
    pub lost: u32,
    pub deaths: u32,
    pub purified: u32,
    /// 제단을 끝까지 해제한 횟수
    pub altars: u32,
    /// 제단으로 실제로 회복한 HP (1.0 = 100%)
    pub healed: f32,
}

/// 지켜본 사람이 기억할 수 있는 것: 마지막으로 시작된 뒤 지난 프레임. 아직 없었으면 아주 크다.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Seen {
    /// 보스의 패턴마다
    pub patterns: [u32; MAX_PATTERNS],
    pub threads: u32,
    pub mist: u32,
}

impl Default for Seen {
    fn default() -> Self {
        Self {
            patterns: [u32::MAX; MAX_PATTERNS],
            threads: u32::MAX,
            mist: u32::MAX,
        }
    }
}

impl Seen {
    pub fn tick(&mut self) {
        let all = self.patterns.iter_mut();
        for t in all.chain([&mut self.threads, &mut self.mist]) {
            *t = t.saturating_add(1);
        }
    }
}

/// 후반 연습: 여기까지 싸워 온 것처럼 목숨과 HP가 줄어든 상태에서 시작한다.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WornStart {
    pub player_hp: f32,
    pub skulls: u32,
    /// 남은 시간의 비율
    pub time_left: f64,
    /// 다음 낫 베기까지 남은 시간 (주기에 대한 비율)
    pub scythe_left: f64,
}

/// 제단 연습: HP가 낮고 촛불이 켜진 상태에서 시작한다.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AltarStart {
    pub player_hp: f32,
    /// 남은 해골 수 (초록 + 빨강). 1이면 촛불이 켜져 있을 수 없어 제단이 생기지 않는다
    pub skulls: u32,
    /// 아직 켜지지 않은 촛불 수. 0이면 곧 제단이 생긴다.
    pub missing: u32,
}

/// 빨간 해골 연습: 해골 `skulls`개에서 실에 `hits`번 맞고 `deaths`번 죽은 상태에서 시작한다.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RedStart {
    pub player_hp: f32,
    pub skulls: u32,
    pub hits: u32,
    pub deaths: u32,
}

impl RedStart {
    /// 남은 초록 해골 수. 0이면 이미 진 상태다.
    pub fn green(&self) -> u32 {
        self.skulls.saturating_sub(self.hits + self.deaths)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Running,
    Clear,
    /// HP 0
    Dead,
    /// 해골 0
    DecaOut,
    Timeout,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StepResult {
    pub reward: f64,
    /// 전투가 끝났는지. 제한시간은 규칙의 일부이고 관측에도 있으므로 시간 초과도 끝이다.
    pub terminated: bool,
    pub outcome: Outcome,
}

/// 예고 중이거나 판정 중인 보스 공격 범위 (월드 좌표).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct ZoneView {
    pub x_min: f32,
    pub x_max: f32,
    /// 왼쪽 끝과 오른쪽 끝의 높이. 사이는 직선으로 이어진다.
    pub height_left: f32,
    pub height_right: f32,
    /// 판정까지 남은 프레임 (0이면 판정 중)
    pub frames_to_hit: u32,
}

impl ZoneView {
    pub fn contains(&self, x: f32, y: f32) -> bool {
        if x < self.x_min || x > self.x_max {
            return false;
        }
        let t = (x - self.x_min) / (self.x_max - self.x_min);
        y < self.height_left + (self.height_right - self.height_left) * t
    }
}

/// 뷰어용 전체 상태. 판정에 다시 쓰지 않는다.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Snapshot {
    pub frame: u32,
    pub outcome: Outcome,
    pub player: PlayerState,
    pub boss: BossState,
    pub boss_max_hp: f64,
    pub swords: [Option<Sword>; MAX_SWORDS],
    pub bloom: Option<Bloom>,
    #[serde(serialize_with = "as_slice")]
    pub fields: [Option<Field>; MAX_FIELDS],
    pub zones: [Option<ZoneView>; MAX_ZONES],
    pub minions: [Option<Minion>; MAX_MINIONS],
    pub projectiles: [Option<Projectile>; MAX_PROJECTILES],
    pub mists: [Option<Mist>; MAX_MISTS],
    pub gimmick: GimmickState,
    pub damage_by_source: [f64; MAX_SOURCES],
}
