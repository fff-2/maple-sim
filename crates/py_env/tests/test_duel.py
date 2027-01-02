import json
import struct

import maple_sim
import numpy as np
import pytest

OBS, FULL, ACTS = maple_sim.DUEL_OBS, maple_sim.DUEL_FULL, maple_sim.DUEL_ACTS
EVERYONE = [(name, 14, 24, 1.0) for name in maple_sim.DUEL_BOTS]


def play(sim, steps, seed=0):
    """무작위로 싸우며 나온 것을 모두 모은다."""
    rng = np.random.default_rng(seed)
    obs, live = sim.reset_batch()
    log, episodes = [(obs, live)], []
    for _ in range(steps):
        *now, ended = sim.step_batch(rng.integers(0, ACTS, 2 * sim.num_envs))
        log.append(now)
        episodes += ended
    return log, episodes


def same(a, b):
    return all(np.array_equal(x, y) for p, q in zip(a, b, strict=True) for x, y in zip(p, q, strict=True))


def pack(layers, **changes):
    """`maple-rl`이 내보내는 정책 파일. `layers`는 (가중치, 편향)이다."""
    sizes = [layers[0][0].shape[1], *(len(b) for _, b in layers)]
    head = {"rules": maple_sim.duel_rules(), "obs": maple_sim.DUEL_OBS_VERSION, "late": 16, "nets": [sizes]}
    head = json.dumps(head | changes).encode()
    body = b"".join(x.astype("<f2").tobytes() for layer in layers for x in layer)
    return b"DUE1" + struct.pack("<I", len(head)) + head + body


def network(seed, sizes=(OBS, 64, 64, ACTS)):
    rng = np.random.default_rng(seed)
    return [
        (rng.normal(0, 1.5 / np.sqrt(i), (o, i)).astype(np.float32), rng.normal(0, 0.1, o).astype(np.float32))
        for i, o in zip(sizes, sizes[1:])
    ]


def always(action):
    """늘 같은 행동만 하는 정책"""
    bias = np.full(ACTS, -20.0, np.float32)
    bias[action] = 20.0
    return pack([(np.zeros((ACTS, OBS), np.float32), bias)])


def test_shapes_and_bot_rows():
    sim = maple_sim.DuelVecSim(6, bots=2)
    sim.set_foes(EVERYONE)
    log, episodes = play(sim, 1500)
    obs = np.stack([x[0] for x in log])
    assert obs.shape[1:] == (12, FULL) and obs.dtype == np.float32
    assert np.abs(obs).max() <= 1.0
    bots = [1, 3]
    people = [0, 2, *range(4, 12)]
    assert (obs[:, bots] == 0).all()
    assert all(np.abs(obs[:, i]).sum(1).min() > 0 for i in people)
    for _, reward, done, live in log[1:]:
        assert reward.shape == done.shape == live.shape == (12,)
        assert (reward[bots] == 0).all() and not live[bots].any()
        assert (reward[4::2] == -reward[5::2]).all()
        assert (done[::2] == done[1::2]).all()
    lives = np.stack([x[-1] for x in log])[:, people]
    assert 0.5 < lives.mean() < 1.0
    assert sum(x[2].sum() for x in log[1:]) == 2 * len(episodes) > 0
    for e in episodes:
        assert (e["foe"] is not None) == (e["env"] < 2)
        assert e["winner"] in (0, 1, 2) and e["frames"] > 0
        assert e["timeout"] == (min(e["hp"]) > 0)
    layout = maple_sim.duel_obs_layout()
    assert sum(n for *_, n in layout) == FULL
    assert layout[-1] == ("now", OBS, FULL - OBS)


def test_result_does_not_depend_on_threads():
    runs = []
    for threads in (1, 12):
        sim = maple_sim.DuelVecSim(96, seed=5, bots=40, late=(12, 20), threads=threads)
        sim.set_foes(EVERYONE)
        runs.append(play(sim, 1200))
    (a, ea), (b, eb) = runs
    assert same(a, b)
    assert ea == eb and len(ea) > 50
    assert {e["varied"] for e in ea} == {True, False}


def test_reset_repeats_and_seeds_differ():
    sim = maple_sim.DuelVecSim(8, seed=1)
    a, _ = play(sim, 300)
    b, _ = play(sim, 300)
    c, _ = play(maple_sim.DuelVecSim(8, seed=100), 300)
    assert same(a, b) and not same(a, c)


def test_rewards_match_the_result():
    """정식 시작이면 할인 합이 γ^(T-1) × 승패다."""
    sim = maple_sim.DuelVecSim(16, varied=0.0, bots=8)
    sim.reset_batch()
    rng = np.random.default_rng(0)
    total, weight, checked = np.zeros(16), np.ones(16), 0
    while checked < 40:
        actions = rng.integers(0, ACTS, 32)
        actions[rng.random(32) < 0.4] = 10
        _, reward, _, _, ended = sim.step_batch(actions)
        total += weight * reward[::2]
        for e in ended:
            i = e["env"]
            assert abs(total[i] - weight[i] * (1, -1, 0)[e["winner"]]) < 1e-4
            total[i], weight[i] = 0, 1 / 0.995
            checked += 1
        weight *= 0.995


