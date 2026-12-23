import json

from playground_lite.src.scenes.shared.build.automation import Workcell, box, tag
from playground_lite.src.scenes.shared.build.tangram.scene import (
    ASSETS,
    SHAPES,
    tangram_spec,
)


def create():
    manifest = json.loads((ASSETS / "manifest.json").read_text())
    s = tangram_spec(manifest, tags=True)
    b = s.body("base_tray")
    for j, y in enumerate([-0.108, 0.108]):
        box(
            b,
            "ear" + str(j),
            (-0.139, y, 0.006),
            (0.036, 0.04, 0.012),
            (0.15, 0.21, 0.24),
            solid=True,
        )
        tag(b, 14 + j, -0.139, y, 0.012)

    b.pos = (0.336, 0, 0.74)
    for name, xy in zip(
        SHAPES,
        [
            (0.21, -0.275),
            (0.347, -0.267),
            (0.251, 0.303),
            (0.386, 0.303),
            (0.302, -0.416),
        ],
    ):
        s.body(name).pos = (*xy, 0.7403)
    return Workcell(s, list(SHAPES), (0.345, -0.036, 0.79, 0.94))
