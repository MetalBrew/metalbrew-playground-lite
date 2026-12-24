import argparse
import json
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco
import numpy as np

from ...shared.build.robot.runtime import add_viewer_arguments, run_simulation
from ...shared.build.robot.scene import RobotScene
from ...shared.build.worktable import TABLE_TOP, add_worktable
from ...shared.build.wuji_hand import wuji_finger_geoms
from .layout import LayoutSampler
from .observation import CAPTURE_HZ, HEIGHT, WIDTH, CameraFeed

ASSETS = Path(__file__).resolve().parent / "geometry"
SHAPES = ("circle", "triangle", "square", "rectangle", "oval")
BOARD_POSITION = np.array((0.48, 0, TABLE_TOP))
PUZZLE_SCALE = 0.85
HEIGHT_TOLERANCE = 0.0015 * PUZZLE_SCALE
SETTLE_TIME = 0.3


def numbers(values):
    return " ".join(map(str, np.asarray(values).ravel()))


def contains(points, polygon, tolerance=0.0002 * PUZZLE_SCALE):
    edges = np.roll(polygon, -1, axis=0) - polygon
    delta = points[:, None, :] - polygon
    cross = edges[:, 0] * delta[:, :, 1] - edges[:, 1] * delta[:, :, 0]
    return bool(np.all(cross >= -tolerance * np.linalg.norm(edges, axis=1)))


def tangram_spec(manifest):
    root = ET.fromstring("""<mujoco>
      <asset>
        <texture name="wood" type="2d"/>
        <material name="wood" texture="wood" texrepeat="1 1" specular=".06" shininess=".08"/>
      </asset>
      <worldbody>
        <light pos=".3 0 2.5" dir=".1 0 -1" diffuse=".35 .35 .35"/>
      </worldbody>
    </mujoco>""")
    assets, world = root
    assets[0].set("file", str(ASSETS / "wood.png"))
    for name in SHAPES:
        ET.SubElement(
            assets,
            "material",
            name=name,
            rgba=numbers(manifest["objects"][name]["rgba"]),
            specular=".04",
            shininess=".08",
        )
    for name, item in manifest["objects"].items():
        board = name == "base_tray"
        position = (
            BOARD_POSITION if board else BOARD_POSITION + item["target_position_m"]
        )
        body = ET.SubElement(world, "body", name=name, pos=numbers(position))
        if board:
            body.set("mocap", "true")
            half_size = np.asarray(manifest["board_size_m"]) / 2
            half_size[2] = manifest["floor_height_m"] / 2
            ET.SubElement(
                body,
                "geom",
                name="tray_floor",
                type="box",
                size=numbers(half_size),
                pos=f"0 0 {half_size[2]}",
                group="3",
                contype="256",
                conaffinity="511",
                friction=".6 .005 .0001",
                condim="4",
                solref=".006 1",
            )
        else:
            ET.SubElement(body, "freejoint", name=name)
        for i, visual in enumerate(item["visuals"]):
            mesh = f"{name}_visual_{i}"
            ET.SubElement(
                assets,
                "mesh",
                name=mesh,
                file=str(ASSETS / visual["file"]),
                inertia="shell",
            )
            ET.SubElement(
                body,
                "geom",
                type="mesh",
                mesh=mesh,
                material=visual["material"],
                contype="0",
                conaffinity="0",
                mass="0",
                group="1",
            )
        for i, vertices in enumerate(item["collisions"]):
            mesh = f"{name}_collision_{i}"
            ET.SubElement(assets, "mesh", name=mesh, vertex=numbers(vertices))
            ET.SubElement(
                body,
                "geom",
                name=mesh,
                type="mesh",
                mesh=mesh,
                group="3",
                contype="256" if board else "128",
                conaffinity="511",
                density=str(item.get("density_kg_m3", 650)),
                condim="4",
                friction=".7 .008 .0001",
                solref=".006 1",
                solimp=".99 .995 .001",
                margin=".0001",
            )
    spec = mujoco.MjSpec.from_string(ET.tostring(root, encoding="unicode"))
    add_worktable(
        spec,
        "light_gray",
        contact={
            "contype": 256,
            "conaffinity": 511,
            "condim": 4,
            "friction": (0.7, 0.005, 0.0001),
            "solref": (0.006, 1),
        },
    )
    return spec


