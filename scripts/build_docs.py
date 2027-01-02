#!/usr/bin/env python3
"""docs/의 표를 data/*.json으로 채운다. 표 사이의 설명은 문서에서 직접 고친다.
영어(docs/en)와 일본어(docs/ja) 문서의 표도 만든다. 이름은 web/i18n/names-*.js, 나머지 말은 docs_words.py에 있다.

python3 scripts/build_docs.py          # 표를 새로 쓴다
python3 scripts/build_docs.py --check  # JSON과 다르면 실패한다
"""

import json
import re
import sys
from pathlib import Path

from docs_words import WORDS

ROOT = Path(__file__).resolve().parent.parent
FPS = 60


def names(lang):
    if lang == "ko":
        return {}
    text = (ROOT / f"web/i18n/names-{lang}.js").read_text(encoding="utf-8")
    return json.loads(text.split("export default", 1)[1].strip().rstrip(";"))


def load(name):
    """이름을 지금 언어로 바꿔 읽는다."""
    own = names(lang)

    def translate(d):
        return {k: own[v] if own and k in ("name", "label") else v for k, v in d.items()}

    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"), object_hook=translate)


lang = "ko"


def say(text, *values):
    """한국어로 적은 말을 지금 언어로 바꾸고 {0} 자리에 값을 넣는다. 값에 따라 달라지면 함수다."""
    word = text if lang == "ko" else WORDS[lang][text]
    return word(*values) if callable(word) else word.format(*values)


def sec(frames):
    return say("{0}초", f"{frames / FPS:.2f}".rstrip("0").rstrip(".")) if frames else "-"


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
            return say("데미지 {0}배 {1}", f"{e['damage_mult']:g}", sec(e['frames']))
        case "bind":
            return say("바인드 {0}", sec(e['frames'])) + (say(" (저항 무시)") if e.get("ignore_resist") else "")
        case "damage_reduction":
            return say("받는 피해 {0} 감소", pct(round(1 - e['mult'], 3)))
        case "iframe":
            return say("무적 {0}", sec(e['frames']))
        case "barrier":
            return say("받은 피해의 {0}가 보호막이 됨 {1}", pct(e['ratio']), sec(e['frames']))
        case "mark":
            return say("표식: 데미지 {0}배", f"{e['damage_mult']:g}")
        case "stance":
            return say("경직과 넉백 무시 {0}", sec(e['frames']))
        case "cleanse":
            return say("상태 이상 해제와 면역 {0}", sec(e['frames']))
        case "dash":
            return say("{0} {1}px 이동", say("뒤로") if e['speed'] < 0 else say("앞으로"), f"{abs(e['speed']) * e['frames'] / FPS:.0f}")
        case "teleport":
            return say("{0} {1}px 순간이동", say("뒤로") if e['distance'] < 0 else say("앞으로"), f"{abs(e['distance']):.0f}")
        case "blink":
            return say("순간이동, 공중에서 최대 {0} 체공", sec(e['float']))
        case "summon_swords":
            return say("검 {0}자루를 {1} 동안 소환", e['count'], sec(e['life']))
    return None


def effects_text(effects):
    """피해는 `퍼센트 × 타수 × 반복 횟수`로 적는다."""
    out = []
    for e in effects:
        if text := perk(e):
            out.append(text)
        times = say(" × {0}회", e['count']) if e["type"] in ("field", "shards") else ""
        for d in (e.get("dmg"), (e.get("empowered") or {}).get("dmg")):
            if d:
                name = f"{d['label']} " if d.get("label") else ""
                out.append(say("{0}{1}% × {2}타{3}", name, f"{d['percent']:g}", d['hits'], times))
    return "<br>".join(out) or "-"


def cooldown(s):
    if c := s.get("charges"):
        return say("{0}마다 충전, 최대 {1}번", sec(c['recharge']), c['max'])
    return sec(s.get("cooldown", 0))


def reach(s):
    if h := s.get("hitbox"):
        return say("앞 {0}, 뒤 {1}, 위 {2}, 아래 {3}", h['front'], h['back'], h['up'], h['down'])
    effects = s.get("effects", []) + (s.get("hold") or {}).get("end_effects", [])
    ranges = sorted({e["range"] for e in effects if e.get("range")})
    return say("반경 ") + say(", ").join(map(str, ranges)) if ranges else "-"


