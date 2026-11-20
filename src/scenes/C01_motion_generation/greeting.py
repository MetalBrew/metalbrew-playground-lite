import numpy as np
from studio_motion import keyframes, smoothstep


def generate(robot, fps=100):
    home = np.array(robot["home"], dtype=float)
    raised = home.copy()
    names = robot["joint_names"]
    for joint, value in {
        "right_shoulder_pitch_joint": -0.85,
        "right_shoulder_roll_joint": -0.32,
        "right_elbow_joint": -0.86,
        "head_yaw_joint": -0.1,
    }.items():
        raised[names.index(joint)] = value
    q = keyframes([0, 2, 5, 7], [home, raised, raised, home], fps)
    t = np.arange(len(q)) / fps
    envelope = smoothstep((t - 2) / 0.5) * smoothstep((5 - t) / 0.5)
    q[:, names.index("right_wrist_yaw_joint")] += (
        0.22 * envelope * np.sin(2 * np.pi * (t - 2))
    )
    return {"joint_pos": q, "loop": False}
