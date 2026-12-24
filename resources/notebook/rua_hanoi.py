"""C01 three-ring task. Loaded by rua_sim.py into the isolated Python session."""

import cv2
import numpy as np


def hanoi(robot):
    if robot.state().backend != "sim":
        raise RuntimeError("This demonstration requires C01 SIM")
    plan = [(0, 2), (0, 1), (2, 1), (0, 2), (1, 0), (1, 2), (0, 2)]
    stacks = [[3, 2, 1], [], []]
    robot.goto([0.21, -0.435, 0.18], yaw=50, pitch=90, roll=0)
    robot.write({"waist_pitch_joint": 0.15})
    frame = robot.camera("head")
    r, g, b = frame.rgb.transpose(2, 0, 1)
    yellow = (r > 210) & (g > 205) & (b < 140)
    _, _, stats, centers = cv2.connectedComponentsWithStats(yellow.astype(np.uint8))
    tips = [xy for xy, row in zip(centers[1:], stats[1:]) if row[4] > 25]
    assert len(tips) == 3, tips

    def tip(pixel):
        surface = robot.find(
            frame, at=np.rint(pixel).astype(int), horizontal=True, tolerance=0.0003
        )
        return robot.measure(surface)["center"]

    pegs = np.array([tip(xy) for xy in sorted(tips, key=lambda xy: xy[1])])
    assert np.linalg.norm(pegs[0] + pegs[2] - 2 * pegs[1]) < 0.002

    def surface(mask, peg, radius):
        xyz = frame.deproject(np.argwhere(mask)[:, ::-1])
        distance = np.linalg.norm(xyz[:, :2] - peg[:2], axis=1)
        near = distance < radius
        return np.percentile(xyz[near, 2], 95), np.percentile(distance[near], 95)

    base, _ = surface((r < 50) & (g < 55) & (b < 85), pegs[1], 0.035)
    colors = (
        (r > 180) & (g < 65) & (b < 65),
        (g > 105) & (r < 65) & (b < 100),
        (b > 150) & (r < 80) & (g < 120),
    )
    heights, radii = np.array([surface(mask, pegs[0], 0.025) for mask in colors]).T
    thickness = (heights[0] - base) / len(colors)
    dx, dy = pegs[0, :2] - pegs[2, :2]
    angle = np.degrees(np.arctan2(dy, dx))
    carry = pegs[:, 2].max() + 0.065
    opening = 2 * radii.max() + 0.012
    palm_clearance = pegs[:, 2] - 0.0205

    def go(i, z, speed=0.21):
        robot.goto([*pegs[i, :2], z], yaw=angle, pitch=90, roll=0, speed=speed)

    for i, j in plan:
        assert not stacks[j] or stacks[i][-1] < stacks[j][-1]
        go(i, carry)
        diameter = 2 * radii[stacks[i][-1] - 1]
        top = base + thickness * len(stacks[i])
        z = max(palm_clearance[i], top + 0.004)
        go(i, z, speed=0.12)
        robot.gripper(diameter - 0.0035)
        go(i, carry, speed=0.15)
        go(j, carry)
        goal = z + thickness * (len(stacks[j]) + 1 - len(stacks[i])) + 0.002
        go(j, max(palm_clearance[j], goal), speed=0.105)
        robot.gripper(opening)
        go(j, carry)
        stacks[j].append(stacks[i].pop())
        yield stacks
