import argparse
import math
from typing import ClassVar

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation

from playground_lite.src.scenes.shared.build.robot.runtime import (
    add_viewer_arguments,
    run_simulation,
)

from ...shared.build.parcels import POOL_SIZE, ParcelWorkstation
from .conveyor import (
    LENGTH,
    ROTATION,
    SPAWN_RANGE,
    STRIPE_REPEAT,
    TURNTABLE_RADIUS,
    add_conveyor,
    path_pose,
    surface_fields,
)


class ParcelScene(ParcelWorkstation):
    camera: ClassVar = {
        "position": [-3.2, 3.7, 3.7],
        "target": [1.1, 0.73, -0.1],
    }

    @property
    def hidden_bodies(self):
        for index in np.flatnonzero(~self.active):
            yield int(self.objects[index])
            yield from self.parcel_bodies[index]

    def export_metadata(self):
        return dict(
            **super().export_metadata(),
            belt=self.belt,
            belts=self.belts,
            belt_fields=self.belt_fields,
            belt_path={
                "length": LENGTH,
                "spawn": SPAWN_RANGE,
                "frames": [
                    [distance, *path_pose(distance)[0], *path_pose(distance)[1].ravel()]
                    for distance in np.linspace(0, LENGTH, 97)
                ],
            },
            belt_speed=self.belt_speed,
            belt_repeat=STRIPE_REPEAT,
            belt_radius=TURNTABLE_RADIUS,
        )

    title = "Parcel sorting | simulation only"
    hand_home_offset = (-0.045, 0, 0.015)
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


def create_scene(grippers):
    return ParcelScene(grippers=grippers, seed=7)


def main(argv=None):
    from .auto_simulation import AutomaticSimulation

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

        from .validation import (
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
