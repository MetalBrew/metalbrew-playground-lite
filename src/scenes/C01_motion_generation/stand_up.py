"""Generate a single 14-second fixed-base rise and settle."""

import numpy as np

DURATION = 14.0


def _profile(time, knots):
    """Interpolate offsets with zero velocity and acceleration at each knot."""
    times, values = np.asarray(knots, dtype=float).T
    segment = np.clip(np.searchsorted(times, time) - 1, 0, len(times) - 2)
    u = (time - times[segment]) / (times[segment + 1] - times[segment])
    u = np.clip(u, 0.0, 1.0)
    blend = u**3 * (10.0 + u * (-15.0 + 6.0 * u))
    return values[segment] + blend * (values[segment + 1] - values[segment])


def generate(robot, fps=100):
    """Return upper-body joint positions in model order, in radians."""
    time = np.arange(round(DURATION * fps) + 1) / fps
    home = np.asarray(robot["home"], dtype=float)
    positions = np.broadcast_to(home, (time.size, home.size)).copy()
    columns = {name: index for index, name in enumerate(robot["joint_names"])}

    def set_track(name, knots, sign=1.0):
        positions[:, columns[name]] += sign * _profile(time, knots)

    set_track(
        "waist_pitch_joint",
        ((0.0, 0.0), (3.0, 0.13), (3.65, 0.13), (8.4, -0.045), (12.5, 0.0)),
    )
    set_track(
        "head_pitch_joint",
        ((0.2, 0.0), (3.0, 0.21), (3.9, 0.21), (8.6, -0.11), (12.6, 0.0)),
    )

    for side, outward in (("right", -1.0), ("left", 1.0)):
        set_track(
            f"{side}_shoulder_roll_joint",
            ((0.0, 0.0), (2.9, 0.12), (4.1, 0.12), (8.8, 0.32), (12.7, 0.0)),
            sign=outward,
        )
        set_track(
            f"{side}_shoulder_pitch_joint",
            ((0.2, 0.0), (3.0, -0.10), (4.1, -0.10), (8.8, 0.07), (12.7, 0.0)),
        )
        set_track(
            f"{side}_elbow_joint",
            ((0.35, 0.0), (3.0, -0.11), (4.2, -0.11), (8.8, 0.16), (12.7, 0.0)),
        )

    return {"joint_pos": positions, "loop": False}
