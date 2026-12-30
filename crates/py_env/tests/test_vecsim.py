import maple_sim
import numpy as np
import pytest


def play(sim, steps, seed=0):
    """허용된 행동을 무작위로 골라 진행하고 관측·보상·끝난 전투를 모은다."""
    return play_on(sim, steps, *sim.reset_batch(0), seed)


def play_on(sim, steps, obs, mask, seed=0):
    rng = np.random.default_rng(seed)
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


@pytest.mark.parametrize("job", ["basic", "adele"])
def test_result_does_not_depend_on_threads(job):
    a, ea = play(maple_sim.VecSim(48, job=job, threads=1), 1500)
    b, eb = play(maple_sim.VecSim(48, job=job, threads=6), 1500)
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
        assert e["start_hp"] == 1.0
        assert e["deaths"] <= e["skulls_lost"] <= 5
        assert e["healed"] <= e["purifies"] <= e["thread_hits"]
        assert e["seconds"] > 0
        n = first[e["env"]] = first.get(e["env"], -1) + 1
        assert e["seed"] == e["env"] + 4 * n


def test_damage_mult_and_cooldown_cut_are_applied():
    def boss_hp(**kw):
        sim = maple_sim.VecSim(1, job="adele", **kw)
        sim.reset_batch(3)
        for _ in range(300):
            obs, *_ = sim.step_batch(sim.scripted_actions())
        start = {name: i for name, i, _ in maple_sim.obs_layout()}["boss_hp_ratio"]
        return obs[0, start]

    assert boss_hp(damage_mult=3.0) < boss_hp()
    # 규칙 기반 정책의 행동도 쿨타임에 따라 달라진다
    assert boss_hp(cooldown_cut=(0.0, 0.0)) != boss_hp(cooldown_cut=(20.0, 10.0))


def test_late_start_is_seeded_and_in_range():
    def starts(**kw):
        _, episodes = play(maple_sim.VecSim(64, **kw), 2500)
        return {e["seed"]: e["start_hp"] for e in episodes}

    hps = starts(late_start=(0.5, 0.2))
    late = [h for h in hps.values() if h < 1.0]
    assert 0.3 < len(late) / len(hps) < 0.7
    assert min(late) >= 0.2 and max(late) > 0.8
    assert hps == starts(late_start=(0.5, 0.2), threads=1)


def test_late_start_can_change_between_battles():
    sim = maple_sim.VecSim(64, late_start=(1.0, 0.2))
    sim.reset_batch(0)
    sim.set_late_start(1.0, 0.4, 0.5)
    episodes = [e for _ in range(2500) for e in sim.step_batch(sim.scripted_actions())[4]]
    running = [e["start_hp"] for e in episodes if e["seed"] < 64]
    assert max(running) > 0.5  # 진행 중이던 전투는 그대로
    later = [e["start_hp"] for e in episodes if e["seed"] >= 64]
    assert later and all(0.4 <= h <= 0.5 for h in later)


def test_altar_practice_is_seeded_and_follows_the_level():
    def battles(**kw):
        _, episodes = play(maple_sim.VecSim(64, **kw), 2500)
        return {e["seed"]: e["altar_missing"] for e in episodes}

    assert set(battles().values()) == {None}
    assert set(battles(altar_start=(1.0, 0)).values()) == {0}
    got = battles(altar_start=(0.5, 2), late_start=(0.5, 0.2))
    practice = [m for m in got.values() if m is not None]
    assert 0.3 < len(practice) / len(got) < 0.7
    assert set(practice) == {0, 1, 2} and practice.count(2) > practice.count(1)
    assert got == battles(altar_start=(0.5, 2), late_start=(0.5, 0.2), threads=1)


def test_altar_practice_level_can_change_between_battles():
    sim = maple_sim.VecSim(64, altar_start=(1.0, 0))
    sim.reset_batch(0)
    sim.set_altar_start(1.0, 3)
    episodes = [e for _ in range(1500) for e in sim.step_batch(sim.scripted_actions())[4]]
    assert {e["altar_missing"] for e in episodes if e["seed"] < 64} == {0}
    assert 3 in {e["altar_missing"] for e in episodes if e["seed"] >= 64}


