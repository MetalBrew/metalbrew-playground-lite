import asyncio
import itertools

import numpy as np
from IPython.display import Markdown, display
from metalbrew_playground import Pose, Simulation
from metalbrew_playground.model import PlanningModel
from metalbrew_sdk.camera.camera import Cameras, decode_jpeg
from metalbrew_sdk.robot import Runtime

from . import above, sample_path
from .planner import Planner, rz, turn
from .servo import corrected_goal, residual, transform_goals
from .vision import View, calibrated_view


class Workcell:
    geometry = {}
    uniform_carry = False
    grip_angle = 0.24

    def __init__(self, speed=1, *, obstacles=(), calibration=None, backend="sim"):
        self.runtime = Runtime(backend=backend, state_machine=False)
        self.jaws = self.runtime.end_effector(
            self.runtime.eef_specs["gripper"], self.runtime.robot()
        )
        self.control = self.runtime.prepare(control_hz=100)
        self.sim = Simulation(self.runtime) if self.control.simulation else None
        self.model = PlanningModel()
        self.plan = Planner(self.model, self.geometry, obstacles)
        self.speed = speed
        self.calibration = calibration or {}
        self.held = {}
        self.move_count = 0

    async def scan(self, gain=1, noise=0, threshold=None):
        photo = await self.observe()
        if gain != 1 or noise:
            pixels = photo.rgb.astype("f") * gain
            pixels += np.random.default_rng(7).normal(0, noise, pixels.shape)
            photo.rgb = np.clip(pixels, 0, 255).astype("uint8")
        tags = sorted(photo.corners([]))
        if threshold is None:
            print(f"Tag ({len(tags)}): {tags}")
            return photo.preview()
        found = [p for p in await self.detect_parts(photo) if p[2] >= threshold]
        counts = [sum(p[0] == i for p in found) for i in range(3)]
        print(f"Tag {tags} · A/B/X {counts}")
        return photo.preview(found, self.plane)

    @staticmethod
    def correction(slip_mm, spin_deg):
        tool = Pose([0, 0, 0])
        observed = Pose([slip_mm / 1000, 0, 0], rz(np.deg2rad(spin_deg)))
        correction = corrected_goal(tool, tool, observed)
        angle = np.arctan2(correction.rotation[1, 0], correction.rotation[0, 0])
        print(
            f"XY {(correction.position[:2] * 1000).round(2)} mm · {np.rad2deg(angle):+.1f}°"
        )

    async def preview(self, *target):
        view, p, q = await self.measure_target(*target)
        print(
            f"{np.linalg.norm(p[:2] - q[:2]) * 1000:.1f} mm → {(q[:2] * 1000).round(1)} mm"
        )
        return view.preview(arrows=[(p, q)])

    async def transfer(self, *target):
        _, p, q = await self.measure_target(*target)
        before = np.linalg.norm(p[:2] - q[:2]) * 1000
        count = self.move_count
        async with self.runtime.session(self.control):
            await self.start()
            await self.place(*target)
        view, p, q = await self.measure_target(*target)
        after = np.linalg.norm(p[:2] - q[:2]) * 1000
        print(
            f"×{self.move_count - count} · {before:.1f} → {after:.1f} mm / {self.tolerance} mm"
        )
        return view.preview(arrows=[(p, q)])

    async def run(self):
        rounds = 0
        status = display(Markdown("…"), display_id=True)
        async with self.runtime.session(self.control):
            await self.start()
            while True:
                await self.cycle()
                rounds += 1
                status.update(Markdown(f"**↻ {rounds}** · ×{self.move_count}"))

    def tool_pose(self, side):
        p, R, _ = self.plan.pose(side, self.control.q)
        return Pose(p, R)

    async def observe(self, name="overhead"):
        if self.sim is not None:
            image = await self.sim.capture(name, depth=False)
            return View(
                image.rgb, image.position, image.rotation * [1, -1, -1], image.focal
            )

        wrist = "wrist" in name
        channel = "observation.images." + (
            name.split("/")[0] + "_wrist" if wrist else "global"
        )
        async with Cameras(channel) as cameras:
            _, jpeg = await cameras.next_frame(channel)
        rgb = decode_jpeg(jpeg)[:, :, ::-1]
        if not wrist:
            rgb = np.split(rgb, 2, axis=1)[0]
            name = "head_left_camera"
        camera = self.model.camera(name, self.control.q)
        return calibrated_view(
            rgb.copy(), camera, self.calibration.get(name, {}), wrist
        )

    async def wrist_view(self, side):
        arm = ("right", "left")[side]
        return await self.observe(f"{arm}/{arm}_wrist_camera")

    async def check_slip(self, side, previous):
        tool = self.tool_pose(side)
        view = await self.wrist_view(side)
        part = self.held[side](view, tool)
        relative = Pose(
            tool.rotation.T @ (part.position - tool.position),
            tool.rotation.T @ part.rotation,
        )
        shift, spin = residual(previous.get(side, relative), relative)
        if shift > 0.009 or spin > 0.20:
            raise ValueError("grip shifted")
        previous[side] = relative

    def check_grip(self, phase):
        for side in self.held:
            angle = self.jaws.position[1 - side]
            if not 0.14 <= angle <= 0.63:
                raise ValueError(f"{phase} · grip lost {angle:.3f}")

    async def drive(self, path, seconds, sides, grip, phase):
        samples, u = sample_path(
            path,
            seconds,
            self.control.dt,
            self.speed,
            self.uniform_carry and phase == "carry",
        )
        start = self.jaws.command.copy()
        delta = np.zeros_like(start)
        if grip is not None:
            for side in sides:
                delta[1 - side] = grip - start[1 - side]
        error = np.empty_like(path[0])
        tracking = (
            itertools.cycle(sides) if phase in ("lift", "carry", "place") else None
        )
        previous, pending, next_frame = {}, None, 0.06
        i = 0

        def step(state):
            nonlocal i, pending, next_frame
            if self.sim is not None and self.sim.dragging:
                raise ValueError("drag")
            self.check_grip(phase)
            if pending is not None and pending.done():
                pending.result()
                pending = None
            if (
                tracking
                and pending is None
                and state.elapsed >= next_frame
                and i < len(u) - 5
            ):
                pending = asyncio.create_task(self.check_slip(next(tracking), previous))
                next_frame = state.elapsed + 0.16 / len(sides)

            np.subtract(state.q, samples[i - 1] if i else path[0], out=error)
            lag = np.max(np.abs(error, out=error))
            if not np.isfinite(lag) or lag > 0.12 or state.index > len(u) * 2 + 40:
                raise ValueError(f"{phase} · tracking error {lag:.3f}")
            if i == len(u):
                return False if lag < 0.003 else None
            if i and lag > 0.035:
                return
            state.target[:] = samples[i]
            np.multiply(delta, u[i], out=self.jaws.command)
            np.add(self.jaws.command, start, out=self.jaws.command)
            i += 1

        try:
            await self.runtime.run(self.control, step)
        finally:
            if pending is not None:
                await pending

    async def rest(self, seconds):
        await self.runtime.run(self.control, None, duration=seconds)

    async def move(self, poses, seconds, phase, grip=None):
        self.plan.grip[:] = self.jaws.position
        path = self.plan.route(self.control.q, poses, phase)
        await self.drive(path, seconds, poses, grip, phase)

    async def push(self, side, start, end, seconds, yaw=0, sample=None):
        rotation = turn(side, yaw)
        source = {side: Pose(start, rotation)}
        target = {side: Pose(end, rotation)}
        async with self.runtime.session(self.control):
            await self.start()
            await self.move(above(source, 0.91), 0.8, "approach")
            await self.move(source, 0.5, "lower")
            await self.move(target, seconds, "push")
            reading = sample() if sample else None
            await self.move(source, 0.6, "withdraw")
            await self.move(above(source, 0.91), 0.5, "back")
            await self.start()
            return reading

    async def start(self):
        self.held.clear()
        self.plan.frames.clear()
        self.plan.grip[:] = self.jaws.position
        self.plan.configure({}, "park")
        q = self.control.q
        path = self.plan.check(
            q,
            slice(None),
            (self.plan.lower, self.plan.upper),
            np.array([q, self.model.home]),
            False,
        )
        await self.drive(path, 0.32, (0, 1), 0, "park")
        await self.rest(0.16)

    async def center_grasp(self, estimates, trackers, gap, approach=None):
        for i in range(4):
            poses, ready = {}, bool(i)
            for side, estimate in estimates.items():
                pose = trackers[side](await self.wrist_view(side), estimate)
                distance, angle = residual(estimate, pose)
                if distance > 0.035 or angle > 0.85:
                    raise ValueError("target moved")
                ready &= distance < 0.0025 and angle < 0.06
                estimates[side] = pose
                poses[side] = approach(side, pose, gap) if approach else pose
            if ready:
                return poses
            pre = {
                s: Pose(p.position - gap * p.rotation[:, 0], p.rotation)
                for s, p in poses.items()
            }
            await self.move(pre, 0.20 if not i else 0.10, "lower")
        raise ValueError("unstable grasp pose")

    async def close_grippers(self, poses, trackers):
        await self.move(poses, 0.18, "lower")
        await self.move(poses, 0.20, "close", 1.05)
        await self.rest(0.07)
        self.held.update(trackers)

    async def compensate_grip(self, side, goal):
        tool = self.tool_pose(side)
        actual = self.held[side](await self.wrist_view(side), tool)
        drift, angle = residual(tool, actual)
        if drift > 0.012 or angle > self.grip_angle:
            raise ValueError(f"grasp shift {drift * 1000:.1f} mm")
        return corrected_goal(goal, tool, actual)

    async def update_goals(self, view, goals, fixture):
        rotation, shift, angle = fixture.displacement(view, await self.observe())
        updated = transform_goals(goals, rotation, shift, angle)
        self.plan.transform_frames(fixture.frames, rotation, shift)
        return updated

    async def lower_to_goals(self, goals, seconds):
        commands = {s: await self.compensate_grip(s, p) for s, p in goals.items()}
        for i in range(3):
            await self.move(commands, seconds if not i else 0.12, "place")
            commands = {s: await self.compensate_grip(s, p) for s, p in goals.items()}
            errors = (residual(self.tool_pose(s), p) for s, p in commands.items())
            if all(d < 0.0025 and a < 0.045 for d, a in errors):
                return
        raise ValueError("placement did not converge")

    async def lift_from_table(self, sources, trackers, approach=None):
        gap = min(
            0.035, min(self.clearance - p.position[2] for p in sources.values()) * 0.58
        )
        picked = await self.center_grasp(sources, trackers, gap, approach)
        await self.close_grippers(picked, trackers)
        await self.move(above(picked, self.clearance), 0.30, "lift")

    async def carry_to_table(self, goals, seconds=0.56):
        aligned = {s: await self.compensate_grip(s, p) for s, p in goals.items()}
        await self.move(above(aligned, self.clearance), seconds, "carry")
        await self.lower_to_goals(goals, 0.29)

    async def release_on_table(self, goals):
        self.held.clear()
        await self.move({s: self.tool_pose(s) for s in goals}, 0.18, "release", 0)
        await self.rest(0.07)
        for name in self.plan.targets.values():
            self.plan.frames.pop(name, None)
        await self.move(above(goals, self.clearance), 0.24, "retreat")
        self.move_count += len(goals)

    async def clear_view(self, sides):
        poses = {
            s: Pose([0.21, (2 * s - 1) * 0.43, self.clearance], turn(s)) for s in sides
        }
        await self.move(poses, 0.29, "park", 0)
