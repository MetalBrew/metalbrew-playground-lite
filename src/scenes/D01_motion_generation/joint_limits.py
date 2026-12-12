"""Generate a fixed-base, one-joint-at-a-time inspection for Semi-LV1."""

import numpy as np

EXCURSION_CAPS = {
    "waist_yaw_joint": (0.65, 0.65),
    "waist_roll_joint": (0.13, 0.13),
    "waist_pitch_joint": (0.13, 0.13),
    "head_yaw_joint": (0.72, 0.72),
    "head_pitch_joint": (0.44, 0.44),
    "right_shoulder_pitch_joint": (0.75, 0.40),
    "right_shoulder_roll_joint": (0.55, 0.05),
    "right_shoulder_yaw_joint": (0.40, 0.40),
    "right_elbow_joint": (0.55, 0.55),
    "right_wrist_roll_joint": (0.65, 0.65),
    "right_wrist_yaw_joint": (0.33, 0.33),
    "right_wrist_pitch_joint": (0.48, 0.48),
    "left_shoulder_pitch_joint": (0.75, 0.40),
    "left_shoulder_roll_joint": (0.05, 0.55),
    "left_shoulder_yaw_joint": (0.40, 0.40),
    "left_elbow_joint": (0.55, 0.55),
    "left_wrist_roll_joint": (0.65, 0.65),
    "left_wrist_yaw_joint": (0.33, 0.33),
    "left_wrist_pitch_joint": (0.48, 0.48),
}
GROUP_ORDER = ("waist", "head", "right_arm", "left_arm", "right_hand", "left_hand")
LIMIT_FRACTION = 0.70


def _lobe(rise, hold):
    """Ease out from zero, hold at one, then ease back to zero."""
    u = np.linspace(0.0, 1.0, rise + 1)
    ease = u**3 * (10.0 + u * (-15.0 + 6.0 * u))
    return np.concatenate((ease, np.ones(hold), ease[-2::-1]))


def generate(robot, fps=100):
    """Return a non-looping joint position array in the model's column order."""
    names = tuple(robot["joint_names"])
    home = np.asarray(robot["home"], dtype=float)
    lower = np.asarray(robot["lower"], dtype=float)
    upper = np.asarray(robot["upper"], dtype=float)
    order = [index for group in GROUP_ORDER for index in robot["groups"][group]]

    peak_hold = round(0.08 * fps)
    home_hold = round(0.12 * fps)
    bookend = round(0.25 * fps)
    plans = []
    for index in order:
        name = names[index]
        negative_cap, positive_cap = EXCURSION_CAPS.get(name, (0.12, 0.18))
        negative = min(negative_cap, LIMIT_FRACTION * (home[index] - lower[index]))
        positive = min(positive_cap, LIMIT_FRACTION * (upper[index] - home[index]))
        central = name.startswith(("waist_", "head_"))
        speed = 1.4 if central else 3.4
        accel = 8.0 if central else 28.0
        for offset in (-negative, positive):
            seconds = max(
                0.42 if name in EXCURSION_CAPS else 0.34,
                1.875 * abs(offset) / speed,
                np.sqrt(5.78 * abs(offset) / accel),
            )
            rise = int(np.ceil(seconds * fps))
            plans.append((index, offset, _lobe(rise, peak_hold)))

    arm_plans = [plan for plan in plans if names[plan[0]] in EXCURSION_CAPS]
    hand_plans = [
        [plan for plan in plans if plan[0] in robot["groups"][f"{side}_hand"]]
        for side in ("right", "left")
    ]
    schedule = [
        *((plan,) for plan in arm_plans),
        *zip(*hand_plans, strict=True),
    ]
    durations = [
        max(len(lobe) for _, _, lobe in group) - 1 + home_hold for group in schedule
    ]
    frames = 2 * bookend + sum(durations) + 1
    positions = np.broadcast_to(home, (frames, len(names))).copy()
    start = bookend
    for group, duration in zip(schedule, durations, strict=True):
        for index, offset, lobe in group:
            positions[start : start + len(lobe), index] += offset * lobe
        start += duration

    return {"joint_pos": positions, "loop": False}
