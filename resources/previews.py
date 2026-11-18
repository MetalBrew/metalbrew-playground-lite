import sys
from pathlib import Path

import numpy as np
from PIL import Image


def main():
    root = Path(__file__).resolve().parents[1]
    for path in (root / "tmp/previews").glob("*-full.png"):
        stem = path.name.removesuffix("-full.png")
        if not stem.endswith(("-dark", "-light")):
            continue
        name, theme = stem.rsplit("-", 1)
        if sys.argv[1:] and name not in sys.argv[1:]:
            continue
        background = np.array(
            Image.open(path.with_name(f"{stem}-background.png")).convert("RGB"),
            dtype=float,
        )
        full = np.array(Image.open(path).convert("RGB"), dtype=float)
        difference = full - background
        coverage = np.where(
            difference > 0,
            difference / np.maximum(255 - background, 1),
            -difference / np.maximum(background, 1),
        ).max(axis=2)
        alpha = np.clip(coverage * 16, 0, 1)
        alpha[coverage < 2 / 255] = 0
        color = background + difference / np.maximum(alpha[..., None], 1 / 255)
        rgba = np.dstack((np.clip(color, 0, 255), alpha * 255)).round().astype(np.uint8)
        filename = "preview.webp" if theme == "dark" else "preview-light.webp"
        target = root / "public/scenes" / name / filename
        Image.fromarray(rgba).save(target, quality=35, method=6, alpha_quality=75)
        print(name, theme, target.stat().st_size, flush=True)


if __name__ == "__main__":
    main()
