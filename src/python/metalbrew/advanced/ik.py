from dataclasses import dataclass

import numpy as np

from ..geometry import rotation_error


@dataclass
class IKSolution:
    position: np.ndarray
    velocity: np.ndarray | None
    position_error: float
    rotation_error: float


def solve_velocity_ik(
    model, site, pose, *, seed, dt, max_velocity=0.8, damping=1e-3, posture_weight=1e-4
):
    if "velocity_ik" not in model._backend.capabilities:
        raise ValueError("此后端不提供速度 QP IK")
    if dt <= 0 or max_velocity <= 0 or damping <= 0 or posture_weight < 0:
        raise ValueError("IK 时间步、限速和阻尼必须为正，姿态权重不能为负")
    q = np.asarray(seed, dtype=float)
    current = model.site_pose(site, q)
    error = np.r_[
        pose.position - current.position,
        rotation_error(current.rotation, pose.rotation),
    ]
    weights = np.array([1, 1, 1, 0.3, 0.3, 0.3])
    J = weights[:, None] * model.site_jacobian(site, q)
    desired_velocity = weights * error * 8.0
    H = J.T @ J + (damping + posture_weight) * np.eye(model.n)
    f = -J.T @ desired_velocity + posture_weight * (q - model.home)
    lower = np.maximum(-max_velocity, (model.lower - q) / dt)
    upper = np.minimum(max_velocity, (model.upper - q) / dt)
    velocity = solve_qp(model, H, f, lower, upper)
    return IKSolution(
        q + dt * velocity,
        velocity,
        float(np.linalg.norm(error[:3])),
        float(np.linalg.norm(error[3:])),
    )


def solve_qp(model, H, f, lower, upper):
    return model._backend.qp(H, f, lower, upper)


class IKSolver:
    def __init__(self, model, solver="Locus", *, precision=False):
        self.model = model
        self.solver = solver
        self.precision = precision

    async def solve(self, site, pose, *, seed):
        if "pose_ik" not in self.model._backend.capabilities:
            raise ValueError("此后端不提供位置 IK，请使用速度 QP IK")
        seed = np.asarray(seed, dtype=float)
        if seed.shape != (self.model.n,) or not np.isfinite(seed).all():
            raise ValueError("IK 初始关节状态无效")
        q = await self.model._backend.solve(
            self.model.sites[site], pose, seed, self.solver, self.precision
        )
        actual = self.model.site_pose(site, q)
        return IKSolution(
            q,
            None,
            float(np.linalg.norm(actual.position - pose.position)),
            float(np.linalg.norm(rotation_error(actual.rotation, pose.rotation))),
        )
