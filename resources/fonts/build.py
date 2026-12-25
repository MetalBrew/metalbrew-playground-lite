# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Build Lite's variable WOFF2 slices from Adobe Source Han Sans CN."""

import hashlib
import itertools
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from urllib.request import urlretrieve

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
FONT = ROOT / "tmp/SourceHanSansCN-VF.ttf"
OUTPUT = ROOT / "src/ui/fonts"
URL = "https://raw.githubusercontent.com/adobe-fonts/source-han-sans/2.005R/Variable/TTF/Subset/"
SHA256 = "25a01e41b5cc99893eb35a6cd2cc7611841dc19eb03cbaf7f0c1de8210f2ba0b"


def ranges(points):
    for _, group in itertools.groupby(
        enumerate(points), lambda pair: pair[1] - pair[0]
    ):
        run = list(group)
        start, end = run[0][1], run[-1][1]
        yield f"U+{start:X}" if start == end else f"U+{start:X}-{end:X}"


def write_slice(job):
    name, points = job
    font = TTFont(FONT, recalcTimestamp=False)
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    builder = subset.Subsetter(options)
    builder.populate(unicodes=points)
    builder.subset(font)

    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16, 25) or record.nameID >= 256:
            renamed = record.toUnicode().replace("Source Han Sans CN VF", "Lite Han VF")
            renamed = renamed.replace("SourceHanSansCNVF", "LiteHanVF")
            record.string = renamed.encode(record.getEncoding())
    font.flavor = "woff2"
    font.save(OUTPUT / (name + ".woff2"))
    return f"""@font-face {{
  font-family: "Lite Han VF";
  font-weight: 250 900;
  font-display: swap;
  src: url("./{name}.woff2") format("woff2");
  unicode-range: {",".join(ranges(points))};
}}
"""


def slices():
    points = set(TTFont(FONT).getBestCmap())
    latin = {p for p in points if p < 0x300 or 0x2000 <= p < 0x2070}
    yield "latin", sorted(latin)
    points -= latin
    common = set()
    for pattern in ("**/*.js", "**/*.html", "scenes/*/playground.json"):
        for path in (ROOT / "src").glob(pattern):
            common.update(map(ord, path.read_text()))
    yield "ui", sorted(points & common)
    points -= common

    prose = {
        ord(bytes((row, col)).decode("gb2312"))
        for row in range(0xB0, 0xD8)
        for col in range(0xA1, 0xFA if row == 0xD7 else 0xFF)
    }
    yield "prose", sorted(points & prose)
    rest = sorted(points - prose)
    for i in range(0, len(rest), 768):
        yield f"han-{i // 768:02}", rest[i : i + 768]


if __name__ == "__main__":
    if not FONT.exists():
        FONT.parent.mkdir(exist_ok=True)
        urlretrieve(URL + FONT.name, FONT)
    if hashlib.sha256(FONT.read_bytes()).hexdigest() != SHA256:
        raise ValueError("Unexpected Adobe Source Han Sans CN VF source")
    OUTPUT.mkdir(exist_ok=True)
    jobs = list(slices())
    with ProcessPoolExecutor(max_workers=4) as pool:
        css = "\n".join(pool.map(write_slice, jobs))
    (OUTPUT / "index.css").write_text(css)
    keep = {name for name, _ in jobs}
    for path in OUTPUT.glob("han-*.woff2"):
        if path.stem not in keep:
            path.unlink()
