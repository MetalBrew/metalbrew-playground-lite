import numpy as np
from metalbrew_playground import Pose
from metalbrew_playground.geometry import rotation_vector
from metalbrew_playground.manipulation import above
from metalbrew_playground.manipulation.planner import turn
from metalbrew_playground.manipulation.servo import (
    Fixture,
    TagGrip,
)
from metalbrew_playground.manipulation.vision import frame
from metalbrew_playground.manipulation.workcell import Workcell

from . import geometry as geo


class Coffee(Workcell):
    geometry = geo.GEOMETRY
    clearance = 0.891
    brew_seconds = 3.0
    tolerance = 6

    async def scan_cup(self):
        view = await self.observe()
        heights = {i: 0.75225 for i in [12, 13, 16, 17, 20, 21, 22, 23]}
        heights.update({6: 0.83225, 7: 0.77225, 8: 0.77225})
        marks = view.tags(heights, [6, 7, 8])
        docks = [geo.tray_frame(marks, j) for j in (0, 1)]
        nozzle = frame(marks, 7, 8, -0.105, 0.16)
        self.plan.frames.clear()
        targets = []
        for i, (xy, yaw) in enumerate([*docks, nozzle]):
            targets.append(geo.handle_target(xy, yaw))
            self.plan.see("dock" if i < 2 else "outlet", f"fixture{i}", xy, yaw)
        xy, yaw = marks[6]
        at_machine = np.linalg.norm(xy - targets[2][0]) < 0.065
        if at_machine:
            xy = view.xy(view.marks[6], 0.85185).mean(0)
        yaw = yaw % (2 * np.pi) - np.pi
        self.plan.see("cup", "part0", xy, yaw, 0.0196 * at_machine)
        return view, (xy, yaw), targets, at_machine

    async def measure_target(self, destination):
        view, (source, _), targets, raised = await self.scan_cup()
        goal, _ = targets[destination]
        start_z = 0.85185 if raised else 0.83225
        end_z = 0.85185 if destination == 2 else 0.83225
        return view, np.r_[source, start_z], np.r_[goal, end_z]

    def cup_poses(self, arm, dest, cup, targets, at_machine):
        xy, yaw = cup
        target, angle = targets[dest]
        self.plan.targets = {arm: "part0"}
        sources = {arm: Pose([*xy, 0.8506 if at_machine else 0.831], turn(arm, yaw))}
        trackers = {arm: TagGrip(6, 0.00125, turn(arm, np.pi))}
        goals = {arm: Pose([*target, 0.852 if dest == 2 else 0.833], turn(arm, angle))}
        tags = (7, 8) if dest == 2 else tuple(i + dest for i in (12, 16, 20, 22))
        fixture = Fixture(tags, 0.77225 if dest == 2 else 0.75225, (f"fixture{dest}",))
        return sources, trackers, goals, fixture

    async def deliver(self, arm, dest):
        view, cup, targets, at_machine = await self.scan_cup()
        if np.linalg.norm(cup[0] - targets[dest][0]) < 0.006:
            return
        sources, trackers, goals, fixture = self.cup_poses(
            arm, dest, cup, targets, at_machine
        )
        await self.move(above(sources, self.clearance), 0.33, "approach", 0)
        await self.lift_from_table(sources, trackers)

        goals = await self.update_goals(view, goals, fixture)
        await self.carry_to_table(goals)
        await self.release_on_table(goals)
        await self.clear_view(goals)
        _, (actual, _), targets, _ = await self.scan_cup()
        if np.linalg.norm(actual - targets[dest][0]) > 0.006:
            raise ValueError("cup alignment")

    async def press_button(self):
        self.plan.targets = {1: "button"}
        R = rotation_vector([0, np.deg2rad(13), 0])
        await self.move({1: Pose([0.31, 0.179, 1.02], R)}, 0.42, "approach", 0)
        head, wrist = await self.observe("head_camera"), await self.wrist_view(1)
        rays = [geo.button_rays(v, v.corners([18, 19])) for v in (head, wrist)]
        key, tool = geo.button_pose(geo.triangulate_corners(*rays))
        self.plan.see("key", "button", key[:2], dz=key[2])
        for offset, seconds in [
            (-0.043, 0.42),
            (-0.014, 0.20),
            (-0.0036, 0.18),
            (-0.0036, 0.12),
            (-0.045, 0.28),
        ]:
            await self.move(
                {1: Pose(key + tool[:, 0] * offset, tool)}, seconds, "press", 0.70
            )
        await self.clear_view([1])

    async def brew(self):
        await self.deliver(0, 2)
        await self.press_button()
        await self.rest(self.brew_seconds)
        _, _, _, at_machine = await self.scan_cup()
        if not at_machine:
            raise ValueError("cup moved")

    async def wait_for_return(self):
        if self.sim is not None:
            await self.rest(0.7)
            return
        for present in (False, True):
            stable = 0
            while stable < 3:
                await self.rest(0.5)
                view = await self.observe()
                marks = view.corners([7, 8])
                matches = not present and 6 not in marks
                if present and 6 in marks:
                    _, (xy, _), targets, _ = await self.scan_cup()
                    matches = np.linalg.norm(xy - targets[1][0]) < 0.04
                stable = stable + 1 if matches else 0

    async def cycle(self):
        await self.brew()
        await self.deliver(1, 1)
        await self.wait_for_return()
        await self.deliver(1, 2)
        await self.deliver(0, 0)

    async def place(self, destination):
        await self.deliver(0, destination)