def skills(c):
    auto = {r["skill"] for r in c["auto_rules"]}
    return [s for s in c["skills"] if not s.get("sequence")], auto


def skill_table(c):
    rows = []
    items, auto = skills(c)
    for s in items:
        end = (s.get("hold") or {}).get("end_effects", [])
        cast = sum(s.get(k, 0) for k in ("startup", "active", "recovery"))
        name = s["name"] + (say(" (자동)") if s["id"] in auto else "")
        rows.append([name, effects_text(s.get("effects", []) + end), sec(cast), cooldown(s), reach(s)])
    return table([say("스킬"), say("효과"), say("동작"), say("쿨타임"), say("범위(px)")], rows)


def sequence_table(c):
    names = {s["id"]: s["name"] for s in c["skills"]}
    rows = [
        [s["name"], sec(s["cooldown"]), " → ".join(names[i] for i in s["sequence"])]
        for s in c["skills"]
        if s.get("sequence")
    ]
    return table([say("시퀀스"), say("쿨타임"), say("순서")], rows)


def body_table(c):
    p, r = c["physics"], c.get("resource")
    rows = [
        [say("크기"), say("{0} × {1}px (엎드리면 높이 {2})", c['body']['width'], c['body']['height'], c['crouch_height'])],
        [say("걷기"), say("초속 {0}px", f"{p['walk_speed']:g}")],
        [say("점프 높이"), f"{p['jump_velocity'] ** 2 / 2 / p['gravity']:.0f}px"],
        [say("공중 점프"), say("앞으로 초속 {0}px", f"{p['flash_jump_vx']:g}") if p["flash_jump_vy"] else say("없음")],
        [say("윗점프"), say("위로 초속 {0}px", f"{p['up_jump_velocity']:g}") if p["up_jump_velocity"] else say("없음")],
        [say("자원"), say("{0} 최대 {1}, {2}마다 {3}", r['name'], r['max'], sec(r['regen_interval']), r['regen_amount']) if r else say("없음")],
    ]
    return table([say("항목"), say("값")], rows)


# ── 1대1 대전 ──


def duel_rules(d):
    own = {s["id"]: s for s in d["class"]["skills"]}
    far = {i: f"{abs(e['speed']) * e['frames'] / FPS:.0f}" for i in ("dash", "roll") for e in own[i]["effects"]}
    rows = [
        ["HP", f"{d['hp']:g}"],
        [say("이기는 데 필요한 라운드"), d["wins"]],
        [say("라운드 시간"), sec(d["round_frames"])],
        [say("맵 폭"), f"{d['arena_width']}px"],
        [say("막기"), say("{0}번까지, {1}마다 한 번 회복", d["guard_pips"], sec(d["guard_regen"]))],
        [say("쓰러져 있는 시간"), sec(d["down"]["stun"])],
        [say("대시"), say("{0}px 이동, 쿨타임 {1}", far["dash"], sec(own["dash"]["cooldown"]))],
        [say("구르기"), say("{0}px 이동, 무적 {1}", far["roll"], sec(d["down"]["roll_iframe"]))],
    ]
    return table([say("항목"), say("값")], rows)


def duel_moves(d):
    """피해와 막을 수 있는지는 moves에 있다. 스킬의 percent는 대전에서 쓰지 않는다."""
    own, moves = {s["id"]: s for s in d["class"]["skills"]}, d["moves"]
    hits = [
        ("attack", say("{0} 1타", own["attack"]["name"]), moves["attack"]["damage"]),
        ("follow", say("{0} 2타", own["follow"]["name"]), moves["follow"]["damage"]),
        ("attack", say("{0} (공중)", own["attack"]["name"]), moves["attack"]["leap"]["damage"]),
        ("heavy", own["heavy"]["name"], moves["heavy"]["damage"]),
    ]
    rows = [
        [name, f"{damage:g}", sec(own[i]["startup"]), sec(own[i]["recovery"]), say("가능") if "block" in moves[i] else say("불가"), reach(own[i])]
        for i, name, damage in hits
    ]
    return table([say("기술"), say("피해"), say("나가기까지"), say("헛쳤을 때 빈틈"), say("막기"), say("범위(px)")], rows)


# ── 보스 ──