class TangramScene(RobotScene):
    shape_names = SHAPES
    title = "Tangram | five-shape wooden puzzle"
    instructions = (
        "Drag wrist targets | J/K: left/right grip | Space: pause | H: open\n"
        "O: new layout | Backspace: reset all | R: XR reference | Q: quit"
    )
    logistics_steps = 25

    def __init__(
        self,
        *,
        assembled=False,
        seed=None,
        orientation="mixed",
        grippers=True,
    ):
        self.manifest = json.loads((ASSETS / "manifest.json").read_text())
        super().__init__(
            grippers=grippers,
            environment=tangram_spec(self.manifest),
            object_names=SHAPES,
        )
        self.board = self.model.body("objects/base_tray").id
        self.board_mocap = int(self.model.body_mocapid[self.board])
        self.floor_geom = self.model.geom("objects/tray_floor").id
        self.plate_geoms = {
            self.model.geom(f"objects/{name}_collision_{j}").id
            for name in SHAPES
            for j in range(self.manifest["objects"][name]["plate_collision_count"])
        }
        self.targets = np.array(
            [self.manifest["objects"][name]["target_position_m"] for name in SHAPES]
        )
        self.footprints = [
            np.asarray(self.manifest["objects"][name]["footprint_m"]) for name in SHAPES
        ]
        self.sockets = [
            np.asarray(self.manifest["objects"][name]["socket_polygon_m"])
            for name in SHAPES
        ]
        self.piece_q = self.object_q.reshape(5, 7)
        self.piece_v = self.object_v.reshape(5, 6)
        self.finger_contact_masks = np.zeros((self.model.ngeom, 2, 2), dtype=bool)
        for side, name in enumerate(("left", "right")):
            for finger, part in enumerate(("left_finger", "right_finger")):
                prefix = f"{name}/dm_{name}_gripper_{part}"
                for geom in range(self.model.ngeom):
                    label = self.model.geom(geom).name or ""
                    self.finger_contact_masks[geom, side, finger] = (
                        label == f"{prefix}_collision"
                        or label.startswith(f"{prefix}_shank_")
                    )
        if not self.grippers:
            for side, name in enumerate(("left", "right")):
                for finger, part in enumerate(("thumb_", "index_finger_")):
                    geoms = wuji_finger_geoms(self.model, name, part)
                    self.finger_contact_masks[geoms, side, finger] = True
        self.object_lookup = {int(body): i for i, body in enumerate(self.objects)}
        self.grasp_contacts = np.zeros((5, 2, 2), dtype=bool)
        self.floor_contacts = np.zeros(5, dtype=bool)
        self.stable_since = np.full(5, np.nan)
        self.status = ["on_table"] * 5
        self.observer = None
        self.model.vis.global_.offwidth = WIDTH
        self.model.vis.global_.offheight = HEIGHT
        self.model.vis.headlight.ambient[:] = 0.4
        self.model.vis.headlight.diffuse[:] = 0.3
        self.model.vis.headlight.specular[:] = 0.15
        self.model.light_diffuse[0] = 0.35
        self.model.light_specular[:] = 0.15
        self.model.vis.map.znear = 0.005 / self.model.stat.extent
        self.model.vis.map.zfar = 5 / self.model.stat.extent
        self.seed = (
            int(np.random.SeedSequence().generate_state(1)[0]) if seed is None else seed
        )
        self.sampler = LayoutSampler(
            self.manifest,
            SHAPES,
            self.seed,
            assembled=assembled,
            orientation=orientation,
        )
        self.layout = self.sampler.sample()
        self.apply_layout(self.layout)

    def export_metadata(self):
        model = self.model
        meta = {
            "board": self.board,
            "board_mocap": self.board_mocap,
            "targets_pieces": self.targets,
            "footprints": self.footprints,
            "sockets": self.sockets,
            "piece_v": self.piece_v,
            "finger_masks": self.finger_contact_masks,
            "floor_geom": self.floor_geom,
            "plate_geoms": sorted(self.plate_geoms),
            "body_geoms": model.geom_bodyid,
        }
        if not self.sampler.assembled:
            meta["layouts"] = [
                {"board": layout.board, "pieces": layout.pieces, "index": layout.index}
                for layout in (self.sampler.sample() for _ in range(20))
            ]
        return meta

    def configure_viewer(self, viewer):
        viewer.cam.type = mujoco.mjtCamera.mjCAMERA_FREE
        viewer.cam.lookat[:] = (0.38, 0, 0.87)
        viewer.cam.distance, viewer.cam.azimuth, viewer.cam.elevation = 1.65, 145, -45
        viewer.opt.geomgroup[3] = 0

    def viewer_text(self):
        sensor = ""
        if self.observer is not None:
            sensor = (
                f"\nCameras: {self.observer.error}"
                if self.observer.error
                else f"\nCameras: {WIDTH}x{HEIGHT} | {CAPTURE_HZ} Hz"
            )
        return (
            f"Placed: {self.status.count('placed')} / 5\n"
            + "\n".join(f"{name}: {state}" for name, state in zip(SHAPES, self.status))
            + f"\nLayout: {self.layout.index} | Seed: {self.seed}"
            + sensor
        )

    def viewer_images(self):
        observation = self.observer.latest if self.observer is not None else None
        if observation is None:
            return -1, []
        return observation.sequence, [
            (mujoco.MjrRect(12 + i * 332, 12, 320, 240), frame[::2, ::2])
            for i, frame in enumerate(observation.images)
        ]

    def reset(self):
        self.request_layout(True)

    def reset_objects(self):
        self.request_layout(False)

    def request_layout(self, reset_robot):
        if reset_robot:
            super().reset()
        self.apply_layout(self.sampler.sample())

    def apply_layout(self, layout):
        self.layout = layout
        self.data.mocap_pos[self.board_mocap] = layout.board[:3]
        self.data.mocap_quat[self.board_mocap] = layout.board[3:]
        self.place(self.objects, self.object_q, self.object_v, layout.pieces.ravel())
        mujoco.mj_forward(self.model, self.data)
        self.stable_since.fill(np.nan)
        self.update_placement()
        if self.observer is not None:
            self.observer.invalidate()

    def logistics(self):
        mujoco.mj_kinematics(self.model, self.data)
        self.update_placement()
        if self.observer is not None:
            self.observer.submit(self.data)

    def update_placement(self):
        self.grasp_contacts.fill(False)
        self.floor_contacts.fill(False)
        for contact in self.data.contact:
            for geom, other in (
                (contact.geom1, contact.geom2),
                (contact.geom2, contact.geom1),
            ):
                index = self.object_lookup.get(int(self.model.geom_bodyid[geom]))
                if index is not None and contact.dist <= 0.0005:
                    self.grasp_contacts[index] |= self.finger_contact_masks[other]
                    if geom in self.plate_geoms and other == self.floor_geom:
                        self.floor_contacts[index] = True
        origin = self.data.xpos[self.board]
        board_rotation = self.data.xmat[self.board].reshape(3, 3)
        for i in range(len(SHAPES)):
            body = self.objects[i]
            position = board_rotation.T @ (self.data.xpos[body] - origin)
            relative_rotation = board_rotation.T @ self.data.xmat[body].reshape(3, 3)
            delta = position - self.targets[i]
            xy_error = float(np.linalg.norm(delta[:2]))
            tilt = float(np.arccos(np.clip(relative_rotation[2, 2], -1, 1)))
            footprint = self.footprints[i] @ relative_rotation[:, :2].T + position
            inside = contains(footprint[:, :2], self.sockets[i])
            speed = np.linalg.norm(self.data.qvel[self.piece_v[i, :3]])
            spin = np.linalg.norm(self.data.qvel[self.piece_v[i, 3:]])
            held = self.grasp_contacts[i].all(axis=1)
            aligned = (
                inside
                and np.max(np.abs(footprint[:, 2] - self.targets[i, 2]))
                <= HEIGHT_TOLERANCE
                and self.floor_contacts[i]
            )
            stable = aligned and speed < 0.01 and spin < 0.1 and not held.any()
            if stable:
                if np.isnan(self.stable_since[i]):
                    self.stable_since[i] = self.data.time
            else:
                self.stable_since[i] = np.nan
            settled = stable and self.data.time - self.stable_since[i] >= SETTLE_TIME
            bottom = float(footprint[:, 2].min())
            if position[2] < -0.04:
                status = "dropped"
            elif held.any():
                status = "held"
            elif tilt > np.pi / 2:
                status = "flipped"
            elif aligned:
                status = "placed" if settled else "settling"
            elif (
                xy_error < 0.03 * PUZZLE_SCALE and abs(delta[2]) < 0.025 * PUZZLE_SCALE
            ):
                status = "misaligned"
            elif bottom < self.manifest["board_size_m"][
                2
            ] + 0.015 * PUZZLE_SCALE and any(
                j != i and contains(position[None, :2], socket)
                for j, socket in enumerate(self.sockets)
            ):
                status = "wrong_slot"
            elif bottom > self.manifest["board_size_m"][2] + 0.025 * PUZZLE_SCALE:
                status = "lifted"
            elif bottom < 0.006 * PUZZLE_SCALE:
                status = "on_table"
            else:
                status = "on_board"
            self.status[i] = status

    def close(self):
        if self.observer is not None:
            self.observer.close()


def create_scene(grippers):
    return TangramScene(grippers=grippers, seed=7)


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="七巧板五形拼接 · 双末端相机夹爪 XR 仿真"
    )
    add_viewer_arguments(parser)
    parser.add_argument("--assembled", action="store_true", help="从全部入槽的状态开始")
    parser.add_argument("--seed", type=int, help="布局随机种子，用于复现实验")
    parser.add_argument(
        "--orientation", choices=("mixed", "upright", "inverted"), default="mixed"
    )
    args = parser.parse_args(argv)
    scene = TangramScene(
        assembled=args.assembled, seed=args.seed, orientation=args.orientation
    )
    scene.observer = CameraFeed(scene.model)
    scene.image_sizes = ((320, 240), (320, 240))
    try:
        scene.observer.start(scene.data)
        run_simulation(scene, args)
    finally:
        scene.close()


if __name__ == "__main__":
    main()
