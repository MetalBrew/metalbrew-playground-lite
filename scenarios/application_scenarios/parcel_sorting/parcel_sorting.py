import argparse
import io
import math
import xml.etree.ElementTree as ET
from typing import ClassVar

import mujoco
import numpy as np
from PIL import Image, ImageDraw

from playground_lite.scenarios.application_scenarios.basic_operation.runtime import (
    add_viewer_arguments,
    run_simulation,
)
from playground_lite.scenarios.application_scenarios.basic_operation.scene import (
    BasicOperationScene,
)
from playground_lite.scenarios.application_scenarios.parcel_sorting.auto_simulation import (
    AutomaticSimulation,
)

POOL_SIZE = 8
BELT_TOP = 0.80
BELT_X = 0.36
BELT_HALF_WIDTH = 0.16
ENTRY_Y = -0.79
LABEL_SIZE = (0.036 * 0.64 * 3, 0.036 * 0.6 * 2)
GRID = (7, 5, 5)
CELLS = (3, 2, 1)
TEXTURE_SPAN = 0.24


def label_texture(label_size):
    image = Image.new("RGB", (1024, 1024), (125, 128, 132))
    half = np.asarray(label_size) * 1024 / TEXTURE_SPAN / 2
    ImageDraw.Draw(image).rounded_rectangle(
        (512 - half[0], 512 - half[1], 512 + half[0], 512 + half[1]),
        radius=0.002 * 1024 / TEXTURE_SPAN,
        fill=(245, 245, 232),
    )
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def add_bag(body, name, size, mass):
    flex = ET.SubElement(
        body,
        "flexcomp",
        name=name,
        type="grid",
        dim="3",
        dof="trilinear",
        cellcount=" ".join(map(str, CELLS)),
        count=" ".join(map(str, GRID)),
        spacing=" ".join(map(str, size / (np.array(GRID) - 1))),
        mass=str(mass),
        radius="0.001",
        rgba="0.49 0.5 0.52 0",
    )
    ET.SubElement(flex, "elasticity", young="5000", poisson="0.3", damping="0.025")
    ET.SubElement(
        flex,
        "contact",
        contype="128",
        conaffinity="511",
        condim="4",
        friction="1.2 0.01 0.0001",
        solref="0.006 1",
        selfcollide="auto",
    )


def pillow_height(x, y):
    return np.maximum((1 - x**2) * (1 - y**2), 0)


def pillow_points(points, size):
    radius = np.abs(points).max(axis=1)
    direction = np.divide(
        points, radius[:, None], out=np.zeros_like(points), where=radius[:, None] > 0
    )
    lower = np.zeros_like(radius)
    upper = np.full_like(radius, 2.0)
    for _ in range(40):
        scale = (lower + upper) / 2
        projected = direction * scale[:, None]
        inside = (np.abs(projected[:, :2]) <= 1).all(axis=1) & (
            np.abs(projected[:, 2]) <= pillow_height(projected[:, 0], projected[:, 1])
        )
        lower = np.where(inside, scale, lower)
        upper = np.where(inside, upper, scale)
    return points * ((lower + upper) / 2)[:, None] * size / 2


def pillow_surface(size):
    x, y = np.meshgrid(np.linspace(-1, 1, 33), np.linspace(-1, 1, 25))
    vertices = np.column_stack((x.ravel(), y.ravel(), pillow_height(x, y).ravel()))
    grid = np.arange(len(vertices)).reshape(x.shape)
    a, b = grid[:-1, :-1].ravel(), grid[:-1, 1:].ravel()
    c, d = grid[1:, 1:].ravel(), grid[1:, :-1].ravel()
    top_faces = np.column_stack((a, b, c, a, c, d)).reshape(-1, 3)
    bottom = vertices * (1, 1, -1)
    return (
        np.vstack((vertices, bottom)) * size / 2,
        np.vstack((top_faces, top_faces[:, ::-1] + len(vertices))),
        len(vertices),
    )


