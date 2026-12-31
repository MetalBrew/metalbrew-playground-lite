from xml.etree import ElementTree as ET

import mujoco

from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import add_worktable


class Calligraphy(RobotScene):
    def configure_mounts(self, mounts):
        mount = ET.SubElement(
            mounts, "attach", body="right_wrist_pitch_link", effector="hand"
        )
        pen = ET.SubElement(
            mount,
            "body",
            name="brush",
            pos="0.1595 0.025 0.0011",
            zaxis="0.0999 0.0233 0.9947",
        )
        ET.SubElement(
            pen,
            "geom",
            name="shaft",
            type="capsule",
            size="0.009 0.107",
            group="3",
            contype="0",
            conaffinity="4160",
            friction="0.6 0.001 0.0001",
            priority="2",
        )
        for i, (x, y) in enumerate([(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)]):
            points = " ".join(
                f"{x * radius} {y * radius} {-0.15 - j * 0.0118}"
                for j, radius in enumerate([0.007, 0.007, 0.008, 0.007, 0.004, 0.002])
            )
            rod = ET.SubElement(
                pen,
                "flexcomp",
                name=f"tuft{i}",
                type="direct",
                dim="1",
                point=points,
                element="0 1 1 2 2 3 3 4 4 5",
                radius="0.0025",
                mass="0.0012",
            )
            ET.SubElement(rod, "pin", id="0 1")
            ET.SubElement(rod, "edge", equality="true", solref="0.003 1")
            ET.SubElement(rod, "elasticity", young="1500000", damping="0.006")
            ET.SubElement(
                rod,
                "contact",
                contype="0",
                conaffinity="256",
                selfcollide="none",
                friction="0.32 0.001 0.0001",
                solref="0.003 1",
                priority="2",
            )


def create_scene(grippers):
    desk = mujoco.MjSpec()
    add_worktable(desk, "wood")
    scene = Calligraphy(grippers=grippers, environment=desk, object_names=[])
    scene.camera = {"position": [-0.095, 1.98, 0], "target": [0.433, 0.86, 0]}
    return scene
