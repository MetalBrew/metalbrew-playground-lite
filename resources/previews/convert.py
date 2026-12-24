import sys
from pathlib import Path

import numpy as np
from PIL import Image


def save_placeholder(image, target):
    tiny = image.copy()
    tiny.thumbnail((24, 16), Image.Resampling.LANCZOS)
    tiny.save(target.with_suffix(".tiny.webp"), quality=44, method=6)


def main():
    root = Path(__file__).resolve().parents[2]
    gallery = "--gallery" in sys.argv[1:]
    names = [arg for arg in sys.argv[1:] if arg != "--gallery"]
    temporary = root / "tmp/previews" / ("gallery" if gallery else "")
    deployed = root / "src/scenes"
    for path in sorted(temporary.rglob("*-full.png")):
        theme = path.name.removesuffix("-full.png")
        if theme not in ("dark", "light"):
            continue
        name = path.parent.relative_to(temporary).as_posix()
        target_folder = (
            deployed / name.split("/")[0] / "runtime" / name.partition("/")[2]
        )
        if name not in names and names:
            continue
        if not (target_folder / "scene.json").is_file():
            continue
        suffix = "" if theme == "dark" else "-light"
        if gallery:
            target = target_folder / f"gallery{suffix}.webp"
            with Image.open(path) as source:
                image = source.convert("RGB")
                if not image.getbbox():
                    raise ValueError(f"预渲染图像为空：{path}")
                image.save(target, quality=82, method=6)
                save_placeholder(image, target)
            print(name, theme, target.stat().st_size, flush=True)
            continue
        background = np.array(
            Image.open(path.with_name(f"{theme}-background.png")).convert("RGB"),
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
        filename = f"preview{suffix}.webp"
        target = target_folder / filename
        Image.fromarray(rgba).save(target, quality=35, method=6, alpha_quality=75)
        print(name, theme, target.stat().st_size, flush=True)
    if gallery:
        for target in deployed.rglob("highlight.webp"):
            if not names or target.parent.relative_to(deployed).as_posix() in names:
                with Image.open(target) as image:
                    save_placeholder(image, target)


if __name__ == "__main__":
    main()
