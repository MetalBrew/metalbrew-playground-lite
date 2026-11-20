import numpy as np
from studio_motion import smoothstep


def generate(robot, fps=100):
    t = np.arange(round(59.4 * fps) + 1) / fps
    time = t / 1.65
    cadence = np.array([0.65, 0.95, 1.25, 1.5, 1.8, 1.5, 1.25, 0.95, 0.65])
    stage = (time // 4).astype(int) % len(cadence)
    blend = smoothstep((time % 4 - 2) / 2)
    frequency = cadence[stage] + blend * (
        cadence[(stage + 1) % len(cadence)] - cadence[stage]
    )
    phase = np.zeros_like(time)
    phase[1:] = np.pi / (fps * 1.65) * np.cumsum(frequency[:-1] + frequency[1:])
    effort = (frequency - 0.65) / 1.15
    run = smoothstep((frequency - 0.95) / 0.30)
    envelope = smoothstep(t / 3) * smoothstep((59.4 - t) / 3)
    names = robot["joint_names"]
    q = np.tile(np.asarray(robot["home"], dtype=float), (len(t), 1))
    q[:, names.index("waist_yaw_joint")] = -(0.022 + 0.042 * effort) * np.sin(
        phase - 0.16
    )
    q[:, names.index("waist_roll_joint")] = (0.006 + 0.012 * effort) * np.sin(
        phase - 0.9
    )
    q[:, names.index("waist_pitch_joint")] = (
        0.012
        + 0.078 * effort
        + 0.026 * run
        - (0.002 + 0.009 * effort) * np.cos(2 * phase)
    )
    for side, offset, sign in (("left", 0.0, 1), ("right", np.pi, -1)):
        angle = phase + offset
        swing = np.sin(angle + 0.12 * np.sin(2 * angle - 0.3))
        flex = np.sin(angle - (0.35 - 0.14 * run))
        q[:, names.index(f"{side}_shoulder_pitch_joint")] = (
            0.06 + 0.08 * run - (0.095 + 0.34 * effort) * swing
        )
        q[:, names.index(f"{side}_shoulder_roll_joint")] = sign * (0.10 - 0.025 * swing)
        q[:, names.index(f"{side}_shoulder_yaw_joint")] = sign * (
            -0.035 - 0.038 * swing
        )
        q[:, names.index(f"{side}_elbow_joint")] = (
            -0.08 - 0.18 * run - 0.30 * effort - (0.08 + 0.16 * effort) * flex
        )

    yaw = q[:, names.index("waist_yaw_joint")]
    roll = q[:, names.index("waist_roll_joint")]
    pitch = q[:, names.index("waist_pitch_joint")]
    tilt = np.sin(yaw) * np.sin(roll)
    forward = np.cos(yaw) * np.cos(pitch) - tilt * np.sin(pitch)
    lateral = -np.sin(yaw) * np.cos(roll)
    vertical = np.cos(yaw) * np.sin(pitch) + tilt * np.cos(pitch)
    q[:, names.index("head_yaw_joint")] = np.arctan2(lateral, forward)
    q[:, names.index("head_pitch_joint")] = -np.arctan2(
        vertical, np.hypot(forward, lateral)
    )
    q = np.asarray(robot["home"]) + envelope[:, None] * (q - np.asarray(robot["home"]))
    return {"joint_pos": q, "loop": True}
