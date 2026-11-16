import numpy as np

from ..geometry import Pose, rotation_error, rotation_vector


class Motion:
    def __init__(self, robot):
        self.robot = robot

    def command(self, position):
        if "joint_position" not in self.robot.capabilities:
            raise ValueError("此后端使用动力学控制，请显式下发控制力矩")
        self.robot._backend.command(position)

    async def move_to(self, position, duration=1.5, *, kp=40.0, kd=5.0):
        if duration <= 0:
            raise ValueError("过渡时间必须大于零")
        initial = self.robot.read()
        goal = np.asarray(position, dtype=float)
        while self.robot.running:
            elapsed = self.robot.read().time - initial.time
            u = np.clip(elapsed / duration, 0, 1)
            reference = initial.qpos + (3 * u**2 - 2 * u**3) * (goal - initial.qpos)
            if "joint_position" in self.robot.capabilities:
                self.command(reference)
            else:
                velocity = 6 * u * (1 - u) / duration * (goal - initial.qpos)
                self.robot.control_mit(
                    kp,
                    kd,
                    reference,
                    velocity,
                    self.robot.model.gravity(self.robot.read().qpos),
                )
            await self.robot.next_cycle()
            if u >= 1 and (
                "joint_position" not in self.robot.capabilities
                or np.max(abs(self.robot.read().qpos - goal)) < 0.01
            ):
                return
            if elapsed > duration + 8:
                raise RuntimeError("关节目标未能在时限内到达，请检查限位和碰撞")

    async def move_pose(self, site, pose, *, ik, duration=1.5, tolerance=0.003):
        if duration <= 0 or tolerance <= 0:
            raise ValueError("运动时长和位置容差必须大于零")
        if ik.model is not self.robot.model:
            raise ValueError("运动执行器与 IK 须使用同一个机器人模型")
        if "joint_position" not in self.robot.capabilities:
            raise ValueError("位姿插值执行需要位置控制后端")
        initial = self.robot.model.site_pose(site, self.robot.read().qpos)
        start = self.robot.read().time
        angle = rotation_error(initial.rotation, pose.rotation)
        while self.robot.running:
            elapsed = self.robot.read().time - start
            u = np.clip(elapsed / duration, 0, 1)
            blend = 3 * u**2 - 2 * u**3
            desired = Pose(
                initial.position + blend * (pose.position - initial.position),
                rotation_vector(blend * angle) @ initial.rotation,
            )
            solution = await ik.solve(site, desired, seed=self.robot.read().qpos)
            self.command(solution.position)
            await self.robot.next_cycle()
            if (
                u >= 1
                and np.linalg.norm(
                    self.robot.model.site_pose(site, self.robot.read().qpos).position
                    - pose.position
                )
                < tolerance
                and np.linalg.norm(
                    rotation_error(
                        self.robot.model.site_pose(
                            site, self.robot.read().qpos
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
        self.robot._backend.gripper(1 if side == "right" else 0, float(value))
