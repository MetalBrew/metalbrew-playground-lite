import mujoco
import numpy as np

from core.motion_safety import ArmWorkspace, IKSolver
from wbc.keyik.solver import GMRTargets, KeyIKHands
from wbc.robots import semi_lv1


class ArmKinematics:
    def __init__(self, spec):
        for item in (
            *spec.geoms,
            *spec.meshes,
            *spec.materials,
            *spec.textures,
            *spec.cameras,
            *spec.lights,
            *spec.actuators,
        ):
            spec.delete(item)
        self.model = model = spec.compile()
        self.backend = "keyik"
        self.qp = None
        self.network = KeyIKHands(robot=semi_lv1.NAME)
        self.gmr = GMRTargets(model, self.network.inputs, self.network.outputs)
        self.data = self.gmr.data
        self.home = model.qpos0.copy()
        self.joint_names = tuple(model.joint(i).name for i in range(model.njnt))
        self.joints = model.jnt_qposadr
        self.dofs = model.jnt_dofadr
        self.lower, self.upper = model.jnt_range.T
        self.wrists = self.gmr.wrists
        self.base = model.body("base_link").id
        self.yaw_joint = self.gmr.yaw
        self.yaw_q = int(model.jnt_qposadr[self.yaw_joint])
        self.workspace = ArmWorkspace(model, self.wrists)
        self.task_weights = np.tile((1, 1, 1, 0.3, 0.3, 0.3), 2)
        self.quaternion, self.inverse_yaw, self.local_quat = np.zeros((3, 4))
        self.position = np.empty(3)

    def solve(self, targets, joints):
        if self.backend == "qp":
            if self.qp is None:
                self.qp = IKSolver(
                    self.model,
                    1,
                    self.network.inputs,
                    data=self.data,
                    posture=0.001,
                    speed=np.full(self.model.nv, 0.15),
                )
            qp = self.qp
            qp.posture[:] = self.home
            qp.data.qpos[:] = joints
            qp.update()
            for pose, target in zip(qp.targets, targets, strict=True):
                pose[:3] = target[:3, 3]
                mujoco.mju_mat2Quat(pose[3:], target[:3, :3].ravel())
            for _ in range(8):
                qp.step(((1, 0.3), (1, 0.3)), damping=1e-5)
            return qp.data.qpos
        self.data.qpos[:] = joints
        yaw = joints[self.yaw_q]
        self.data.qpos[self.yaw_q] = self.model.qpos0[self.yaw_q]
        mujoco.mj_kinematics(self.model, self.data)
        base = self.data.xpos[self.base]
        anchor = self.data.xanchor[self.yaw_joint]
        angle = (self.model.qpos0[self.yaw_q] - yaw) * 0.5
        inverse_yaw = self.inverse_yaw
        inverse_yaw[0], inverse_yaw[3] = np.cos(angle), np.sin(angle)
        for side, (pose, target) in enumerate(
            zip(self.network.poses, targets, strict=True)
        ):
            position = self.position
            np.subtract(target[:3, 3], anchor, out=position)
            mujoco.mju_rotVecQuat(position, position, inverse_yaw)
            position += anchor
            self.workspace.project(self.data, side, position)
            np.subtract(position, base, out=pose[:3])
            mujoco.mju_mat2Quat(self.quaternion, target[:3, :3].ravel())
            mujoco.mju_mulQuat(self.local_quat, inverse_yaw, self.quaternion)
            pose[3:] = self.local_quat
        self.gmr.solve(self.network.poses, self.network.solve(), base)
        self.data.qpos[self.yaw_q] = yaw
        mujoco.mj_kinematics(self.model, self.data)
        return self.data.qpos
