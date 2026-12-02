import mink
import mujoco
import numpy as np

from core.motion_safety import ArmWorkspace
from wbc.locus.deploy import Locus
from wbc.robots import semi_lv1


class ArmKinematics:
    def __init__(self, model):
        self.backend = "wbc"
        self.mink = None
        self.network = Locus(semi_lv1.WEIGHTS, robot=semi_lv1)
        self.model = model
        self.data = mujoco.MjData(model)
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
        self.base = model.body("base_link").id
        self.yaw_q = int(model.joint("waist_yaw_joint").qposadr[0])
        self.yaw_joint = model.joint("waist_yaw_joint").id
        self.workspace = ArmWorkspace(model, self.wrists)
        self.task_weights = np.tile((1, 1, 1, 0.3, 0.3, 0.3), 2)
        self.quaternion = np.empty(4)

    def reset_history(self):
        self.network.reset(self.home[self.network_joints])

    def set_backend(self, backend):
        if backend == "mink" and self.mink is None:
            self.mink = MinkKinematics(self.model, self.home, self.network.frames)
        self.backend = backend

    def solve(self, targets, joints):
        if self.backend == "mink" and self.mink is not None:
            self.data.qpos[:] = self.mink.solve(targets, joints)
            mujoco.mj_kinematics(self.model, self.data)
            return self.data.qpos
        self.data.qpos[:] = joints
        yaw = joints[self.yaw_q]
        self.data.qpos[self.yaw_q] = self.model.qpos0[self.yaw_q]
        mujoco.mj_kinematics(self.model, self.data)
        base = self.data.xpos[self.base]
        anchor = self.data.xanchor[self.yaw_joint]
        angle = (self.model.qpos0[self.yaw_q] - yaw) * 0.5
        inverse_yaw = np.array((np.cos(angle), 0, 0, np.sin(angle)))
        for side, (pose, target) in enumerate(
            zip(self.network.poses, targets, strict=True)
        ):
            position = np.empty(3)
            mujoco.mju_rotVecQuat(position, target[:3, 3] - anchor, inverse_yaw)
            position += anchor
            self.workspace.project(self.data, side, position)
            pose[:3] = position - base
            mujoco.mju_mat2Quat(self.quaternion, target[:3, :3].ravel())
            mujoco.mju_mulQuat(pose_quat := np.empty(4), inverse_yaw, self.quaternion)
            pose[3:] = pose_quat
        angles = self.network.solve()
        self.data.qpos[self.yaw_q] = yaw
        if not np.isfinite(angles).all():
            raise RuntimeError("Locus 返回无效关节位置")
        indices = self.network_joints
        self.data.qpos[indices] = np.clip(
            angles, self.lower[indices], self.upper[indices]
        )
        mujoco.mj_kinematics(self.model, self.data)
        return self.data.qpos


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
