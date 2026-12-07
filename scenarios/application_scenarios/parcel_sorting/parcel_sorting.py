import argparse
import io
import math
import xml.etree.ElementTree as ET
from typing import ClassVar

import mujoco
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial.transform import Rotation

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
from playground_lite.scenarios.application_scenarios.parcel_sorting.conveyor import (
    LENGTH,
    ROTATION,
    SPAWN_RANGE,
    add_conveyor,
    path_pose,
    surface_fields,
)

POOL_SIZE = 6
BELT_TOP = 0.80
BELT_X = 0.36
BELT_HALF_WIDTH = 0.16
ENTRY_Y = -0.79
LABEL_SIZE = (0.036 * 0.64 * 3, 0.036 * 0.6 * 2)
GRID = (5, 5, 3)
CELLS = (2, 2, 1)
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
        radius="0.004",
        rgba="0.49 0.5 0.52 0",
    )
    ET.SubElement(flex, "elasticity", young="14000", poisson="0.2", damping="0.08")
    ET.SubElement(
        flex,
        "contact",
        contype="128",
        conaffinity="511",
        condim="4",
        friction="1.2 0.01 0.0001",
        solref="0.006 1",
        solimp="0.99 0.999 0.001",
        selfcollide="none",
    )


def pillow_points(points, size):
    shaped = np.array(points, dtype=float, copy=True)
    x, y = points[:, 0], points[:, 1]
    bulge = np.maximum((1 - x * x) * (1 - y * y), 0) ** 0.45
    shaped[:, 2] *= 0.22 + 0.78 * bulge
    shaped[:, :2] *= (0.97 + 0.03 * np.sqrt(1 - points[:, 2] ** 2))[:, None]
    return shaped * size / 2


def pillow_surface(size):
    vertices, faces = [], []
    resolution = (17, 13, 7)
    for axis in range(3):
        u, v = (axis + 1) % 3, (axis + 2) % 3
        for sign in (-1, 1):
            a, b = np.meshgrid(
                np.linspace(-1, 1, resolution[u]),
                np.linspace(-1, 1, resolution[v]),
            )
            points = np.zeros((a.size, 3))
            points[:, axis], points[:, u], points[:, v] = sign, a.ravel(), b.ravel()
            offset = sum(len(part) for part in vertices)
            vertices.append(pillow_points(points, size))
            grid = np.arange(a.size).reshape(a.shape) + offset
            first, second = grid[:-1, :-1].ravel(), grid[:-1, 1:].ravel()
            third, fourth = grid[1:, 1:].ravel(), grid[1:, :-1].ravel()
            triangles = np.column_stack(
                (first, second, third, first, third, fourth)
            ).reshape(-1, 3)
            faces.append(triangles if sign > 0 else triangles[:, ::-1])
    vertices, indices = np.unique(
        np.vstack(vertices).round(12), axis=0, return_inverse=True
    )
    return vertices, indices[np.vstack(faces)]


def shape_bag(spec, name, size):
    flex = spec.flex(name)
    points = np.array(flex.vert).reshape(-1, 3)
    flex.vert = pillow_points(points / (size / 2), size).ravel()
    vertices, faces = pillow_surface(size)
    texcoords = vertices[:, :2] / TEXTURE_SPAN + 0.5
    origin = spec.body(flex.vertbody[0]).pos
    skin = spec.add_skin(
        name=f"{name}_skin",
        material="bag_material" if name.endswith("04") else "bag_light_material",
    )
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


