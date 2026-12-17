import numpy as np
from metalbrew_playground import Pose
from metalbrew_playground.manipulation import above
from metalbrew_playground.manipulation.planner import turn
from metalbrew_playground.manipulation.servo import (
    Fixture,
    ProfileGrip,
)
from metalbrew_playground.manipulation.vision import decode_parts, frame, yolo_input
from metalbrew_playground.manipulation.workcell import Workcell

from . import geometry as geo


class Relay(Workcell):
    geometry = geo.GEOMETRY
    clearance = 0.851
    plane = 0.790

    tolerance = 6

    def __init__(self, **options):
        super().__init__(**options)
        self.feed = {}

    async def detect_parts(self, view):
        image = view.rectify((0.31, 0, 0.77, 0.79), 0.790) if self.sim is None else view
        output = await self.model.detect(yolo_input(image))
        return decode_parts(image, [output], 0.790)

    async def scan_tray(self):
        view = await self.observe()
        marks = view.tags({10: 0.75025, 11: 0.75025})
        origin, yaw = frame(marks, 10, 11, 0, 0.264)
        self.plan.frames.clear()
        self.plan.see("station", "station", origin, yaw)

        detections = await self.detect_parts(view)
        parts = {}
        for label, xy, score in detections:
            if label not in parts and score >= 0.55:
                parts[label] = xy
                self.plan.see("piece", f"part{label}", xy, yaw)
        if len(parts) != 3:
            raise ValueError("YOLO · expected 3 parts")
        if not self.feed:
            self.feed.update(geo.supply_slots(parts, origin, yaw))
        return view, detections, parts, (origin, yaw)

    async def measure_target(self, part, to_middle):
        view, _, parts, tray = await self.scan_tray()
        source = parts[part]
        slot = (part, 0) if to_middle else (self.feed[part], -1)
        goal, _ = geo.nest_pose(*tray, *slot)
        start_z = end_z = 0.790
        return view, np.r_[source, start_z], np.r_[goal, end_z]

    async def prepare_relay(self, steps):
        view, _, parts, tray = await self.scan_tray()
        slots = {j: (self.feed[j] if row < 0 else j, row) for j, row, _ in steps}
        sources, goals, trackers = {}, {}, {}
        self.plan.targets = {}
        for j, _, arm in steps:
            xy, yaw = geo.nest_pose(*tray, *slots[j])
            if np.linalg.norm(parts[j] - xy) < 0.005:
                continue
            self.plan.targets[arm] = f"part{j}"
            sources[arm] = Pose([*parts[j], 0.789], turn(arm, yaw))
            goals[arm] = Pose([*xy, 0.791], turn(arm, yaw))
            trackers[arm] = ProfileGrip(arm, radius=0.0177, dz=0.001)
        return view, slots, sources, goals, trackers

    async def verify_nests(self, slots):
        _, _, actual, tray = await self.scan_tray()
        for j, slot in slots.items():
            target, _ = geo.nest_pose(*tray, *slot)
            if np.linalg.norm(actual[j] - target) > 0.006:
                raise ValueError(f"nest {j}")

    async def relay(self, *steps):
        view, slots, sources, goals, trackers = await self.prepare_relay(steps)
        if not sources:
            return
        await self.move(above(sources, self.clearance), 0.33, "approach", 0)
        await self.lift_from_table(sources, trackers)
        goals = await self.update_goals(
            view, goals, Fixture((10, 11), 0.75025, ("station",))
        )
        await self.carry_to_table(goals)
        await self.release_on_table(goals)
        await self.clear_view(goals)

        await self.verify_nests(slots)

    async def cycle(self):
        for arm, row in [(0, 1), (1, -1)]:
            await self.relay((0, 0, arm))
            for part in (1, 2):
                await self.relay((part, 0, arm), (part - 1, row, 1 - arm))
            await self.relay((2, row, 1 - arm))

    async def place(self, part, to_middle):
        await self.relay((part, 0 if to_middle else -1, 0))
