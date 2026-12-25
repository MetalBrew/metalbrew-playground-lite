import argparse
import json
import xml.etree.ElementTree as ET
from collections import deque
from pathlib import Path
from typing import ClassVar

import mujoco
import numpy as np

from playground_lite.src.scenes.shared.build.robot.runtime import (
    add_viewer_arguments,
    run_simulation,
)
from playground_lite.src.scenes.shared.build.robot.scene import (
    RobotScene,
)
from playground_lite.src.scenes.shared.build.worktable import (
    TABLE_TOP,
    add_worktable,
)

ASSETS = Path(__file__).resolve().parent / "assets"
BASE_X = -0.08
MACHINE_X = 0.57
FLOOR = TABLE_TOP + 0.04175429
SILL = TABLE_TOP + 0.2722 * 0.62
KERNEL_COUNT = 256
WARP_KERNEL_COUNT = 484
KERNEL_SCALE = 30 / 34


def numbers(values):
    return " ".join(map(str, np.asarray(values).ravel()))


def popcorn_spec(seed, *, warp=False, base_x=BASE_X):
    manifest = json.loads((ASSETS / "manifest.json").read_text())
    root = ET.fromstring("""<mujoco>
      <asset>
        <texture name="stripes" type="2d" file="carton_stripes.png"/>
        <texture name="sign" type="2d" file="2554.png"/>
        <material name="carton" texture="stripes" specular=".1" shininess=".05"/>
        <material name="carton_inner" rgba=".96 .91 .8 1" specular=".08" shininess=".03"/>
        <material name="scoop" rgba=".94 .9 .78 1" specular=".08" shininess=".03"/>
        <material name="chrome" rgba=".62 .66 .69 1" metallic=".8" roughness=".3"/>
        <material name="steel" rgba=".48 .51 .54 1" metallic=".65" roughness=".65"/>
        <material name="black" rgba=".045 .047 .05 1" specular=".2"/>
        <material name="glass" rgba=".7 .86 .93 .16" specular=".6" shininess=".85"/>
        <material name="sign" texture="sign" specular=".1"/>
        <material name="lamp" rgba="1 .65 .17 1" emission=".8"/>
        <material name="popcorn" rgba=".98 .88 .63 1" specular=".08" shininess=".05"/>
        <material name="hull" rgba=".57 .29 .065 1" specular=".1"/>
      </asset>
      <worldbody>
        <light pos=".2 0 2.5" dir=".1 0 -1" diffuse=".7 .7 .7"/>
      </worldbody>
    </mujoco>""")
    assets, world = root[0], root[1]
    for texture in assets.findall("texture"):
        texture.set("file", str(ASSETS / texture.attrib["file"]))
    radii = {}
    for name, item in manifest["objects"].items():
        scale = KERNEL_SCALE if name.startswith("kernel_") else 1
        for i, visual in enumerate(item["visuals"]):
            ET.SubElement(
                assets,
                "mesh",
                name=f"{name}_visual_{i}",
                file=str(ASSETS / visual["file"]),
                scale=numbers((scale, scale, scale)),
                inertia="convex",
            )
        for part in item.get("collisions", []):
            if "box" not in part:
                ET.SubElement(
                    assets,
                    "mesh",
                    name=part["name"],
                    vertex=numbers(part["vertices"]),
                    inertia="convex",
                )
        if "collision_vertices" in item:
            size = np.ptp(np.asarray(item["collision_vertices"]), axis=0) * scale
            axis = np.argmax(size)
            radius = np.sqrt(np.prod(np.delete(size, axis))) / 2
            half_length = max(size[axis] / 2 - radius, 0.0005)
            radii[name] = (radius**3 + 1.5 * radius**2 * half_length) ** (1 / 3)

    def add_visuals(body, name, quat=(1, 0, 0, 0)):
        for i, visual in enumerate(manifest["objects"][name]["visuals"]):
            ET.SubElement(
                body,
                "geom",
                name=f"{name}_visual_{i}" if name == "machine" else "",
                type="mesh",
                mesh=f"{name}_visual_{i}",
                material=visual["material"],
                contype="0",
                conaffinity="0",
                mass="0",
                group="1",
                quat=numbers(quat),
            )

    def add_collision(body, part, **properties):
        if "box" in part:
            properties.update(
                type="box",
                pos=numbers(part["box"]["pos"]),
                size=numbers(part["box"]["size"]),
            )
        else:
            properties.update(type="mesh", mesh=part["name"])
        ET.SubElement(body, "geom", name=part["name"], **properties)

    machine = ET.SubElement(
        world, "body", name="machine", pos=f"{MACHINE_X} 0 {TABLE_TOP}"
    )
    add_visuals(machine, "machine")
    for part in manifest["objects"]["machine"]["collisions"]:
        add_collision(
            machine,
            part,
            contype="256",
            conaffinity="1023",
            group="3",
            condim="4",
            friction=".5 .003 .0001",
            solref=".006 1",
            priority="2" if part.get("role") == "floor" else "0",
            solimp=".99 .99 .002",
        )
    for name, pos, mass in (
        ("carton", (0.20, 0.36, TABLE_TOP + 0.002), 0.045),
        ("scoop", (0.18, -0.40, TABLE_TOP + 0.002), 0.14),
    ):
        body = ET.SubElement(world, "body", name=name, pos=numbers(pos))
        if name == "scoop":
            body.set("quat", "0 0 0 1")
        ET.SubElement(body, "freejoint", name=name)
        add_visuals(body, name)
        parts = manifest["objects"][name]["collisions"]
        volume = sum(part["volume_m3"] for part in parts)
        for part in parts:
            add_collision(
                body,
                part,
                contype="128",
                conaffinity="1023",
                group="3",
                mass=str(mass * part["volume_m3"] / volume),
                condim="3",
                priority="2",
                friction=".55 .002 .00005",
                solref=".006 1",
                solimp=".995 .995 .002",
            )

    rng = np.random.default_rng(seed)
    width = 11 if warp else 8
    count = WARP_KERNEL_COUNT if warp else KERNEL_COUNT
    for i in range(count):
        layer, rem = divmod(i, width * width)
        row, col = divmod(rem, width)
        pos = (
            MACHINE_X + (row - (width - 1) / 2) * 0.031,
            (col - (width - 1) / 2) * 0.031,
            FLOOR + 0.022 + layer * 0.032,
        )
        yaw = rng.integers(4) * np.pi / 2
        quat = (np.cos(yaw / 2), 0, 0, np.sin(yaw / 2))
        body = ET.SubElement(world, "body", name=f"popcorn_{i:03}", pos=numbers(pos))
        for axis, vector in enumerate(np.eye(3)):
            ET.SubElement(
                body,
                "joint",
                name=f"popcorn_{i:03}_{axis}",
                type="slide",
                axis=numbers(vector),
                limited="false",
                damping="0",
                armature="0",
                frictionloss="0",
            )
        variant = f"kernel_{rng.integers(5):02}"
        add_visuals(body, variant, quat)
        ET.SubElement(
            body,
            "geom",
            name=f"popcorn_{i:03}_collision",
            type="sphere",
            size=str(radii[variant]),
            contype="512",
            conaffinity="1023",
            group="3",
            mass=".0003",
            condim="3",
            priority="1",
            friction=".55 .002 .00005",
            solref=".016 1",
            solimp=".95 .95 .005",
            margin=".0001",
        )
    spec = mujoco.MjSpec.from_string(ET.tostring(root, encoding="unicode"))
    add_worktable(
        spec,
        "light_gray",
        offset=(base_x, 0, 0),
        contact={
            "contype": 256,
            "conaffinity": 1023,
            "condim": 4,
            "friction": (0.7, 0.005, 0.0001),
            "solref": (0.006, 1),
        },
    )
    return spec


