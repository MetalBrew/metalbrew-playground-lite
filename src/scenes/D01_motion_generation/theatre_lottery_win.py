import numpy as np


def generate(robot, fps=100):
    times = np.arange(round(12.35 * fps) + 1) / fps
    home = np.asarray(robot["home"], dtype=float)
    columns = {name: index for index, name in enumerate(robot["joint_names"])}
    trajectory = np.tile(home, (len(times), 1))

    def blend(track):
        frame_times = np.array([point[0] for point in track])
        values = np.array([point[1] for point in track])
        segment = np.clip(
            np.searchsorted(frame_times, times, side="right") - 1, 0, len(track) - 2
        )
        phase = np.clip(
            (times - frame_times[segment]) / np.diff(frame_times)[segment], 0, 1
        )
        easing = (phase**3 * (10 + phase * (-15 + 6 * phase)))[:, None]
        return values[segment] + easing * (values[segment + 1] - values[segment])

    def stage(joint_suffixes, beats, delay=0):
        indices = [columns[suffix + "_joint"] for suffix in joint_suffixes]
        initial = [(0, home[indices])]
        if delay:
            initial.append((delay, home[indices]))
        trajectory[:, indices] = blend([*initial, *beats, (times[-1], home[indices])])

    arm_axes = (
        "shoulder_pitch",
        "shoulder_roll",
        "shoulder_yaw",
        "elbow",
        "wrist_roll",
        "wrist_yaw",
        "wrist_pitch",
    )

    def arm(side, beats, delay):
        stage([side + "_" + axis for axis in arm_axes], beats, delay)

    hold_ticket = (-0.39, 0.22, 0.00, -0.36, -1.00, 0.00, 0.00)
    double_check = (-0.47, 0.24, 0.06, -0.42, -1.12, -0.08, 0.08)
    incredulous_lift = (-0.59, 0.30, 0.04, -0.46, -1.16, -0.03, 0.02)
    show_ticket = (-0.80, 0.42, 0.01, -0.45, -1.04, -0.07, 0.00)
    clutch_ticket = (-0.49, 0.37, 0.05, -0.60, -0.98, -0.07, 0.03)
    left_celebrate = (-1.50, 1.13, 0.08, -0.50, -0.83, -0.04, -0.03)
    left_rebound = (-1.18, 0.91, 0.02, -0.61, -0.91, -0.04, 0.03)
    left_encore = (-1.42, 1.10, 0.04, -0.45, -0.86, -0.03, -0.02)
    left_deadpan = (-0.45, 0.42, 0.01, -0.37, -1.12, -0.04, 0.02)
    arm(
        "left",
        [
            (1.19, hold_ticket),
            (1.68, hold_ticket),
            (2.51, incredulous_lift),
            (3.24, double_check),
            (3.85, double_check),
            (5.15, show_ticket),
            (5.61, (-0.74, 0.40, 0.01, -0.42, -0.98, -0.06, 0.02)),
            (6.18, clutch_ticket),
            (6.83, left_celebrate),
            (7.31, left_rebound),
            (7.78, left_encore),
            (8.18, (-1.32, 1.01, 0.04, -0.46, -0.89, -0.03, 0.01)),
            (9.45, left_deadpan),
            (10.10, (-0.49, 0.45, 0.02, -0.39, -1.19, -0.05, 0.04)),
            (10.79, (-0.35, 0.37, 0.01, -0.28, -1.09, -0.03, 0.01)),
            (11.07, (-0.34, 0.36, 0.01, -0.27, -1.03, -0.02, 0.01)),
        ],
        0.12,
    )

    point_to_number = (-0.56, -0.38, 0.48, -0.41, 0.23, 0.32, -0.02)
    stop_mid_scan = (-0.53, -0.37, 0.40, -0.35, 0.37, 0.26, -0.05)
    trace_again = (-0.59, -0.40, 0.45, -0.42, 0.29, 0.31, 0.05)
    show_five = (-0.96, -0.64, -0.22, -0.65, -0.78, 0.00, -0.12)
    wind_up = (-0.72, -0.70, -0.12, -0.76, -0.72, -0.02, -0.06)
    right_celebrate = (-1.76, -1.19, -0.13, -0.48, -0.61, -0.04, -0.07)
    right_rebound = (-1.32, -0.97, -0.11, -0.65, -0.70, -0.02, -0.10)
    right_encore = (-1.65, -1.17, -0.11, -0.44, -0.58, -0.02, -0.08)
    arm(
        "right",
        [
            (1.17, point_to_number),
            (1.57, point_to_number),
            (2.40, stop_mid_scan),
            (3.20, trace_again),
            (3.68, trace_again),
            (4.53, show_five),
            (5.15, (-1.08, -0.73, -0.24, -0.58, -0.80, 0.00, -0.11)),
            (5.60, (-0.96, -0.70, -0.23, -0.53, -0.74, -0.01, -0.09)),
            (6.17, wind_up),
            (6.79, right_celebrate),
            (7.35, right_rebound),
            (7.74, right_encore),
            (8.16, (-1.58, -1.09, -0.10, -0.46, -0.58, -0.01, -0.08)),
            (9.47, (-0.36, -0.62, -0.04, -0.35, 1.68, 0.03, 0.02)),
            (9.77, (-0.38, -0.67, -0.04, -0.38, 1.82, 0.04, 0.03)),
            (10.10, (-0.48, -0.74, -0.04, -0.48, 1.88, 0.06, 0.02)),
            (10.74, (-0.29, -0.57, -0.02, -0.27, 1.83, 0.05, 0.05)),
            (11.00, (-0.28, -0.54, -0.02, -0.25, 1.76, 0.05, 0.04)),
        ],
        0.24,
    )

    stage(
        ["head_yaw", "head_pitch"],
        [
            (1.20, (0.24, 0.57)),
            (1.56, (0.24, 0.57)),
            (2.46, (0.30, 0.27)),
            (3.23, (0.26, 0.61)),
            (3.54, (0.24, 0.59)),
            (4.52, (0.02, -0.10)),
            (4.88, (-0.04, -0.19)),
            (5.56, (-0.03, 0.01)),
            (6.19, (-0.03, 0.18)),
            (6.78, (-0.08, -0.25)),
            (7.34, (-0.03, -0.08)),
            (7.76, (0.06, -0.23)),
            (8.14, (0.08, -0.13)),
            (9.32, (-0.18, 0.12)),
            (9.70, (-0.19, 0.08)),
            (10.10, (-0.12, -0.07)),
            (10.69, (-0.08, 0.21)),
            (11.02, (-0.08, 0.19)),
        ],
    )
    stage(
        ["waist_yaw", "waist_roll", "waist_pitch"],
        [
            (1.17, (0.11, -0.06, 0.10)),
            (1.57, (0.11, -0.06, 0.10)),
            (2.50, (0.13, -0.08, 0.02)),
            (3.31, (0.12, -0.04, 0.14)),
            (3.77, (0.10, -0.04, 0.12)),
            (4.51, (-0.06, 0.04, -0.045)),
            (5.10, (-0.11, 0.06, -0.105)),
            (5.55, (-0.08, 0.035, -0.04)),
            (6.17, (-0.07, 0.055, 0.10)),
            (6.83, (-0.10, 0.08, -0.16)),
            (7.32, (0.02, -0.045, -0.035)),
            (7.81, (0.11, -0.09, -0.12)),
            (8.14, (0.10, -0.07, -0.085)),
            (9.55, (-0.09, 0.06, 0.045)),
            (10.09, (-0.10, 0.10, -0.015)),
            (10.73, (-0.04, 0.045, 0.06)),
            (11.06, (-0.035, 0.04, 0.055)),
        ],
    )

    digits = ("thumb", "index", "middle", "ring", "pinky")
    ticket_grip = (
        (0.71, 0.27, 0.24, 0.22),
        (0.57, -0.05, 0.72, 0.24),
        (0.54, 0.02, 0.86, 0.42),
        (0.59, 0.04, 0.91, 0.48),
        (0.65, 0.075, 0.93, 0.50),
    )
    ticket_squeeze = (
        (0.74, 0.28, 0.24, 0.23),
        (0.58, -0.05, 0.73, 0.25),
        (0.60, 0.03, 0.90, 0.44),
        (0.66, 0.04, 0.98, 0.49),
        (0.70, 0.075, 1.0, 0.53),
    )
    number_scan = (
        (0.22, -0.08, 0.18, 0.10),
        (0.07, -0.08, 0.12, 0.04),
        (0.47, 0.02, 0.69, 0.32),
        (0.53, 0.04, 0.78, 0.39),
        (0.58, 0.07, 0.82, 0.44),
    )
    open_five = (
        (-0.12, -0.22, 0.03, 0.03),
        (-0.025, -0.14, 0.03, 0.02),
        (0.01, -0.03, 0.045, 0.015),
        (0.03, 0.052, 0.06, 0.028),
        (0.05, 0.16, 0.08, 0.035),
    )
    gathered = (
        (0.22, -0.12, 0.16, 0.11),
        (0.32, -0.07, 0.42, 0.20),
        (0.39, 0.00, 0.51, 0.24),
        (0.47, 0.03, 0.59, 0.27),
        (0.51, 0.08, 0.65, 0.30),
    )
    casual_palm = (
        (0.06, -0.11, 0.09, 0.08),
        (0.14, -0.085, 0.15, 0.075),
        (0.18, -0.015, 0.18, 0.10),
        (0.21, 0.035, 0.22, 0.13),
        (0.25, 0.09, 0.27, 0.15),
    )

    def hand(side, beats, delay, settle):
        for digit_index, digit in enumerate(digits):
            indices = [
                axis["column"]
                for axis in robot["hands"][side]["fingers"][digit]["joints"]
            ]
            stagger = (0.015, 0.0, 0.025, 0.050, 0.075)[digit_index]
            track = [(0, home[indices]), (delay + stagger, home[indices])]
            track.extend(
                (moment + stagger, shape[digit_index]) for moment, shape in beats
            )
            track.extend(
                [(settle + stagger, home[indices]), (times[-1], home[indices])]
            )
            trajectory[:, indices] = blend(track)

    hand(
        "left",
        [
            (1.13, ticket_grip),
            (2.52, ticket_grip),
            (3.24, ticket_squeeze),
            (3.77, ticket_grip),
            (5.18, ticket_grip),
            (6.18, ticket_squeeze),
            (6.83, ticket_grip),
            (7.32, ticket_squeeze),
            (7.82, ticket_grip),
            (10.61, ticket_grip),
        ],
        0.39,
        12.13,
    )
    hand(
        "right",
        [
            (1.10, number_scan),
            (3.69, number_scan),
            (4.49, open_five),
            (5.20, open_five),
            (6.14, gathered),
            (6.74, open_five),
            (7.31, gathered),
            (7.73, open_five),
            (8.24, open_five),
            (9.48, casual_palm),
            (10.10, open_five),
            (10.70, casual_palm),
        ],
        0.40,
        12.13,
    )
    return {"joint_pos": trajectory, "loop": False}
