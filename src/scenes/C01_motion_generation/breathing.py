import numpy as np
from studio_motion import smoothstep


def generate(robot, fps=100):
    t = np.arange(1201) / fps
    q = np.tile(np.asarray(robot["home"], dtype=float), (len(t), 1))
    names = robot["joint_names"]
    envelope = smoothstep(t / 2) * smoothstep((12 - t) / 2)
    breath = envelope * (1 - np.cos(2 * np.pi * t / 4)) / 2
    q[:, names.index("waist_pitch_joint")] += 0.025 * breath
    q[:, names.index("head_pitch_joint")] -= 0.018 * breath
    for side in ("right", "left"):
        q[:, names.index(f"{side}_shoulder_pitch_joint")] -= 0.018 * breath
        q[:, names.index(f"{side}_elbow_joint")] += 0.04 * breath
    return {"joint_pos": q, "loop": True}