def collision_parts(model, body):
    result = []
    for geom in np.flatnonzero(
        (model.geom_bodyid == body)
        & ((model.geom_contype | model.geom_conaffinity) != 0)
    ):
        item = {
            "type": int(model.geom_type[geom]),
            "pos": model.geom_pos[geom],
            "quat": model.geom_quat[geom],
            "size": model.geom_size[geom],
        }
        if item["type"] == 7:
            mesh = model.geom_dataid[geom]
            start = model.mesh_vertadr[mesh]
            item["vertices"] = model.mesh_vert[start : start + model.mesh_vertnum[mesh]]
        result.append(item)
    return result


class PopcornScene(RobotScene):
    @property
    def excluded_bodies(self):
        return self.popcorn

    def configure_mounts(self, mounts):
        from xml.etree import ElementTree as ET

        ET.SubElement(mounts, "contact-mask", bits="512")
        ET.SubElement(
            mounts, "set", body="held/scoop", effector="hand", pos="0.215 0.023 -0.0582"
        )

    def prepare_export(self):
        if not self.grippers or not self.fixed_scoop:
            return
        for target in (self.model, self.collision.model):
            held = target.body("held/scoop").id
            gripper = target.body("right/dm_right_gripper_base").id
            rotation = np.zeros(9)
            mujoco.mju_quat2Mat(rotation, target.body_quat[gripper])
            target.body_pos[held] = (
                rotation.reshape(3, 3) @ target.body_pos[held]
                + target.body_pos[gripper]
            )
            quaternion = np.zeros(4)
            mujoco.mju_mulQuat(
                quaternion, target.body_quat[gripper], target.body_quat[held]
            )
            target.body_quat[held] = quaternion
        RobotScene.reset(self)

    def export_metadata(self):
        return {
            "particle_bodies": self.popcorn,
            "external_bodies": {
                key: self.model.body(key).id for key in ("held/scoop", "objects/carton")
            },
        }

    def export_resources(self):
        model, data = self.model, self.data
        bodies = {}
        for label in ("objects/machine", "held/scoop", "objects/carton"):
            body = model.body(label).id
            bodies[label] = {
                "pos": data.xpos[body],
                "quat": data.xquat[body],
                "parts": collision_parts(model, body),
                "mass": float(model.body_mass[body]),
            }
        grains = []
        for body in self.popcorn:
            geom = np.flatnonzero(
                (model.geom_bodyid == body) & (model.geom_contype == 512)
            )[0]
            grains.append(
                {
                    "pos": data.xpos[body],
                    "radius": float(model.geom_size[geom, 0]),
                    "mass": float(model.body_mass[body]),
                }
            )
        tabletop = model.geom("objects/tabletop")
        return {
            "grains": {
                "bodies": bodies,
                "grains": grains,
                "tabletop": {"pos": tabletop.pos, "size": tabletop.size},
            }
        }

    title = "Popcorn scooping | manual simulation"
    wrist_home_offset = (-0.245, 0, 0.105)
    instructions = (
        "Drag wrist targets | J/K: left/right grip | F: native camera\n"
        "R: XR reference | Space: pause | H: open grippers\n"
        "P: reset popcorn | O: reset objects | Backspace: reset all | Q: quit"
    )
    logistics_steps = 10
    action_labels: ClassVar[dict[int, str]] = {80: "重置爆米花"}

    def configure_viewer(self, viewer):
        viewer.opt.geomgroup[3] = 0
        for flag in (
            mujoco.mjtVisFlag.mjVIS_CONTACTPOINT,
            mujoco.mjtVisFlag.mjVIS_CONTACTFORCE,
        ):
            viewer.opt.flags[flag] = False
        viewer.cam.type = mujoco.mjtCamera.mjCAMERA_FIXED
        viewer.cam.fixedcamid = self.model.camera("head_left_camera").id

    def toggle_camera(self, viewer):
        viewer.opt.flags[mujoco.mjtVisFlag.mjVIS_CONTACTFORCE] = False
        fixed = viewer.cam.type != mujoco.mjtCamera.mjCAMERA_FIXED
        viewer.cam.type = (
            mujoco.mjtCamera.mjCAMERA_FIXED if fixed else mujoco.mjtCamera.mjCAMERA_FREE
        )
        viewer.cam.fixedcamid = self.model.camera("head_left_camera").id
        if not fixed:
            viewer.cam.lookat[:] = (0.42, 0, 1.0)
            viewer.cam.distance, viewer.cam.azimuth, viewer.cam.elevation = (
                2.1,
                140,
                -25,
            )

    def viewer_keys(self, viewer):
        keys = {80: self.reset_popcorn}
        if viewer.native is not None:
            keys[70] = lambda: self.toggle_camera(viewer)
        return keys

    def viewer_text(self):
        physics = (
            "MuJoCo" if self.grains is None else f"Warp DEM ({self.grains.device})"
        )
        return (
            f"Scoop: {'fixed to right gripper' if self.fixed_scoop else 'free'} | Particles: {physics}\n"
            f"In carton: {self.filled()} / {self.kernel_count} | Recycled: {self.recycled}"
        )

    def __init__(
        self,
        seed=7,
        *,
        fixed_scoop=True,
        particle_physics="mujoco",
        particle_device=None,
        base_x=BASE_X,
        grippers=True,
    ):
        self.seed = seed
        self.warp = particle_physics == "warp"
        self.kernel_count = WARP_KERNEL_COUNT if self.warp else KERNEL_COUNT
        self.grains = None
        self.fixed_scoop = fixed_scoop
        self.returning = deque(maxlen=self.kernel_count)
        self.pending = np.zeros(self.kernel_count, dtype=bool)
        self.drop_slot = 0
        self.recycled = 0
        self.next_drop = 0.0
        super().__init__(
            grippers=grippers,
            environment=popcorn_spec(seed, warp=self.warp, base_x=base_x),
            base_x=base_x,
            object_names=["carton"] if fixed_scoop else ["scoop", "carton"],
            body_attachments=(
                (
                    "scoop",
                    "right_wrist_pitch_link",
                    "held/",
                    (0.215, -0.023 if grippers else 0.023, -0.0582),
                    (0, 0, 0, 1),
                ),
            )
            if fixed_scoop
            else (),
        )
        self.model.opt.integrator = mujoco.mjtIntegrator.mjINT_DISCRETE
        self.control_steps = 4
        self.control_dt = self.control_steps * self.model.opt.timestep
        self.model.opt.ls_iterations = 10
        self.model.opt.solver = mujoco.mjtSolver.mjSOL_NEWTON
        self.model.opt.iterations = 30
        self.model.opt.tolerance = 1e-6
        self.model.opt.impratio = 1
        self.model.geom_conaffinity[self.model.geom_contype != 0] |= 512
        self.model.vis.map.force = 0.002 * self.model.stat.meanmass
        self.model.vis.scale.forcewidth = 0.0005 / self.model.stat.meansize
        self.model.vis.scale.contactwidth = 0.0015 / self.model.stat.meansize
        self.model.vis.scale.contactheight = 0.00075 / self.model.stat.meansize
        self.model.vis.quality.shadowsize = 2048
        self.data = mujoco.MjData(self.model)
        mujoco.mju_threadpool(self.data, 2)
        self.joint_speed[len(self.controlled_q) :] = 2
        super().reset()
        self.popcorn = np.array(
            [
                self.model.body(f"objects/popcorn_{i:03}").id
                for i in range(self.kernel_count)
            ]
        )
        joints = self.model.body_jntadr[self.popcorn, None] + np.arange(3)
        self.particle_q = self.model.jnt_qposadr[joints]
        self.particle_v = self.model.jnt_dofadr[joints]
        self.particle_origins = self.model.body_pos[self.popcorn].copy()
        self.carton = self.model.body("objects/carton").id
        self.scoop = self.model.body(
            "held/scoop" if fixed_scoop else "objects/scoop"
        ).id
        self.tools = np.array((self.scoop, self.carton))
        self.object_qrows = self.object_q.reshape(-1, 7)
        self.object_vrows = self.object_v.reshape(-1, 6)
        self.drop_points = np.array(
            [
                (MACHINE_X + x, y, FLOOR + 0.205)
                for x in np.linspace(-0.15, 0.15, 7)
                for y in np.linspace(-0.15, 0.15, 7)
            ]
        )
        self.drop_delta = np.zeros((len(self.drop_points), self.kernel_count, 3))
        self.drop_distances = np.zeros((len(self.drop_points), self.kernel_count))
        self.tool_delta = np.zeros((len(self.drop_points), len(self.tools), 3))
        self.tool_distances = np.zeros((len(self.drop_points), len(self.tools)))
        self.tool_clearance = np.square((0.17, 0.15))
        self.drop_free = np.zeros(len(self.drop_points), dtype=bool)
        self.drop_clear = np.zeros_like(self.drop_distances, dtype=bool)
        self.tool_clear = np.zeros_like(self.tool_distances, dtype=bool)
        self.particle_positions = np.zeros((self.kernel_count, 3))
        if self.warp:
            from .granular import (
                GranularParticles,
            )

            self.grains = GranularParticles(
                self.model,
                self.data,
                self.popcorn,
                self.model.opt.timestep,
                particle_device or "cpu",
            )
            particle_geoms = np.isin(self.model.geom_bodyid, self.popcorn)
            self.model.geom_contype[particle_geoms] = 0
            self.model.geom_conaffinity[particle_geoms] = 0
            self.model.body_gravcomp[self.popcorn] = 1

    def reset(self):
        super().reset()
        self.returning.clear()
        self.pending.fill(False)
        self.drop_slot = self.recycled = 0
        self.next_drop = self.data.time
        if self.grains is not None:
            self.grains.reset()

    def step(self):
        super().step()
        mujoco.mj_kinematics(self.model, self.data)
        if self.grains is None:
            return
        positions, velocities = self.grains.step()
        if not (np.isfinite(positions).all() and np.isfinite(velocities).all()):
            raise RuntimeError("爆米花接触求解产生无效状态，已停止仿真")
        np.subtract(positions, self.particle_origins, out=self.particle_positions)
        self.data.qpos[self.particle_q] = self.particle_positions
        self.data.qvel[self.particle_v] = velocities
        mujoco.mj_kinematics(self.model, self.data)
        mujoco.mj_comPos(self.model, self.data)

    def reset_objects(self):
        self.place(self.objects, self.object_q, self.object_v, self.home[self.object_q])
        self.reset_popcorn()

    def reset_popcorn(self):
        self.place(
            self.popcorn,
            self.particle_q,
            self.particle_v,
            self.home[self.particle_q],
        )
        self.returning.clear()
        self.pending.fill(False)
        self.next_drop = self.data.time
        self.drop_slot = self.recycled = 0
        mujoco.mj_forward(self.model, self.data)

    def place(self, bodies, q, v, pose):
        super().place(bodies, q, v, pose)
        mujoco.mj_kinematics(self.model, self.data)
        if self.grains is not None:
            self.grains.reset(bodies)

    def logistics(self):
        positions = self.data.xpos[self.objects]
        for index in range(len(self.objects)):
            if positions[index, 2] < 0.12:
                self.place(
                    self.objects[index],
                    self.object_qrows[index],
                    self.object_vrows[index],
                    self.home[self.object_qrows[index]],
                )
        occupied = self.data.xpos[self.popcorn]
        for index in np.flatnonzero((occupied[:, 2] < 0.05) & ~self.pending):
            self.returning.append(index)
            self.pending[index] = True
        if self.returning and self.data.time >= self.next_drop:
            np.subtract(
                self.drop_points[:, None, :], occupied[None, :, :], out=self.drop_delta
            )
            np.einsum(
                "ijk,ijk->ij", self.drop_delta, self.drop_delta, out=self.drop_distances
            )
            np.greater(self.drop_distances, 0.05**2, out=self.drop_clear)
            np.all(self.drop_clear, axis=1, out=self.drop_free)
            np.subtract(
                self.drop_points[:, None, :],
                self.data.xipos[self.tools][None, :, :],
                out=self.tool_delta,
            )
            np.einsum(
                "ijk,ijk->ij", self.tool_delta, self.tool_delta, out=self.tool_distances
            )
            np.greater(self.tool_distances, self.tool_clearance, out=self.tool_clear)
            self.drop_free &= self.tool_clear.all(axis=1)
            available = np.flatnonzero(self.drop_free)
            if available.size:
                start = np.searchsorted(available, self.drop_slot)
                slot = available[start if start < available.size else 0]
                index = self.returning.popleft()
                self.place(
                    self.popcorn[index],
                    self.particle_q[index],
                    self.particle_v[index],
                    self.drop_points[slot] - self.particle_origins[index],
                )
                self.pending[index] = False
                self.recycled += 1
                self.drop_slot = (slot + 1) % len(self.drop_points)
                self.next_drop = self.data.time + 0.06

    def filled(self):
        points = (
            self.data.xpos[self.popcorn] - self.data.xpos[self.carton]
        ) @ self.data.xmat[self.carton].reshape(3, 3)
        half_width = 0.034 + np.clip(points[:, 2] / 0.1765, 0, 1) * 0.019
        return np.count_nonzero(
            (np.abs(points[:, :2]) < half_width[:, None]).all(axis=1)
            & (points[:, 2] > 0.005)
            & (points[:, 2] < 0.1765)
        )


def create_scene(grippers):
    return PopcornScene(grippers=grippers, seed=7, base_x=-0.14)


def main(argv=None):
    parser = argparse.ArgumentParser(description="爆米花铲取 · LV1 双夹爪手动仿真")
    parser.add_argument("--seed", type=int, default=7)
    add_viewer_arguments(parser)
    parser.add_argument(
        "--particle-physics", choices=("mujoco", "warp"), default="mujoco"
    )
    parser.add_argument("--particle-device", help="颗粒计算设备，例如 cpu 或 cuda:0")
    parser.add_argument("--free-scoop", action="store_true", help="恢复铲子的自由抓取")
    args = parser.parse_args(argv)
    scene = PopcornScene(
        args.seed,
        fixed_scoop=not args.free_scoop,
        particle_physics=args.particle_physics,
        particle_device=args.particle_device,
    )
    run_simulation(scene, args)


if __name__ == "__main__":
    main()
