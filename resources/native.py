import os
import runpy
import sys
from pathlib import Path
from types import ModuleType


def main():
    root = Path(__file__).resolve().parents[1]
    source = Path(
        os.environ.get("METALBREW_OS_ROOT", root.parent / "metalbrew_os_beta")
    ).resolve()
    if not (source / "core/robots").is_dir():
        raise SystemExit("离线工具需要 OS 机器人资源，请设置 METALBREW_OS_ROOT")
    if len(sys.argv) < 2:
        raise SystemExit(
            "用法：python resources/native.py <resources.xxx 或 scenarios.xxx> [参数]"
        )
    module = sys.argv.pop(1)
    if not module.startswith(("resources.", "scenarios.")):
        raise SystemExit("仅支持 Lite 的 resources 或 scenarios 模块")
    package = ModuleType("playground_lite")
    package.__path__ = [str(root)]
    sys.modules["playground_lite"] = package
    sys.path.insert(0, str(source))
    runpy.run_module(f"playground_lite.{module}", run_name="__main__")


if __name__ == "__main__":
    main()