def test_skull_penalty_is_adjustable():
    def total(**kw):
        sim = maple_sim.VecSim(16, **kw)
        sim.reset_batch(0)
        reward, lost, done = np.zeros(16), np.zeros(16), np.zeros(16, bool)
        while not done.all():
            _, r, _, _, ended = sim.step_batch(sim.scripted_actions())
            reward[~done] += r[~done]
            for e in ended:
                if not done[e["env"]]:
                    lost[e["env"]], done[e["env"]] = e["skulls_lost"], True
        return reward, lost

    (base, lost), (hard, same) = total(), total(skull_lost=-15.0)
    assert (lost == same).all() and lost.sum() > 0
    # 패배한 스텝에 잃은 해골은 패배 보상에 들어 있어 따로 세지 않는다
    charged = np.rint((base - hard) / 7.0)
    assert np.allclose(base - hard, 7.0 * charged, atol=1e-2)
    assert charged.sum() > 0 and set(lost - charged) <= {0, 1}
    # 이 정책은 배율 1에서 모두 진다
    assert np.allclose(base - total(defeat=-100.0)[0], 60.0, atol=1e-2)


def test_every_death_can_cost_more():
    def total(**kw):
        sim = maple_sim.VecSim(48, seed=5, **kw)
        sim.reset_batch(5)
        reward, ends = np.zeros(48), {}
        while len(ends) < 48:
            _, r, _, _, ended = sim.step_batch(sim.scripted_actions())
            reward += r * [i not in ends for i in range(48)]
            for e in ended:
                ends.setdefault(e["env"], e)
        return reward, ends

    (base, ends), (hard, _) = total(), total(killed=-40.0)
    deaths = np.array([ends[i]["deaths"] for i in range(48)])
    assert deaths.sum() > 48
    charged = np.rint((base - hard) / 40.0)
    assert np.allclose(base - hard, 40.0 * charged, atol=1e-2)
    assert set(deaths - charged) == {0, 1}  # HP로 진 전투의 마지막 사망은 패배 보상에 들어 있다


def test_few_skulls_start_hurt_against_a_nearly_full_boss():
    at = {name: i for name, i, _ in maple_sim.obs_layout()}

    def first(**kw):
        return maple_sim.VecSim(4000, seed=9, late_start=(0.5, 0.2), **kw).reset_batch(9)[0]

    plain, mixed = first(), first(few_skulls=(0.5, 5))
    changed = (plain != mixed).any(axis=1)
    assert 0.45 < changed.mean() < 0.55
    few = mixed[changed]
    skulls = np.rint(few[:, at["green_skulls"]] * 5)
    assert set(skulls) == {2, 4, 5}
    assert 0.45 < np.mean(skulls == 5) < 0.55 and (few[:, at["red_skulls"]] == 0).all()
    assert (few[:, at["boss_hp_ratio"]] >= 0.8).all() and few[:, at["hp_ratio"]].max() <= 0.7
    assert np.allclose(few[:, at["time_left"]], few[:, at["boss_hp_ratio"]], atol=1e-3)
    assert np.array_equal(first(few_skulls=(0.5, 5), threads=1), mixed)


def test_battles_can_start_with_fewer_skulls_and_full_health():
    at = {name: i for name, i, _ in maple_sim.obs_layout()}
    plain = maple_sim.VecSim(200, late_start=(0.5, 0.3)).reset_batch(3)[0]
    two = maple_sim.VecSim(200, late_start=(0.5, 0.3), skulls=(1.0, 2)).reset_batch(3)[0]
    assert np.allclose(two[:, at["green_skulls"]], 0.4)
    for name in ("hp_ratio", "time_left", "scythe_timer", "boss_hp_ratio"):
        assert np.array_equal(plain[:, at[name]], two[:, at[name]]), name
    some = maple_sim.VecSim(2000, skulls=(0.3, 2)).reset_batch(3)[0][:, at["green_skulls"]]
    assert 0.25 < np.mean(some < 0.5) < 0.35 and set(np.rint(some * 5)) == {2, 5}


