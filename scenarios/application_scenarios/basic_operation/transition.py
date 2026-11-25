import mujoco
import numpy as np

from core.process import START_TIME


class TargetTransition:
    def __init__(self, model, frames):
        self.model = model
        self.data = mujoco.MjData(model)
        self.bodies = tuple(model.body(name).id for name in frames)
        self.started = np.full(len(frames), -np.inf)
        self.positions = np.empty((len(frames), 3))
        self.quaternions = np.empty((len(frames), 4))
        self.rotation = np.empty(3)
        self.output = np.empty((len(frames), 4))

    def reset(self):
        self.started.fill(-np.inf)

    def enter(self, targets, qpos, now):
        for i, (side, body) in enumerate(
            zip(("left", "right"), self.bodies, strict=True)
        ):
            pos, quat = f"{side}_pos", f"{side}_quat"
            if pos not in targets and quat not in targets:
                self.started[i] = -np.inf
                continue
            if self.started[i] == -np.inf:
                self.data.qpos[:] = qpos
                mujoco.mj_kinematics(self.model, self.data)
                self.positions[i] = self.data.xpos[body]
                self.quaternions[i] = self.data.xquat[body]
                self.started[i] = now
            blend = mujoco.mju_sigmoid((now - self.started[i]) / START_TIME)
            if blend >= 1:
                continue
            if pos in targets:
                targets[pos] = self.positions[i] + blend * (
                    targets[pos] - self.positions[i]
                )
            if quat in targets:
                mujoco.mju_subQuat(self.rotation, targets[quat], self.quaternions[i])
                self.output[i] = self.quaternions[i]
                mujoco.mju_quatIntegrate(self.output[i], self.rotation, blend)
                targets[quat] = self.output[i]