def shape_bag(spec, name, size):
    flex = spec.flex(name)
    points = np.array(flex.vert).reshape(-1, 3)
    flex.vert = pillow_points(points / (size / 2), size).ravel()
    vertices, faces, top_count = pillow_surface(size)
    texcoords = np.full((len(vertices), 2), 0.01)
    texcoords[:top_count] = vertices[:top_count, :2] / TEXTURE_SPAN + 0.5
    origin = spec.body(flex.vertbody[0]).pos
    skin = spec.add_skin(name=f"{name}_skin", material="bag_material")
    skin.vert = (vertices + origin).ravel()
    skin.face = faces.ravel()
    skin.texcoord = texcoords.ravel()
    skin.bodyname = list(flex.nodebody)
    nodes = np.array([spec.body(name).pos for name in flex.nodebody])
    skin.bindpos = (nodes + origin).ravel()
    skin.bindquat = np.tile((1, 0, 0, 0), (len(nodes), 1)).ravel()
    weights = np.maximum(
        1 - np.abs((vertices[:, None] - nodes) / (size / CELLS)), 0
    ).prod(axis=2)
    skin.vertid = [np.flatnonzero(weight > 0).tolist() for weight in weights.T]
    skin.vertweight = [weight[weight > 0].tolist() for weight in weights.T]


def _camera_axes(position, target):
    forward = np.asarray(target, dtype=float) - np.asarray(position, dtype=float)
    forward /= np.linalg.norm(forward)
    up = np.array((0.0, 0.0, 1.0))
    right = np.cross(forward, up)
    right /= np.linalg.norm(right)
    camera_up = np.cross(right, forward)
    return " ".join(map(str, (*right, *camera_up)))


def conveyor_spec(dimensions, masses, soft, speed):
    root = ET.fromstring(f"""<mujoco><worldbody>
      <light pos="0 0 3" dir="0 0 -1" diffuse=".7 .7 .7"/>
      <geom name="belt" type="box" pos="{BELT_X} 0 {BELT_TOP - 0.015}" size="{BELT_HALF_WIDTH} .9 .015" rgba=".055 .16 .42 1"/>
      <geom name="frame" type="box" pos="{BELT_X + 0.02} 0 {BELT_TOP - 0.065}" size=".18 .94 .035" rgba=".55 .6 .65 1"/>
      <geom name="right_rail" type="box" pos="{BELT_X + BELT_HALF_WIDTH + 0.015} 0 {BELT_TOP + 0.02}" size=".01 .9 .025" rgba=".6 .65 .7 1"/>
      <geom name="outfeed" type="box" pos="{BELT_X + 0.02} 1.07 .23" size=".2 .16 .025" rgba=".45 .5 .55 1"/>
      <geom name="parking" type="box" pos="3.4 2 -.025" size="1.4 .12 .025" rgba=".4 .4 .4 1"/>
      <camera name="auto_sort_camera" pos="0.75 -0.15 1.8" xyaxes="{_camera_axes((0.75, -0.15, 1.8), (0.36, 0, 0.80))}" fovy="50" resolution="640 480"/>
    </worldbody></mujoco>""")
    world = root[0]
    world[1].set("surfacevel", f"0 {speed} 0 0 0 0")
    radius = 0.002
    half_x, half_y = np.array(LABEL_SIZE) / 2
    vertices = []
    for z in (-0.0001, 0.0001):
        for x, y, start in (
            (half_x - radius, half_y - radius, 0),
            (-half_x + radius, half_y - radius, math.pi / 2),
            (-half_x + radius, -half_y + radius, math.pi),
            (half_x - radius, -half_y + radius, 3 * math.pi / 2),
        ):
            for angle in np.linspace(start, start + math.pi / 2, 5):
                vertices.extend(
                    (x + radius * math.cos(angle), y + radius * math.sin(angle), z)
                )
    assets = ET.SubElement(root, "asset")
    ET.SubElement(
        assets,
        "mesh",
        name="shipping_label",
        vertex=" ".join(map(str, vertices)),
    )
    ET.SubElement(
        assets, "texture", name="bag_texture", type="2d", file="bag_label.png"
    )
    ET.SubElement(
        assets,
        "material",
        name="bag_material",
        texture="bag_texture",
        rgba="0.5 0.5 0.5 1",
        specular="0.15",
        shininess="0.1",
    )
    for x in (BELT_X - 0.13, BELT_X + 0.17):
        for y in (-0.77, 0.77):
            ET.SubElement(
                world,
                "geom",
                type="box",
                pos=f"{x} {y} {(BELT_TOP - 0.10) / 2}",
                size=f".025 .035 {(BELT_TOP - 0.10) / 2}",
                rgba=".55 .6 .65 1",
            )
    for geom in world.findall("geom"):
        geom.attrib.update(
            contype="256", conaffinity="511", condim="4", friction=".7 .005 .0001"
        )
    for i, (size, mass) in enumerate(zip(dimensions, masses)):
        body = ET.SubElement(
            world,
            "body",
            name=f"parcel_{i:02}",
            pos=f"{2.1 + i * 0.2} 2 {size[2] / 2 + 0.001}",
        )
        if soft[i]:
            add_bag(body, f"bag_{i:02}", size, mass)
            continue
        ET.SubElement(body, "freejoint", name=f"parcel_{i:02}")
        ET.SubElement(
            body,
            "geom",
            name=f"carton_{i:02}",
            type="box",
            size=" ".join(map(str, size / 2)),
            mass=str(mass),
            rgba=".66 .46 .27 1",
            contype="128",
            conaffinity="511",
            condim="4",
            friction=".65 .005 .0001",
            solref=".006 1",
        )
        ET.SubElement(
            body,
            "geom",
            type="mesh",
            mesh="shipping_label",
            pos=f"0 0 {size[2] / 2 + 0.0001}",
            rgba=".96 .96 .91 1",
            mass="0",
            contype="0",
            conaffinity="0",
            group="1",
        )
    spec = mujoco.MjSpec.from_string(
        ET.tostring(root, encoding="unicode"),
        assets={"bag_label.png": label_texture(LABEL_SIZE)},
    )
    for i in np.flatnonzero(soft):
        shape_bag(spec, f"bag_{i:02}", dimensions[i])
    return spec


