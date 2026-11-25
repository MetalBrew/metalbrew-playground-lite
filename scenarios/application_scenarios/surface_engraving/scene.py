import argparse
from functools import partial
from typing import ClassVar

import mujoco
import numpy as np

from core.process import START_TIME
from playground_lite.scenarios.application_scenarios.basic_operation.runtime import (
    add_viewer_arguments,
    run_simulation,
)
from playground_lite.scenarios.application_scenarios.basic_operation.scene import (
    BasicOperationScene,
)
from playground_lite.scenarios.application_scenarios.basic_operation.transition import (
    TargetTransition,
)
from playground_lite.scenarios.application_scenarios.surface_engraving.toolpath import (
    BASE,
    CENTER,
    CLEARANCE,
    CUTTER_RADIUS,
    DEPTH,
    FEED_RATE,
    HALF_SIZE,
    PRESETS,
    RELIEF,
    SURFACES,
    milling_path,
    surface_height,
    surface_normal,
)

TIP = np.array((0.265, 0.023, 0.0))
ROWS, COLS = 193, 129


def engraving_spec():
    spec = mujoco.MjSpec.from_string(f"""<mujoco>
      <asset>
        <hfield name="stock" nrow="{ROWS}" ncol="{COLS}" size="{HALF_SIZE[0]} {HALF_SIZE[1]} {RELIEF} .008"/>
        <material name="stock_blue" rgba=".10 .25 .88 1" specular=".2" shininess=".2"/>
      </asset>
      <worldbody>
        <light pos=".4 -.5 1.9" dir="0 .3 -1" diffuse=".8 .8 .8"/>
        <geom name="tabletop" type="box" pos=".43 0 .715" size=".34 .46 .025" rgba=".15 .22 .27 1" contype="256" conaffinity="511"/>
        <body name="workpiece" pos="{CENTER[0]} {CENTER[1]} {BASE}">
          <geom name="surface" type="hfield" hfield="stock" material="stock_blue" contype="256" conaffinity="511" group="0"/>
        </body>
        <body name="engraver">
          <geom name="holder" type="box" pos=".145 .023 0" size=".025 .012 .012" rgba=".07 .10 .12 1" mass=".06" contype="64" conaffinity="256"/>
          <geom name="shaft" type="cylinder" fromto=".17 .023 0 .256 .023 0" size=".0045" rgba=".72 .77 .81 1" mass=".03" contype="64" conaffinity="256"/>
          <geom name="cutter" type="cylinder" fromto=".256 .023 0 .265 .023 0" size="{CUTTER_RADIUS}" rgba=".95 .75 .25 1" mass=".002" contype="0" conaffinity="0"/>
          <site name="tip" pos=".265 .023 0" size=".001" rgba="0 0 0 0"/>
        </body>
      </worldbody>
    </mujoco>""")
    for x in (0.17, 0.69):
        for y in (-0.39, 0.39):
            spec.worldbody.add_geom(
                type=mujoco.mjtGeom.mjGEOM_BOX,
                pos=(x, y, 0.345),
                size=(0.025, 0.025, 0.345),
                rgba=(0.19, 0.25, 0.29, 1),
                contype=256,
                conaffinity=511,
            )
    return spec


