import numpy as np
from studio_motion import smoothstep


def generate(robot, fps=100):
    safe_bounds = {
        "waist_yaw_joint": [-2.618, 2.618],
        "waist_roll_joint": [-0.5236, 0.5236],
        "waist_pitch_joint": [-0.5236, 0.26429],
        "right_shoulder_pitch_joint": [-2.805, 0.30917],
        "right_shoulder_roll_joint": [-2.2515, 0.08487],
        "right_shoulder_yaw_joint": [-2.618, 0.70946],
        "right_elbow_joint": [-1.0472, 0.27427],
        "right_wrist_roll_joint": [-2.67, 2.67],
        "right_wrist_yaw_joint": [-0.7854, 0.7854],
        "right_wrist_pitch_joint": [-1.309, 0.80439],
        "left_shoulder_pitch_joint": [-2.8, 0.30917],
        "left_shoulder_roll_joint": [-0.08487, 2.2515],
        "left_shoulder_yaw_joint": [-0.70946, 2.618],
        "left_elbow_joint": [-1.0472, 0.27427],
        "left_wrist_roll_joint": [-2.67, 2.67],
        "left_wrist_yaw_joint": [-0.7854, 0.7854],
        "left_wrist_pitch_joint": [-1.309, 0.80439],
        "head_yaw_joint": [-2.618, 2.618],
        "head_pitch_joint": [-1.57, 1.57],
    }
    names = robot["joint_names"]
    home = np.asarray(robot["home"], dtype=float)
    frames = [home[None].copy()]
    for joint, name in enumerate(names):
        lower, upper = safe_bounds[name]
        start = home[joint]
        for end in (0.85 * lower, 0.85 * upper, home[joint]):
            distance = abs(end - start)
            speed = 1.35 if name.startswith(("head_", "waist_")) else 2.4
            duration = max(0.5, 1.875 * distance / speed, np.sqrt(5.78 * distance / 8))
            count = int(np.ceil(duration * fps))
            pose = np.tile(home, (count, 1))
            pose[:, joint] = start + (end - start) * smoothstep(
                np.arange(1, count + 1) / count
            )
            frames.append(pose)
            start = end
    return {"joint_pos": np.concatenate(frames), "loop": True}
