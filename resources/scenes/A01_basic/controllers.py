import os

import mujoco
import numpy as np

from input_devices.vr.vr import HAND_TO_MEDIAPIPE, VRPose

SIDES = ("left", "right")


class RelativeHands:
    def __init__(self, scene, view_to_head=(0, 0, 0.35)):
        self.scene = scene
        self.frame = None
        self.anchor = scene.head_position - view_to_head
        self.hand_tracking = not scene.grippers
        if self.anchor.shape != (3,) or not np.isfinite(self.anchor).all():
            raise ValueError("头部参考位置必须是有限的三维向量")
        self.offsets, self.space = scene.wrist_offsets, None
        self.targets = np.tile(np.eye(4), (2, 1, 1))
        self.valid = [False, False]
        self.points: list[np.ndarray | None] = [None, None]
        self.controls: list[VRPose | None] = [None, None]
        self.mode = "waiting"
        self._poses = np.tile(np.eye(4), (3, 1, 1))
        self._tracked = np.zeros(3, dtype=bool)
        self._relative = np.eye(4)
        self._quaternion, self._rotation, self._delta = (
            np.zeros(4),
            np.zeros(9),
            np.zeros(3),
        )
        if self.hand_tracking:
            os.environ["WUJI_TELEMETRY_DISABLE"] = "1"
            from wuji_sdk import Handedness, HandModel, RetargetSession, set_log_level

            set_log_level("error")
            for hand, side in zip(
                scene.hands, (Handedness.Left, Handedness.Right), strict=True
            ):
                hand.retargeter = RetargetSession.for_hand(
                    HandModel.WujiHand2, side=side
                )
        self._points = np.zeros((2, 21, 3), dtype=np.float32)

    def update(self, raw):
        self.valid[:] = [False, False]
        self.points[:] = self.controls[:] = [None, None]
        if raw is None or raw.hand_tracking != self.hand_tracking:
            return
        self.mode = "hands" if raw.hand_tracking else "controllers"
        space = raw.session, raw.space_epoch, self.mode
        if space != self.space:
            self.space = space
            self.scene.reset_hands()
        if not raw.focused or not raw.tracking_enabled:
            return
        hands = raw.hand_joints
        if self.hand_tracking and not all(hands):
            return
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
            self.valid[side] = True
            if not raw.hand_tracking:
                self.controls[side] = (raw.left_hand, raw.right_hand)[side]
                continue
            points = self._points[side]
            for index, joint in enumerate(HAND_TO_MEDIAPIPE):
                node = hands[side][joint]
                if node.flags & 0x41 != 0x41:
                    break
                points[index] = node.position
            else:
                self.points[side] = points

    def drive(self, receiver):
        raw = receiver.read()
        if raw is self.frame and self.space is not None:
            self.scene.control_arms(self.targets, self.valid)
            return
        self.frame = raw
        self.update(raw)
        self.scene.control(self.targets, self.valid, self.points, self.controls)


class HandController:
    def __init__(self, limits):
        self.limits = limits.reshape(20, 2)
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
        self.reason = "等待输入"
        self._input = False

    def reset(self, *, open_hand=False):
        if self.retargeter is not None:
            self.retargeter.reset()
        self._input = False
        if open_hand:
            self.command.fill(0)
        self.reason = "手指复位" if open_hand else "保持手指目标"

    def update(self, points, control):
        if points is not None:
            desired = self.retargeter.step(points)
            if np.isfinite(desired).all():
                np.clip(desired, self.limits[:, 0], self.limits[:, 1], out=self.command)
                self._input, self.reason = True, "灵巧手输入"
        elif self._input:
            self.reset()
        return self.command


class GripperController:
    def __init__(self, limits):
        self.limits = limits
        self.command = np.zeros(1)
        self.reason = "等待输入"

    def reset(self, *, open_hand=False):
        if open_hand:
            self.command[0] = 0
        self.reason = "夹爪复位" if open_hand else "保持夹爪目标"

    def update(self, points, control):
        if control is not None and control.flags & 64 and control.axes_supported & 6:
            trigger = control.axes[2 if control.axes_supported & 2 else 3]
            if np.isfinite(trigger):
                self.command[0] = self.limits[0, 1] * np.clip(trigger, 0, 1)
                self.reason = "扳机控制夹爪"
        else:
            self.reason = "保持夹爪目标"
        return self.command