def test_random_threads_change_the_battle_only_when_asked():
    def play(**kwargs):
        sim = maple_sim.VecSim(32, seed=4, **kwargs)
        sim.reset_batch(4)
        for _ in range(150):
            obs = sim.step_batch(np.zeros(32, np.int64))[0]
        return obs

    assert np.array_equal(play(), play(random_threads=0.0))
    assert not np.array_equal(play(), play(random_threads=1.0))
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, random_threads=1.5)


def test_chip_damage_can_be_raised():
    def lost(**kwargs):
        sim = maple_sim.VecSim(64, seed=4, damage_mult=0.1, **kwargs)
        sim.reset_batch(4)
        at = {name: start for name, start, _ in maple_sim.obs_layout()}["hp_ratio"]
        hp, total = np.ones(64), 0.0
        for _ in range(600):
            obs = sim.step_batch(np.zeros(64, np.int64))[0]
            total += np.maximum(hp - obs[:, at], 0).sum()
            hp = obs[:, at].copy()
        return total

    assert lost(mist_damage=0.5) > lost() * 1.1
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, mist_damage=2.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, downed_damage=-0.1)


def test_candle_progress_changes_only_when_the_score_moves():
    def play(**kwargs):
        sim = maple_sim.VecSim(64, seed=4, gamma=1.0, skulls=(1.0, 2), damage_mult=6.0, **kwargs)
        obs, _ = sim.reset_batch(4)
        paid, ends, score, reds = np.zeros(64), {}, [], []
        while len(ends) < 64:
            obs, r, _, _, done = sim.step_batch(sim.scripted_actions())
            going = np.array([i not in ends for i in range(64)])
            paid[going] += r[going]
            score.append(r[going].copy())
            for e in done:
                ends.setdefault(e["env"], e["boss_hp"])
        return paid, ends, np.concatenate(score)

    base, same, bare = play(), play(candle_progress=0.6), play(candle_progress=0.0)
    assert np.array_equal(base[2], same[2])
    # 전투와 합계는 같고, 받는 때만 다르다
    assert base[1] == bare[1] and not np.array_equal(base[2], bare[2])
    assert np.allclose(base[0], bare[0], atol=1e-3)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, candle_progress=0.7)


def test_late_scythe_changes_only_late_two_skull_starts():
    at = {name: i for name, i, _ in maple_sim.obs_layout()}

    def first(**kwargs):
        kw = {"skulls": (1.0, 2), "late_start": (0.5, 0.1), **kwargs}
        return maple_sim.VecSim(2000, **kw).reset_batch(3)[0]

    plain, spread = first(), first(late_scythe=1.0)
    late = plain[:, at["boss_hp_ratio"]] < 1.0
    moved = plain[:, at["scythe_timer"]] != spread[:, at["scythe_timer"]]
    assert np.array_equal(moved | ~late, np.ones(2000, bool)) and not moved[~late].any()
    share = spread[late, at["scythe_timer"]] / plain[late, at["scythe_timer"]]
    assert share.min() < 0.1 and 0.45 < share.mean() < 0.6
    same = np.delete(plain, at["scythe_timer"], 1) == np.delete(spread, at["scythe_timer"], 1)
    assert same.all()
    with pytest.raises(ValueError):
        first(late_scythe=1.5)


def test_damage_reward_pays_only_for_damage():
    def total(actions, **kwargs):
        sim = maple_sim.VecSim(16, seed=4, **kwargs)
        sim.reset_batch(4)
        paid = 0.0
        for _ in range(100):
            paid += sim.step_batch(sim.scripted_actions() if actions else np.zeros(16, np.int64))[1].sum()
        return paid

    assert total(False, damage_reward=200.0) == total(False)
    assert total(True, damage_reward=200.0) > total(True) == total(True, damage_reward=100.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, damage_reward=-1.0)