def parcel_spec(dimensions, masses, soft, layout, parking_y):
    root = ET.fromstring(f"""<mujoco><worldbody>
      <light pos="0 0 3" dir="0 0 -1" diffuse=".7 .7 .7"/>
      <geom name="parking" type="box" pos="3.4 {parking_y} -.025" size="1.4 .12 .025" rgba=".4 .4 .4 1"/>
      <camera name="auto_sort_camera" pos="0.75 0 2.0" xyaxes="{_camera_axes((0.75, 0, 2.0), (0.5, 0, 0.80))}" fovy="50" resolution="640 480"/>
    </worldbody></mujoco>""")
    world = root[0]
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
        rgba="1 1 1 1",
        specular="0.15",
        shininess="0.1",
    )
    ET.SubElement(
        assets,
        "material",
        name="bag_light_material",
        texture="bag_texture",
        rgba="0.78 0.88 1 1",
        roughness="0.8",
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
            pos=f"{2.1 + i * 0.2} {parking_y} {size[2] / 2 + 0.001}",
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
            rgba=(".66 .46 .27 1", ".73 .53 .32 1", ".53 .36 .23 1", ".77 .65 .47 1")[
                i
            ],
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
    layout(spec)
    return spec


class ParcelWorkstation(BasicOperationScene):
    def __init__(self, *, seed, layout, parking_y, grippers=True):
        if seed is None:
            seed = int(np.random.SeedSequence().generate_state(1)[0])
        self.seed = seed
        rng = np.random.default_rng(seed)
        self.dimensions = rng.uniform(
            (0.08, 0.105, 0.135), (0.10, 0.125, 0.16), (POOL_SIZE, 3)
        )
        for size in self.dimensions:
            rng.shuffle(size)
        self.soft = np.arange(POOL_SIZE) >= 4
        self.dimensions[self.soft] = rng.uniform(
            (0.15, 0.11, 0.050), (0.19, 0.14, 0.060), (self.soft.sum(), 3)
        )
        self.radii = np.linalg.norm(self.dimensions, axis=1) / 2
        self.masses = self.dimensions.prod(axis=1) * rng.uniform(600, 800, POOL_SIZE)
        self.masses[self.soft] = rng.uniform(0.45, 0.6, self.soft.sum())
        super().__init__(
            grippers=grippers,
            position_servos=True,
            environment=parcel_spec(
                self.dimensions, self.masses, self.soft, layout, parking_y
            ),
            object_names=[f"parcel_{i:02}" for i in np.flatnonzero(~self.soft)],
        )
        self.tune_position_servos()
        self.model.opt.solver = mujoco.mjtSolver.mjSOL_NEWTON
        self.model.geom_solref[self.model.geom_contype >= 128] = (0.006, 1)
        self.model.geom_solimp[self.model.geom_contype >= 128] = (
            0.99,
            0.9999,
            0.0001,
            0.5,
            2,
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


class ParcelScene(ParcelWorkstation):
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

    def __init__(self, *, seed=None, belt_speed=0.06, grippers=True):
        if not math.isfinite(belt_speed) or not 0 < belt_speed <= 0.2:
            raise ValueError("皮带速度必须在 (0, 0.2] m/s 内")
        self.belt_speed = belt_speed
        super().__init__(seed=seed, layout=add_conveyor, parking_y=2, grippers=grippers)
        self.belt = self.model.geom("objects/belt").id
        names = [
            self.model.geom(i).name
            for i in range(self.model.ngeom)
            if self.model.geom(i).name.startswith(
                ("objects/belt_curve_", "objects/belt_ramp")
            )
        ]
        self.belts = np.array(
            [self.belt, *[self.model.geom(name).id for name in names]]
        )
        directions = [
            ROTATION[:, 0],
            *[
                None if "curve" in name else path_pose(LENGTH)[1][:, 0]
                for name in names
            ],
        ]
        self.belt_fields = surface_fields(self.model, self.data, self.belts, directions)
        self.active = np.zeros(POOL_SIZE, dtype=bool)
        self.generated = self.recycled = 0
        self.next_spawn = 0.0
        self.transporting = True
        self.parcel_generation = 0
        self.reset_parcels()
        self.set_belt(True)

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
        self.active[:] = True
        self.generated, self.recycled = POOL_SIZE, 0
        self.next_spawn = self.data.time
        distances = np.linspace(*SPAWN_RANGE, POOL_SIZE)
        self.rng.shuffle(distances)
        for index, distance in enumerate(distances):
            self._on_belt(index, distance + self.rng.uniform(-0.06, 0.06))
        mujoco.mj_forward(self.model, self.data)

    def set_belt(self, running):
        self.transporting = running
        self.model.geom_surfacevel[self.belts] = self.belt_fields * (
            self.belt_speed if running else 0
        )

    def _on_belt(self, index, distance):
        origin, rotation = path_pose(distance, self.rng.uniform(-0.09, 0.09))
        faces = (
            (0, 0, 0),
            (np.pi, 0, 0),
            (np.pi / 2, 0, 0),
            (-np.pi / 2, 0, 0),
            (0, np.pi / 2, 0),
            (0, -np.pi / 2, 0),
        )
        face = faces[self.rng.integers(2 if self.soft[index] else 6)]
        local = (
            Rotation.from_euler("z", self.rng.uniform(-np.pi, np.pi)).as_matrix()
            @ Rotation.from_euler("XYZ", face).as_matrix()
        )
        height = np.abs(local[2]) @ self.dimensions[index] / 2
        self._pose[:3] = origin + rotation[:, 2] * (height + 0.008)
        mujoco.mju_mat2Quat(self._pose[3:], (rotation @ local).ravel())
        self._place(index, self._pose)

    def logistics(self):
        positions = self.positions
        np.take(self.data.xpos, self.objects, axis=0, out=positions, mode="clip")
        for index in self.soft_indices:
            positions[index] = self.data.flexvert_xpos[self.vertex_slices[index]].mean(
                axis=0
            )
        for index in np.flatnonzero(self.active):
            x, y, z = positions[index]
            if z < 0.2 or abs(x) > 3.3 or abs(y) > 2.5:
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
            for _ in range(32):
                distance = self.spawn_rng.uniform(*SPAWN_RANGE)
                entry = path_pose(distance)[0]
                occupied = self.active & (
                    np.linalg.norm(positions - entry, axis=1)
                    < self.radii + self.radii[index] + 0.12
                )
                if occupied.any():
                    continue
                self._on_belt(index, distance)
                self.active[index] = True
                self.generated += 1
                break
            self.next_spawn = self.data.time + 0.25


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
