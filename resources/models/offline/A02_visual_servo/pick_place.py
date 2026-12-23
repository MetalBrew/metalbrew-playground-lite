import argparse
from collections import deque
from contextlib import ExitStack
from time import monotonic

import mujoco
import numpy as np

from core.process import GracefulExit
from playground_lite.resources.models.offline.A02_visual_servo.scene import (
    CUBE_HALF_SIZE,
    HEAD_CAM,
    HEAD_CAM2,
    TABLE_TOP,
    WRIST_CAM,
    Camera,
    estimate_cube_pose,
    setup,
)
from visualization.web import simulation_viewer
from wbc.keyik.solver import HandsTracking
from wbc.robots import semi_lv1

DT = 0.02


class TargetLost(RuntimeError):
    pass


class ArmServo:
    def __init__(self, model, data):
        self.m, self.d, self.ik = model, data, HandsTracking(semi_lv1, dt=DT)
        self.left, self.wrist = (model.body(name).id for name in self.ik.frames)
        self.yaw = int(model.joint("waist_yaw_joint").qposadr[0])
        self.site = model.site("grasp_tcp").id
        names = tuple(model.actuator(i).name for i in range(model.nu))
        controlled = [name for name in self.ik.names if name in names]
        self.act = np.array([names.index(name) for name in controlled])
        self.nn = np.array([self.ik.names.index(name) for name in controlled])
        self.ik_q = np.array(
            [self.ik.model.joint(name).qposadr[0] for name in controlled]
        )
        joints = model.actuator_trnid[self.act, 0]
        self.qids, self.vids = model.jnt_qposadr[joints], model.jnt_dofadr[joints]
        self.low, self.high = model.actuator_ctrlrange[self.act].T
        self.matrix = np.empty(9)
        self.quat, self.current, self.wrist_quat = np.empty((3, 4))
        mujoco.mju_mat2Quat(self.current, data.site_xmat[self.site])
        self.offset = data.xmat[self.wrist].reshape(3, 3).T @ (
            self.tcp() - data.xpos[self.wrist]
        )
        mujoco.mju_negQuat(self.quat, data.xquat[self.wrist])
        mujoco.mju_mulQuat(self.wrist_quat, self.quat, self.current)
        self.conjugate = self.wrist_quat * (1, -1, -1, -1)
        self.goal, self.command, self.work = np.empty((3, len(self.act)))
        self.probe, self.force = mujoco.MjData(model), np.empty(6)
        self.gripper = model.actuator("right/dm_right_gripper_drive_joint").id
        self.cube = model.geom("cube_geom").id
        self.names = names = [
            model.geom(i).name or model.body(body).name
            for i, body in enumerate(model.geom_bodyid)
        ]
        self.fingers = tuple(
            i for i, name in enumerate(names) if "finger_collision" in name
        )
        self.moving = np.array(
            [name.startswith(("right_", "right/", "waist_")) for name in names]
        )
        self.floor = np.array(
            [name.startswith("table_") or name == "floor" for name in names]
        )
        self.steps = max(1, round(DT / model.opt.timestep))
        self.speed, self.image_seq = 1.0, 0
        self.reset()

    def tcp(self):
        return self.d.site_xpos[self.site]

    def reset(self):
        self.ik.ik.reset()
        self.ik.data.qpos[:] = self.ik.model.qpos0
        self.ik.data.qpos[self.ik_q] = self.d.qpos[self.qids]
        mujoco.mj_kinematics(self.ik.model, self.ik.data)
        self.d.ctrl[:] = self.d.qpos[self.m.jnt_qposadr[self.m.actuator_trnid[:, 0]]]
        self.command[:] = self.goal[:] = self.d.ctrl[self.act]
        self.position = self.tcp().copy()
        mujoco.mju_mat2Quat(self.current, self.d.site_xmat[self.site])
        self.quat[:] = self.current
        self.grip, self.loss, self.held = 0.0, 0.0, False

    def target(self, position, quaternion):
        self.position[:], self.quat[:] = position, quaternion

    def track(self):
        mujoco.mju_mulQuat(self.wrist_quat, self.quat, self.conjugate)
        mujoco.mju_quat2Mat(self.matrix, self.wrist_quat)
        self.goal[:] = self.ik.solve(
            left_pos=self.d.xpos[self.left],
            left_quat=self.d.xquat[self.left],
            right_pos=self.position - self.matrix.reshape(3, 3) @ self.offset,
            right_quat=self.wrist_quat,
            body_yaw=self.d.qpos[self.yaw],
        )[self.nn]
        np.clip(self.goal, self.low, self.high, out=self.goal)

    def check(self, data):
        for contact in data.contact:
            a, b = contact.geom
            cube = self.cube in (a, b)
            finger = a in self.fingers or b in self.fingers
            if cube and finger:
                continue
            if not (self.moving[a] or self.moving[b] or (self.held and cube)):
                continue
            limit = -0.005 if finger and (self.floor[a] or self.floor[b]) else -0.001
            if contact.dist < limit:
                raise RuntimeError(f"碰撞保护：{self.names[a]} / {self.names[b]}")

    def contacts(self):
        fingers = 0
        for i, contact in enumerate(self.d.contact):
            if self.cube in contact.geom:
                other = contact.geom2 if contact.geom1 == self.cube else contact.geom1
                if other in self.fingers:
                    mujoco.mj_contactForce(self.m, self.d, i, self.force)
                    if self.force[0] > 0:
                        fingers |= 1 << self.fingers.index(other)
        return fingers == 3

    def tick(self, viewer=None):
        started = monotonic()
        self.track()
        np.subtract(self.goal, self.command, out=self.work)
        self.work *= min(
            1.0, 0.5 * self.speed * DT / max(np.max(np.abs(self.work)), 1e-12)
        )
        self.command += self.work
        np.copyto(self.probe.qpos, self.d.qpos)
        self.probe.qpos[self.qids] = self.command
        mujoco.mj_forward(self.m, self.probe)
        self.check(self.probe)
        self.d.ctrl[self.act] = self.command
        self.d.ctrl[self.gripper] += np.clip(
            self.grip - self.d.ctrl[self.gripper], -0.6 * DT, 0.6 * DT
        )
        for _ in range(self.steps):
            self.d.qfrc_applied[self.vids] = self.d.qfrc_bias[self.vids]
            mujoco.mj_step(self.m, self.d)
        mujoco.mj_forward(self.m, self.d)
        self.check(self.d)
        if not np.isfinite(self.d.qpos).all():
            raise RuntimeError("仿真状态异常")
        self.loss = self.loss + DT if self.held and not self.contacts() else 0.0
        if self.loss >= 0.12:
            raise RuntimeError("方块脱落，请复位")
        mujoco.mju_mat2Quat(self.current, self.d.site_xmat[self.site])
        if viewer is not None:
            viewer.publish()
            viewer.wait(max(0.0, DT - (monotonic() - started)))

    def hold(self, seconds, viewer=None):
        for _ in range(max(1, round(seconds / DT))):
            if viewer is not None and not viewer.is_running():
                raise InterruptedError
            self.tick(viewer)

    def move(self, pose, viewer=None):
        dynamic = callable(pose)
        if not dynamic:
            self.target(*pose)
        for _ in range(round(30 / DT)):
            if viewer is not None and not viewer.is_running():
                raise InterruptedError
            if dynamic:
                self.target(*pose())
            self.tick(viewer)
            if (
                np.linalg.norm(self.tcp() - self.position) < 0.01
                and abs(self.current @ self.quat) > 0.9997
            ):
                return
        raise RuntimeError("ONNX 目标未到达，请复位")


