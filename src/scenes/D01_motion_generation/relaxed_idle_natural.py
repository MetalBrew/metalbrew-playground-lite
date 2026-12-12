import numpy as np


def generate(robot, fps=100):
    phase = 2.0 * np.pi * np.arange(round(15.0 * fps)) / round(15.0 * fps)
    rng = np.random.default_rng(20261209)

    def noise(harmonics):
        harmonics = np.asarray(harmonics, dtype=float)
        weights = rng.uniform(0.7, 1.3, len(harmonics)) / harmonics**1.2
        offsets = rng.uniform(-np.pi, np.pi, len(harmonics))
        waves = np.cos(phase[:, None] * harmonics + offsets)
        return waves @ weights / weights.sum()

    def releases():
        centers = 2.0 * np.pi * (np.arange(8) + rng.uniform(0.15, 0.85, 8)) / 8.0
        widths = 2.0 * np.pi * rng.uniform(0.45, 0.85, 8) / 15.0
        amplitudes = rng.uniform(0.45, 1.0, 8) * rng.choice((-1.0, 1.0), 8)
        pulses = np.exp((np.cos(phase[:, None] - centers) - 1.0) / widths**2)
        values = pulses @ amplitudes
        return (values - values.mean()) / max(1.0, np.max(np.abs(values)))

    breathing_phase = (
        3.0 * phase + 0.38 * np.sin(phase + 0.6) + 0.14 * np.sin(2.0 * phase - 1.0)
    )
    breathing_depth = 0.84 + 0.14 * np.cos(phase - 0.7) + 0.07 * np.sin(2.0 * phase)
    breath = breathing_depth * np.cos(breathing_phase + 0.22 * np.cos(breathing_phase))
    sway = noise((1, 2, 3))
    turn = noise((1, 2))
    lean = noise((1, 2, 3))
    attention = noise((2, 3, 4, 5, 6))
    settle = noise((4, 5, 6, 7, 8, 9, 10))
    posture = releases()
    home = np.asarray(robot["home"], dtype=float)
    positions = np.tile(home, (len(phase), 1))
    columns = {name: i for i, name in enumerate(robot["joint_names"])}

    positions[:, columns["waist_pitch_joint"]] = (
        -0.025 - 0.042 * breath + 0.009 * lean + 0.004 * posture
    )
    positions[:, columns["waist_roll_joint"]] = (
        0.032 * sway + 0.004 * settle + 0.005 * posture
    )
    positions[:, columns["waist_yaw_joint"]] = 0.045 * turn + 0.005 * settle
    positions[:, columns["head_pitch_joint"]] = (
        0.025
        + 0.026 * np.roll(breath, round(0.18 * fps))
        - 0.012 * lean
        + 0.008 * np.roll(posture, round(0.24 * fps))
    )
    positions[:, columns["head_yaw_joint"]] = (
        -0.025 * turn + 0.032 * attention - 0.008 * sway
    )

    for side, outward in (("left", 1.0), ("right", -1.0)):
        delay = (0.15 + 0.09 * outward) * fps
        shoulder = np.roll(breath, round(delay))
        follow = np.roll(breath, round(delay + 0.20 * fps))
        arm_settle = noise((1, 2, 3, 4))
        adjustment = noise((4, 5, 6, 7, 8, 9, 10))
        detail = noise((11, 12, 13, 14, 15, 16, 17, 18))
        release = releases()
        forearm_release = np.roll(release, round(0.18 * fps))
        angles = {
            "shoulder_pitch": (
                0.22
                - 0.065 * shoulder
                + 0.014 * outward * sway
                + 0.022 * arm_settle
                + 0.014 * adjustment
                + 0.018 * release
                + 0.002 * detail
            ),
            "shoulder_roll": outward
            * (
                0.23
                + 0.032 * shoulder
                + 0.015 * arm_settle
                + 0.012 * adjustment
                + 0.010 * release
            ),
            "shoulder_yaw": outward
            * (
                0.035
                + 0.028 * follow
                + 0.018 * turn
                + 0.012 * adjustment
                + 0.014 * forearm_release
            ),
            "elbow": (
                1.15
                + 0.052 * follow
                + 0.022 * arm_settle
                + 0.016 * adjustment
                + 0.020 * forearm_release
                + 0.003 * detail
            ),
            "wrist_roll": outward
            * (
                0.025
                + 0.038 * follow
                + 0.014 * arm_settle
                + 0.012 * adjustment
                + 0.010 * forearm_release
            ),
            "wrist_yaw": outward
            * (
                0.035
                + 0.026 * follow
                + 0.010 * arm_settle
                + 0.010 * adjustment
                + 0.007 * forearm_release
            ),
            "wrist_pitch": (
                0.08
                + 0.035 * np.roll(follow, round(0.16 * fps))
                + 0.011 * arm_settle
                + 0.012 * adjustment
                + 0.010 * forearm_release
                + 0.0024 * detail
            ),
        }
        for part, values in angles.items():
            positions[:, columns[f"{side}_{part}_joint"]] = values

        shapes = {
            "thumb": ((0.16, -0.13, 0.18, 0.16), (0.065, 0.035, 0.07, 0.07)),
            "index": ((0.16, -0.065, 0.23, 0.15), (0.055, 0.018, 0.09, 0.065)),
            "middle": ((0.19, -0.012, 0.29, 0.19), (0.065, 0.012, 0.10, 0.07)),
            "ring": ((0.23, 0.04, 0.34, 0.22), (0.07, 0.015, 0.11, 0.08)),
            "pinky": ((0.27, 0.10, 0.38, 0.25), (0.075, 0.025, 0.115, 0.085)),
        }
        for finger_index, (finger, (rest, amplitudes)) in enumerate(shapes.items()):
            hand_relax = (
                0.60 * np.roll(follow, round((0.25 + 0.06 * finger_index) * fps))
                + 0.30 * arm_settle
                + 0.25 * noise((1, 2, 3, 4))
                + 0.24 * np.roll(adjustment, round(0.07 * finger_index * fps))
                + 0.18 * np.roll(forearm_release, round(0.09 * finger_index * fps))
                + 0.08 * detail
            )
            for axis, (joint, neutral, amplitude) in enumerate(
                zip(robot["hands"][side]["fingers"][finger]["joints"], rest, amplitudes)
            ):
                positions[:, joint["column"]] = neutral + 0.76 * amplitude * np.roll(
                    hand_relax, round(0.045 * axis * fps)
                )

    return {"joint_pos": np.vstack((positions, positions[0])), "loop": True}
