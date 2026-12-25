import sys
from pathlib import Path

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
    for name in names:
        scene, _, key = name.partition("/")
        target_folder = deployed / scene / "runtime" / key
        for theme in ("dark", "light"):
            path = temporary / name / f"{theme}-full.png"
            suffix = "" if theme == "dark" else "-light"
            basename = "gallery" if gallery else "preview"
            target = target_folder / f"{basename}{suffix}.webp"
            with Image.open(path) as source:
                image = source.convert("RGB")
                if all(lo == hi for lo, hi in image.getextrema()):
                    raise ValueError(f"预渲染图像为空：{path}")
                target_folder.mkdir(parents=True, exist_ok=True)
                image.save(target, quality=82 if gallery else 48, method=6)
                if gallery:
                    save_placeholder(image, target)
            print(name, theme, target.stat().st_size, flush=True)
    if gallery:
        for target in deployed.rglob("highlight.webp"):
            if not names or target.parent.relative_to(deployed).as_posix() in names:
                with Image.open(target) as image:
                    save_placeholder(image, target)


if __name__ == "__main__":
    main()
