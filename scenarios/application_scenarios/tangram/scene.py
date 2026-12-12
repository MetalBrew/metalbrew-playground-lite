import argparse
import json
import xml.etree.ElementTree as ET
from functools import partial
from pathlib import Path

import mujoco
import numpy as np

from playground_lite.scenarios.application_scenarios.basic_operation.runtime import (
    add_viewer_arguments,
    run_simulation,
)
from playground_lite.scenarios.application_scenarios.basic_operation.scene import (
    BasicOperationScene,
)
from playground_lite.scenarios.application_scenarios.tangram.layout import LayoutSampler
from playground_lite.scenarios.application_scenarios.tangram.observation import (
    CAPTURE_HZ,
    FOVY,
    HEIGHT,
    WIDTH,
    CameraFeed,
    configure_cameras,
)
from playground_lite.scenarios.application_scenarios.worktable import (
    TABLE_TOP,
    add_worktable,
)

from ..barcode_scanner import wuji_finger_geoms

ASSETS = Path(__file__).resolve().parent / "assets"
SHAPES = ("circle", "triangle", "square", "rectangle", "oval")
BOARD_POSITION = np.array((0.48, 0, TABLE_TOP))
PUZZLE_SCALE = 0.85
HEIGHT_TOLERANCE = 0.0015 * PUZZLE_SCALE
SETTLE_TIME = 0.3
TAG_EDGE = 0.024
TRAY_MARGIN = 0.018
TRAY_TAGS = ((-0.114, -0.173), (-0.114, 0.173), (0.114, -0.173), (0.114, 0.173))
CAP_BLEND_HEIGHT = 0.012


def add_tag(assets, body, tag_id, center):
    from cv2 import aruco

    name = f"april_tag_{tag_id}"
    bitmap = np.pad(
        aruco.generateImageMarker(
            aruco.getPredefinedDictionary(aruco.DICT_APRILTAG_16h5), tag_id, 64
        ),
        8,
        constant_values=255,
    )
    marked = np.repeat(bitmap[:, :, None], 3, axis=2)
    ET.SubElement(assets, "texture", name=name, type="2d", width="80", height="80")
    ET.SubElement(
        assets, "material", name=name, texture=name, specular="0", shininess="0"
    )
    ET.SubElement(
        body,
        "geom",
        name=name,
        type="box",
        group="1",
        material=name,
        size=numbers((TAG_EDGE * 0.625, TAG_EDGE * 0.625, 0.0001)),
        pos=numbers(np.asarray(center) + (0, 0, 0.00015)),
        mass="0",
        contype="0",
        conaffinity="0",
    )
    return name, marked


def numbers(values):
    return " ".join(map(str, np.asarray(values).ravel()))


def widen_cap(vertices, height):
    vertices = np.asarray(vertices).copy()
    cap = np.clip(1 - (height - vertices[:, 2]) / CAP_BLEND_HEIGHT, 0, 1)
    radius = np.linalg.norm(vertices[:, :2], axis=1)
    scale = np.minimum(1 + 0.64 * cap, 0.0238 / np.maximum(radius, 1e-9))
    vertices[:, :2] *= np.where(cap > 0, scale, 1)[:, None]
    return vertices


def reshape_visual(mesh, path, transform):
    vertices, uv, faces = [], [], []
    for line in path.read_text().splitlines():
        kind, *values = line.split() or ("",)
        if kind == "v":
            vertices.append(list(map(float, values)))
        elif kind == "vt":
            uv.append(list(map(float, values)))
        elif kind == "f":
            faces.extend(tuple(map(int, corner.split("/"))) for corner in values)
    vertices = np.asarray(vertices)
    transformed = transform(vertices)
    if np.array_equal(vertices, transformed):
        return
    indices = np.asarray(faces) - 1
    mesh.file = ""
    mesh.uservert = transformed.ravel()
    mesh.userface = indices[:, 0]
    mesh.usertexcoord = np.asarray(uv).ravel()
    mesh.userfacetexcoord = indices[:, 1]


def expand_tray(vertices, half_size):
    vertices = np.asarray(vertices).copy()
    xy = vertices[:, :2]
    rim_width = np.array((0.012, 0.016))
    rim = np.clip(1 - (half_size - np.abs(xy)) / rim_width, 0, 1)
    xy += np.sign(xy) * rim * TRAY_MARGIN
    return vertices


def contains(points, polygon, tolerance=0.0002 * PUZZLE_SCALE):
    edges = np.roll(polygon, -1, axis=0) - polygon
    delta = points[:, None, :] - polygon
    cross = edges[:, 0] * delta[:, :, 1] - edges[:, 1] * delta[:, :, 0]
    return bool(np.all(cross >= -tolerance * np.linalg.norm(edges, axis=1)))


def tangram_spec(manifest, *, tags=False):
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
    tag_pixels = {}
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
            if tags:
                half_size[:2] += TRAY_MARGIN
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
        if tags:
            if board:
                for i, xy in enumerate(TRAY_TAGS, start=20):
                    tag_pixels.update(
                        [add_tag(assets, body, i, (*xy, manifest["board_size_m"][2]))]
                    )
                for i, shape in enumerate(SHAPES):
                    xy = manifest["objects"][shape]["target_position_m"][:2]
                    tag_pixels.update(
                        [
                            add_tag(
                                assets, body, i + 10, (*xy, manifest["floor_height_m"])
                            )
                        ]
                    )
            else:
                tag_pixels.update(
                    [
                        add_tag(
                            assets, body, SHAPES.index(name), (0, 0, item["height_m"])
                        )
                    ]
                )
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
    for name, pixels in tag_pixels.items():
        spec.texture(name).data = pixels.tobytes()
    if tags:
        half_size = np.asarray(manifest["board_size_m"][:2]) / 2
        for name, item in manifest["objects"].items():
            transform = (
                partial(expand_tray, half_size=half_size)
                if name == "base_tray"
                else partial(widen_cap, height=item["height_m"])
            )
            for i, visual in enumerate(item["visuals"]):
                mesh = spec.mesh(f"{name}_visual_{i}")
                reshape_visual(mesh, ASSETS / visual["file"], transform)
            start = item.get("plate_collision_count", 0)
            for i, vertices in enumerate(item["collisions"][start:], start=start):
                spec.mesh(f"{name}_collision_{i}").uservert = transform(
                    vertices
                ).ravel()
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


class TangramScene(BasicOperationScene):
    shape_names = SHAPES
    title = "Tangram | five-shape wooden puzzle"
    instructions = (
        "Drag wrist targets | J/K: left/right grip | Space: pause | H: open\n"
        "O: new layout | Backspace: reset all | R: XR reference | Q: quit"
    )
    logistics_steps = 25

    def configure_spec(self, spec):
        if self.tagged:
            for side, y in (("left", 0.007), ("right", -0.053)):
                body = spec.body(f"head_{side}_camera_link")
                camera = spec.camera(f"head_{side}_camera")
                camera.pos[1] += y - body.pos[1]

    def __init__(
        self,
        *,
        assembled=False,
        seed=None,
        orientation="mixed",
        tagged=False,
        grippers=True,
    ):
        self.tagged = tagged
        self.manifest = json.loads((ASSETS / "manifest.json").read_text())
        super().__init__(
            grippers=grippers,
            environment=tangram_spec(self.manifest, tags=tagged),
            object_names=SHAPES,
            keep_cameras=True,
            head_camera_pitch=34 if tagged else None,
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
        if self.grippers:
            configure_cameras(self.model)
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
                else f"\nCameras: {WIDTH}x{HEIGHT} | {FOVY:g} deg | {CAPTURE_HZ} Hz"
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
