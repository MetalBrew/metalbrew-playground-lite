import json
import runpy
import sys
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image


def notebook_preview(root, temporary, theme):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    path = root / "src/scenes/F01_friction/zh/notebook.ipynb"
    cells = json.loads(path.read_text())["cells"]
    with plt.style.context("dark_background" if theme == "dark" else "default"):
        plt.rcParams.update({"figure.figsize": (7.2, 4.8), "figure.dpi": 100})
        with TemporaryDirectory(dir=temporary) as directory:
            script = Path(directory) / path.with_suffix(".py").name
            script.write_text(
                "\n\n".join(
                    "".join(cell["source"])
                    for cell in cells
                    if cell["cell_type"] == "code"
                )
            )
            runpy.run_path(str(script))
        with BytesIO() as buffer:
            plt.savefig(buffer, format="png")
            chart = Image.open(buffer).convert("RGB")
        plt.close("all")
        return chart


def save_placeholder(image, target):
    tiny = image.copy()
    tiny.thumbnail((24, 16), Image.Resampling.LANCZOS)
    tiny.save(target.with_suffix(".tiny.webp"), quality=44, method=6)


def main():
    root = Path(__file__).resolve().parents[1]
    gallery = "--gallery" in sys.argv[1:]
    names = [arg for arg in sys.argv[1:] if arg != "--gallery"]
    temporary = root / "tmp/previews" / ("gallery" if gallery else "")
    for path in sorted(temporary.glob("*-full.png")):
        stem = path.name.removesuffix("-full.png")
        if not stem.endswith(("-dark", "-light")):
            continue
        name, theme = stem.rsplit("-", 1)
        if names and name not in names:
            continue
        suffix = "" if theme == "dark" else "-light"
        if gallery:
            target = root / "public/scenes" / name / f"gallery{suffix}.webp"
            if not names and not target.parent.is_dir():
                continue
            with Image.open(path) as source:
                image = source.convert("RGB")
                if not image.getbbox():
                    raise ValueError(f"预渲染图像为空：{path}")
                image.save(target, quality=82, method=6)
                save_placeholder(image, target)
            print(name, theme, target.stat().st_size, flush=True)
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
        filename = f"preview{suffix}.webp"
        target = root / "public/scenes" / name / filename
        Image.fromarray(rgba).save(target, quality=35, method=6, alpha_quality=75)
        print(name, theme, target.stat().st_size, flush=True)
    if gallery and (not names or "F01_friction" in names):
        folder = root / "public/scenes/F01_friction"
        folder.mkdir(parents=True, exist_ok=True)
        for theme, suffix in (("dark", ""), ("light", "-light")):
            target = folder / f"gallery{suffix}.webp"
            image = notebook_preview(root, temporary, theme)
            image.save(target, quality=85, method=6)
            save_placeholder(image, target)
            print("F01_friction", theme, target.stat().st_size, flush=True)
    if gallery:
        for target in (root / "public/scenes").glob("*/highlight.webp"):
            if not names or target.parent.name in names:
                with Image.open(target) as image:
                    save_placeholder(image, target)


if __name__ == "__main__":
    main()