def test_levels_pick_a_difficulty_for_each_battle():
    def play(levels=None, **kwargs):
        sim = maple_sim.VecSim(200, seed=6, skulls=(1.0, 2), **kwargs)
        if levels:
            sim.set_levels(levels)
        sim.reset_batch(6)
        ends = {}
        while len(ends) < 200:
            for e in sim.step_batch(sim.scripted_actions())[-1]:
                ends.setdefault(e["env"], (e["seconds"], e["boss_hp"], e["level"]))
        return [ends[i] for i in range(200)]

    easy, hard = (1.0, 6.0, 0.1, 0.1), (3.0, 3.0, 0.5, 0.5)
    # 난도가 하나면 처음부터 그 값으로 만든 것과 같다
    one = play([hard])
    same = play(damage_mult=3.0, mist_damage=0.5, downed_damage=0.5)
    assert [r[:2] for r in one] == [r[:2] for r in same] and {r[2] for r in one} == {0}
    assert {r[2] for r in same} == {None}
    # 섞으면 전투마다 고른 난도의 결과와 같고, 비중을 따른다
    pure, mixed = {0: play([easy]), 1: one}, play([easy, hard])
    assert all(m[:2] == pure[m[2]][i][:2] for i, m in enumerate(mixed))
    assert 0.65 < np.mean([m[2] for m in mixed]) < 0.85
    sim = maple_sim.VecSim(1)
    for bad in ([], [(0.0, 3.0, 0.1, 0.1)], [(1.0, 0.0, 0.1, 0.1)], [(1.0, 3.0, 1.5, 0.1)]):
        with pytest.raises(ValueError):
            sim.set_levels(bad)
    sim.set_levels([easy])
    with pytest.raises(ValueError):
        sim.set_heal_bonus(1.0)


def test_few_skulls_are_reported_and_can_change():
    sim = maple_sim.VecSim(64, few_skulls=(1.0, 2))
    sim.reset_batch(0)
    sim.set_few_skulls(0.0, 2)
    ended = [e for _ in range(3000) for e in sim.step_batch(sim.scripted_actions())[4]]
    assert {e["few_skulls"] for e in ended if e["seed"] < 64} == {2}
    assert {e["skulls"] for e in ended if e["seed"] < 64} == {2}
    assert all(e["skulls_lost"] <= 2 for e in ended if e["seed"] < 64)
    assert {e["few_skulls"] for e in ended if e["seed"] >= 64} == {None}


def test_hp_value_scales_the_penalty_when_hurt():
    hp = {name: i for name, i, _ in maple_sim.obs_layout()}["hp_ratio"]

    def rewards(**kw):
        sim = maple_sim.VecSim(32, **kw)
        obs, _ = sim.reset_batch(0)
        rows = []
        for _ in range(200):
            before = obs[:, hp].copy()
            obs, r, _, _, _ = sim.step_batch(sim.scripted_actions())
            rows.append((r, obs[:, hp] - before))
        return [np.stack(x) for x in zip(*rows, strict=True)]

    (soft, change), (hard, _) = rewards(), rewards(hp_value=16.0)
    # 촛불이 없는 첫 피격까지는 HP 변화에만 비례한다
    first = [np.flatnonzero(change[:, i] < -0.05)[0] for i in range(32) if (change[:, i] < -0.05).any()]
    who = [i for i in range(32) if (change[:, i] < -0.05).any()]
    assert len(who) > 5
    lost = np.array([change[t, i] for t, i in zip(first, who, strict=True)])
    extra = np.array([hard[t, i] - soft[t, i] for t, i in zip(first, who, strict=True)])
    assert np.median(np.abs(extra - 8.0 * lost)) < 0.02


def test_retry_goes_further_back_until_it_survives():
    sim = maple_sim.VecSim(16, retry_share=0.5)
    _, ended = play(sim, 4000)
    tries = [e for e in ended if e["retry"]]
    assert len(tries) > 50
    assert all(e["retry"] is None for e in ended if e["seed"] < 16), "첫 전투에는 되돌아갈 장면이 없다"
    for e in tries:
        assert 5.0 <= e["retry"] <= 46.0 and e["deaths"] <= 1
        # 원래 죽은 시점에서 5초를 넘기면 끊는다
        assert e["seconds"] <= e["retry"] + 5.1
        assert e["truncated"] == (e["outcome"] == "running")
        if e["truncated"] and not e["deaths"]:
            assert e["seconds"] >= e["retry"] + 4.9
    assert not any(e["truncated"] for e in ended if e["retry"] is None)
    assert {e["deaths"] for e in tries} == {0, 1}, "살기도 하고 죽기도 한다"
    assert max(e["retry"] for e in tries) > 15.0, "계속 죽으면 더 앞으로 간다"
    # 다시 하기에 쓰는 시간은 정한 비율을 넘지 않는다
    spent = sum(e["seconds"] for e in tries)
    assert spent < 0.55 * 16 * 4000 / 15