class ParcelScene(BasicOperationScene):
    title = "Parcel sorting | simulation only"
    action_labels: ClassVar[dict[int, str]] = {66: "启动 / 停止传送带"}
    instructions = (
        "Drag wrist targets | J/K: left/right grip | Space: pause | H: open\n"
        "A: auto / manual | B: belt | O: parcels | Backspace: reset | Q: quit"
    )

    def configure_viewer(self, viewer):
        viewer.cam.lookat[:] = (0.35, 0, 0.85)
        viewer.cam.distance, viewer.cam.azimuth, viewer.cam.elevation = 2.7, 135, -25

    def viewer_keys(self, viewer):
        return {
            66: lambda: self.set_belt(not self.transporting),
            79: self.reset_parcels,
        }

    def viewer_text(self):
        return (
            f"Belt: {self.transporting} | Spawned: {self.generated} | Recycled: {self.recycled}\n"
            f"L: {self.hands[0].command[0]:.2f} | R: {self.hands[1].command[0]:.2f}"
        )

    def __init__(self, *, seed=None, belt_speed=0.06):
        if not math.isfinite(belt_speed) or not 0 < belt_speed <= 0.2:
            raise ValueError("皮带速度必须在 (0, 0.2] m/s 内")
        if seed is None:
            seed = int(np.random.SeedSequence().generate_state(1)[0])
        self.seed, self.belt_speed = seed, belt_speed
        rng = np.random.default_rng(seed)
        self.dimensions = rng.uniform(
            (0.08, 0.105, 0.135), (0.10, 0.125, 0.16), (POOL_SIZE, 3)
        )
        for size in self.dimensions:
            rng.shuffle(size)
        self.soft = np.arange(POOL_SIZE) >= POOL_SIZE // 2
        self.dimensions[self.soft] = rng.uniform(
            (0.13, 0.095, 0.034), (0.18, 0.13, 0.044), (self.soft.sum(), 3)
        )
        self.radii = np.linalg.norm(self.dimensions, axis=1) / 2
        self.masses = self.dimensions.prod(axis=1) * rng.uniform(100, 160, POOL_SIZE)
        self.masses[self.soft] = rng.uniform(0.08, 0.14, self.soft.sum())
        super().__init__(
            grippers=True,
            environment=conveyor_spec(
                self.dimensions, self.masses, self.soft, belt_speed
            ),
            object_names=[f"parcel_{i:02}" for i in np.flatnonzero(~self.soft)],
            contact_pairs=[
                (
                    f"{side}/dm_{side}_gripper_{part}_collision",
                    f"objects/{surface}",
                    (0.22, 0.22, 0.001, 0.0001, 0.0001),
                )
                for side in ("left", "right")
                for part in (
                    "base",
                    "drive",
                    "left_rod",
                    "right_rod",
                    "left_finger",
                    "right_finger",
                )
                for surface in ("belt", "frame", "right_rail", "outfeed")
            ],
        )
        self.logistics_steps = 5
        self.soft_indices = np.flatnonzero(self.soft)
        self.objects = np.array(
            [self.model.body(f"objects/parcel_{i:02}").id for i in range(POOL_SIZE)]
        )
        self.parking = self.data.xpos[self.objects].copy()
        self.parcel_q, self.parcel_v, self.parcel_bodies = [], [], []
        self.vertex_slices, self.rest_points = [], []
        for i, body in enumerate(self.objects):
            if self.soft[i]:
                flex = mujoco.mj_name2id(
                    self.model, mujoco.mjtObj.mjOBJ_FLEX, f"objects/bag_{i:02}"
                )
                start = self.model.flex_vertadr[flex]
                vertices = slice(start, start + self.model.flex_vertnum[flex])
                start = self.model.flex_nodeadr[flex]
                nodes = slice(start, start + self.model.flex_nodenum[flex])
                bodies = self.model.flex_nodebodyid[nodes].copy()
                points = self.data.xpos[bodies].copy()
                nq = nv = 3
            else:
                vertices = slice(0, 0)
                bodies = np.array([body])
                points = self.data.xpos[bodies].copy()
                nq, nv = 7, 6
            joints = self.model.body_jntadr[bodies]
            self.parcel_q.append(
                (self.model.jnt_qposadr[joints, None] + np.arange(nq)).ravel()
            )
            self.parcel_v.append(
                (self.model.jnt_dofadr[joints, None] + np.arange(nv)).ravel()
            )
            self.parcel_bodies.append(bodies)
            self.vertex_slices.append(vertices)
            self.rest_points.append(points)
        self.object_q = np.concatenate(self.parcel_q)
        self.object_v = np.concatenate(self.parcel_v)
        self.moving_bodies = np.concatenate(self.parcel_bodies)
        self.local_points = [
            p - origin for p, origin in zip(self.rest_points, self.parking)
        ]
        self.placed_points = [np.zeros_like(p) for p in self.rest_points]
        self.positions = np.zeros((POOL_SIZE, 3))
        self._pose = np.zeros(7)
        self._rotation = np.zeros((3, 3))
        self._euler = np.zeros(3)
        self.belt = self.model.geom("objects/belt").id
        self.active = np.zeros(POOL_SIZE, dtype=bool)
        self.generated = self.recycled = 0
        self.next_spawn = 0.0
        self.transporting = True
        self.parcel_generation = 0
        self.reset_parcels()

    def reset(self):
        super().reset()
        self.reset_parcels()
        self.set_belt(True)

    def reset_parcels(self):
        self.parcel_generation += 1
        self.rng = np.random.default_rng(self.seed)
        self.spawn_rng = np.random.default_rng((self.seed, 1))
        self.place(
            self.moving_bodies, self.object_q, self.object_v, self.home[self.object_q]
        )
        self.active[:] = False
        self.generated = self.recycled = 0
        self.next_spawn = self.data.time
        mujoco.mj_forward(self.model, self.data)

    def set_belt(self, running):
        self.transporting = running
        self.model.geom_surfacevel[self.belt, 1] = self.belt_speed if running else 0

    def _place(self, index, pose):
        if self.soft[index]:
            mujoco.mju_quat2Mat(self._rotation.ravel(), pose[3:])
            points = self.placed_points[index]
            np.matmul(self.local_points[index], self._rotation.T, out=points)
            points += pose[:3]
            points -= self.rest_points[index]
            pose = points.ravel()
        self.place(
            self.parcel_bodies[index], self.parcel_q[index], self.parcel_v[index], pose
        )

    def logistics(self):
        positions = self.positions
        np.take(self.data.xpos, self.objects, axis=0, out=positions, mode="clip")
        for index in self.soft_indices:
            positions[index] = self.data.flexvert_xpos[self.vertex_slices[index]].mean(
                axis=0
            )
        for index in np.flatnonzero(self.active):
            x, y, z = positions[index]
            if z < 0.28 or (y > 1.0 and z < BELT_TOP) or abs(x) > 1.5 or abs(y) > 1.8:
                self._pose[:3] = self.parking[index]
                self._pose[3:] = (1, 0, 0, 0)
                self._place(index, self._pose)
                self.active[index] = False
                self.recycled += 1
        if (
            self.transporting
            and self.data.time >= self.next_spawn
            and not self.active.all()
        ):
            index = self.rng.choice(np.flatnonzero(~self.active))
            occupied = self.active & (
                np.abs(positions[:, 1] - ENTRY_Y)
                < self.radii + self.radii[index] + 0.015
            )
            if not occupied.any():
                face = self.rng.integers(2 if self.soft[index] else 6)
                rotations = (
                    (0, 0, 0),
                    (math.pi, 0, 0),
                    (math.pi / 2, 0, 0),
                    (-math.pi / 2, 0, 0),
                    (0, math.pi / 2, 0),
                    (0, -math.pi / 2, 0),
                )
                pose = self._pose
                self._euler[:2] = rotations[face][:2]
                self._euler[2] = self.rng.uniform(-math.pi, math.pi)
                mujoco.mju_euler2Quat(pose[3:], self._euler, "XYZ")
                mujoco.mju_quat2Mat(self._rotation.ravel(), pose[3:])
                np.abs(self._rotation, out=self._rotation)
                half_width, _, half_height = self._rotation @ self.dimensions[index] / 2
                pose[:3] = (
                    self.rng.uniform(
                        BELT_X - BELT_HALF_WIDTH + half_width + 0.006,
                        BELT_X + BELT_HALF_WIDTH - half_width - 0.006,
                    ),
                    ENTRY_Y,
                    BELT_TOP + half_height + 0.003,
                )
                self._place(index, pose)
                self.active[index] = True
                self.generated += 1
                self.next_spawn = self.data.time + self.spawn_rng.uniform(4.0, 8.0)


