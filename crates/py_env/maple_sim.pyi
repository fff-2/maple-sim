"""여러 전투를 한 번에 진행하는 시뮬레이터 바인딩."""

from typing import TypedDict

import numpy as np
from numpy.typing import NDArray

OBS_DIM: int
NUM_ACTIONS: int
ACTIONS: list[str]

def obs_layout() -> list[tuple[str, int, int]]:
    """관측 벡터의 (이름, 시작 칸, 칸 수)."""

class Episode(TypedDict):
    """끝난 전투 하나. `obs`는 새 전투로 넘어가기 전의 마지막 관측이다."""

    env: int
    seed: int
    obs: NDArray[np.float32]
    outcome: str
    seconds: float
    boss_hp: float
    start_hp: float
    skulls: int
    level: int | None
    few_skulls: int | None
    altar_missing: int | None
    retry: float | None
    truncated: bool
    thread_hits: int
    purifies: int
    healed: float
    skulls_lost: int
    deaths: int

class VecSim:
    num_envs: int
    def __init__(
        self,
        num_envs: int,
        seed: int = 0,
        damage_mult: float = 1.0,
        job: str = "basic",
        cooldown_cut: tuple[float, float] | None = None,
        gamma: float | None = None,
        skull_lost: float | None = None,
        killed: float | None = None,
        defeat: float | None = None,
        hp_value: float | None = None,
        heal_bonus: float | None = None,
        survive: float | None = None,
        late_start: tuple[float, float] = (0.0, 1.0),
        late_wear: float = 0.0,
        late_altar: float = 0.0,
        altar_start: tuple[float, int] = (0.0, 0),
        few_skulls: tuple[float, int] = (0.0, 2),
        skulls: tuple[float, int] = (0.0, 2),
        retry_share: float = 0.0,
        hard_share: float = 0.0,
        random_threads: float = 0.0,
        random_start: float = 0.0,
        mist_damage: float | None = None,
        downed_damage: float | None = None,
        damage_reward: float | None = None,
        candle_progress: float | None = None,
        late_scythe: float = 0.0,
        threads: int | None = None,
    ) -> None:
        """`job`은 직업 id("basic", "adele"). `cooldown_cut`은 (퍼센트, 초). `gamma`는 학습의 할인율과 같아야 한다.
        `skull_lost`는 영구히 잃은 해골 하나의 보상(0 이하, 비우면 기본값).
        `killed`는 죽을 때마다 `skull_lost`에 더하는 보상(0 이하, 기본 0).
        `late_start`는 (보스 HP가 줄어든 시점부터 시작할 비율, 그때의 가장 낮은 HP).
        `late_wear`는 후반 시작 가운데 해골, HP, 남은 시간도 실제로 싸워 온 것처럼 줄여 놓을 비율(0~1).
        `late_altar`는 그렇게 줄여 놓은 전투 가운데 빨간 해골과 촛불을 채워 곧 제단이 생기게 할 비율(0~1).
        `defeat`는 패배와 시간 초과의 보상(0 이하, 비우면 기본값).
        `hp_value`는 HP 100%를 잃을 때 깎이는 점수(0 이상, 비우면 기본값). 회복하거나 부활하면 돌려받는다.
        `heal_bonus`는 제단으로 회복한 HP 100%의 추가 보상(0 이상, 기본 0).
        `survive`를 주면 살아 있는 시간만 점수로 준다(제한시간을 다 버티면 이 점수). 피해, 클리어, 해골, 패배의 기본 점수는 0이 된다.
        `altar_start`는 제단 연습으로 시작할 (비율, 단계). 단계는 더 켜야 하는 촛불 수 0~3이고, 절반은 더 쉬운 단계로 시작한다.
        `set_start_cells`와 함께 쓰면 해골 수와 보스 HP는 고른 칸을 따른다.
        `random_start`는 플레이어와 보스를 맵의 무작위 자리에 놓고 시작할 비율(0~1). 한쪽 구석에 매이지 않게 할 때 쓴다.
        `few_skulls`는 목숨 연습으로 시작할 (비율, 해골 수). 해골 수는 2, 4, 5이고 절반은 더 적은 해골로 시작한다.
        보스 HP와 남은 시간은 80~100%, 플레이어 HP는 30~70%라 회복하지 않으면 이기기 어렵다. 후반 시작과 제단 연습보다 먼저 고른다.
        `skulls`는 연습이 아닌 전투를 해골이 적은 채로 시작할 (비율, 해골 수 1~5). HP와 시간은 그대로다. 목숨이 적은 전투의 승률을 잴 때는 비율을 1로 둔다.
        `random_threads`는 실 다발을 순서표 대신 무작위(손의 순서, 모양, 좌우)로 내릴 비율이다. 배치를 외우지 않게 할 때 쓴다.
        `retry_share`는 죽은 장면을 다시 하는 데 쓸 스텝의 비율(0 이상 1 미만). 죽기 5초 전에서 시작하고, 또 죽으면 10, 20, 40초 전으로 간다.
        그 뒤의 전개는 새로 뽑고, 원래 죽은 시점보다 5초 더 살거나 죽으면 `truncated`로 끊는다. 이때 `outcome`은 "running"이다.
        `hard_share`는 `keep_scenes`로 골라 준 장면을 연습하는 데 쓸 스텝의 비율(0 이상 1 미만). 20초 뒤에 `truncated`로 끊고 `retry`는 0이다.
        `mist_damage`는 독 안개의 초당 피해, `downed_damage`는 쓰러진 잔영에 닿았을 때의 피해다(HP 비율 0~1, 비우면 보스 JSON의 값).
        `damage_reward`는 보스 HP 100%를 깎는 데 주는 보상이다(0 이상, 비우면 기본값 100).
        `candle_progress`는 촛불을 다 켰을 때 나쁜 상태의 점수를 줄이는 비율이다(0~0.6, 비우면 0.6). 0이면 실에 맞는 순간의 손해가 그대로 드러난다.
        `late_scythe`는 `skulls`로 해골이 적은 후반 시작에서 첫 낫까지 남은 시간도 고르게 뽑을 비율(0~1).
        `threads`를 비우면 코어 수에 맞춘다."""

    def set_late_start(self, chance: float, min_hp: float, max_hp: float = 1.0) -> None:
        """후반 시작의 비율과 HP 범위를 바꾼다. 다음에 시작하는 전투부터 적용한다."""

    def set_altar_start(self, chance: float, level: int) -> None:
        """제단 연습의 비율과 단계를 바꾼다. 다음에 시작하는 전투부터 적용한다."""

    def set_few_skulls(self, chance: float, skulls: int) -> None:
        """목숨 연습의 비율과 해골 수를 바꾼다. 다음에 시작하는 전투부터 적용한다."""

    def set_heal_bonus(self, bonus: float) -> None:
        """제단 회복의 추가 보상을 바꾼다. 진행 중인 전투에도 바로 적용한다."""

    def set_levels(self, levels: list[tuple[float, float, float, float]]) -> None:
        """전투마다 고를 난도를 (비중, 데미지 배율, 독 안개의 초당 피해, 쓰러진 잔영의 피해)로 정한다.
        다음에 시작하는 전투부터 적용하고, 결과의 `level`에 고른 번호가 남는다. `set_heal_bonus`와 함께 쓸 수 없다."""

    def set_retry_share(self, share: float) -> None:
        """죽은 장면을 다시 하는 데 쓸 스텝의 비율을 바꾼다. 진행 중인 전투는 그대로 둔다."""

    def set_hard_share(self, share: float) -> None:
        """골라 둔 장면을 연습하는 데 쓸 스텝의 비율을 바꾼다. 진행 중인 전투는 그대로 둔다."""

    def set_start_cells(self, weights: list[float]) -> None:
        """시작 칸마다 고를 비중을 정한다. 칸은 (해골 수 - 2) × 10 + 보스 HP 칸(0은 10% 이하, 9는 100%)으로 모두 40개다.
        다음에 시작하는 전투부터 `late_start` 등 다른 시작 설정 대신 쓴다. 플레이어 HP는 가득하고 남은 시간은 보스 HP와 같은 비율이다."""

    def mark_scenes(self) -> None:
        """전투마다 지금 장면을 남긴다. 다시 부르면 덮어쓴다."""

    def keep_scenes(self, battles: list[int]) -> None:
        """남겨 둔 장면 가운데 이 전투들의 것을 연습할 장면으로 모은다. 최근 512개만 쓰고, 그 뒤의 전개는 할 때마다 새로 뽑는다."""

    def reset_batch(self, seed: int | None = None) -> tuple[NDArray[np.float32], NDArray[np.bool_]]:
        """모든 전투를 새로 시작하고 (관측, 마스크)를 돌려준다."""

    def step_batch(
        self, actions: NDArray[np.int64]
    ) -> tuple[
        NDArray[np.float32], NDArray[np.float32], NDArray[np.bool_], NDArray[np.bool_], list[Episode]
    ]:
        """(관측, 보상, 끝남, 마스크, 끝난 전투들). 끝난 전투는 다음 시드로 바로 다시 시작한다."""

    def look_ahead(
        self, policy: bytes, envs: NDArray[np.int64], depth: int, samples: int, seed: int = 0
    ) -> NDArray[np.float32]:
        """고른 전투마다 행동별로 `depth`스텝 앞까지 미리 해 본 할인 보상 합의 평균(전투 수 × 행동 수). 쓸 수 없는 행동은 -inf다.
        그 행동을 하고 나서는 `policy`(`export_actor.py`가 만드는 파일의 내용)대로 싸운다.
        표본마다 난수를 새로 뽑아 앞으로 나올 패턴은 모른다. 전투는 진행되지 않는다."""

    def look_ahead_ends(
        self, policy: bytes, envs: NDArray[np.int64], depth: int, samples: int, seed: int = 0
    ) -> tuple[NDArray[np.float32], NDArray[np.int64], NDArray[np.float32]]:
        """`look_ahead`의 점수, 끝나지 않고 멈춘 미래마다 (고른 전투의 순번, 행동), 그때의 관측.
        멈춘 뒤의 가치를 `gamma ** depth / samples`를 곱해 더할 때 쓴다."""

    def scripted_actions(self) -> NDArray[np.int64]:
        """규칙 기반 풀딜 정책이 고른 행동 (비교 기준)."""


