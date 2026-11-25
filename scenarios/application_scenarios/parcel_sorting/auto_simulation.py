import json
from datetime import datetime
from pathlib import Path

import cv2
import mujoco
import numpy as np

from playground_lite.scenarios.application_scenarios.parcel_sorting.autonomous import (
    CameraCalibration,
    Observation,
    RobotState,
    SortingExecutor,
    pose,
)


class EventLog:
    def __init__(self, path=None):
        self.path = Path(
            path or f"/tmp/parcel-sort-{datetime.now():%Y%m%d-%H%M%S-%f}.jsonl"
        )
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.file = self.path.open("w")
        self.pending = []

    def emit(self, event, **data):
        self.pending.append(dict(event=event, **data))

    def flush(self):
        for record in self.pending:
            self.file.write(
                json.dumps(record, ensure_ascii=False, allow_nan=False) + "\n"
            )
        self.pending.clear()
        self.file.flush()

    def close(self):
        self.flush()
        self.file.close()


SENSOR_RENDERING = {"shadows": False, "ambient": 0.9, "diffuse": 0.1}


class RgbdCamera:
    def __init__(self, model, data):
        self.data = data
        camera = model.camera("objects/auto_sort_camera")
        self.id = camera.id
        self.renderer = mujoco.Renderer(model, height=480, width=640)
        self.option = mujoco.MjvOption()
        self.option.geomgroup[3] = 0
        self.rgb = np.zeros((480, 640, 3), dtype=np.uint8)
        self.depth = np.zeros((480, 640), dtype=np.float32)
        f = 240 / np.tan(np.deg2rad(camera.fovy[0]) / 2)
        intrinsic = np.array(((f, 0, 319.5), (0, f, 239.5), (0, 0, 1)))
        extrinsic = pose(data.cam_xpos[self.id], data.cam_xmat[self.id].reshape(3, 3))
        self.calibration = CameraCalibration(intrinsic, extrinsic)

    def capture(self):
        self.renderer.disable_depth_rendering()
        self.renderer.update_scene(self.data, camera=self.id, scene_option=self.option)
        rendering = self.renderer.scene
        rendering.flags[mujoco.mjtRndFlag.mjRND_SHADOW] = SENSOR_RENDERING["shadows"]
        rendering.flags[mujoco.mjtRndFlag.mjRND_REFLECTION] = False
        rendering.flags[mujoco.mjtRndFlag.mjRND_FOG] = False
        rendering.flags[mujoco.mjtRndFlag.mjRND_HAZE] = False
        rendering.nlight = 1
        light = rendering.lights[0]
        light.type = mujoco.mjtLightType.mjLIGHT_DIRECTIONAL
        light.pos[:] = self.calibration.camera_to_world[:3, 3]
        light.dir[:] = -self.calibration.camera_to_world[:3, 2]
        light.ambient[:] = SENSOR_RENDERING["ambient"]
        light.diffuse[:] = SENSOR_RENDERING["diffuse"]
        light.specular[:] = 0
        light.castshadow = SENSOR_RENDERING["shadows"]
        self.renderer.render(out=self.rgb)
        self.renderer.enable_depth_rendering()
        self.renderer.render(out=self.depth)
        return Observation(float(self.data.time), self.rgb, self.depth)

    def close(self):
        self.renderer.close()


