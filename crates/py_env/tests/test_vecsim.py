import maple_sim
import numpy as np
import pytest


def play(sim, steps, seed=0):
    """허용된 행동을 무작위로 골라 진행하고 관측·보상·끝난 전투를 모은다."""
    rng = np.random.default_rng(seed)
    obs, mask = sim.reset_batch(0)
    log = [obs]
    episodes = []
    for _ in range(steps):
        actions = np.where(mask, rng.random(mask.shape), -1.0).argmax(1)
        obs, reward, done, mask, ended = sim.step_batch(actions)
        assert done.sum() == len(ended)
        assert all(done[e["env"]] for e in ended)
        log += [obs, reward[:, None]]
        episodes += ended
    return np.concatenate([x.ravel() for x in log]), episodes


def test_shapes_and_ranges():
    sim = maple_sim.VecSim(5)
    obs, mask = sim.reset_batch()
    assert obs.shape == (5, maple_sim.OBS_DIM) and obs.dtype == np.float32
    assert mask.shape == (5, maple_sim.NUM_ACTIONS) and mask.dtype == np.bool_
    assert mask[:, 0].all(), "대기는 항상 가능"
    assert np.abs(obs).max() <= 1.0
    assert len(maple_sim.ACTIONS) == maple_sim.NUM_ACTIONS
    assert sum(n for _, _, n in maple_sim.obs_layout()) == maple_sim.OBS_DIM


def test_result_does_not_depend_on_threads():
    a, ea = play(maple_sim.VecSim(48, threads=1), 1500)
    b, eb = play(maple_sim.VecSim(48, threads=6), 1500)
    assert np.array_equal(a, b)
    assert len(ea) == len(eb) > 0


def test_finished_env_restarts_with_a_new_seed():
    sim = maple_sim.VecSim(4)
    _, episodes = play(sim, 4000)
    assert episodes
    first = {}
    for e in episodes:
        assert e["obs"].shape == (maple_sim.OBS_DIM,)
        assert e["outcome"] in {"clear", "dead", "deca_out", "timeout"}
        assert e["truncated"] == (e["outcome"] == "timeout")
        assert e["seconds"] > 0
        n = first[e["env"]] = first.get(e["env"], -1) + 1
        assert e["seed"] == e["env"] + 4 * n


def test_damage_mult_and_cooldown_cut_are_applied():
    def boss_hp(**kw):
        sim = maple_sim.VecSim(1, **kw)
        sim.reset_batch(3)
        for _ in range(300):
            obs, *_ = sim.step_batch(sim.scripted_actions())
        start = {name: i for name, i, _ in maple_sim.obs_layout()}["boss_hp_ratio"]
        return obs[0, start]

    assert boss_hp(damage_mult=3.0) < boss_hp()
    # 규칙 기반 정책의 행동도 쿨타임에 따라 달라진다
    assert boss_hp(cooldown_cut=(0.0, 0.0)) != boss_hp(cooldown_cut=(20.0, 10.0))


def test_bad_arguments():
    with pytest.raises(ValueError):
        maple_sim.VecSim(0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, damage_mult=-1.0)
    sim = maple_sim.VecSim(2)
    for bad in ([0], [0, 99], [0, -1]):
        with pytest.raises(ValueError):
            sim.step_batch(np.array(bad, dtype=np.int64))
