"""MIT gains for the 1–2 ms Lite LV1 models, in N·m/rad and N·m·s/rad."""

GAINS = {
    "waist_yaw": (2400, 130),
    "waist_roll": (3600, 210),
    "waist_pitch": (3600, 210),
    "shoulder_pitch": (450, 23),
    "shoulder_roll": (400, 18),
    "shoulder_yaw": (260, 8),
    "elbow": (280, 10),
    "wrist_roll": (145, 4),
    "wrist_yaw": (80, 1.75),
    "wrist_pitch": (80, 1.75),
    "head_yaw": (145, 4),
    "head_pitch": (80, 1.75),
}


def sim_gains(name):
    axis = name.removesuffix("_joint").removeprefix("left_").removeprefix("right_")
    return GAINS[axis]
