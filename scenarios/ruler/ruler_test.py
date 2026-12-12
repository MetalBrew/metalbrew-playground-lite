import sys
import threading
from collections import deque
from time import monotonic

import mujoco
import numpy as np
from metalbrew_sdk.robot import LocusTracking

from core.process import GracefulExit
from playground_lite.scenarios.visual_servo.scene import SCENE_XML, configure
from visualization.runtime import load_model
from visualization.web import simulation_viewer
from wbc.robots import semi_lv1

DT = 0.02


def ruler_scene(spec):
    configure(spec)
    spec.delete(spec.body("cube"))
    spec.body("table").pos = (0.47, -0.15, 0.06)
    spec.geom("table_top").size = (0.28, 0.26, 0.04)
    for i in range(4):
        spec.geom(f"table_leg{i}").pos[2] = -0.03
        spec.geom(f"table_leg{i}").size = (0.02, 0.03, 0)
    ruler = spec.body("table").add_body(name="ruler", pos=(0.0006, 0, 0.0415))
    visual = {"type": mujoco.mjtGeom.mjGEOM_BOX, "contype": 0, "conaffinity": 0}
    ruler.add_geom(size=(0.275, 0.025, 0.0015), rgba=(0.97, 0.95, 0.90, 1), **visual)
    for mm in range(-150, 401):
        length = 0.018 if mm % 10 == 0 else 0.012 if mm % 5 == 0 else 0.006
        if mm == 0:
            length = 0.05
        tick = ruler.add_geom(**visual)
        tick.size = (0.0001, length / 2, 0.00005)
        tick.pos = (mm / 1000 - 0.125, -0.025 + length / 2, 0.0016)
        tick.rgba = (0.8, 0.1, 0.1, 1) if mm == 0 else (0.08, 0.08, 0.08, 1)


class RulerServo:
    def __init__(self, model, data):
        self.m, self.d, self.ik = model, data, LocusTracking(semi_lv1, dt=DT)
        self.left = model.body("left_wrist_pitch_link").id
        self.right = model.body("right_wrist_pitch_link").id
        self.yaw = int(model.joint("waist_yaw_joint").qposadr[0])
        self.site = model.site("grasp_tcp").id
        names = tuple(model.actuator(i).name for i in range(model.nu))
        controlled = [name for name in self.ik.network.joint_names if name in names]
        self.act = np.array([names.index(name) for name in controlled])
        self.nn = np.array([self.ik.names.index(name) for name in controlled])
        joints = model.actuator_trnid[self.act, 0]
        self.qids, self.vids = model.jnt_qposadr[joints], model.jnt_dofadr[joints]
        self.work = np.empty(len(self.act))
        self.steps = max(1, round(DT / model.opt.timestep))
        self.reset()

    def reset(self):
        self.ik.network.reset()
        self.d.ctrl[:] = self.d.qpos[self.m.jnt_qposadr[self.m.actuator_trnid[:, 0]]]
        self.goal = self.d.ctrl[self.act].copy()

    def advance(self, viewer=None):
        started = monotonic()
        np.subtract(self.goal, self.d.ctrl[self.act], out=self.work)
        self.work *= min(1.0, 0.25 * DT / max(np.max(np.abs(self.work)), 1e-12))
        self.d.ctrl[self.act] += self.work
        for _ in range(self.steps):
            self.d.qfrc_applied[self.vids] = self.d.qfrc_bias[self.vids]
            mujoco.mj_step(self.m, self.d)
        mujoco.mj_forward(self.m, self.d)
        if not np.isfinite(self.d.qpos).all() or any(
            c.dist < -0.003 for c in self.d.contact
        ):
            raise RuntimeError("仿真状态异常或发生碰撞")
        if viewer is not None:
            viewer.publish()
            viewer.wait(max(0.0, DT - (monotonic() - started)))

    def measure(self, xyz_mm, viewer=None, pending=()):
        start = self.d.site_xpos[self.site].copy()
        delta = self.d.site_xmat[self.site].reshape(3, 3) @ (np.asarray(xyz_mm) / 1000)
        wrist_position = self.d.xpos[self.right] + delta
        wrist_rotation = self.d.xquat[self.right].copy()
        if viewer is not None:
            viewer.clear_lines()
            viewer.add_line(start, start + delta, (0.95, 0.85, 0.2), width=0.001)
        for i in range(round(30 / DT)):
            if pending or (viewer is not None and not viewer.is_running()):
                self.goal[:] = self.d.qpos[self.qids]
                return False
            self.goal[:] = self.ik.solve(
                left_pos=self.d.xpos[self.left],
                left_quat=self.d.xquat[self.left],
                right_pos=wrist_position,
                right_quat=wrist_rotation,
                body_yaw=self.d.qpos[self.yaw],
            )[self.nn]
            np.clip(self.goal, *self.m.actuator_ctrlrange[self.act].T, out=self.goal)
            self.advance(viewer)
            if (
                i > 30
                and np.max(np.abs(self.d.qpos[self.qids] - self.goal)) < 0.001
                and np.max(np.abs(self.d.qvel[self.vids])) < 0.01
            ):
                break
        actual = self.d.site_xpos[self.site] - start
        error = np.linalg.norm(actual - delta)
        message = f"指令 {np.round(delta * 1000, 2)} mm → 实际 {np.round(actual * 1000, 2)} mm；误差 {error * 1000:.2f} mm，{'PASS' if error < 0.001 else 'FAIL'}"
        print(message, flush=True)
        if viewer is not None:
            viewer.log(message)
        return error < 0.001


def main():
    model = load_model(
        SCENE_XML, joint_prefix=("right_", "waist_"), configure=ruler_scene
    )
    data = mujoco.MjData(model)
    mujoco.mj_forward(model, data)
    servo = RulerServo(model, data)
    initial, actions = data.qpos.copy(), deque(maxlen=16)

    def read_input():
        for line in sys.stdin:
            try:
                xyz = np.array([float(value) for value in line.split()])
                if xyz.shape != (3,) or not np.isfinite(xyz).all():
                    raise ValueError
                actions.append(xyz)
            except ValueError:
                print("请输入三个有限数值：x y z（mm）", flush=True)

    keys = {82: "复位", 81: "退出"}
    with (
        simulation_viewer(
            model, data, key_callback=actions.append, key_codes=keys
        ) as viewer,
        GracefulExit(viewer.stop.set),
    ):
        viewer.log("终端输入 x y z（mm）；ONNX 保持当前末端姿态，R 复位，Q 退出。")
        threading.Thread(target=read_input, daemon=True).start()
        try:
            while viewer.is_running():
                action = actions.popleft() if actions else None
                if isinstance(action, np.ndarray):
                    servo.measure(action, viewer, actions)
                elif action == 81:
                    break
                elif action == 82:
                    viewer.release_drag()
                    mujoco.mj_resetData(model, data)
                    data.qpos[:] = initial
                    mujoco.mj_forward(model, data)
                    servo.reset()
                    viewer.clear_lines()
                servo.advance(viewer)
        except (RuntimeError, KeyboardInterrupt) as error:
            print(f"已停止：{error}", flush=True)


if __name__ == "__main__":
    main()