def test_retry_can_be_turned_off():
    sim = maple_sim.VecSim(16, retry_share=0.5)
    play(sim, 2000)
    sim.set_retry_share(0.0)
    late = []
    for i in range(3000):
        _, _, _, _, ended = sim.step_batch(sim.scripted_actions())
        # 하던 다시 하기는 50초 안에 끝난다
        late += ended if i > 800 else []
    assert late and all(e["retry"] is None and not e["truncated"] for e in late)


def test_retry_does_not_depend_on_threads():
    a, ea = play(maple_sim.VecSim(48, retry_share=0.5, threads=1), 1500)
    b, eb = play(maple_sim.VecSim(48, retry_share=0.5, threads=6), 1500)
    assert np.array_equal(a, b)
    assert [e["retry"] for e in ea] == [e["retry"] for e in eb]
    assert any(e["retry"] for e in ea)


def test_chosen_scenes_are_practised_within_the_share():
    def run(threads=None):
        sim = maple_sim.VecSim(16, hard_share=0.4, late_start=(1.0, 0.5), threads=threads)
        _, before = play(sim, 1500)
        sim.mark_scenes()
        sim.keep_scenes([3, 5])
        obs, _, _, mask, _ = sim.step_batch(np.zeros(16, dtype=np.int64))
        obs, ended = play_on(sim, 2500, obs, mask)
        return obs, before, ended

    obs, before, ended = run()
    assert all(e["retry"] is None for e in before), "고른 장면이 없으면 보통 전투만 한다"
    tries = [e for e in ended if e["retry"] is not None]
    assert len(tries) > 30 and not any(e["truncated"] for e in ended if e["retry"] is None)
    for e in tries:
        # 20초를 버티면 끊는다
        assert e["seconds"] <= 20.1 and e["truncated"] == (e["outcome"] == "running")
        assert e["deaths"] or e["outcome"] != "running" or e["seconds"] >= 19.9
    assert len({e["start_hp"] for e in tries}) == 2, "고른 두 장면에서만 시작한다"
    assert len({e["boss_hp"] for e in tries}) > 10, "그 뒤의 전개는 매번 다르다"
    assert sum(e["seconds"] for e in tries) < 0.45 * 16 * 4000 / 15
    assert np.array_equal(obs, run(1)[0])


def test_start_cells_decide_where_battles_begin():
    at = {name: i for name, i, _ in maple_sim.obs_layout()}
    sim = maple_sim.VecSim(3000, late_start=(1.0, 0.1))
    weights = np.zeros(40)
    weights[9], weights[34] = 1.0, 3.0  # 해골 2개에 HP 100%, 해골 5개에 40~50%
    sim.set_start_cells(weights.tolist())
    obs = sim.reset_batch(0)[0]
    skulls, hp = np.rint(obs[:, at["green_skulls"]] * 5), obs[:, at["boss_hp_ratio"]]
    two = skulls == 2
    assert 0.22 < two.mean() < 0.28 and (skulls[~two] == 5).all()
    assert (hp[two] == 1.0).all() and (0.4 < hp[~two]).all() and (hp[~two] <= 0.5).all()
    assert (obs[:, at["hp_ratio"]] == 1.0).all()
    for bad in ([1.0], [0.0] * 40, [-1.0] + [1.0] * 39):
        with pytest.raises(ValueError):
            sim.set_start_cells(bad)


def test_altar_practice_keeps_the_chosen_start_cell():
    at = {name: start for name, start, _ in maple_sim.obs_layout()}
    sim = maple_sim.VecSim(2000, altar_start=(0.4, 0))
    weights = np.zeros(40)
    weights[4], weights[34] = 1.0, 1.0  # 해골 2개와 5개, 보스 HP 40~50%
    sim.set_start_cells(weights.tolist())
    obs = sim.reset_batch(0)[0]
    green, red = (np.rint(obs[:, at[k]] * 5) for k in ("green_skulls", "red_skulls"))
    near = obs[:, at["candle_ratio"]] == 1.0
    assert 0.35 < near.mean() < 0.45 and (red[~near] == 0).all()
    assert set(zip(green[near], red[near], strict=True)) == {(1, 1), (2, 3)}
    assert (obs[near, at["hp_ratio"]] <= 0.7).all() and (obs[~near, at["hp_ratio"]] == 1.0).all()
    assert (obs[:, at["boss_hp_ratio"]] > 0.4).all() and (obs[:, at["boss_hp_ratio"]] <= 0.5).all()


