import mujoco
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from playground_lite.scenarios.application_scenarios.basic_operation.scene import (
    BasicOperationScene,
)

from .assets import complete_assets

ARM_SERVOS = {
    "waist_yaw_joint": (900, 65, 48, 0.65),
    "waist_roll_joint": (1350, 80, 75, 0.65),
    "waist_pitch_joint": (1600, 95, 80, 0.65),
    "shoulder_pitch_joint": (450, 26, 27, 2.8),
    "shoulder_roll_joint": (420, 24, 24, 2.8),
    "shoulder_yaw_joint": (260, 7.5, 13, 2.8),
    "elbow_joint": (330, 13, 16, 2.8),
    "wrist_roll_joint": (100, 1.9, 5, 3.2),
    "wrist_yaw_joint": (90, 1.5, 4.5, 3.2),
    "wrist_pitch_joint": (90, 1.5, 4.5, 3.2),
}


def set_servo(actuator, kp, kd, limit):
    actuator.gainprm[0] = kp
    actuator.biasprm[1:3] = (-kp, -kd)
    actuator.forcelimited[:] = True
    actuator.forcerange[:] = (-limit, limit)


def tune_servos(scene):
    for i, index in enumerate(scene.servo_a):
        actuator = scene.model.actuator(index)
        name = actuator.name.removeprefix("left_").removeprefix("right_")
        kp, kd, limit, speed = ARM_SERVOS[name]
        set_servo(actuator, kp, kd, limit)
        scene.arm_speed[i] = speed
    for hand, actuators in zip(scene.hands, scene.hand_a):
        hand.speed = 7.0
        for index in actuators:
            set_servo(scene.model.actuator(index), 6, 0.35, 1.5)
    scene.joint_speed[:] = np.concatenate(
        (
            scene.arm_speed,
            *(np.full(len(hand.command), hand.speed) for hand in scene.hands),
        )
    )


def roboapi_scene():
    assets, bodies, config = complete_assets()
    environment = mujoco.MjSpec.from_string(f"""<mujoco><compiler angle="radian"/><asset>
      <material name="matte_table" rgba=".66 .53 .37 1" metallic="0" roughness=".93"/>
      {assets}
    </asset><worldbody>
      <geom name="tabletop" type="box" pos=".405 -.15 .715" size=".28 .37 .025" material="matte_table" contype="256" conaffinity="511" friction="1 .01 .001"/>
      {bodies}
    </worldbody></mujoco>""")
    scene = BasicOperationScene(
        grippers=True,
        position_servos=True,
        environment=environment,
        object_names=[item["name"] for item in config["objects"]],
    )
    tune_servos(scene)
    table = scene.model.geom("objects/tabletop")
    config["table"] = {
        "centerXY": table.pos[:2].tolist(),
        "sizeXY": (2 * table.size[:2]).tolist(),
    }
    config["basketBody"] = scene.model.body("objects/basket").id
    config["wristCamera"] = {"hiddenBodies": ["right/dm_right_gripper_base"]}
    scene.roboapi = config
    return scene


def set_home(scene):
    model, data = scene.model, scene.data
    wrist = model.body("right_wrist_pitch_link").id
    joint_ids = [
        j
        for j in range(model.njnt)
        if model.joint(j).name.startswith("right_")
        and model.jnt_type[j] == mujoco.mjtJoint.mjJNT_HINGE
    ]
    indices = model.jnt_qposadr[joint_ids]
    bounds = tuple(model.jnt_range[joint_ids].T)

    def solve(position, orientation, initial):
        def residual(angles):
            data.qpos[indices] = angles
            mujoco.mj_kinematics(model, data)
            rotation = data.xmat[wrist].reshape(3, 3)
            return np.concatenate(
                (
                    10 * (data.xpos[wrist] - position),
                    Rotation.from_matrix(rotation @ orientation.T).as_rotvec(),
                    0.001 * (angles - initial),
                )
            )

        result = least_squares(residual, initial, bounds=bounds, max_nfev=600)
        if np.linalg.norm(result.fun[:6]) > 0.005:
            raise RuntimeError("RoboAPI 初始位姿不可达")
        data.qpos[indices] = result.x
        mujoco.mj_kinematics(model, data)
        return result.x

    reference = solve(
        np.array([0.334, -0.177, 1.166]),
        np.array([[0, 0, -1], [0, -1, 0], [-1, 0, 0]]),
        data.qpos[indices].copy(),
    )
    pads = [
        i
        for i in range(model.ngeom)
        if (name := model.geom(i).name).startswith("right/")
        and name.endswith("_finger_collision")
    ]
    if len(pads) != 2:
        raise RuntimeError("无法从右夹爪的两块指尖确定开合中心")
    position = data.xpos[wrist].copy()
    rotation = data.xmat[wrist].reshape(3, 3).copy()
    midpoint = rotation.T @ (data.geom_xpos[pads].mean(axis=0) - position)
    offset = np.array([0, midpoint[1], 0])
    reference_quat = [1, 0, 0, 0]
    flip = Rotation.from_quat(reference_quat).as_matrix()
    reference_pos = midpoint - flip @ midpoint
    roll, yaw, pitch = (
        joint_ids.index(model.joint(f"right_wrist_{axis}_joint").id)
        for axis in ("roll", "yaw", "pitch")
    )
    reference[roll] = reference[roll] % (2 * np.pi) - np.pi
    reference[[yaw, pitch]] *= -1
    seed = np.clip(reference, *bounds)
    scene.home[indices] = solve(
        position + rotation @ reference_pos, rotation @ flip, seed
    )
    scene.reset()
    scene.roboapi["calibration"] = {
        "flangeInReferenceWrist": offset.tolist(),
        "flangeHome": (position + rotation @ offset).tolist(),
        "wristReference": {
            "position": reference_pos.tolist(),
            "quaternion": reference_quat,
        },
    }
