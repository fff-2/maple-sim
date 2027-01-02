#!/usr/bin/env python3
"""1대1 대전의 제목 글꼴에서 화면에 나오는 글자만 남겨 web/fonts에 둔다.

사용법: python3 scripts/build_duel_fonts.py <글꼴 폴더> <pyftsubset>
글꼴 폴더에는 Google Fonts(github.com/google/fonts)의 ofl/blackhansans, ofl/delagothicone, ofl/anton을 그대로 넣는다.
pyftsubset은 `pip install fonttools brotli`로 설치한다.
대전 화면의 글이나 번역이 바뀌면 다시 돌린다. 빠진 글자는 web/tests/i18n.mjs가 chars.json을 보고 찾아낸다.
"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
OUT = WEB / "fonts"
ASCII = "".join(map(chr, range(32, 127))).replace("`", "")  # 한국어 글꼴에 없는 글자는 뺀다
# 이름 → 원본. 한국어는 duel-ko, 일본어는 duel-ja, 영어와 숫자는 duel-num으로 보인다 (duel.css)
FONTS = {
    "ko": "blackhansans/BlackHanSans-Regular.ttf",
    "ja": "delagothicone/DelaGothicOne-Regular.ttf",
    "num": "anton/Anton-Regular.ttf",
}


def korean() -> set[str]:
    """대전 화면의 글. 어느 것이 제목인지는 CSS가 정하므로 모두 모은다."""
    code = "".join(p.read_text() for d in ("game", "draw") for p in sorted(WEB.glob(f"{d}/duel*.js")))
    html = (WEB / "duel.html").read_text()
    return set(re.findall(r"\bt\('((?:[^'\\]|\\.)*)'", code)) | {
        text.strip() for text in re.findall(r"<[^<>]*\sdata-t(?:\s[^<>]*)?>([^<]*)<", html)
    }


def translated(lang: str, texts: set[str]) -> str:
    """값에 따라 달라지는 번역(함수)도 있어 줄의 나머지를 그대로 쓴다."""
    book = {}
    for name in (f"names-{lang}", lang):  # 같은 글이면 lang.js처럼 뒤의 것을 쓴다
        lines = (WEB / f"i18n/{name}.js").read_text()
        book |= {text: value for _, text, value in re.findall(r"""^  (['"])(.*?)\1: (.*)$""", lines, re.M)}
    return "".join(book.get(text, "") for text in texts)


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    source, tool = Path(sys.argv[1]), sys.argv[2]
    texts = korean()
    needed = {"ko": "".join(texts), "ja": translated("ja", texts), "num": translated("en", texts)}
    chars = {name: "".join(sorted(set(ASCII + text))) for name, text in needed.items()}
    OUT.mkdir(exist_ok=True)
    for name, path in FONTS.items():
        font = source / path
        licence = (font.parent / "OFL.txt").read_text()
        # OFL 3조: 예약한 이름이 있는 글꼴은 고친 뒤에 그 이름을 쓸 수 없다. 지금 쓰는 셋에는 없다
        if "reserved font name" in licence.split("-----", 1)[0].lower():
            sys.exit(f"{path}: 예약한 글꼴 이름이 있습니다. 내부 이름을 바꿔야 합니다.")
        out = OUT / f"duel-{name}.woff2"
        # 글꼴에 없는 글자가 있으면 여기서 멈춘다
        options = [f"--text={chars[name]}", "--no-ignore-missing-unicodes", "--flavor=woff2", "--layout-features=*"]
        subprocess.run([tool, font, *options, f"--output-file={out}"], check=True)
        shutil.copyfile(font.parent / "OFL.txt", OUT / f"OFL-{font.parent.name}.txt")
        print(f"{out.name}: {len(chars[name])}자, {out.stat().st_size / 1024:.0f}KB")
    (OUT / "chars.json").write_text(json.dumps(chars, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    main()
