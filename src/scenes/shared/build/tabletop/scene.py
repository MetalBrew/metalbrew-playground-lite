import argparse

from ..robot.scene import RobotScene
from .environment import OBJECTS, tabletop_spec


def create_scene(grippers):
    return RobotScene(
        grippers=grippers,
        environment=tabletop_spec(),
        object_names=[name for name, _, _, _ in OBJECTS],
    )


if __name__ == "__main__":
    from ..robot.runtime import add_viewer_arguments, run_simulation

    parser = argparse.ArgumentParser(description="LV1 腰部、双臂与 WUJI Hand2 桌面操作")
    add_viewer_arguments(parser)
    run_simulation(create_scene(False), parser.parse_args())
