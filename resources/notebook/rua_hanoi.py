"""C01 three-ring task. Loaded by rua_sim.py into the isolated Python session."""

import cv2
import numpy as np


def hanoi(robot):
    if robot.state().backend != "sim":
        raise RuntimeError("This demonstration requires C01 SIM")
    plan = [(0, 2), (0, 1), (2, 1), (0, 2), (1, 0), (1, 2), (0, 2)]
    stacks = [[3, 2, 1], [], []]
    # Clear the head camera and put all three pegs within reach.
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
    robot.look(
        "right", marks=[("world", xyz, label) for xyz, label in zip(pegs, "ABC")]
    )

    def top(mask, peg, radius):
        xyz = frame.deproject(np.argwhere(mask)[:, ::-1])
        near = np.linalg.norm(xyz[:, :2] - peg[:2], axis=1) < radius
        return np.percentile(xyz[near, 2], 95)

    base = top((r < 50) & (g < 55) & (b < 85), pegs[1], 0.035)
    thickness = (top((r > 180) & (g < 65) & (b < 65), pegs[0], 0.018) - base) / 3
    dx, dy = pegs[0, :2] - pegs[2, :2]
    angle = np.degrees(np.arctan2(dy, dx))
    carry = pegs[:, 2].max() + 0.065
    print(pegs, base, thickness, angle)

    def go(i, z, speed=0.21, contact=False):
        return robot.goto(
            [*pegs[i, :2], z], yaw=angle, pitch=90, roll=0, speed=speed, contact=contact
        )

    for i, j in plan:
        assert not stacks[j] or stacks[i][-1] < stacks[j][-1]
        go(i, carry)
        # Allow clearance for the palm over the peg and the table below the fingers.
        z = max(0.0424, base + thickness * (len(stacks[i]) - 0.34))
        pick = go(i, z, speed=0.12, contact=True)
        assert pick.error_m < 0.0015, pick
        grip = robot.gripper("close")
        assert grip.holding and grip.width_m > 0.017, grip
        lift = go(i, carry, speed=0.15)
        assert lift.holding, lift
        transfer = go(j, carry)
        assert transfer.holding, transfer
        goal = z + thickness * (len(stacks[j]) + 1 - len(stacks[i])) + 0.0018
        place = go(
            j, min(pegs[j, 2] - 0.002, max(0.049, goal)), speed=0.105, contact=True
        )
        assert place.holding and place.at[2] < pegs[j, 2], place
        robot.gripper("open")
        go(j, carry)
        stacks[j].append(stacks[i].pop())
        robot.look("head")
        yield stacks