class ParcelEvaluator:
    def __init__(self, log):
        self.log = log
        self.live = {}
        self.total_finished = self.initially_up = self.preserved = 0
        self.by_kind = {kind: {"total": 0, "success": 0} for kind in ("box", "bag")}
        self.serial = 0

    @staticmethod
    def state(scene, index):
        if not scene.soft[index]:
            body = scene.objects[index]
            return scene.data.xpos[body].copy(), scene.data.xmat[body].reshape(3, 3)[
                :, 2
            ].copy()
        vertices = scene.data.flexvert_xpos[scene.vertex_slices[index]]
        local = scene.model.flex_vert[scene.vertex_slices[index]]
        deformation = np.linalg.lstsq(
            np.column_stack((local, np.ones(len(local)))), vertices, rcond=None
        )[0][:3]
        normal = np.cross(deformation[0], deformation[1])
        normal /= max(np.linalg.norm(normal), 1e-10)
        return vertices.mean(axis=0), normal

    def sample(self, scene):
        for index in np.flatnonzero(scene.active):
            center, normal = self.state(scene, index)
            if index not in self.live:
                self.serial += 1
                self.live[index] = {
                    "parcel": self.serial,
                    "kind": "bag" if scene.soft[index] else "box",
                    "entered": float(scene.data.time),
                    "initial_center": center.tolist(),
                    "initial_normal": normal.tolist(),
                    "initially_up": bool(normal[2] > 0.866),
                    "settled": False,
                }
                self.log.emit("evaluation_enter", **self.live[index])
            record = self.live[index]
            if not record["settled"] and scene.data.time - record["entered"] > 0.5:
                record["initially_up"] = bool(normal[2] > 0.866)
                record["settled"] = True
            outcome = None
            if center[1] > 0.9 and 0.19 < center[0] < 0.53 and center[2] > 0.77:
                outcome = "success" if normal[2] > 0.866 else "label_not_up"
            elif center[2] < 0.65:
                outcome = "dropped"
            if outcome is not None and "outcome" not in record:
                record.update(
                    outcome=outcome,
                    exited=float(scene.data.time),
                    exit_center=center.tolist(),
                    exit_normal=normal.tolist(),
                )
                self.finish(record)
        for index in tuple(self.live):
            if not scene.active[index]:
                record = self.live.pop(index)
                if "outcome" not in record:
                    record.update(
                        outcome="recycled_without_exit", exited=float(scene.data.time)
                    )
                    self.finish(record)

    def finish(self, record):
        self.total_finished += 1
        success = record["outcome"] == "success"
        if record["initially_up"]:
            self.initially_up += 1
            self.preserved += success
        else:
            counts = self.by_kind[record["kind"]]
            counts["total"] += 1
            counts["success"] += success
        self.log.emit("evaluation_exit", **record)

    def report(self):
        total = self.total_finished - self.initially_up
        successful = sum(counts["success"] for counts in self.by_kind.values())
        return {
            "total_finished": self.total_finished,
            "initially_up": self.initially_up,
            "preserved": self.preserved,
            "net_success": successful,
            "net_total": total,
            "net_rate": successful / total if total else None,
            "pending": sum("outcome" not in r for r in self.live.values()),
            "by_kind": {kind: counts.copy() for kind, counts in self.by_kind.items()},
        }


class RobotReachability:
    def __init__(self, ik, mounts):
        self.ik = ik
        self.mounts = np.linalg.inv(mounts)
        self.targets = np.tile(np.eye(4), (2, 1, 1))

    def __call__(self, state, side, waypoints):
        self.targets[:] = state.tcp @ self.mounts
        joints = state.joints
        error = 0.0
        for waypoint in waypoints:
            self.targets[side] = waypoint.pose @ self.mounts[side]
            joints = self.ik.solve(self.targets, joints)
            for hand, body in enumerate(self.ik.wrists):
                target = self.targets[hand]
                actual_rotation = self.ik.data.xmat[body].reshape(3, 3)
                error = max(
                    error,
                    float(
                        np.linalg.norm(self.ik.data.xpos[body] - target[:3, 3]) / 0.02
                    ),
                    float(
                        np.linalg.norm(
                            cv2.Rodrigues(actual_rotation @ target[:3, :3].T)[0]
                        )
                        / 0.2
                    ),
                )
        return error


