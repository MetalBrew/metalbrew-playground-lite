import itertools

import numpy as np


def generate(robot, fps=100):
    duration = 13.55
    time = np.arange(round(duration * fps) + 1) / fps
    home = np.asarray(robot["home"], dtype=float)
    motion = np.tile(home, (time.size, 1))
    columns = {name: i for i, name in enumerate(robot["joint_names"])}
    arm_joints = (
        "shoulder_pitch",
        "shoulder_roll",
        "shoulder_yaw",
        "elbow",
        "wrist_roll",
        "wrist_yaw",
        "wrist_pitch",
    )
    torso_joints = ("waist_yaw", "waist_roll", "waist_pitch", "head_yaw", "head_pitch")

    def ease(value):
        value = np.clip(value, 0.0, 1.0)
        return value**3 * (10.0 + value * (-15.0 + 6.0 * value))

    def animate(joints, beats):
        indices = [columns[joint + "_joint"] for joint in joints]
        for (start, first), (end, last) in itertools.pairwise(beats):
            mask = (time >= start) & (time <= end)
            initial = home[indices] if first is None else np.asarray(first)
            target = home[indices] if last is None else np.asarray(last)
            blend = ease((time[mask] - start) / (end - start))[:, None]
            motion[np.ix_(mask, indices)] = initial + blend * (target - initial)

    def animate_arm(side, beats):
        sign = 1 if side == "right" else -1
        mirror = np.array([1, sign, sign, 1, sign, sign, 1])
        animate(
            [side + "_" + joint for joint in arm_joints],
            [
                (second, None if angles is None else mirror * angles)
                for second, angles in beats
            ],
        )

    opening_offer = (-0.38, -0.41, -0.12, -0.38, -0.53, 0.04, 0.05)
    change_accent = (-0.65, -0.54, -0.19, -0.57, -0.79, 0.04, 0.02)
    lower_composure = (-0.27, -0.38, -0.10, -0.26, -0.31, 0.00, 0.03)
    reveal_ready = (-0.54, -0.43, 0.02, -0.60, -0.19, 0.03, -0.06)
    reveal_high = (-0.78, -0.94, -0.62, -0.52, -0.91, 0.04, 0.04)
    reveal_hold = (-0.68, -0.91, -0.55, -0.45, -0.90, 0.03, 0.08)
    reveal_fall = (-0.48, -0.71, -0.41, -0.32, -0.70, 0.00, 0.04)
    once_ready = (-0.53, -0.54, -0.12, -0.59, -0.43, 0.02, 0.03)
    once_high = (-0.91, -0.57, -0.24, -0.93, -0.62, 0.00, 0.10)
    once_hold = (-0.90, -0.56, -0.24, -0.91, -0.62, 0.00, 0.10)
    retired = (-0.18, -0.37, -0.21, 0.02, -0.38, 0.06, -0.08)
    closing_ready = (-0.37, -0.47, -0.22, -0.31, -0.55, 0.00, 0.09)
    closing_apex = (-0.66, -0.87, -0.48, -0.44, -1.02, 0.08, 0.14)
    closing_hold = (-0.54, -0.85, -0.45, -0.32, -1.03, 0.08, 0.18)

    animate_arm(
        "right",
        [
            (0, None),
            (0.35, None),
            (1.24, opening_offer),
            (1.62, (-0.43, -0.41, -0.12, -0.48, -0.47, 0.04, -0.04)),
            (2.12, change_accent),
            (2.88, lower_composure),
            (3.18, lower_composure),
            (3.93, reveal_ready),
            (4.55, reveal_high),
            (5.05, reveal_hold),
            (5.53, reveal_fall),
            (6.48, lower_composure),
            (7.29, once_ready),
            (7.89, once_high),
            (8.57, once_hold),
            (9.46, retired),
            (9.93, retired),
            (10.70, closing_ready),
            (11.43, closing_apex),
            (11.91, closing_hold),
            (12.27, closing_hold),
            (13.47, None),
            (duration, None),
        ],
    )

    animate_arm(
        "left",
        [
            (0, None),
            (0.48, None),
            (1.31, (-0.25, -0.35, -0.06, -0.26, -0.35, -0.03, 0.04)),
            (1.76, (-0.28, -0.36, -0.08, -0.30, -0.34, -0.03, 0.02)),
            (2.22, (-0.52, -0.53, -0.13, -0.46, -0.66, -0.02, 0.06)),
            (2.96, lower_composure),
            (3.25, lower_composure),
            (3.98, reveal_ready),
            (4.63, (-0.73, -0.90, -0.58, -0.50, -0.91, 0.00, 0.06)),
            (5.10, reveal_hold),
            (5.60, reveal_fall),
            (6.55, (-0.20, -0.34, -0.10, -0.20, -0.30, 0.00, 0.03)),
            (7.45, (-0.26, -0.43, -0.18, -0.26, -0.54, 0.03, 0.04)),
            (8.08, (-0.32, -0.47, -0.21, -0.33, -0.62, 0.02, 0.08)),
            (8.59, (-0.32, -0.47, -0.21, -0.33, -0.62, 0.02, 0.08)),
            (9.52, retired),
            (10.01, retired),
            (10.78, closing_ready),
            (11.50, (-0.61, -0.79, -0.45, -0.40, -0.93, 0.06, 0.14)),
            (11.98, (-0.50, -0.78, -0.43, -0.30, -0.92, 0.06, 0.18)),
            (12.27, (-0.50, -0.78, -0.43, -0.30, -0.92, 0.06, 0.18)),
            (13.50, None),
            (duration, None),
        ],
    )

    animate(
        torso_joints,
        [
            (0, None),
            (0.38, None),
            (1.20, (-0.09, 0.02, 0.05, -0.13, -0.08)),
            (1.63, (-0.08, 0.02, 0.08, -0.11, 0.01)),
            (2.13, (-0.02, 0.01, 0.08, 0.03, -0.15)),
            (2.87, (0.04, -0.01, 0.01, 0.06, 0.12)),
            (3.18, (0.04, -0.01, 0.01, 0.06, 0.12)),
            (3.99, (0.11, -0.03, 0.10, 0.16, -0.20)),
            (4.57, (0.00, 0.00, -0.09, 0.01, -0.26)),
            (5.38, (-0.05, 0.01, -0.03, -0.07, 0.06)),
            (6.30, (-0.08, 0.03, 0.04, -0.17, 0.19)),
            (7.31, (-0.09, 0.04, 0.09, -0.12, 0.08)),
            (7.90, (-0.07, 0.04, 0.12, 0.01, -0.10)),
            (8.53, (-0.07, 0.04, 0.12, 0.01, -0.10)),
            (9.42, (0.06, -0.02, 0.06, 0.13, 0.24)),
            (9.88, (0.06, -0.02, 0.06, 0.13, 0.24)),
            (10.77, (0.01, 0.00, 0.01, -0.05, -0.10)),
            (11.43, (0.00, 0.00, -0.10, 0.00, -0.24)),
            (11.90, (0.00, 0.00, -0.08, 0.00, 0.00)),
            (12.27, (0.00, 0.00, -0.08, 0.00, 0.00)),
            (13.47, None),
            (duration, None),
        ],
    )

    def envelope(rise, peak, release, rest):
        return ease((time - rise) / (peak - rise)) * (
            1.0 - ease((time - release) / (rest - release))
        )

    for side, delay in [("right", 0.0), ("left", 0.08)]:
        fingers = robot["hands"][side]["fingers"]
        fan = envelope(3.92 + delay, 4.52 + delay, 5.12 + delay, 5.83 + delay)
        fan += 0.67 * envelope(10.63 + delay, 11.41 + delay, 12.27, 13.39)
        relaxed = 0.12 * envelope(0.45 + delay, 1.21 + delay, 3.85, 4.38)
        relaxed += 0.15 * envelope(5.35 + delay, 6.31 + delay, 10.62, 11.30)
        count = (
            envelope(6.91, 7.83, 8.64, 9.54) if side == "right" else np.zeros_like(time)
        )
        count_shape = {
            "thumb": (0.14, -0.07, 0.27, 0.15),
            "index": (-0.05, -0.08, 0.01, 0.02),
            "middle": (0.83, 0.00, 1.05, 0.52),
            "ring": (0.87, 0.04, 1.08, 0.55),
            "pinky": (0.91, 0.07, 1.12, 0.58),
        }
        spread = {"index": -0.13, "middle": -0.035, "ring": 0.06, "pinky": 0.15}
        for finger, finger_joints in fingers.items():
            opening = (
                (-0.08, -0.10, 0.03, 0.02)
                if finger == "thumb"
                else (-0.055, spread[finger], 0.025, 0.01)
            )
            resting = (
                (0.38, 0.00, 0.48, 0.25)
                if finger == "thumb"
                else (0.72, 0.00, 0.96, 0.46)
            )
            for i, joint in enumerate(finger_joints["joints"]):
                motion[:, joint["column"]] += (
                    fan * opening[i]
                    + relaxed * (1.0 - count) * resting[i]
                    + count * count_shape[finger][i]
                )
    return {"joint_pos": motion, "loop": False}