class EngravingScene(BasicOperationScene):
    title = "Surface engraving | 曲面文字雕刻"
    instructions = "F1–F4: surface | 1–7: text | E: engrave | O: fresh stock | A: auto / manual | Space: pause | Backspace: reset | Q: quit"
    action_labels: ClassVar[dict[int, str]] = {69: "开始雕刻", 32: "暂停 / 继续"}
    start_key = 69

    def __init__(self, text="M", surface="球面"):
        super().__init__(
            grippers=True,
            environment=engraving_spec(),
            object_names=[],
            body_attachments=(
                (
                    "engraver",
                    "right_wrist_pitch_link",
                    "held/",
                    (0, 0, 0),
                    (1, 0, 0, 0),
                ),
            ),
        )
        x = np.linspace(CENTER[0] - HALF_SIZE[0], CENTER[0] + HALF_SIZE[0], COLS)
        y = np.linspace(CENTER[1] - HALF_SIZE[1], CENTER[1] + HALF_SIZE[1], ROWS)
        self.grid_x, self.grid_y = np.meshgrid(x, y)
        self.surface = surface
        self.original = surface_height(self.grid_x, self.grid_y, surface)
        field = self.model.hfield("objects/stock").id
        address = self.model.hfield_adr[field]
        self.stock = self.model.hfield_data[address : address + ROWS * COLS].reshape(
            ROWS, COLS
        )
        self.collision_stock = self.collision.model.hfield_data[
            address : address + ROWS * COLS
        ].reshape(ROWS, COLS)
        self.tip = self.model.site("held/tip").id
        self.generation = 0
        self.carving = False
        self.status = "准备雕刻"
        self.viewer_choices = (
            ("曲面类型", {value: 290 + i for i, value in enumerate(SURFACES)}, surface),
            (
                "雕刻文字",
                {value: 49 + i for i, value in enumerate(PRESETS)}
                | ({text: 57} if text not in PRESETS else {}),
                text,
            ),
        )
        self.initial_text = text
        for side, shoulder, elbow in (("left", 0, 1.5), ("right", -1.0, 0.3)):
            self.home[self.model.joint(f"{side}_shoulder_pitch_joint").qposadr] = (
                shoulder
            )
            self.home[self.model.joint(f"{side}_elbow_joint").qposadr] = elbow
        super().reset()
        self.choose_text(text)

    def configure_viewer(self, viewer):
        super().configure_viewer(viewer)
        viewer.cam.lookat[:] = (0.43, -0.10, 0.93)
        viewer.cam.distance, viewer.cam.azimuth, viewer.cam.elevation = 1.25, -25, -40

    def viewer_keys(self, viewer):
        return (
            {49 + i: partial(self.choose_text, text) for i, text in enumerate(PRESETS)}
            | {
                290 + i: partial(self.choose_surface, value)
                for i, value in enumerate(SURFACES)
            }
            | {
                79: self.reset_objects,
                69: self.start_engraving,
                57: partial(self.choose_text, self.initial_text),
            }
        )

    def viewer_text(self):
        tip = self.data.site_xpos[self.tip]
        axis = self.data.xmat[self.wrists[1]].reshape(3, 3)[:, 0]
        deviation = np.degrees(
            np.arccos(np.clip(-axis @ surface_normal(*tip[:2], self.surface), -1, 1))
        )
        alignment = (
            f"刀轴 / 曲面法线偏差：{deviation:.1f}°"
            if self.carving
            else "进刀时刀轴对齐曲面法线"
        )
        return f"{self.surface} · {self.text} | {self.status}\n先轮廓，后填充 · 刀径 {2 * CUTTER_RADIUS * 1000:g} mm · 切深 {DEPTH * 1000:g} mm\n进给 {FEED_RATE * 1000:g} mm/s · {alignment}"

    def choose_surface(self, surface):
        self.surface = surface
        self.original[:] = surface_height(self.grid_x, self.grid_y, surface)
        self.reset()

    def start_engraving(self):
        self.carving = True
        self.generation += 1

    def choose_text(self, text):
        self.text = text
        self.path, self.path_phases = milling_path(text)
        self.reset_objects()

    def reset_objects(self):
        self.carving = False
        self.stock[:] = (self.original - BASE) / RELIEF
        self.collision_stock[:] = self.stock
        self.generation += 1
        self.status = "选择曲面和文字，点击开始雕刻"

    def reset(self):
        super().reset()
        self.reset_objects()

    def step(self):
        super().step()
        if not self.carving:
            return
        tip = self.data.site_xpos[self.tip]
        x, y, z = tip
        if not (
            abs(x - CENTER[0]) < HALF_SIZE[0] and abs(y - CENTER[1]) < HALF_SIZE[1]
        ):
            return
        height = surface_height(x, y, self.surface)
        normal = surface_normal(x, y, self.surface)
        axis = self.data.xmat[self.wrists[1]].reshape(3, 3)[:, 0]
        if z > height + 0.0002 or z < height - DEPTH - 0.001 or -axis @ normal < 0.9994:
            return
        col = round((x - CENTER[0] + HALF_SIZE[0]) / (2 * HALF_SIZE[0]) * (COLS - 1))
        row = round((y - CENTER[1] + HALF_SIZE[1]) / (2 * HALF_SIZE[1]) * (ROWS - 1))
        rows = slice(max(0, row - 3), min(ROWS, row + 4))
        cols = slice(max(0, col - 3), min(COLS, col + 4))
        dx, dy = self.grid_x[rows, cols] - x, self.grid_y[rows, cols] - y
        inside = dx * dx + dy * dy <= CUTTER_RADIUS**2
        plane = z - (normal[0] * dx + normal[1] * dy) / normal[2]
        cut = np.maximum(plane, self.original[rows, cols] - DEPTH)
        values = (cut - BASE) / RELIEF
        patch = self.stock[rows, cols]
        np.minimum(patch, np.where(inside, values, patch), out=patch)
        self.collision_stock[rows, cols] = patch