class AutomaticSimulation:
    def __init__(self, scene, path=None):
        self.scene = scene
        self.log = EventLog(path)
        self.camera = RgbdCamera(scene.model, scene.data)
        self.evaluator = ParcelEvaluator(self.log)
        self.last_capture = -1.0
        self.last_flush = -1.0
        self.mounts = scene.end_effector_mounts @ np.array(
            (pose((0.145, -0.023001, 0)), pose((0.145, 0.023001, 0)))
        )
        self.mount_inverses = np.linalg.inv(self.mounts)
        self.executor = SortingExecutor(
            self.camera.calibration,
            self.log.emit,
            RobotReachability(scene.ik, self.mounts),
        )
        model = scene.model
        self.robot_bodies = np.unique(
            model.geom_bodyid[scene.collision.model.geom_conaffinity != 0]
        )
        self.robot_centers = np.zeros((len(self.robot_bodies), 3))
        self.robot_half_sizes = np.zeros_like(self.robot_centers)
        rotation = np.zeros(9)
        for index, body in enumerate(self.robot_bodies):
            bounds = []
            for geom in np.flatnonzero(model.geom_bodyid == body):
                mujoco.mju_quat2Mat(rotation, model.geom_quat[geom])
                basis = rotation.reshape(3, 3)
                center = model.geom_pos[geom] + basis @ model.geom_aabb[geom, :3]
                half = np.abs(basis) @ model.geom_aabb[geom, 3:]
                bounds.extend((center - half, center + half))
            lower, upper = np.min(bounds, axis=0), np.max(bounds, axis=0)
            self.robot_centers[index] = (lower + upper) / 2
            self.robot_half_sizes[index] = (upper - lower) / 2 + 0.005
        self.gripper_q = np.array(
            [
                scene.model.joint(f"{side}/dm_{side}_gripper_drive_joint").qposadr[0]
                for side in ("left", "right")
            ]
        )
        self.parcel_bodies = set(np.concatenate(scene.parcel_bodies).tolist())
        self.finger_geoms = {
            geom: (side, finger)
            for geom in range(scene.model.ngeom)
            for side, name in enumerate(("left", "right"))
            for finger, part in enumerate(("left_finger", "right_finger"))
            if (scene.model.geom(geom).name or "").startswith(
                f"{name}/dm_{name}_gripper_{part}"
            )
        }
        self.command = None
        self.frame = None
        self.presented = -1.0
        self.preview = None
        self.parcel_generation = scene.parcel_generation
        self.log.emit(
            "run",
            seed=scene.seed,
            belt_speed=scene.belt_speed,
            sensor_rendering=SENSOR_RENDERING,
            camera={
                "position": self.camera.calibration.camera_to_world[:3, 3].tolist(),
                "resolution": [640, 480],
            },
        )

    def state(self):
        scene = self.scene
        tcp = np.tile(np.eye(4), (2, 1, 1))
        tcp[:, :3, :3] = scene.data.xmat[scene.wrists].reshape(2, 3, 3)
        tcp[:, :3, 3] = scene.data.xpos[scene.wrists]
        tcp = tcp @ self.mounts
        grip = scene.data.qpos[self.gripper_q]
        rotations = scene.data.xmat[self.robot_bodies].reshape(-1, 3, 3)
        centers = np.einsum("nij,nj->ni", rotations, self.robot_centers)
        centers += scene.data.xpos[self.robot_bodies]
        contacts = [[set(), set()], [set(), set()]]
        for contact in scene.data.contact:
            if contact.dist > 0.0005:
                continue
            for index, geom in enumerate(contact.geom):
                finger = self.finger_geoms.get(int(geom))
                if finger is None:
                    continue
                other = 1 - index
                flex = contact.flex[other]
                if flex >= 0:
                    item = ("flex", int(flex))
                else:
                    body = scene.model.geom_bodyid[contact.geom[other]]
                    if body not in self.parcel_bodies:
                        continue
                    item = ("body", int(body))
                contacts[finger[0]][finger[1]].add(item)
        return RobotState(
            float(scene.data.time),
            tcp,
            scene.data.qpos[scene.controlled_q].copy(),
            grip,
            scene.error,
            (centers, rotations.copy(), self.robot_half_sizes),
            np.array([bool(left & right) for left, right in contacts]),
        )

    def update(self):
        scene = self.scene
        if self.parcel_generation != scene.parcel_generation:
            self.reset()
        self.evaluator.sample(scene)
        state = self.state()
        if scene.data.time - self.last_capture >= 0.049:
            self.frame = self.camera.capture()
            self.executor.observe(self.frame, state)
            self.last_capture = scene.data.time
        self.command = self.executor.update(state)
        scene.control_arms(self.command.tcp @ self.mount_inverses, (True, True))
        for side, hand in enumerate(scene.hands):
            desired = 0.9 * np.clip(self.command.gripper[side], 0, 1)
            if state.grasped[side]:
                desired = min(desired, state.gripper[side])
            hand.command[0] += np.clip(
                desired - hand.command[0],
                -hand.speed * scene.control_dt,
                hand.speed * scene.control_dt,
            )
        if scene.data.time - self.last_flush >= 1:
            self.log.flush()
            self.last_flush = scene.data.time

    def reset(self):
        self.parcel_generation = self.scene.parcel_generation
        self.log.emit("reset", time=float(self.scene.data.time))
        self.executor = SortingExecutor(
            self.camera.calibration,
            self.log.emit,
            RobotReachability(self.scene.ik, self.mounts),
        )
        self.evaluator = ParcelEvaluator(self.log)
        self.last_capture = self.last_flush = self.presented = -1.0
        self.frame = self.preview = None
        self.command = None

    def images(self):
        if self.parcel_generation != self.scene.parcel_generation:
            self.reset()
        if self.frame is None:
            return -1, []
        if self.presented != self.last_capture:
            from playground_lite.scenarios.application_scenarios.parcel_sorting.vision_view import (
                video_frame,
            )

            self.preview = video_frame(self.frame, self.executor, self.state())[
                ::2, ::2
            ].copy()
            self.presented = self.last_capture
        return round(self.last_capture * 1000), [
            (mujoco.MjrRect(12, 12, 320, 480), self.preview)
        ]

    def close(self):
        self.evaluator.sample(self.scene)
        report = self.evaluator.report()
        report["actions"] = dict(self.executor.action_results)
        self.log.emit("summary", **report)
        self.camera.close()
        self.log.close()
        return dict(log=str(self.log.path), **report)
