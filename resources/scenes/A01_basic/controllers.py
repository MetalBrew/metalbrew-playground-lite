from time import perf_counter

import mujoco
import numpy as np

from input_devices.vr.vr import VRPose
from playground_lite.resources.scenes.A01_basic.transition import (
    TargetTransition,
)

SIDES = ("left", "right")
HAND_POINTS = (
    1,
    *range(2, 6),
    *range(7, 11),
    *range(12, 16),
    *range(17, 21),
    *range(22, 26),
)


class RelativeHands:
    def __init__(self, scene, view_to_head=(0, 0, 0.35)):
        self.scene = scene
        self.paused = False
        self.anchor = scene.head_position - view_to_head
        self.hand_tracking = not scene.grippers
        if self.anchor.shape != (3,) or not np.isfinite(self.anchor).all():
            raise ValueError("头部参考位置必须是有限的三维向量")
        self.offsets, self.space = scene.wrist_offsets, None
        self.targets = np.tile(np.eye(4), (2, 1, 1))
        self.transition = TargetTransition(
            scene.model, tuple(f"{side}_wrist_pitch_link" for side in SIDES)
        )
        self._target_quats = np.zeros((2, 4))
        self._transition_targets = {}
        self.valid, self.reasons = [False, False], ["等待输入"] * 2
        self.points: list[np.ndarray | None] = [None, None]
        self.controls: list[VRPose | None] = [None, None]
        self.mode, self.source = "waiting", "等待 VR"
        self._poses = np.tile(np.eye(4), (3, 1, 1))
        self._tracked = np.zeros(3, dtype=bool)
        self._relative = np.eye(4)
        self._quaternion, self._rotation, self._delta = (
            np.zeros(4),
            np.zeros(9),
            np.zeros(3),
        )
        self._local, self._rotated = np.zeros((2, 21, 3))
        self._points = np.zeros((2, 21, 3), dtype=np.float32)

    def update(self, raw):
        self.valid[:] = [False, False]
        self.points[:] = self.controls[:] = [None, None]
        self.reasons[:] = ["保持目标"] * 2
        if raw is None or raw.hand_tracking != self.hand_tracking:
            return
        self.mode, self.source = (
            "hands" if raw.hand_tracking else "controllers",
            raw.device_name,
        )
        space = raw.session, raw.space_epoch, self.mode
        if space != self.space:
            self.space = space
            self.transition.reset()
            self.scene.reset_hands()
        if not raw.focused or not raw.tracking_enabled:
            return
        hands = raw.hand_joints
        nodes = (
            tuple(hand[1] for hand in hands)
            if raw.hand_tracking
            else raw.raw_controllers
        )
        if len(nodes) != 2:
            return
        self._tracked.fill(False)
        for index, node in enumerate((raw.head, *nodes)):
            if node.flags & 15 != 15:
                continue
            self._quaternion[:] = node.quaternion
            norm = np.linalg.norm(self._quaternion)
            if not np.isfinite(norm) or norm < 1e-12:
                continue
            self._quaternion /= norm
            mujoco.mju_quat2Mat(self._rotation, self._quaternion)
            self._poses[index, :3, :3] = self._rotation.reshape(3, 3)
            self._poses[index, :3, 3] = node.position
            self._tracked[index] = True
        if not self._tracked[0]:
            return
        view = self._poses[0]
        for side in range(2):
            if not self._tracked[side + 1]:
                continue
            wrist, relative, target = (
                self._poses[side + 1],
                self._relative,
                self.targets[side],
            )
            np.matmul(view[:3, :3].T, wrist[:3, :3], out=relative[:3, :3])
            np.subtract(wrist[:3, 3], view[:3, 3], out=self._delta)
            np.matmul(view[:3, :3].T, self._delta, out=relative[:3, 3])
            np.matmul(relative, self.offsets[self.mode][side], out=target)
            target[:3, 3] += self.anchor
            self.valid[side], self.reasons[side] = True, "输入有效"
            if not raw.hand_tracking:
                self.controls[side] = (raw.left_hand, raw.right_hand)[side]
                continue
            for index, joint in enumerate(HAND_POINTS):
                node = hands[side][joint]
                if node.flags & 5 != 5 or node.flags & 128:
                    break
                self._local[index] = node.position
            else:
                self._local -= wrist[:3, 3]
                np.matmul(self._local, wrist[:3, :3], out=self._rotated)
                points = self._points[side]
                np.multiply(self._rotated[:, 1], 2 * side - 1, out=points[:, 0])
                np.multiply(self._rotated[:, 2], 1 - 2 * side, out=points[:, 1])
                np.negative(self._rotated[:, 0], out=points[:, 2])
                self.points[side] = points

    def drive(self, receiver):
        self.update(None if self.paused else receiver.read())
        targets = self._transition_targets
        targets.clear()
        for side, valid in enumerate(self.valid):
            if valid:
                targets[f"{SIDES[side]}_pos"] = self.targets[side, :3, 3]
                mujoco.mju_mat2Quat(
                    self._target_quats[side], self.targets[side, :3, :3].ravel()
                )
                targets[f"{SIDES[side]}_quat"] = self._target_quats[side]
        self.transition.enter(targets, self.scene.data.qpos, perf_counter())
        for side, valid in enumerate(self.valid):
            if valid:
                self.targets[side, :3, 3] = targets[f"{SIDES[side]}_pos"]
                mujoco.mju_quat2Mat(self._rotation, targets[f"{SIDES[side]}_quat"])
                self.targets[side, :3, :3] = self._rotation.reshape(3, 3)
        self.scene.control(self.targets, self.valid, self.points, self.controls)


