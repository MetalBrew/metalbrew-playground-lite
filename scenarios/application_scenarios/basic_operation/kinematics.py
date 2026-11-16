import daqp
import mink
import mujoco
import numpy as np

from wbc.locus.deploy import Locus
from wbc.robots.semi_lv1 import WEIGHTS


class ArmKinematics:
    def __init__(self, model):
        self.backend = "wbc"
        self.mink = None
        self.network = Locus(WEIGHTS)
        self.model = model
        self.data = mujoco.MjData(model)
        self.initial = np.zeros(model.nq)
        self.seed = np.zeros(model.nq)
        self.home = model.qpos0.copy()
        self.joint_names = tuple(model.joint(i).name for i in range(model.njnt))
        self.network_joints = np.array(
            [model.joint(name).qposadr[0] for name in self.network.joint_names]
        )
        self.joints = np.array(
            [model.joint(name).qposadr[0] for name in self.joint_names]
        )
        self.dofs = np.array([model.joint(name).dofadr[0] for name in self.joint_names])
        self.lower, self.upper = model.jnt_range.T
        self.wrists = [model.body(name).id for name in self.network.frames]
        self.waist = model.body("waist_yaw_link").id
        self.poses = np.zeros((2, 7))
        self.rotation = np.zeros((3, 3))
        self.jacobian = np.zeros((12, model.nv))
        self.residual = np.zeros(12)
        self.quaternion, self.inverse_quaternion = np.zeros((2, 4))
        self.target_quaternions = np.zeros((2, 4))
        self.weighted_jacobian = np.zeros((12, len(self.joints)))
        self.task_weights = np.tile((1, 1, 1, 0.3, 0.3, 0.3), 2)
        self.posture_weights = (
            np.array(
                [
                    0.05 if name.startswith("waist_") else 1e-3
                    for name in self.joint_names
                ]
            )
            ** 2
        )
        self.damping = np.diag(self.posture_weights + 1e-6)
        self.bounds = np.eye(len(self.joints))
        self.senses = np.zeros(len(self.joints), dtype=np.int32)

    def set_backend(self, backend):
        if backend == "mink" and self.mink is None:
            self.mink = MinkKinematics(self.model, self.home, self.network.frames)
        self.backend = backend

    def solve(self, targets, joints):
        if self.backend == "mink" and self.mink is not None:
            self.data.qpos[:] = self.mink.solve(targets, joints)
            mujoco.mj_kinematics(self.model, self.data)
            return self.data.qpos
        for quaternion, target in zip(self.target_quaternions, targets):
            mujoco.mju_mat2Quat(quaternion, target[:3, :3].ravel())
        self.initial[:] = joints
        self._network(targets)
        self.seed[:] = self.data.qpos
        network_cost = self._cost(0.01)
        self.data.qpos[:] = self.initial
        self._linearize(targets)
        if network_cost < self._cost(0.01):
            self.data.qpos[:] = self.seed
            self._linearize(targets)
        for _ in range(8):
            jacobian = self.weighted_jacobian
            np.take(self.jacobian, self.dofs, axis=1, out=jacobian, mode="clip")
            jacobian *= self.task_weights[:, None]
            position = self.data.qpos[self.joints]
            cost = self._cost()
            correction, _, status, _ = daqp.solve(
                jacobian.T @ jacobian + self.damping,
                -jacobian.T @ (self.residual * self.task_weights)
                - self.posture_weights * (self.home[self.joints] - position),
                self.bounds,
                np.minimum(self.upper[self.joints] - position, 0.15),
                np.maximum(self.lower[self.joints] - position, -0.15),
                self.senses,
            )
            if status != 1:
                raise RuntimeError("WBC IK 关节约束求解失败，已停止演示")
            for _ in range(6):
                self.data.qpos[self.joints] = position + correction
                self._linearize(targets)
                if self._cost() <= cost:
                    break
                correction *= 0.5
            else:
                self.data.qpos[self.joints] = position
                break
            if np.max(np.abs(correction)) < 1e-5:
                break
        mujoco.mj_kinematics(self.model, self.data)
        return self.data.qpos

    def _network(self, targets):
        self.data.qpos[:] = self.initial
        mujoco.mj_kinematics(self.model, self.data)
        inverse = self.data.xmat[self.waist].reshape(3, 3).T
        origin = self.data.xpos[self.waist]
        for pose, target in zip(self.poses, targets):
            np.matmul(inverse, target[:3, 3] - origin, out=pose[:3])
            pose[:3] += self.model.body_pos[self.waist]
            np.matmul(inverse, target[:3, :3], out=self.rotation)
            mujoco.mju_mat2Quat(pose[3:], self.rotation.ravel())
        angles = self.network.solve(self.poses)
        if not np.isfinite(angles).all():
            raise RuntimeError("WBC IK 返回无效关节位置，已停止演示")
        self.data.qpos[self.network_joints] = np.clip(
            angles, self.lower[self.network_joints], self.upper[self.network_joints]
        )
        self._linearize(targets)

    def _cost(self, continuity=0.0):
        error = self.residual * self.task_weights
        posture = self.data.qpos[self.joints] - self.home[self.joints]
        change = self.data.qpos[self.joints] - self.initial[self.joints]
        return (
            error @ error
            + (posture * self.posture_weights) @ posture
            + continuity * (change @ change)
        )

    def _linearize(self, targets):
        mujoco.mj_kinematics(self.model, self.data)
        mujoco.mj_comPos(self.model, self.data)
        for side, body in enumerate(self.wrists):
            start = side * 6
            self.residual[start : start + 3] = (
                targets[side, :3, 3] - self.data.xpos[body]
            )
            mujoco.mju_negQuat(self.inverse_quaternion, self.data.xquat[body])
            mujoco.mju_mulQuat(
                self.quaternion, self.target_quaternions[side], self.inverse_quaternion
            )
            mujoco.mju_quat2Vel(
                self.residual[start + 3 : start + 6], self.quaternion, 1
            )
            mujoco.mj_jacBody(
                self.model,
                self.data,
                self.jacobian[start : start + 3],
                self.jacobian[start + 3 : start + 6],
                body,
            )


class MinkKinematics:
    def __init__(self, model, home, frames):
        self.configuration = mink.Configuration(model)
        self.ee_tasks = [mink.FrameTask(name, "body", 1.0, 0.3) for name in frames]
        waist = np.array(
            [model.joint(i).name.startswith("waist_") for i in range(model.njnt)]
        )
        self.posture = mink.PostureTask(model, cost=np.where(waist, 0.05, 1e-3))
        self.home = home
        self.tasks = (self.posture,)
        self.constraints = tuple(mink.Elastic(task) for task in self.ee_tasks)
        self.limits = (
            mink.ConfigurationLimit(model),
            mink.VelocityLimit(
                model, {model.joint(i).name: 0.15 for i in range(model.njnt)}
            ),
        )

    def solve(self, targets, joints):
        self.configuration.update(joints)
        self.posture.set_target(self.home)
        for task, target in zip(self.ee_tasks, targets):
            task.set_target(mink.SE3.from_matrix(target))
        for _ in range(8):
            velocity = mink.solve_ik(
                self.configuration,
                dt=1.0,
                solver="daqp",
                tasks=self.tasks,
                limits=self.limits,
                constraints=self.constraints,
            )
            self.configuration.integrate_inplace(velocity, 1.0)
            if np.max(np.abs(velocity)) < 1e-5:
                break
        return self.configuration.data.qpos
