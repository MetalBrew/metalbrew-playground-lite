import numpy as np

DURATION = 20.0
PERIOD = 4.0
FADE = 2.6


def smootherstep(value):
    """Ease between zero and one with zero endpoint slope and curvature."""
    x = np.clip(value, 0.0, 1.0)
    return x**3 * (x * (6.0 * x - 15.0) + 10.0)


def generate(robot, fps=100):
    """Generate a neutral-to-neutral sway with low, staggered arm motion."""
    time = np.arange(round(DURATION * fps) + 1) / fps
    home = np.asarray(robot["home"], dtype=float)
    joints = {name: index for index, name in enumerate(robot["joint_names"])}
    positions = np.tile(home, (time.size, 1))

    envelope = smootherstep(time / FADE) * smootherstep((DURATION - time) / FADE)
    phase = 2.0 * np.pi * time / PERIOD
    roll = 0.095 * envelope * np.sin(phase)
    pitch = 0.065 * envelope * np.sin(phase - 0.92)
    yaw = 0.028 * envelope * np.sin(phase - 0.38)

    def set_offset(name, offset):
        positions[:, joints[name]] += offset

    set_offset("waist_roll_joint", roll)
    set_offset("waist_pitch_joint", pitch)
    set_offset("waist_yaw_joint", yaw)

    for side, sign, lag in (("left", 1.0, 0.24), ("right", -1.0, 0.57)):
        swing = np.sin(phase - lag)
        follow = np.sin(phase - lag - 0.25)
        set_offset(f"{side}_shoulder_pitch_joint", envelope * (-0.15 + 0.17 * swing))
        set_offset(
            f"{side}_shoulder_roll_joint", sign * envelope * (0.085 + 0.025 * follow)
        )
        set_offset(f"{side}_elbow_joint", envelope * (-0.10 + 0.075 * follow))

    cross = np.sin(yaw) * np.sin(roll)
    forward = np.cos(yaw) * np.cos(pitch) - cross * np.sin(pitch)
    lateral = -np.sin(yaw) * np.cos(roll)
    vertical = np.cos(yaw) * np.sin(pitch) + cross * np.cos(pitch)
    set_offset("head_yaw_joint", np.arctan2(lateral, forward))
    set_offset("head_pitch_joint", -np.arctan2(vertical, np.hypot(forward, lateral)))

    positions[0] = home
    positions[-1] = home
    return {"joint_pos": positions, "loop": True}