def test_foes_change_from_the_next_match():
    sim = maple_sim.DuelVecSim(16, bots=16)
    sim.reset_batch()
    sim.set_foes([("Heavy", 18, 18, 1.0), ("Rush", 18, 18, 0.0)])
    seen = [[] for _ in range(16)]
    attack = np.full(32, 10)
    for _ in range(3000):
        for e in sim.step_batch(attack)[-1]:
            seen[e["env"]].append((e["foe"], e["match_over"]))
    for rounds in seen:
        first = next(i for i, (_, over) in enumerate(rounds) if over)
        assert {foe for foe, _ in rounds[: first + 1]} == {"Mix"}
        assert {foe for foe, _ in rounds[first + 1 :]} == {"Heavy"}


def test_a_match_has_one_foe():
    sim = maple_sim.DuelVecSim(32, bots=32)
    sim.set_foes(EVERYONE)
    _, episodes = play(sim, 3000)
    last, changed = {}, []
    for e in episodes:
        was = last.get(e["env"])
        if was and not was["match_over"]:
            assert e["foe"] == was["foe"]
        elif was:
            changed.append(e["foe"] != was["foe"])
        last[e["env"]] = e
    assert len(changed) > 50 and np.mean(changed) > 0.7


def test_bad_input_is_refused():
    for bad in (
        dict(num_envs=0),
        dict(num_envs=2, bots=3),
        dict(num_envs=1, late=(20, 16)),
        dict(num_envs=1, late=(0, 25)),
        dict(num_envs=1, gamma=1.5),
        dict(num_envs=1, varied=-0.1),
    ):
        with pytest.raises(ValueError):
            maple_sim.DuelVecSim(**bad)
    sim = maple_sim.DuelVecSim(2, bots=1)
    for foes in ([], [("Nobody", 16, 16, 1.0)], [("Mix", 20, 32, 1.0)], [("Mix", 20, 20, 0.0)], [("Mix", 20, 20, -1.0)]):
        with pytest.raises(ValueError):
            sim.set_foes(foes)
    for actions in ([0, 0, 0], [0, 0, 0, 12], [-1, 0, 0, 0]):
        with pytest.raises(ValueError):
            sim.step_batch(np.array(actions))
    sim.step_batch(np.array([0, -1, 0, 0]))  # 봇의 행은 무시한다


def test_probs_match_a_reference():
    layers = network(0)
    obs = np.random.default_rng(1).uniform(-1, 1, (500, OBS)).astype(np.float32)
    x = obs
    for i, (w, b) in enumerate(layers):
        x = x @ w.T + b
        x = np.tanh(x) if i < len(layers) - 1 else x
    want = np.exp(x - x.max(1, keepdims=True))
    want /= want.sum(1, keepdims=True)
    got = maple_sim.duel_probs(pack(layers), obs)
    assert got.std(0).max() > 0.01
    assert np.abs(got - want).max() < 1e-3
    for broken in (pack(layers, obs=99), pack(layers)[:-2], pack(network(0, (OBS - 1, ACTS))), b"MLP1"):
        with pytest.raises(ValueError):
            maple_sim.duel_probs(broken, obs)


def test_eval_counts_from_the_first_side():
    idle, attacker = always(0), pack(network(3))
    for late in (16, 20):
        r = maple_sim.duel_eval("Charge", idle, 41, late, 16, seed=2)
        assert (r["wins"], r["draws"], r["losses"], r["timeouts"]) == (41, 0, 0, 0)
        assert r["rate"] == 1.0 and r["seat_rates"] == (1.0, 1.0)
        assert r["actions_a"] is None and r["actions_b"][0] == 1.0
        assert len(r["frames"]) == 41
    r = maple_sim.duel_eval(idle, "Charge", 40)
    assert r["losses"] == 40 and r["seat_rates"] == (0.0, 0.0)
    r = maple_sim.duel_eval(idle, always(3), 6)
    assert (r["draws"], r["timeouts"], r["rate"]) == (6, 6, 0.5)
    assert (r["frames"] == 3600).all()
    a = maple_sim.duel_eval(attacker, "Mix", 60, seed=4, threads=1)
    b = maple_sim.duel_eval(attacker, "Mix", 60, seed=4, threads=6)
    assert np.array_equal(a.pop("frames"), b.pop("frames")) and a == b
    assert a["wins"] + a["draws"] + a["losses"] == 60
    assert abs(sum(a["actions_a"]) - 1) < 1e-9
    shifted = maple_sim.duel_eval(attacker, attacker, 60, seed=4, shift_b=2)
    plain = maple_sim.duel_eval(attacker, attacker, 60, seed=4)
    assert not np.array_equal(shifted["frames"], plain["frames"])


def test_eval_takes_a_tapping_period():
    fast = maple_sim.duel_eval("Tap6", "Mix", 40, 18, 20)
    slow = maple_sim.duel_eval("Tap12", "Mix", 40, 18, 20)
    assert not np.array_equal(fast["frames"], slow["frames"])
    for wrong in ("Tap0", "tap", ""):
        with pytest.raises(ValueError):
            maple_sim.duel_eval(wrong, "Mix", 2)


def test_random_play_loses_to_the_bots():
    """환경이 거꾸로 세지 않는지 보는 기준선"""
    r = maple_sim.duel_eval(pack([(np.zeros((ACTS, OBS)), np.zeros(ACTS))]), "Mix", 200, 16, 20)
    assert r["rate"] < 0.2, r["rate"]