def main(argv=None):
    parser = argparse.ArgumentParser(description="LV1 双 DM 夹爪快递翻面工位，仅仿真")
    parser.add_argument("--seed", type=int, help="固定随机种子；默认每次启动随机生成")
    parser.add_argument("--belt-speed", type=float, default=0.06, help="皮带速度，m/s")
    add_viewer_arguments(parser)
    parser.add_argument(
        "--headless", action="store_true", help="无窗口、无 VR，执行有界物流验证"
    )
    parser.add_argument(
        "--duration", type=float, default=60, help="无窗口运行的仿真秒数"
    )
    parser.add_argument(
        "--check-xr", action="store_true", help="无窗口验证本机 XR UDP 协议与夹爪映射"
    )
    parser.add_argument("--auto", action="store_true", help="启用本地 RGB-D 自动分拣")
    parser.add_argument("--auto-log", help="自动分拣 JSONL 日志路径")
    args = parser.parse_args(argv)
    scene = ParcelScene(seed=args.seed, belt_speed=args.belt_speed)
    print(f"seed={scene.seed}")
    if args.check_xr:
        import json

        from playground_lite.scenarios.application_scenarios.parcel_sorting.resources.validation import (
            check_xr,
        )

        print(json.dumps(check_xr(scene)))
        return
    if args.headless:
        if not math.isfinite(args.duration) or args.duration <= 0:
            parser.error("duration 必须为正数")
        automatic = AutomaticSimulation(scene, args.auto_log) if args.auto else None
        try:
            for tick in range(math.ceil(args.duration / scene.model.opt.timestep)):
                if automatic is not None and tick % scene.control_steps == 0:
                    automatic.update()
                if tick % scene.logistics_steps == 0:
                    scene.logistics()
                scene.step()
        finally:
            if automatic is not None:
                print(automatic.close())
        print(
            f"t={scene.data.time:.2f}s generated={scene.generated} recycled={scene.recycled} active={scene.active.sum()} warnings={scene.data.warning.number.tolist()}"
        )
        return
    scene.image_sizes = ((320, 480),)
    run_simulation(scene, args, lambda: AutomaticSimulation(scene, args.auto_log))


if __name__ == "__main__":
    main()
