#!/usr/bin/env python3
"""docs/의 표를 data/*.json으로 채운다. 표 사이의 설명은 문서에서 직접 고친다.

python3 scripts/build_docs.py          # 표를 새로 쓴다
python3 scripts/build_docs.py --check  # JSON과 다르면 실패한다
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FPS = 60


def load(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))


def sec(frames):
    return f"{frames / FPS:.2f}".rstrip("0").rstrip(".") + "초" if frames else "-"


def pct(x):
    return f"{x * 100:g}%"


def table(head, rows):
    lines = [head, ["---"] * len(head), *rows]
    return "\n".join("| " + " | ".join(str(c) for c in r) + " |" for r in lines)


# ── 직업 ──


def perk(e):
    """피해가 아닌 효과를 짧은 글로."""
    match e["type"]:
        case "buff":
            return f"데미지 {e['damage_mult']:g}배 {sec(e['frames'])}"
        case "bind":
            return f"바인드 {sec(e['frames'])}" + (" (저항 무시)" if e.get("ignore_resist") else "")
        case "damage_reduction":
            return f"받는 피해 {pct(round(1 - e['mult'], 3))} 감소"
        case "iframe":
            return f"무적 {sec(e['frames'])}"
        case "barrier":
            return f"받은 피해의 {pct(e['ratio'])}가 보호막이 됨 {sec(e['frames'])}"
        case "mark":
            return f"표식: 데미지 {e['damage_mult']:g}배"
        case "stance":
            return f"경직과 넉백 무시 {sec(e['frames'])}"
        case "cleanse":
            return f"상태 이상 해제와 면역 {sec(e['frames'])}"
        case "dash":
            return f"{'뒤로' if e['speed'] < 0 else '앞으로'} {abs(e['speed']) * e['frames'] / FPS:.0f}px 이동"
        case "teleport":
            return f"{'뒤로' if e['distance'] < 0 else '앞으로'} {abs(e['distance']):.0f}px 순간이동"
        case "blink":
            return f"순간이동, 공중에서 최대 {sec(e['float'])} 체공"
        case "summon_swords":
            return f"검 {e['count']}자루를 {sec(e['life'])} 동안 소환"
    return None


def effects_text(effects):
    """피해는 `퍼센트 × 타수 × 반복 횟수`로 적는다."""
    out = []
    for e in effects:
        if text := perk(e):
            out.append(text)
        times = f" × {e['count']}회" if e["type"] in ("field", "shards") else ""
        for d in (e.get("dmg"), (e.get("empowered") or {}).get("dmg")):
            if d:
                name = f"{d['label']} " if d.get("label") else ""
                out.append(f"{name}{d['percent']:g}% × {d['hits']}타{times}")
    return "<br>".join(out) or "-"


def cooldown(s):
    if c := s.get("charges"):
        return f"{sec(c['recharge'])}마다 충전, 최대 {c['max']}번"
    return sec(s.get("cooldown", 0))


def reach(s):
    if h := s.get("hitbox"):
        return f"앞 {h['front']}, 뒤 {h['back']}, 위 {h['up']}, 아래 {h['down']}"
    effects = s.get("effects", []) + (s.get("hold") or {}).get("end_effects", [])
    ranges = sorted({e["range"] for e in effects if e.get("range")})
    return "반경 " + ", ".join(map(str, ranges)) if ranges else "-"


def skills(c):
    auto = {r["skill"] for r in c["auto_rules"] if not r.get("optional")}
    return [s for s in c["skills"] if not s.get("sequence")], auto


def skill_table(c):
    rows = []
    items, auto = skills(c)
    for s in items:
        end = (s.get("hold") or {}).get("end_effects", [])
        cast = sum(s.get(k, 0) for k in ("startup", "active", "recovery"))
        name = s["name"] + (" (자동)" if s["id"] in auto else "")
        rows.append([name, effects_text(s.get("effects", []) + end), sec(cast), cooldown(s), reach(s)])
    return table(["스킬", "효과", "동작", "쿨타임", "범위(px)"], rows)


def sequence_table(c):
    names = {s["id"]: s["name"] for s in c["skills"]}
    rows = [
        [s["name"], sec(s["cooldown"]), " → ".join(names[i] for i in s["sequence"])]
        for s in c["skills"]
        if s.get("sequence")
    ]
    return table(["시퀀스", "쿨타임", "순서"], rows)


def body_table(c):
    p, r = c["physics"], c.get("resource")
    rows = [
        ["크기", f"{c['body']['width']} × {c['body']['height']}px (엎드리면 높이 {c['crouch_height']})"],
        ["걷기", f"초속 {p['walk_speed']:g}px"],
        ["점프 높이", f"{p['jump_velocity'] ** 2 / 2 / p['gravity']:.0f}px"],
        ["공중 점프", f"앞으로 초속 {p['flash_jump_vx']:g}px" if p["flash_jump_vy"] else "없음"],
        ["윗점프", f"위로 초속 {p['up_jump_velocity']:g}px" if p["up_jump_velocity"] else "없음"],
        ["자원", f"{r['name']} 최대 {r['max']}, {sec(r['regen_interval'])}마다 {r['regen_amount']}" if r else "없음"],
    ]
    return table(["항목", "값"], rows)


# ── 보스 ──


def zones(p):
    out = []
    for z in p.get("zones", []):
        top = z.get("height_max")
        height = f"{z['height']}→{top}" if top else z["height"]
        out.append(f"{z['min']}~{z['max']}, 높이 {height}")
    return "<br>".join(out) or "-"


def harm(p):
    out = [pct(p["damage"])] if p.get("damage") else []
    if p.get("shots"):
        out.append(f"투사체 {pct(p['shots'][0]['damage'])}")
    return ", ".join(out) or "-"


def phases(p):
    lo, hi = p.get("min_phase", 0) + 1, p.get("max_phase", 3) + 1
    return "전체" if (lo, hi) == (1, 4) else f"{lo}" if lo == hi else f"{lo}~{hi}"


def pattern_table(b):
    rows = [
        [p["name"] + ("" if p["weight"] else " (이어서)"), phases(p), harm(p), sec(p["telegraph"]), sec(p["active"]), sec(p.get("stun", 0)), sec(p.get("cooldown", 0)), zones(p)]
        for p in b["patterns"]
    ]
    return table(["패턴", "페이즈", "피해", "예고", "판정", "경직", "쿨타임", "범위(px, 보스 앞이 +)"], rows)


def minion_table(b):
    rows = [
        [m["name"], sec(m["lifetime"]) if m.get("lifetime") else "처치할 때까지", p["name"], harm(p), sec(p["telegraph"]), zones(p)]
        for m in b["minions"]
        for p in m["patterns"]
    ]
    return table(["소환수", "머무는 시간", "패턴", "피해", "예고", "범위(px)"], rows)


def boss_table(b):
    g, m = b["gimmick"], b["mist"]
    t, a = g["threads"], g["altar"]
    limits = "/".join(pct(x) for x in b["phase_thresholds"])
    scythe = ", ".join(
        f"HP {pct(s['hp_above'])} 초과 {sec(s['frames'])}" if s["hp_above"] else f"그 아래 {sec(s['frames'])}"
        for s in g["scythe"]
    ) if len(g["scythe"]) > 1 else f"{sec(g['scythe'][0]['frames'])}마다"
    rows = [
        ["HP", b["hp"]],
        ["제한시간", sec(b["time_limit_frames"])],
        ["맵 폭", f"{b['arena_width']}px"],
        ["페이즈가 바뀌는 HP", limits],
        ["바인드 저항", sec(b["bind_resist_frames"])],
        ["해골", f"{g['skulls']}개"],
        ["붉은 실", f"예고 {sec(t['telegraph'])}, 판정 {sec(t['active'])}, 경직 {sec(t['stun'])}"],
        ["영혼 조각", f"실에 맞고 {sec(t['fragments']['delay'])} 뒤 {t['fragments']['count']}개, 각 {pct(t['fragments']['damage'])}"],
        ["영혼베기 주기", scythe],
        ["제단", f"{a['taps']}번 눌러 해제, {sec(a['lifetime'])} 뒤 사라짐, HP {pct(a['heal'])} 회복, 그 뒤 {sec(a['hp_lock_frames'])} 동안 HP가 깎이지 않음"],
        ["독 안개", f"{sec(m['interval'])}마다, {sec(m['duration'])} 유지, 초당 {pct(m['damage_per_second'])}"],
    ]
    return table(["항목", "값"], rows)


PAGES = {
    "docs/jobs/basic.md": ("class_basic.json", {"body": body_table, "skills": skill_table}),
    "docs/jobs/adele.md": ("actions.json", {"body": body_table, "skills": skill_table, "sequences": sequence_table}),
    "docs/bosses/verus_hilla.md": (
        "boss_verus_hilla.json",
        {"boss": boss_table, "patterns": pattern_table, "minions": minion_table},
    ),
}


def main():
    stale = []
    for page, (source, tables) in PAGES.items():
        path, data = ROOT / page, load(source)
        old = new = path.read_text(encoding="utf-8")
        for name, build in tables.items():
            block = f"<!-- 표:{name} -->\n{build(data)}\n<!-- /표 -->"
            new, n = re.subn(rf"<!-- 표:{name} -->.*?<!-- /표 -->", lambda _, b=block: b, new, flags=re.S)
            if n != 1:
                sys.exit(f"{page}: '표:{name}' 자리가 {n}개")
        if new != old:
            stale.append(page)
            if "--check" not in sys.argv:
                path.write_text(new, encoding="utf-8")
    print("바뀐 문서:", ", ".join(stale) or "없음")
    if stale and "--check" in sys.argv:
        sys.exit(1)


if __name__ == "__main__":
    main()
