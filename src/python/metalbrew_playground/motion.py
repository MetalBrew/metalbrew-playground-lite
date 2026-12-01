import numpy as np

from .geometry import Pose, rotation_error, rotation_vector
from .model import RobotModel


class Motion:
    def __init__(self, simulation):
        self._simulation = simulation

    def command(self, position):
        self._simulation._backend.command(position)

    async def move_to(self, position, duration=1.5):
        if duration <= 0:
            raise ValueError("过渡时间必须大于零")
        initial = self._simulation.snapshot()
        goal = np.asarray(position, dtype=float)
        while self._simulation.running:
            elapsed = self._simulation.snapshot().time - initial.time
            u = np.clip(elapsed / duration, 0, 1)
            reference = initial.qpos + (3 * u**2 - 2 * u**3) * (goal - initial.qpos)
            self.command(reference)
            await self._simulation.next_cycle()
            if u >= 1 and np.max(abs(self._simulation.snapshot().qpos - goal)) < 0.01:
                return
            if elapsed > duration + 8:
                raise RuntimeError("关节目标未能在时限内到达，请检查限位和碰撞")

    async def move_pose(self, site, pose, *, ik, duration=1.5, tolerance=0.003):
        if duration <= 0 or tolerance <= 0:
            raise ValueError("运动时长和位置容差必须大于零")
        if ik.model is not self._simulation.model:
            raise ValueError("运动执行器与 IK 须使用同一个机器人模型")
        initial = self._simulation.model.site_pose(
            site, self._simulation.snapshot().qpos
        )
        start = self._simulation.snapshot().time
        angle = rotation_error(initial.rotation, pose.rotation)
        while self._simulation.running:
            elapsed = self._simulation.snapshot().time - start
            u = np.clip(elapsed / duration, 0, 1)
            blend = 3 * u**2 - 2 * u**3
            desired = Pose(
                initial.position + blend * (pose.position - initial.position),
                rotation_vector(blend * angle) @ initial.rotation,
            )
            solution = await ik.solve(
                site, desired, seed=self._simulation.snapshot().qpos
            )
            self.command(solution.position)
            await self._simulation.next_cycle()
            if (
                u >= 1
                and np.linalg.norm(
                    self._simulation.model.site_pose(
                        site, self._simulation.snapshot().qpos
                    ).position
                    - pose.position
                )
                < tolerance
                and np.linalg.norm(
                    rotation_error(
                        self._simulation.model.site_pose(
                            site, self._simulation.snapshot().qpos
                        ).rotation,
                        pose.rotation,
                    )
                )
                < 0.04
            ):
                return
            if elapsed > duration + 8:
                raise RuntimeError("目标未能在时限内到达，请检查工作空间和碰撞")

    def gripper(self, value, side="right"):
        if side not in ("left", "right"):
            raise ValueError("Expected left or right side")
        self._simulation.transport.gripper(int(side == "right"), float(value))


async def move_joints(runtime, control, position, duration=1.5, *, kp=40.0, kd=5.0):
    if duration <= 0:
        raise ValueError("过渡时间必须大于零")
    initial = control.read()[0].copy()
    displacement = np.asarray(position, dtype=float) - initial
    model = RobotModel(runtime._connect())

    def step(state):
        u = min(state.active_elapsed / duration, 1)
        state.command[0] = kp
        state.command[1] = kd
        state.target[:] = initial + (3 * u**2 - 2 * u**3) * displacement
        state.command[3] = 6 * u * (1 - u) / duration * displacement
        if state.mode is None:
            state.command[4] = model.gravity(state.read()[0])

    await runtime.run(control, step, duration=duration)