def test_random_start_spreads_both_over_the_arena():
    at = {name: start for name, start, _ in maple_sim.obs_layout()}

    def starts(**kw):
        obs = maple_sim.VecSim(2000, seed=5, **kw).reset_batch(5)[0]
        x = (obs[:, at["player_x"]] + 1) / 2
        return obs, x, x + obs[:, at["boss_rel_x"]]

    _, x, boss = starts()
    assert np.ptp(x) == 0 and np.ptp(boss) == 0
    obs, x, boss = starts(random_start=1.0)
    for v in (x, boss):
        assert v.min() > 0 and v.max() < 1 and 0.45 < (v < 0.5).mean() < 0.55
    right = boss >= x
    assert (obs[right, at["player_facing"]] == 1).all()
    assert (obs[~right, at["player_facing"]] == -1).all()
    assert (obs[:, at["boss_facing"]] == -obs[:, at["player_facing"]]).all()
    assert 0.45 < (starts(random_start=0.5)[1] == starts()[1]).mean() < 0.55
    assert np.array_equal(obs, starts(random_start=1.0, threads=1)[0])


def test_reset_with_a_seed_forgets_earlier_deaths():
    sim = maple_sim.VecSim(8, retry_share=0.5)
    a, _ = play(sim, 1500)
    b, _ = play(sim, 1500)
    assert np.array_equal(a, b)


def test_bad_arguments():
    with pytest.raises(ValueError):
        maple_sim.VecSim(0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, damage_mult=-1.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, gamma=1.5)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, late_start=(0.5, 0.0))
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, job="nobody")
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, skull_lost=1.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, defeat=1.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, killed=1.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, few_skulls=(0.5, 3))
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, skulls=(0.5, 0))
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, hp_value=-1.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, retry_share=1.5)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, heal_bonus=-1.0)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, altar_start=(1.5, 0))
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, altar_start=(0.5, 4))
    with pytest.raises(ValueError):
        maple_sim.VecSim(1).set_late_start(0.5, 0.6, 0.4)
    sim = maple_sim.VecSim(2)
    for bad in ([0], [0, 99], [0, -1]):
        with pytest.raises(ValueError):
            sim.step_batch(np.array(bad, dtype=np.int64))


def test_many_battles_do_not_overflow_the_stack():
    # 일을 나누는 재귀가 깊어지면 스레드의 스택이 넘쳐 프로세스가 죽던 문제
    sim = maple_sim.VecSim(16384, seed=1, threads=12)
    sim.reset_batch(1)
    for _ in range(40):
        sim.step_batch(np.zeros(16384, dtype=np.int64))


def test_heal_bonus_can_change_during_battles():
    def total(first, later):
        # 제단이 곧 생기는 상태에서 시작해 제단까지 걸어가 누른다
        sim = maple_sim.VecSim(64, seed=3, heal_bonus=first, altar_start=(1.0, 0))
        obs, mask = sim.reset_batch(3)
        sim.set_heal_bonus(later)
        at = {name: i for name, i, _ in maple_sim.obs_layout()}
        reward, healed = 0.0, 0.0
        for _ in range(300):
            go = np.where(obs[:, at["altar_rel_x"]] > 0, 2, 1)
            act = np.where(mask[:, 9], 9, np.where(obs[:, at["altar_active"]] > 0, go, 0))
            obs, r, _, mask, ended = sim.step_batch(act)
            reward += float(r.astype(np.float64).sum())
            healed += sum(e["healed"] for e in ended)
        return reward, healed

    plain, healed = total(0.0, 0.0)
    assert healed > 1.0
    assert total(5.0, 0.0)[0] == plain
    raised = total(0.0, 10.0)
    assert raised == total(10.0, 10.0)
    assert raised[0] - plain >= 10.0 * healed - 1e-3
    with pytest.raises(ValueError):
        maple_sim.VecSim(1).set_heal_bonus(-1.0)