def observe(servo, cameras, viewer=None):
    for camera in cameras:
        seen = estimate_cube_pose(camera)
        if seen is not None:
            if viewer is not None:
                servo.image_seq += 1
                viewer.publish_images((servo.image_seq, [(None, camera.frame)]))
            return seen
    return None


def return_home(servo, home, viewer=None):
    position, quaternion = home
    height = max(position[2], TABLE_TOP + 0.20)
    servo.move((np.array((*servo.tcp()[:2], height)), servo.current.copy()), viewer)
    servo.move((np.array((*position[:2], height)), quaternion), viewer)
    servo.move(home, viewer)


def sequence(servo, cameras, home, viewer=None, hold_seconds=3.0):
    yaw = np.arctan2(servo.d.site_xmat[servo.site][4], servo.d.site_xmat[servo.site][1])

    def target(height):
        nonlocal yaw
        seen = observe(servo, cameras, viewer)
        if seen is None:
            raise TargetLost("相机未检测到目标")
        position, angle = seen
        yaw = angle + round((yaw - angle) / (np.pi / 2)) * (np.pi / 2)
        c, s = np.cos(yaw), np.sin(yaw)
        quaternion = np.empty(4)
        mujoco.mju_mat2Quat(
            quaternion, np.array(((0, c, s), (0, s, -c), (-1, 0, 0))).ravel()
        )
        return position + (0, 0, height), quaternion

    servo.grip, servo.held = 0.0, False
    servo.hold(1.5, viewer)
    position, _ = target(0.12)
    safe = np.array((*servo.tcp()[:2], max(position[2], servo.tcp()[2])))
    servo.move((safe, servo.current.copy()), viewer)
    servo.move(lambda: target(0.12), viewer)
    servo.move(lambda: target(-CUBE_HALF_SIZE[2]), viewer)
    servo.grip = servo.m.actuator_ctrlrange[servo.gripper, 1]
    servo.hold(1.5, viewer)
    if not servo.contacts():
        raise RuntimeError("未形成双指接触，请复位")
    servo.held = True
    servo.move((servo.tcp() + (0, 0, 0.10), servo.current.copy()), viewer)
    return_home(servo, home, viewer)
    servo.hold(hold_seconds, viewer)
    if (
        not servo.contacts()
        or servo.d.geom_xpos[servo.cube, 2] < TABLE_TOP + CUBE_HALF_SIZE[2] + 0.02
    ):
        raise RuntimeError("方块未保持抬起")
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="ONNX 视觉夹取；空格开始，R 复位，Q 退出"
    )
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--cube-xy", type=float, nargs=2)
    parser.add_argument("--hold-seconds", type=float, default=3.0)
    args = parser.parse_args(argv)
    if (
        not 0.25 <= args.speed <= 10
        or not np.isfinite(args.hold_seconds)
        or args.hold_seconds < 3
    ):
        parser.error("speed 范围为 0.25 至 10，hold-seconds 至少为 3")
    model, data = setup()
    if args.cube_xy is not None:
        if not np.isfinite(args.cube_xy).all():
            parser.error("cube-xy 必须为有限数值")
        data.joint(int(model.body_jntadr[model.body("cube").id])).qpos[:2] = (
            args.cube_xy
        )
        mujoco.mj_forward(model, data)
    initial, servo = data.qpos.copy(), ArmServo(model, data)
    servo.speed = args.speed
    home = servo.tcp().copy(), servo.current.copy()
    actions = deque(maxlen=8)
    with ExitStack() as resources:
        cameras = []
        for name in (WRIST_CAM, HEAD_CAM, HEAD_CAM2):
            camera = Camera(model, data, name)
            resources.callback(camera.close)
            cameras.append(camera)
        viewer = resources.enter_context(
            simulation_viewer(
                model,
                data,
                key_callback=actions.append,
                key_codes={32: "开始夹取", 82: "复位", 81: "退出"},
                image_sizes=((320, 240),),
                camera={"position": (0.85, -1.0, 0.75), "lookat": (0.25, -0.12, 0.22)},
            )
        )
        resources.enter_context(GracefulExit(viewer.stop.set))
        state = "idle"
        viewer.log("空格开始夹取；丢失目标后回位重找，故障需复位。")
        while viewer.is_running():
            code = actions.popleft() if actions else None
            try:
                if code == 81:
                    break
                if code == 82:
                    actions.clear()
                    viewer.release_drag()
                    mujoco.mj_resetData(model, data)
                    data.qpos[:] = initial
                    mujoco.mj_forward(model, data)
                    servo.reset()
                    state = "idle"
                    viewer.log("已复位")
                elif code == 32 and state != "fault" and not servo.held:
                    sequence(servo, cameras, home, viewer, args.hold_seconds)
                    viewer.log("夹取、抬起与回位完成")
                if state == "fault":
                    viewer.release_drag()
                    viewer.wait(DT)
                    continue
                if state == "return":
                    return_home(servo, home, viewer)
                    state = "seek"
                if state == "seek" and observe(servo, cameras, viewer) is not None:
                    actions.append(32)
                    state = "idle"
                servo.tick(viewer)
            except TargetLost as error:
                servo.grip = 0.0
                state = "return"
                viewer.log(f"{error}；回位后重新寻找")
            except RuntimeError as error:
                state = "fault"
                data.ctrl[servo.act] = data.qpos[servo.qids]
                print(error, flush=True)
                viewer.log(str(error))
            except InterruptedError:
                break


if __name__ == "__main__":
    main()
