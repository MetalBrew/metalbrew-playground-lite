import itertools

import numpy as np
from metalbrew_playground import Pose
from metalbrew_playground.manipulation import Transfer, above
from metalbrew_playground.manipulation.planner import Blocked, turn
from metalbrew_playground.manipulation.servo import (
    Fixture,
    TagGrip,
    tag_pose,
)
from metalbrew_playground.manipulation.workcell import Workcell

from . import geometry as geo


class Puzzle(Workcell):
    geometry = geo.GEOMETRY
    clearance = 0.883
    uniform_carry = True
    grip_angle = 0.52

    tolerance = 4.5

    def __init__(self, **options):
        super().__init__(**options)
        self.feed = []

    async def scan_board(self):
        view = await self.observe()
        heights = {i: 0.8077 for i in range(5)}
        heights.update({14: 0.75225, 15: 0.75225})
        marks = view.tags(heights, range(5))
        board, yaw = geo.board_pose(marks)
        slots = geo.slot_centers(board, yaw)
        self.plan.frames.clear()
        self.plan.see("board", "board", board, yaw)
        pieces, inside = [], []
        for j, (target, _) in enumerate(slots):
            inside.append(np.linalg.norm(marks[j][0] - target) < 0.048)
            dz = 0.00608 * inside[j]
            xy = view.xy(view.marks[j], heights[j] + dz).mean(0)
            pieces.append((xy, geo.symmetric_yaw(j, marks[j][1])))
            self.plan.see("piece", f"part{j}", xy, marks[j][1], dz)
        if not self.feed:
            self.feed.extend(geo.return_positions(pieces, board, yaw))
        return view, pieces, slots, inside, marks

    async def measure_target(self, piece, assemble):
        view, pieces, slots, inside, _ = await self.scan_board()
        source, _ = pieces[piece]
        goal, _ = (slots if assemble else self.feed)[piece]
        start_z = 0.8077 + 0.00608 * inside[piece]
        end_z = 0.81378 if assemble else 0.8077
        return view, np.r_[source, start_z], np.r_[goal, end_z]

    def reachable_approach(self, side, pose, gap):
        for candidate in geo.approach_candidates(side, pose):
            R = candidate.rotation
            q = self.control.q.copy()
            try:
                for pt in (
                    pose.position - gap * R[:, 0],
                    pose.position,
                    [*pose.position[:2], self.clearance],
                ):
                    q = self.plan.route(q, {side: Pose(pt, R)}, "lower")[-1]
                return candidate
            except Blocked as exc:
                last = exc
        raise last

    async def approach_pieces(self, jobs):
        self.plan.targets = {arm: f"part{job.part}" for arm, job in jobs.items()}
        choices = [geo.grasp_offsets(job.part) for job in jobs.values()]
        for angles in itertools.product(*choices):
            offsets = dict(zip(jobs, angles))
            sources = {
                s: Pose([*j.source[0], j.pickup_z], turn(s, j.source[1] + offsets[s]))
                for s, j in jobs.items()
            }
            try:
                await self.move(above(sources, self.clearance), 0.33, "approach", 0)
                return sources, offsets
            except Blocked as exc:
                last = exc
        raise last

    async def prepare_pieces(self, assemble, pieces):
        view, seen, slots, inside, marks = await self.scan_board()
        targets = slots if assemble else self.feed
        jobs = {
            int(j in (2, 3)): Transfer(
                j,
                seen[j],
                targets[j],
                0.8096 if inside[j] else 0.8035,
                0.8116 if assemble else 0.8055,
            )
            for j in pieces
        }
        sources, offsets = await self.approach_pieces(jobs)
        trackers, goals = {}, {}
        for arm, job in jobs.items():
            xy, yaw = job.goal
            if np.linalg.norm(job.source[0] - xy) < 0.0045 and await self.seated(
                arm, job, job.goal
            ):
                if len(jobs) > 1:
                    raise ValueError("already placed")
                await self.clear_view(jobs)
                return
            angle = offsets[arm] + job.source[1] - marks[job.part][1]
            trackers[arm] = TagGrip(job.part, 0.00430, turn(arm, angle))
            goals[arm] = Pose([*xy, job.place_z], turn(arm, yaw + offsets[arm]))

        return view, jobs, sources, offsets, trackers, goals

    async def seated(self, arm, job, target):
        view = await self.wrist_view(arm)
        corners = view.corners([job.part])[job.part]
        return geo.is_seated(tag_pose(view, corners), job.part, target, job.place_z)

    async def verify_pieces(self, assemble, jobs, offsets, goals):
        for arm, job in jobs.items():
            R = goals[arm].rotation @ turn(arm, offsets[arm]).T
            target = goals[arm].position[:2], np.arctan2(R[1, 0], R[0, 0])
            if not await self.seated(arm, job, target):
                raise ValueError(f"not seated · {job.part}")
        await self.clear_view(jobs)
        _, actual, slots, _, _ = await self.scan_board()
        for job in jobs.values():
            j = job.part
            if (
                np.linalg.norm(actual[j][0] - (slots if assemble else self.feed)[j][0])
                > 0.0045
            ):
                raise ValueError(f"slot {j}")

    async def place_pieces(self, assemble, *pieces):
        batch = await self.prepare_pieces(assemble, pieces)
        if batch is None:
            return
        view, jobs, sources, offsets, trackers, goals = batch
        await self.lift_from_table(sources, trackers, self.reachable_approach)
        if assemble:
            fixture = Fixture((14, 15), 0.75225, ("board",))
            goals = await self.update_goals(view, goals, fixture)
        await self.carry_to_table(
            goals, 0.98 if any(j in (1, 4) for j in pieces) else 0.56
        )
        await self.release_on_table(goals)
        await self.verify_pieces(assemble, jobs, offsets, goals)

    async def cycle(self):
        for assemble in (True, False):
            await self.place_pieces(assemble, 1)
            await self.place_pieces(assemble, 0, 2)
            await self.place_pieces(assemble, 4, 3)

    async def place(self, piece, assemble):
        await self.place_pieces(assemble, piece)