def test_survive_pays_only_for_time_alive():
    sim = maple_sim.VecSim(32, seed=2, damage_mult=3.0, survive=90.0, hp_value=0.0, gamma=1.0)
    _, mask = sim.reset_batch(2)
    total, steps = np.zeros(32), np.zeros(32)
    seen = 0
    while seen < 32:
        _, r, _, mask, ended = sim.step_batch(sim.scripted_actions())
        total += r
        steps += 1
        for e in ended:
            i = e["env"]
            assert e["outcome"] != "clear"
            assert total[i] == pytest.approx(90.0 * steps[i] / 9000, abs=0.02)
            total[i] = steps[i] = 0
            seen += 1
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, survive=0.0)


def test_worn_late_starts_look_like_real_battles():
    at = {name: i for name, i, _ in maple_sim.obs_layout()}

    def first(**kw):
        sim = maple_sim.VecSim(4000, seed=9, damage_mult=3.0, late_start=(1.0, 0.1), **kw)
        return sim.reset_batch(9)[0]

    fresh, obs = first(), first(late_wear=1.0)
    assert np.all(fresh[:, at["green_skulls"]] == 1.0)
    boss, skulls = obs[:, at["boss_hp_ratio"]], obs[:, at["green_skulls"]] * 5
    assert np.array_equal(boss, fresh[:, at["boss_hp_ratio"]])
    assert skulls.min() == pytest.approx(1.0)
    for low, high, want in ((0.15, 0.25, 2.28), (0.45, 0.55, 3.3), (0.85, 0.95, 4.66)):
        assert skulls[(boss > low) & (boss < high)].mean() == pytest.approx(want, abs=0.2)
    assert obs[:, at["hp_ratio"]].mean() == pytest.approx(0.55, abs=0.03)
    assert obs[boss < 0.2, at["time_left"]].mean() == pytest.approx(0.63, abs=0.03)
    half = first(late_wear=0.5)[:, at["hp_ratio"]] < 1.0
    assert 0.4 < half.mean() < 0.55
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, late_wear=1.5)


def test_worn_starts_can_bring_an_altar():
    at = {name: i for name, i, _ in maple_sim.obs_layout()}
    sim = maple_sim.VecSim(2000, seed=4, late_start=(1.0, 0.1), late_wear=1.0, late_altar=0.5)
    obs, mask = sim.reset_batch(4)
    ready = obs[:, at["candle_ratio"]] == 1.0
    assert 0.45 < ready.mean() < 0.55
    green, red = obs[:, at["green_skulls"]] * 5, obs[:, at["red_skulls"]] * 5
    assert np.all(green >= 0.99)
    assert np.all(red[~ready] == 0)
    assert np.all(red[ready & (green + red > 1.5)] >= 0.99)
    for _ in range(10):
        obs, _, _, mask, _ = sim.step_batch(np.zeros(2000, dtype=np.int64))
    # 보스가 닿아 바로 사라지는 경우가 드물게 있다
    assert obs[ready, at["altar_active"]].mean() > 0.95
    assert not obs[~ready, at["altar_active"]].any()


