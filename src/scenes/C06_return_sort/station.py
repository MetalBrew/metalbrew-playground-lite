import numpy as np
from metalbrew_playground import Pose
from metalbrew_playground.manipulation.planner import Blocked, turn
from metalbrew_playground.manipulation.servo import (
    Fixture,
    ProfileGrip,
)
from metalbrew_playground.manipulation.vision import decode_parts, frame, yolo_input
from metalbrew_playground.manipulation.workcell import Workcell

from . import geometry as geo


class ReturnSort(Workcell):
    geometry = geo.GEOMETRY
    clearance = 1.006
    plane = 0.771

    async def detect_parts(self, view):
        image = view.rectify((0.33, 0, 0.78, 0.76), 0.771) if self.sim is None else view
        tensor = yolo_input(image, dish=True)
        outputs = [
            await self.model.detect(tensor),
            await self.model.detect(tensor[:, ::-1]),
        ]
        return decode_parts(image, outputs, 0.771, dish=True)

    async def scan_dish(self):
        view = await self.observe()
        marks = view.tags({i: 0.96225 for i in range(24, 28)})
        baskets = [frame(marks, i, i + 1, 0.05, 0.102) for i in (24, 26)]
        if baskets[0][0][1] * baskets[1][0][1] >= 0:
            raise ValueError("opposite bins needed")
        self.plan.frames.clear()
        for i, (xy, yaw) in marks.items():
            self.plan.see("plate", f"tag{i}", xy, yaw, 0.96225)
        for i, (xy, yaw) in enumerate(baskets):
            self.plan.see("basket", f"basket{i}", xy, yaw)

        parts = await self.detect_parts(view)
        for i, (label, xy, _) in enumerate(parts):
            self.plan.see("piece" if label < 2 else "clutter", f"part{i}", xy)
        return view, parts, baskets

    def choose_moves(self, parts, baskets, preferred=None):
        counts = geo.inferred_counts(parts)
        candidates = geo.pickup_candidates(parts, baskets, counts)
        i = next((n for n in candidates if parts[n][0] == preferred), candidates[0])
        k = parts[i][0]
        arm = int(baskets[k][0][1] > 0)
        if geo.needs_handoff(parts[i], baskets):
            return [(1 - arm, i, geo.handoff_point(parts, arm))], True
        moves = [(arm, i, geo.drop_point(baskets[k], counts[k]))]
        if counts[k] == 2:
            other = next((n for n in candidates if parts[n][0] != k), None)
            if other is None:
                raise ValueError("both bins need a final piece")
            moves.append((1 - arm, other, geo.drop_point(baskets[1 - k], 2)))
        return moves, False

    def standby(self, arm):
        return Pose([0.24, (2 * arm - 1) * 0.26, 0.956], turn(arm))

    async def pick_part(self, arm, i, xy, high, handoff):
        self.plan.targets = {arm: f"part{i}"}
        ready = self.standby(arm)
        if np.linalg.norm(self.tool_pose(arm).position - ready.position) > 0.005:
            await self.move({arm: ready}, 0.32, "approach", 0)
        await self.move({arm: Pose([*xy, 0.891], turn(arm))}, 0.36, "transit", 0)
        trackers = {arm: ProfileGrip(arm, radius=0.018, dz=-0.003, sphere=True)}
        height = geo.pickup_height(xy[0])
        self.plan.grip[:] = self.jaws.position
        for yaw in np.deg2rad([0, 19, -19, 32, -32, 45, -45, 58, -58]):
            R = turn(arm, yaw)
            source = Pose([*xy, height], R)
            q = self.control.q
            try:
                if yaw:
                    transit = {arm: Pose([*xy, 0.891], R)}
                    q = self.plan.route(q, transit, "transit")[-1]
                self.plan.route(q, {arm: source}, "lower")
                break
            except Blocked as exc:
                last = exc
        else:
            raise last
        if yaw:
            await self.move(transit, 0.28, "transit", 0)
        picked = await self.center_grasp({arm: source}, trackers, 0.037)
        await self.close_grippers(picked, trackers)
        xy = picked[arm].position[:2]
        if yaw:
            await self.move({arm: Pose([*xy, 0.849], R)}, 0.32, "lift")
        await self.move(
            {arm: Pose([*xy, high], turn(arm))}, 0.44 if handoff else 0.64, "lift"
        )

    async def carry_part(self, view, arm, label, dest, high, handoff):
        goals = {arm: Pose([*dest, 0.777 if handoff else 0.986], turn(arm))}
        if not handoff:
            tag = 24 + 2 * label
            frames = (f"basket{label}", f"tag{tag}", f"tag{tag + 1}")
            goals = await self.update_goals(
                view, goals, Fixture((tag, tag + 1), 0.96225, frames)
            )
        target = await self.compensate_grip(arm, goals[arm])
        pose = Pose([*target.position[:2], high], turn(arm))
        await self.move({arm: pose}, 0.36 if handoff else 0.45, "carry")
        await self.lower_to_goals(goals, 0.42 if handoff else 0.15)
        self.plan.frames.pop(self.plan.targets[arm], None)

    async def release_part(self, arm):
        del self.held[arm]
        await self.move({arm: self.tool_pose(arm)}, 0.18, "release", 0)
        await self.rest(0.12)
        self.move_count += 1

    async def clear_bins(self, moves, high):
        arms = [arm for arm, _, _ in moves]
        await self.move(
            {s: Pose([*self.tool_pose(s).position[:2], high], turn(s)) for s in arms},
            0.26,
            "retreat",
        )
        await self.move({s: self.standby(s) for s in arms}, 0.36, "transit", 0)
        await self.rest(0.24)

    async def distribute(self, preferred=None):
        view, parts, baskets = await self.scan_dish()
        moves, handoff = self.choose_moves(parts, baskets, preferred)
        high = 0.906 if handoff else self.clearance
        for arm, i, dest in moves:
            label, xy, _ = parts[i]
            await self.pick_part(arm, i, xy, high, handoff)
            await self.carry_part(view, arm, label, dest, high, handoff)
        for arm, _, _ in reversed(moves):
            await self.release_part(arm)
            if self.held:
                await self.rest(1.45)
        await self.clear_bins(moves, high)
        return len(moves) == 2 and await self.verify_return()

    async def verify_return(self):
        await self.rest(3.2)
        _, returned, _ = await self.scan_dish()
        if geo.inferred_counts(returned) != [0, 0]:
            raise ValueError("incomplete return")
        return True

    async def cycle(self):
        while not await self.distribute():
            pass

    async def preview(self, preferred):
        view, parts, baskets = await self.scan_dish()
        moves, handoff = self.choose_moves(parts, baskets, preferred)
        arrows = []
        for arm, i, goal in moves:
            label, xy, score = parts[i]
            z = 0.771 if handoff else 0.96225
            arrows.append(([*xy, 0.771], [*goal, z]))
            print("RL"[arm], "AB"[label], f"{score:.0%}", "↔" if handoff else "↓")
        return view.preview(arrows=arrows)

    async def transfer(self, preferred):
        _, before, _ = await self.scan_dish()
        count = self.move_count
        async with self.runtime.session(self.control):
            await self.start()
            await self.distribute(preferred)
        view, after, _ = await self.scan_dish()
        print(
            f"×{self.move_count - count} · A/B {geo.inferred_counts(before)} → {geo.inferred_counts(after)}"
        )
        return view.preview(after, 0.771)
