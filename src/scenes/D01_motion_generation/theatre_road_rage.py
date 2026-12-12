import itertools

import numpy as np


def generate(robot, fps=100):
    joint_names = robot["joint_names"]
    home = np.asarray(robot["home"], dtype=float)
    joint_columns = {name: column for column, name in enumerate(joint_names)}

    def make_pose(body_angles, finger_curl=0.0):
        pose = home.copy()
        for name, angle in body_angles.items():
            pose[joint_columns[name + "_joint"]] = angle
        for side, prefix in [("left", "l"), ("right", "r")]:
            for finger in ["index", "middle", "ring", "pinky"]:
                stem = finger + ("_finger" if finger != "pinky" else "")
                for suffix, scale in [("mcp_flex", 0.8), ("pip", 1.0), ("dip", 0.65)]:
                    name = side + "/" + prefix + "_" + stem + "_" + suffix
                    pose[joint_columns[name]] = finger_curl * scale
            pose[joint_columns[side + "/" + prefix + "_thumb_cmc_flex"]] = (
                finger_curl * 0.28
            )
            pose[joint_columns[side + "/" + prefix + "_thumb_mcp"]] = finger_curl * 0.4
            pose[joint_columns[side + "/" + prefix + "_thumb_ip"]] = finger_curl * 0.25
        return pose

    steering_angles = {
        "right_shoulder_pitch": -0.55,
        "left_shoulder_pitch": -0.55,
        "right_shoulder_roll": -0.26,
        "left_shoulder_roll": 0.26,
        "right_elbow": -0.48,
        "left_elbow": -0.48,
        "head_pitch": 0.02,
    }
    steering_pose = make_pose(steering_angles, 0.72)
    steering_turn = make_pose(
        dict(
            steering_angles,
            right_shoulder_pitch=-0.66,
            left_shoulder_pitch=-0.43,
            waist_yaw=-0.06,
            head_yaw=-0.08,
        ),
        0.72,
    )
    startled_pose = make_pose(
        dict(
            steering_angles,
            right_shoulder_roll=-0.37,
            left_shoulder_roll=0.37,
            head_pitch=-0.22,
            head_yaw=-0.29,
            waist_pitch=-0.10,
            waist_yaw=-0.08,
        ),
        0.38,
    )
    questioning_angles = dict(
        steering_angles,
        right_shoulder_pitch=-0.91,
        right_shoulder_roll=-0.58,
        right_elbow=-0.35,
        right_wrist_roll=-1.05,
        head_yaw=-0.30,
        head_pitch=-0.09,
        waist_yaw=-0.10,
    )
    questioning_pose = make_pose(questioning_angles, 0.06)
    sarcastic_angles = dict(
        questioning_angles,
        right_shoulder_pitch=-0.72,
        left_shoulder_pitch=-0.71,
        right_shoulder_roll=-0.63,
        left_shoulder_roll=0.63,
        left_elbow=-0.36,
        right_wrist_roll=-1.30,
        left_wrist_roll=1.30,
        head_yaw=-0.23,
        head_pitch=-0.13,
        waist_roll=-0.06,
    )
    sarcastic_pose = make_pose(sarcastic_angles, 0.09)
    accusing_pose = make_pose(
        dict(
            sarcastic_angles,
            right_shoulder_pitch=-1.05,
            right_shoulder_roll=-0.47,
            right_elbow=-0.20,
            waist_yaw=-0.16,
            waist_pitch=0.08,
            head_yaw=-0.34,
            head_pitch=0.03,
        ),
        0.05,
    )
    visiting_pose = make_pose(
        dict(
            sarcastic_angles,
            right_shoulder_roll=-0.85,
            left_shoulder_roll=0.85,
            right_shoulder_pitch=-0.58,
            left_shoulder_pitch=-0.58,
            head_yaw=0.10,
            head_pitch=-0.12,
            waist_yaw=0.05,
            waist_pitch=-0.05,
        ),
        0.05,
    )
    calming_angles = dict(
        steering_angles,
        right_shoulder_pitch=-0.40,
        left_shoulder_pitch=-0.40,
        right_shoulder_roll=-0.46,
        left_shoulder_roll=0.46,
        right_elbow=-0.22,
        left_elbow=-0.22,
        right_wrist_roll=-0.55,
        left_wrist_roll=0.55,
        head_pitch=0.13,
    )
    calming_pose = make_pose(calming_angles, 0.12)
    inhale_pose = make_pose(
        dict(
            calming_angles,
            right_shoulder_pitch=-0.57,
            left_shoulder_pitch=-0.57,
            right_elbow=-0.42,
            left_elbow=-0.42,
            head_pitch=-0.12,
            waist_pitch=-0.09,
        ),
        0.09,
    )
    exhale_pose = make_pose(
        dict(
            calming_angles,
            right_shoulder_pitch=-0.22,
            left_shoulder_pitch=-0.22,
            right_elbow=-0.12,
            left_elbow=-0.12,
            head_pitch=0.10,
            waist_pitch=0.05,
        ),
        0.10,
    )
    realization_pose = make_pose(
        dict(
            calming_angles,
            right_shoulder_pitch=-0.42,
            left_shoulder_pitch=-0.35,
            head_pitch=-0.06,
            head_yaw=0.16,
            right_wrist_roll=-0.95,
            waist_pitch=0.0,
        ),
        0.03,
    )
    looking_down_pose = make_pose(
        dict(
            steering_angles,
            right_shoulder_pitch=-0.30,
            left_shoulder_pitch=-0.30,
            right_elbow=-0.15,
            left_elbow=-0.15,
            head_pitch=0.43,
            waist_pitch=0.10,
        ),
        0.44,
    )
    punchline_pose = make_pose(
        dict(
            sarcastic_angles,
            right_shoulder_pitch=-0.35,
            left_shoulder_pitch=-0.35,
            right_shoulder_roll=-0.60,
            left_shoulder_roll=0.60,
            right_elbow=-0.14,
            left_elbow=-0.14,
            head_yaw=0.12,
            head_pitch=-0.08,
            waist_yaw=0.02,
            waist_roll=0.06,
            waist_pitch=0.0,
        ),
        0.08,
    )

    timed_poses = [
        (0.0, home),
        (0.22, home),
        (1.20, steering_pose),
        (1.57, steering_turn),
        (2.00, startled_pose),
        (2.23, startled_pose),
        (2.96, questioning_pose),
        (3.53, questioning_pose),
        (4.57, sarcastic_pose),
        (4.99, sarcastic_pose),
        (5.53, accusing_pose),
        (5.97, accusing_pose),
        (7.03, visiting_pose),
        (7.42, visiting_pose),
        (8.21, calming_pose),
        (8.73, inhale_pose),
        (9.12, inhale_pose),
        (10.03, exhale_pose),
        (10.37, exhale_pose),
        (10.96, realization_pose),
        (11.33, realization_pose),
        (12.03, looking_down_pose),
        (12.20, looking_down_pose),
        (12.84, punchline_pose),
        (13.40, punchline_pose),
        (14.85, home),
        (15.0, home),
    ]
    sample_times = np.arange(1501, dtype=float) / fps
    trajectory = np.empty((len(sample_times), len(joint_names)))
    for (start, start_pose), (end, end_pose) in itertools.pairwise(timed_poses):
        interval = (sample_times >= start) & (sample_times <= end)
        progress = np.clip((sample_times[interval] - start) / (end - start), 0.0, 1.0)
        blend = progress**3 * (10.0 - 15.0 * progress + 6.0 * progress**2)
        trajectory[interval] = start_pose + blend[:, None] * (end_pose - start_pose)
    return {"joint_pos": trajectory, "loop": False}