def zones(p):
    out = []
    for z in p.get("zones", []):
        top = z.get("height_max")
        height = f"{z['height']}→{top}" if top else z["height"]
        out.append(say("{0}~{1}, 높이 {2}", z['min'], z['max'], height))
    return "<br>".join(out) or "-"


def harm(p):
    out = [pct(p["damage"])] if p.get("damage") else []
    if p.get("shots"):
        out.append(say("투사체 {0}", pct(p['shots'][0]['damage'])))
    return say(", ").join(out) or "-"


def phases(p):
    lo, hi = p.get("min_phase", 0) + 1, p.get("max_phase", 3) + 1
    return say("전체") if (lo, hi) == (1, 4) else f"{lo}" if lo == hi else say("{0}~{1}", lo, hi)


def pattern_table(b):
    rows = [
        [p["name"] + ("" if p["weight"] else say(" (이어서)")), phases(p), harm(p), sec(p["telegraph"]), sec(p["active"]), sec(p.get("stun", 0)), sec(p.get("cooldown", 0)), zones(p)]
        for p in b["patterns"]
    ]
    return table([say("패턴"), say("페이즈"), say("피해"), say("예고"), say("판정"), say("경직"), say("쿨타임"), say("범위(px, 보스 앞이 +)")], rows)


def minion_table(b):
    rows = [
        [m["name"], sec(m["lifetime"]) if m.get("lifetime") else say("처치할 때까지"), p["name"], harm(p), sec(p["telegraph"]), zones(p)]
        for m in b["minions"]
        for p in m["patterns"]
    ]
    return table([say("소환수"), say("머무는 시간"), say("패턴"), say("피해"), say("예고"), say("범위(px)")], rows)


def boss_table(b):
    g, m = b["gimmick"], b["mist"]
    t, a = g["threads"], g["altar"]
    limits = "/".join(pct(x) for x in b["phase_thresholds"])
    scythe = say(", ").join(
        say("HP {0} 초과 {1}", pct(s['hp_above']), sec(s['frames'])) if s["hp_above"] else say("그 아래 {0}", sec(s['frames']))
        for s in g["scythe"]
    ) if len(g["scythe"]) > 1 else say("{0}마다", sec(g['scythe'][0]['frames']))
    rows = [
        ["HP", b["hp"]],
        [say("제한시간"), sec(b["time_limit_frames"])],
        [say("맵 폭"), f"{b['arena_width']}px"],
        [say("페이즈가 바뀌는 HP"), limits],
        [say("바인드 저항"), sec(b["bind_resist_frames"])],
        [say("해골"), say("{0}개", g['skulls'])],
        [say("붉은 실"), say("예고 {0}, 판정 {1}, 경직 {2}", sec(t['telegraph']), sec(t['active']), sec(t['stun']))],
        [say("영혼 조각"), say("실에 맞고 {0} 뒤 {1}개, 각 {2}", sec(t['fragments']['delay']), t['fragments']['count'], pct(t['fragments']['damage']))],
        [say("영혼베기 주기"), scythe],
        [say("제단"), say("{0}번 눌러 해제, {1} 뒤 사라짐, HP {2} 회복, 그 뒤 {3} 동안 HP가 깎이지 않음", a['taps'], sec(a['lifetime']), pct(a['heal']), sec(a['hp_lock_frames']))],
        [say("독 안개"), say("{0}마다, {1} 유지, 초당 {2}", sec(m['interval']), sec(m['duration']), pct(m['damage_per_second']))],
    ]
    return table([say("항목"), say("값")], rows)


PAGES = {
    "docs/jobs/basic.md": ("class_basic.json", {"body": body_table, "skills": skill_table}),
    "docs/jobs/adele.md": ("actions.json", {"body": body_table, "skills": skill_table, "sequences": sequence_table}),
    "docs/bosses/verus_hilla.md": (
        "boss_verus_hilla.json",
        {"boss": boss_table, "patterns": pattern_table, "minions": minion_table},
    ),
    "docs/duel.md": (
        "duel.json",
        {"rules": duel_rules, "moves": duel_moves, "body": lambda d: body_table(d["class"])},
    ),
}


def main():
    global lang
    stale = []
    for lang in ("ko", *WORDS):
        for page, (source, tables) in PAGES.items():
            if lang != "ko":
                page = page.replace("docs/", f"docs/{lang}/", 1)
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