class AutomaticEngraving:
    def __init__(self, scene):
        self.scene = scene
        self.transition = TargetTransition(
            scene.model, ("left_wrist_pitch_link", "right_wrist_pitch_link")
        )
        self.quaternion = np.zeros(4)
        self.rotation = np.zeros(9)
        self.pose = np.eye(4)
        self.tip = np.zeros(3)
        self.reset()

    def reset(self):
        scene = self.scene
        current = scene.data.site_xpos[scene.tip]
        lift = (current[0], current[1], CLEARANCE)
        retract = current[2] < surface_height(*current[:2], scene.surface) + CLEARANCE
        self.points = np.vstack((lift, scene.path)) if retract else scene.path
        self.phases = ("抬刀", *scene.path_phases) if retract else scene.path_phases
        self.lengths = np.linalg.norm(np.diff(self.points, axis=0), axis=1)
        self.cumulative = np.r_[0.0, np.cumsum(self.lengths)]
        self.total_length = self.cumulative[-1]
        self.generation = scene.generation
        self.index = 0
        self.fraction = 0.0
        self.started = scene.data.time
        self.transition.reset()
        self.targets = scene.ik_targets.copy()
        self.ready = False
        scene.status = (
            "移动到工件上方" if scene.carving else "选择曲面和文字，点击开始雕刻"
        )

    def update(self):
        scene = self.scene
        if scene.generation != self.generation:
            self.reset()
        if not scene.carving:
            return
        scene.hands[1].command[0] = 0.65
        if self.index >= len(self.points):
            scene.status = "雕刻完成，选择文字或更换工件再试一次"
            return
        point = self.points[self.index]
        if self.ready:
            previous = self.points[self.index - 1]
            distance = self.lengths[self.index - 1]
            self.fraction = min(
                1.0,
                self.fraction + scene.control_dt * FEED_RATE / max(distance, 0.0002),
            )
            point = previous + (point - previous) * self.fraction
        x, y, offset = point
        normal = surface_normal(x, y, scene.surface)
        pose = self.pose
        pose[:3, 0] = -normal
        pose[:3, 1] = (0.0, -normal[2], normal[1])
        pose[:3, 1] /= np.linalg.norm(pose[:3, 1])
        pose[:3, 2] = np.cross(pose[:3, 0], pose[:3, 1])
        self.tip[:] = (x, y, surface_height(x, y, scene.surface))
        self.tip += normal * offset
        pose[:3, 3] = self.tip - pose[:3, :3] @ TIP
        self.targets[1] = pose
        if not self.ready:
            self.rotation.reshape(3, 3)[:] = pose[:3, :3]
            mujoco.mju_mat2Quat(self.quaternion, self.rotation)
            goals = {"right_pos": pose[:3, 3], "right_quat": self.quaternion}
            self.transition.enter(goals, scene.data.qpos, scene.data.time)
            self.targets[1, :3, 3] = goals["right_pos"]
            mujoco.mju_quat2Mat(self.rotation, goals["right_quat"])
            self.targets[1, :3, :3] = self.rotation.reshape(3, 3)
        scene.control_arms(self.targets, (False, True))
        position_error = np.linalg.norm(scene.data.site_xpos[scene.tip] - self.tip)
        orientation_error = np.linalg.norm(
            scene.data.xmat[scene.wrists[1]].reshape(3, 3) - pose[:3, :3]
        )
        arrived = position_error < 0.001 and orientation_error < 0.025
        if not self.ready:
            if scene.data.time - self.started >= START_TIME and arrived:
                self.ready = True
                self.index = 1
            return
        progress = (
            self.cumulative[self.index - 1] + self.fraction * distance
        ) / self.total_length
        scene.status = f"{self.phases[self.index]} · {progress:.0%}"
        if position_error > 0.003:
            scene.status = "等待刀尖到位"
        if self.fraction >= 1 and arrived:
            self.index += 1
            self.fraction = 0.0

    def images(self):
        return -1, []

    def close(self):
        pass


def main(argv=None):
    parser = argparse.ArgumentParser(description="曲面文字填充雕刻")
    add_viewer_arguments(parser)
    parser.add_argument("--text", default="M", help="1–4 个英文字母或数字")
    parser.add_argument("--surface", choices=SURFACES, default="球面")
    parser.add_argument("--auto", action=argparse.BooleanOptionalAction, default=True)
    args = parser.parse_args(argv)
    text = args.text.upper()
    if (
        not 1 <= len(text) <= 4
        or any(char not in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 " for char in text)
        or not text.strip()
    ):
        parser.error("text 请使用 1–4 个英文字母或数字，可包含空格")
    scene = EngravingScene(text, args.surface)
    run_simulation(scene, args, lambda: AutomaticEngraving(scene))


if __name__ == "__main__":
    main()