def test_look_ahead_does_not_advance_the_battle():
    head = b'{"class":"basic","damage_mult":3.0,"nets":[[1,15]]}'
    policy = b"MLP1" + len(head).to_bytes(4, "little") + head + bytes(2 * 30)
    sims = [maple_sim.VecSim(8, seed=3, threads=t) for t in (1, 3)]
    mask = [s.reset_batch(3)[1] for s in sims][0]
    envs = np.array([6, 1, 1])
    a, b = (s.look_ahead(policy, envs, 20, 2, seed=5) for s in sims)
    assert a.shape == (3, maple_sim.NUM_ACTIONS)
    assert np.array_equal(a, b)
    assert np.array_equal(np.isfinite(a), mask[envs])
    c, at, obs = sims[1].look_ahead_ends(policy, envs, 20, 2, seed=5)
    assert np.array_equal(a, c)
    assert obs.shape == (len(at), sum(size for _, _, size in maple_sim.obs_layout()))
    assert np.array_equal(np.unique(at, axis=0), np.argwhere(mask[envs]))
    assert len(at) == 2 * mask[envs].sum()
    # 몇 가지 행동만 해 봐도 그 점수는 같다
    among = np.zeros(a.shape, bool)
    among[:, :2] = True
    some = sims[0].look_ahead(policy, envs, 20, 2, seed=5, among=among)
    np.testing.assert_array_equal(some[:, :2], a[:, :2])
    assert (some[:, 2:] == -np.inf).all()
    idle = np.zeros(8, dtype=np.int64)
    fresh = maple_sim.VecSim(8, seed=3)
    fresh.reset_batch(3)
    assert np.array_equal(sims[0].step_batch(idle)[0], fresh.step_batch(idle)[0])
    with pytest.raises(ValueError):
        sims[0].look_ahead(policy, np.array([8]), 20, 2)
    with pytest.raises(ValueError):
        sims[0].look_ahead(b"no", envs, 20, 2)


def test_battles_start_with_three_or_four_skulls():
    at = {n: i for n, i, _ in maple_sim.obs_layout()}["green_skulls"]
    mixed = maple_sim.VecSim(4000, skulls=(0.2, 2), mid_skulls=0.3).reset_batch(3)[0][:, at]
    share = [np.mean(np.rint(mixed * 5) == k) for k in (2, 3, 4, 5)]
    assert np.allclose(share, [0.2, 0.15, 0.15, 0.5], atol=0.03)
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, skulls=(0.8, 2), mid_skulls=0.3)


def test_hit_damage_makes_attacks_hurt_more():
    def lost(**kwargs):
        sim = maple_sim.VecSim(64, seed=4, **kwargs)
        obs, _ = sim.reset_batch(4)
        at = {n: i for n, i, _ in maple_sim.obs_layout()}["hp_ratio"]
        total, hp = 0.0, obs[:, at].copy()
        for _ in range(600):
            obs, *_ = sim.step_batch(np.zeros(64, np.int64))
            total += np.maximum(hp - obs[:, at], 0).sum()
            hp = obs[:, at].copy()
        return total

    assert lost(hit_damage=1.5) > lost() * 1.1
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, hit_damage=-1.0)


def test_battles_start_with_every_mix_of_green_and_red():
    layout = {n: i for n, i, _ in maple_sim.obs_layout()}
    obs, _ = maple_sim.VecSim(4000, seed=7, brink=1.0).reset_batch(7)
    green, red = (np.rint(obs[:, layout[n]] * 5).astype(int) for n in ("green_skulls", "red_skulls"))
    hp = obs[:, layout["hp_ratio"]]
    assert 0.55 < (hp <= 0.4).mean() < 0.65 and hp.min() >= 0.1 - 1e-6
    seen = {(g, r) for g, r in zip(green.tolist(), red.tolist(), strict=True)}
    assert seen == {(g, r) for g in range(1, 5) for r in range(1, 5) if g + r <= 5}
    assert 0.25 < ((green == 1) & (red >= 2)).mean() < 0.35
    assert ((green == 2) & (red == 2)).mean() > 0.08
    normal, _ = maple_sim.VecSim(400, seed=7, brink=0.3).reset_batch(7)
    assert 0.2 < (normal[:, layout["red_skulls"]] > 0).mean() < 0.4
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, brink=1.5)


def test_battles_start_with_less_health():
    layout = {n: i for n, i, _ in maple_sim.obs_layout()}
    obs, _ = maple_sim.VecSim(4000, seed=7, hurt=0.5, skulls=(0.3, 2)).reset_batch(7)
    hp, skulls = obs[:, layout["hp_ratio"]], np.rint(obs[:, layout["green_skulls"]] * 5)
    low = hp < 1.0
    assert 0.45 < low.mean() < 0.55 and 0.1 <= hp.min() < 0.13
    assert abs(hp[low].mean() - 0.55) < 0.02
    for k in (2, 5):  # 해골 수와 상관없이 섞인다
        assert 0.4 < low[skulls == k].mean() < 0.6
    with pytest.raises(ValueError):
        maple_sim.VecSim(1, hurt=-0.1)