DUEL_OBS: int
DUEL_FULL: int
DUEL_ACTS: int
DUEL_OBS_VERSION: int
DUEL_BOTS: list[str]

def duel_obs_layout() -> list[tuple[str, int, int]]:
    """대전 관측의 (이름, 시작 칸, 칸 수). 앞의 `DUEL_OBS`칸은 정책이, `now`까지 `DUEL_FULL`칸은 가치망이 본다."""

def duel_rules() -> int:
    """`data/duel.json`의 해시. 정책 파일의 머리말 `rules`에 적는다."""

class Round(TypedDict):
    """끝난 라운드 하나."""

    env: int
    winner: int  # 이긴 자리 0, 1. 비기면 2
    frames: int
    hp: tuple[float, float]
    timeout: bool
    foe: str | None  # 1번 자리를 맡은 봇
    varied: bool  # 정식이 아닌 자리에서 시작했는지
    match_over: bool

class DuelVecSim:
    num_envs: int
    def __init__(
        self,
        num_envs: int,
        seed: int = 0,
        bots: int = 0,
        gamma: float = 0.995,
        late: tuple[int, int] = (16, 16),
        varied: float = 0.4,
        threads: int = 0,
    ) -> None:
        """1대1 대전 `num_envs`개. 환경 `i`의 두 자리는 `2i`, `2i + 1`행이다.
        앞쪽 `bots`개 환경은 1번 자리를 봇이 맡는다. 그 행은 관측과 보상이 0이고 `live`가 `False`이며 행동은 무시한다.
        `gamma`는 학습의 할인율과 같아야 한다. `late`는 배우는 쪽이 늦게 보는 틱의 범위(24까지)로 경기마다 뽑는다.
        `varied`는 정식이 아닌 자리와 HP에서 시작하는 라운드의 비율이다. `threads`가 0이면 코어 수에 맞춘다."""

    def set_foes(self, foes: list[tuple[str, int, int, float]]) -> None:
        """봇 상대를 (이름, 늦음 최저, 최고, 비중)으로 정한다. 이름은 `DUEL_BOTS`에 있다. 경기마다 하나를 뽑고, 다음에 시작하는 경기부터 쓴다. 처음에는 늦음 20의 Mix뿐이다."""

    def reset_batch(self) -> tuple[NDArray[np.float32], NDArray[np.bool_]]:
        """모든 환경을 처음 시드로 새로 시작하고 (관측[2n, DUEL_FULL], live[2n])를 돌려준다."""

    def step_batch(
        self, actions: NDArray[np.int64]
    ) -> tuple[
        NDArray[np.float32], NDArray[np.float32], NDArray[np.bool_], NDArray[np.bool_], list[Round]
    ]:
        """(관측, 보상, 끝남, live, 끝난 라운드들). 4틱을 진행하고, 끝난 라운드는 바로 다음 라운드로 넘어간다.
        `live`가 `False`인 행은 지금 무엇을 골라도 같으므로 정책 손실에서 뺀다."""

def duel_eval(
    a: bytes | str,
    b: bytes | str,
    rounds: int,
    late_a: int = 16,
    late_b: int = 16,
    seed: int = 0,
    shift_b: int = 0,
    threads: int = 0,
    spread: int = 0,
) -> dict:
    """정식 시작에서 `a`와 `b`를 `rounds`판 싸우게 한다. 봇의 이름이나 정책 파일의 내용을 준다. `Tap6`처럼 주기를 붙일 수 있다.
    두 라운드씩 새 경기로 하고 경기마다 자리를 바꾼다. `shift_b`는 `b`가 정책일 때 첫 판단을 늦출 틱이다.
    정책은 판단할 때마다 늦음을 `late`부터 `late + spread`까지에서 새로 뽑는다.
    모두 `a`가 본 값이다: rounds, wins, draws, losses, timeouts, rate(무승부 0.5), seat_rates(왼쪽, 오른쪽일 때),
    actions_a, actions_b(행동마다의 비율, 봇이면 None), frames(라운드마다의 길이)."""

def duel_probs(policy: bytes, obs: NDArray[np.float32]) -> NDArray[np.float32]:
    """내보낸 정책의 행동 확률. `obs`는 행 × `DUEL_OBS`."""
