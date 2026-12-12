import numpy as np
from studio_motion import interpolate_samples

ARM_POSES = {}

HAND_POSES = {}

BEATS = []


def generate(robot, fps=100):
    home = np.asarray(robot["home"], dtype=float)
    columns = {name: index for index, name in enumerate(robot["joint_names"])}
    times = np.rint(np.array([beat[0] for beat in BEATS]) * fps).astype(int)
    positions = np.tile(home, (times[-1] + 1, 1))

    def track(column, angles, delay=0):
        samples = times.copy()
        samples[1:-1] += round(delay * fps)
        positions[:, column] = interpolate_samples(samples, np.asarray(angles))

    torso_names = ("waist_yaw", "waist_roll", "waist_pitch", "head_yaw", "head_pitch")
    for name, angles in zip(torso_names, zip(*(beat[3] for beat in BEATS))):
        track(columns[f"{name}_joint"], angles)

    arm_names = (
        "shoulder_pitch",
        "shoulder_roll",
        "shoulder_yaw",
        "elbow",
        "wrist_roll",
        "wrist_yaw",
        "wrist_pitch",
    )
    fingers = ("thumb", "index", "middle", "ring", "pinky")
    for side, slot, sign in (("left", 1, 1), ("right", 2, -1)):
        cues = [beat[slot].split("/") for beat in BEATS]
        for axis, (name, angles) in enumerate(
            zip(arm_names, zip(*(ARM_POSES[arm] for arm, _ in cues)))
        ):
            column = columns[f"{side}_{name}_joint"]
            mirror = sign if axis in (1, 2, 4, 5) else 1
            delay = (0, 0.01, 0.025, 0.035, 0.06, 0.07, 0.08)[axis]
            track(column, np.asarray(angles) * mirror, delay)
        for digit, finger in enumerate(fingers):
            joints = robot["hands"][side]["fingers"][finger]["joints"]
            shapes = [HAND_POSES[hand][digit] for _, hand in cues]
            for axis, (joint, angles) in enumerate(zip(joints, zip(*shapes))):
                delay = 0.045 + 0.017 * digit + 0.012 * axis
                track(joint["column"], angles, delay)
    return {"joint_pos": np.round(positions, 5), "loop": False}