class HandController:
    def __init__(self, side, limits):
        self.limits = limits.reshape(20, 2)
        self.side = side
        self.retargeter = None
        self.command = np.zeros(20)
        self.closed = np.array(
            (
                (1.55, -0.22, 0.97, 1.2),
                (1.55, -0.07, 0.97, 1.2),
                (1.55, 0, 0.97, 1.2),
                (1.55, 0.05, 0.97, 1.2),
            )
        )
        self._desired, self._delta = np.zeros((2, 20))
        self.reason = "等待输入"
        self._resetting, self._input = False, False

    def reset(self, *, open_hand=False):
        if self.retargeter is not None:
            self.retargeter.reset()
        self._input = False
        self._resetting |= open_hand
        self.reason = "保持手指目标"

    def update(self, points, control, dt=0.01):
        if self._resetting:
            self._desired.fill(0)
            np.abs(self.command, out=self._delta)
            self._resetting = bool(self._delta.max() > 1e-6)
            self.reason = "手指复位"
        elif points is not None:
            if self.retargeter is None:
                from metalbrew_drivers.eef.wuji_hand2 import Retargeter

                self.retargeter = Retargeter(self.side)
            if not self._input:
                self.retargeter.reset()
            self._input, self.reason = True, "灵巧手输入"
            try:
                self._desired[:] = np.asarray(self.retargeter.retarget(points)).reshape(
                    20
                )
            except (ValueError, RuntimeError) as error:
                self.reason = str(error)
                return self.command
        else:
            if self._input:
                self.reset()
            return self.command
        if not np.isfinite(self._desired).all():
            return self.command
        np.clip(self._desired, self.limits[:, 0], self.limits[:, 1], out=self._desired)
        np.subtract(self._desired, self.command, out=self._delta)
        np.clip(self._delta, -2 * dt, 2 * dt, out=self._delta)
        self.command += self._delta
        return self.command


class GripperController:
    def __init__(self, limits):
        self.limits = limits
        self.command = np.zeros(1)
        self.speed = 2.0
        self.profile, self.reason = "direct", "等待输入"
        self._opening = False

    def reset(self, *, open_hand=False):
        self._opening |= open_hand
        self.reason = "保持夹爪目标"

    def update(self, points, control, dt=0.01):
        desired = self.command[0]
        if self._opening:
            desired = 0.0
            self._opening = self.command[0] > 1e-6
            self.reason = "夹爪复位"
        elif control is not None and control.flags & 64 and control.axes_supported & 6:
            trigger = control.axes[2 if control.axes_supported & 2 else 3]
            if np.isfinite(trigger):
                desired = self.limits[0, 1] * np.clip(trigger, 0, 1)
                self.reason = "扳机控制夹爪"
        else:
            self.reason = "保持夹爪目标"
        self.command[0] += np.clip(
            desired - self.command[0], -self.speed * dt, self.speed * dt
        )
        return self.command
