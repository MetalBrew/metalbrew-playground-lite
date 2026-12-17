import argparse
from typing import ClassVar

import mujoco
import numpy as np

from core.motion_safety import Collision
from core.robots.semi_lv1 import SCENE_XML
from playground_lite.resources.models.lift import mount_lift
from playground_lite.resources.scenes.A01_basic.controllers import (
    SIDES,
    GripperController,
    HandController,
)
from playground_lite.resources.scenes.A01_basic.end_effectors import (
    attach_end_effector,
    end_effector_geoms,
    prepare_end_effector,
)
from playground_lite.resources.scenes.A01_basic.environment import (
    OBJECTS,
    tabletop_spec,
)
from playground_lite.resources.scenes.A01_basic.kinematics import (
    ArmKinematics,
)
from playground_lite.resources.scenes.A01_basic.runtime import (
    add_viewer_arguments,
    run_simulation,
)


class BasicOperationScene:
    title = "Basic operation | simulation"
    instructions = "Space: pause | H: open | J/K: left/right grip | O: objects | Backspace: reset | Q: quit"
    logistics_steps = 25
    action_labels: ClassVar[dict[int, str]] = {}
    image_sizes: tuple[tuple[int, int], ...] = ()
    viewer_choices: tuple[tuple[str, dict[str, int], str], ...] = ()
    start_key: int | None = None

    def viewer_images(self):
        return -1, []

    def configure_viewer(self, viewer):
        viewer.cam.lookat[:] = (0.38, 0, 0.95)
        viewer.cam.distance, viewer.cam.azimuth, viewer.cam.elevation = 1.9, 145, -25
        viewer.opt.geomgroup[3] = 0

    def viewer_keys(self, viewer):
        return {}

    def viewer_text(self):
        return "\n".join(
            f"{side}: {hand.reason}" for side, hand in zip(SIDES, self.hands)
        )

    def logistics(self):
        pass

    def close(self):
        pass

    def configure_spec(self, spec):
        pass

    def __init__(
        self,
        *,
        grippers=False,
        environment=None,
        object_names=None,
        contact_pairs=(),
        body_attachments=(),
        keep_cameras=False,
        head_camera_pitch=None,
        position_servos=False,
        base_x=0,
        base_z=0.72,
    ):
        self.grippers = grippers
        spec = mujoco.MjSpec.from_file(str(SCENE_XML))
        spec.meshdir = str((SCENE_XML.parent / spec.meshdir).resolve())
        if head_camera_pitch is not None:
            angle = np.deg2rad(head_camera_pitch)
            for side in SIDES:
                spec.camera(f"head_{side}_camera").alt.xyaxes = (
                    0,
                    -1,
                    0,
                    np.sin(angle),
                    0,
                    np.cos(angle),
                )
        for actuator in tuple(spec.actuators):
            if not position_servos or actuator.target.startswith("head_"):
                spec.delete(actuator)
            else:
                actuator.gainprm[0] *= 16
                actuator.biasprm[1] *= 16
                actuator.biasprm[2] *= 6
                actuator.ctrllimited = False
        for joint in tuple(spec.joints):
            if joint.name.startswith("head_"):
                spec.delete(joint)
        for side in SIDES:
            spec.delete(spec.body(f"{side}_hand_target"))
            if grippers:
                spec.delete(spec.camera(f"{side}_wrist_camera"))
                spec.delete(spec.geom(f"{side}_wrist_camera_lens"))
        spec.body("base_link").pos = (base_x, 0, base_z)
        for geom in spec.geoms:
            if geom.contype or geom.conaffinity:
                if geom.group != 0:
                    geom.group = 3 if geom.name != "floor" else 1
                geom.conaffinity |= 448
                geom.condim = 4
        for mesh in spec.meshes:
            mesh.maxhullvert = 64
        eef_type = "gripper" if grippers else "wuji_hand2"
        mounts, assets = zip(
            *(prepare_end_effector(spec, eef_type, side) for side in SIDES), strict=True
        )
        self.ik = ArmKinematics(spec.compile())
        names = self.ik.joint_names
        home = self.ik.model.qpos0.copy()
        for side in SIDES:
            home[self.ik.model.joint(f"{side}_shoulder_pitch_joint").qposadr[0]] = -0.6
            home[self.ik.model.joint(f"{side}_shoulder_roll_joint").qposadr[0]] = (
                0.15 if side == "left" else -0.15
            )
            home[self.ik.model.joint(f"{side}_elbow_joint").qposadr[0]] = 0.8
        self.ik_targets = np.tile(np.eye(4), (2, 1, 1))
        self.error = ""
        for side, mount, asset in zip(SIDES, mounts, assets, strict=True):
            quaternion = np.zeros(4)
            mujoco.mju_mat2Quat(quaternion, mount[:3, :3].ravel())
            attach_end_effector(
                spec,
                eef_type,
                side,
                asset,
                keep_cameras=keep_cameras if grippers else False,
                quaternion=quaternion,
                position=mount[:3, 3],
            )
            if grippers:
                spec.add_exclude(
                    bodyname1=f"{side}_wrist_roll_link",
                    bodyname2=f"{side}/dm_{side}_gripper_base",
                )
        for geom in spec.geoms:
            if (
                grippers
                and geom.name.startswith(("left/", "right/"))
                and (geom.contype or geom.conaffinity)
            ):
                geom.contype = 64
                geom.conaffinity = 385
                geom.group = 3
                geom.condim = 4
                geom.solref = (0.006, 1)
                if geom.name.endswith("_finger_collision"):
                    geom.friction = (1.8, 0.01, 0.0001)
            if geom.group == 2:
                geom.contype = 64
                geom.conaffinity = 511
                geom.condim = 4
                geom.group = 3
                if geom.meshname.endswith("_tip_sensor_frame"):
                    geom.friction = (1.5, *geom.friction[1:])
        for side in SIDES:
            target = spec.worldbody.add_body(name=f"{side}_wrist_target", mocap=True)
            target.add_geom(
                type=mujoco.mjtGeom.mjGEOM_SPHERE,
                size=(0.012, 0, 0),
                contype=0,
                conaffinity=0,
                mass=0,
                rgba=(0.2, 0.8, 0.4, 0.5),
                group=4,
            )
        environment = tabletop_spec() if environment is None else environment
        for name, parent, prefix, position, quaternion in body_attachments:
            body = environment.body(name)
            for joint in tuple(body.joints):
                environment.delete(joint)
            body.pos = position
            body.quat = quaternion
            spec.copy_during_attach = True
            spec.body(parent).add_frame().attach_body(body, prefix=prefix)
            environment.delete(body)
            spec.copy_during_attach = False
            for other in spec.body(parent).find_all("body"):
                if other.name != prefix + name:
                    spec.add_exclude(bodyname1=prefix + name, bodyname2=other.name)
        spec.attach(environment, frame=spec.worldbody.add_frame(), prefix="objects/")
        for first, second, friction in contact_pairs:
            spec.add_pair(
                geomname1=first,
                geomname2=second,
                condim=4,
                friction=friction,
                solref=(0.006, 1),
            )
        mount_lift(spec)
        self.configure_spec(spec)
        spec.option.timestep = 0.002 if grippers else 0.001
        if grippers:
            spec.option.cone = mujoco.mjtCone.mjCONE_ELLIPTIC
            spec.option.impratio = 5
        spec.option.integrator = (
            mujoco.mjtIntegrator.mjINT_DISCRETE
            if grippers or spec.flexes
            else mujoco.mjtIntegrator.mjINT_IMPLICITFAST
        )
        if spec.flexes:
            spec.option.solver = mujoco.mjtSolver.mjSOL_CG
        spec.option.jacobian = mujoco.mjtJacobian.mjJAC_SPARSE
        hand_joints = [
            [
                actuator.target
                for actuator in spec.actuators
                if actuator.name.startswith(f"{side}/")
            ]
            for side in SIDES
        ]
        hand_actuators = [
            [
                actuator.name
                for actuator in spec.actuators
                if actuator.name.startswith(f"{side}/")
            ]
            for side in SIDES
        ]
        for name in names:
            spec.add_equality(
                name=f"motion/{name}",
                type=mujoco.mjtEq.mjEQ_JOINT,
                objtype=mujoco.mjtObj.mjOBJ_JOINT,
                name1=name,
                solref=(0.004, 1),
                solimp=(0.999, 0.999, 0.001, 0.5, 2),
                active=not position_servos,
            )
        self.model = model = spec.compile()
        self.data = data = mujoco.MjData(model)
        if grippers:
            mujoco.mju_threadpool(data, 2)
        controlled_joints = np.array([model.joint(name).id for name in names])
        self.controlled_q = model.jnt_qposadr[controlled_joints]
        self.controlled_v = model.jnt_dofadr[controlled_joints]
        self.servo_a = np.array(
            [model.actuator(name).id for name in names] if position_servos else [],
            dtype=int,
        )
        self.servo_velocity = np.zeros(len(self.servo_a))
        self.servo_velocity_feedforward = 1.0
        self.arm_speed = np.array(
            [
                (1.0 if grippers else 0.35)
                if name.startswith("waist_")
                else (4.0 if grippers else 0.8)
                for name in names
            ]
        )
        self.hand_a, self.hand_q, self.hand_v, self.hands = [], [], [], []
        for side, joint_names, actuator_names in zip(
            SIDES, hand_joints, hand_actuators
        ):
            joints = np.array([model.joint(name).id for name in joint_names])
            self.hand_a.append(
                np.array([model.actuator(name).id for name in actuator_names])
            )
            self.hand_q.append(model.jnt_qposadr[joints])
            self.hand_v.append(model.jnt_dofadr[joints])
            self.hands.append(
                GripperController(model.jnt_range[joints])
                if grippers
                else HandController(side, model.jnt_range[joints])
            )
        self.driven_q = np.concatenate((self.controlled_q, *self.hand_q))
        self.driven_v = np.concatenate((self.controlled_v, *self.hand_v))
        self.motion_eq = np.array(
            [model.equality(f"motion/{name}").id for name in names]
        )
        self.joint_position, self.joint_velocity = np.zeros((2, len(self.driven_q)))
        data.qpos[self.controlled_q] = home
        for q, hand in zip(self.hand_q, self.hands):
            data.qpos[q] = hand.command
        self.home = data.qpos.copy()
        if object_names is None:
            object_names = [name for name, _, _, _ in OBJECTS]
        self.objects = np.array(
            [model.body("objects/" + name).id for name in object_names], dtype=int
        )
        joints = model.body_jntadr[self.objects]
        self.object_q = (model.jnt_qposadr[joints, None] + np.arange(7)).ravel()
        self.object_v = (model.jnt_dofadr[joints, None] + np.arange(6)).ravel()
        self.wrists = [model.body(f"{side}_wrist_pitch_link").id for side in SIDES]
        self.target_mocap = np.array(
            [
                model.body_mocapid[model.body(f"{side}_wrist_target").id]
                for side in SIDES
            ]
        )
        self.target = home.copy()
        self.control_steps = 2 if grippers else 10
        self.control_dt = self.control_steps * model.opt.timestep
        if grippers:
            for hand in self.hands:
                hand.speed = 12.0
        self.joint_speed = np.concatenate(
            (
                self.arm_speed,
                *(
                    np.full(len(hand.command), hand.speed if grippers else 2)
                    for hand in self.hands
                ),
            )
        )
        self.collision = Collision(
            model,
            self.driven_v,
            model.opt.timestep,
            clearance=0.005,
            eef_groups=end_effector_geoms(model),
        )
        self.limited_position = np.empty_like(self.joint_position)
        self.driven = np.ones(len(self.driven_v), dtype=bool)
        BasicOperationScene.reset(self)
        self.head_position = np.mean(
            [data.cam_xpos[model.camera(f"head_{side}_camera").id] for side in SIDES],
            axis=0,
        )
        self.wrist_offsets = {
            mode: np.tile(np.eye(4), (2, 1, 1)) for mode in ("hands", "controllers")
        }
        self.end_effector_mounts = np.array(mounts)
        for side, bid in enumerate(self.wrists):
            inverse_mount = np.eye(4)
            if grippers:
                inverse_mount[:3, :3] = ((0, 0, 1), (0, 1, 0), (-1, 0, 0))
                inverse_mount[:3, 3] = (0, 0.023 if side == 0 else -0.023, 0.15)
                inverse_mount = inverse_mount @ np.linalg.inv(mounts[side])
            else:
                hand = model.body(f"{SIDES[side]}/{SIDES[side][0]}_wrist").id
                inverse_mount[:3, :3] = data.xmat[hand].reshape(3, 3).T @ data.xmat[
                    bid
                ].reshape(3, 3)
                inverse_mount[:3, 3] = data.xmat[hand].reshape(3, 3).T @ (
                    data.xpos[bid] - data.xpos[hand]
                )
            sign = 1 if side == 0 else -1
            hand_frame = np.eye(4)
            hand_frame[:3, :3] = ((0, 0, -1), (-sign, 0, 0), (0, sign, 0))
            controller_frame = np.eye(4)
            c = 2**-0.5
            controller_frame[:3, :3] = ((c, 0, -c), (0, 1, 0), (c, 0, c))
            self.wrist_offsets["hands"][side] = hand_frame @ inverse_mount
            self.wrist_offsets["controllers"][side] = controller_frame @ inverse_mount

    def reset(self):
        mujoco.mj_resetData(self.model, self.data)
        self.data.qpos[:] = self.home
        self.target[:] = self.home[self.controlled_q]
        self.ik.home[:] = self.target
        self.ik.reset_history()
        self.ik.data.qpos[:] = self.target
        mujoco.mj_kinematics(self.ik.model, self.ik.data)
        for side, body in enumerate(self.ik.wrists):
            self.ik_targets[side, :3, 3] = self.ik.data.xpos[body]
            self.ik_targets[side, :3, :3] = self.ik.data.xmat[body].reshape(3, 3)
            mid = self.target_mocap[side]
            self.data.mocap_pos[mid] = self.ik_targets[side, :3, 3]
            self.data.mocap_quat[mid] = self.ik.data.xquat[body]
        self.error = ""
        for hand in self.hands:
            hand.command.fill(0)
            hand.reset(open_hand=True)
        self.model.eq_data[self.motion_eq, 0] = (
            self.data.qpos[self.controlled_q] - self.model.qpos0[self.controlled_q]
        )
        np.take(self.data.qpos, self.driven_q, out=self.joint_position)
        for actuators, q in zip(self.hand_a, self.hand_q):
            self.data.ctrl[actuators] = self.data.qpos[q]
        mujoco.mj_forward(self.model, self.data)
        if self.servo_a.size:
            self.servo_velocity.fill(0)
            self.data.ctrl[self.servo_a] = (
                self.data.qpos[self.controlled_q]
                + self.data.qfrc_bias[self.controlled_v]
                / self.model.actuator_gainprm[self.servo_a, 0]
            )
        self.collision.reset(self.data)

    def tune_position_servos(self, damping_ratio=1.15, velocity_feedforward=0.5):
        model = self.model
        mass = np.empty((model.nv, model.nv))
        mujoco.mj_fullM(model, self.data, mass)
        inertia = mass.diagonal()[self.controlled_v]
        stiffness = model.actuator_gainprm[self.servo_a, 0]
        damping = 2 * damping_ratio * np.sqrt(inertia * stiffness)
        model.actuator_biasprm[self.servo_a, 2] = -np.maximum(
            0, damping - model.dof_damping[self.controlled_v]
        )
        self.servo_velocity_feedforward = velocity_feedforward

    def control_arms(self, targets, valid):
        if not any(valid):
            return
        for side in range(2):
            if valid[side]:
                self.ik_targets[side] = targets[side]
        self.target[:] = self.ik.solve(
            self.ik_targets, self.data.qpos[self.controlled_q]
        )

    def control(self, targets, valid, points, controls):
        self.control_arms(targets, valid)
        for side, hand in enumerate(self.hands):
            hand.update(points[side], controls[side], dt=self.control_dt)

    def reset_hands(self, *, open_hand=False):
        for hand in self.hands:
            hand.reset(open_hand=open_hand)

    def reset_objects(self):
        self.place(self.objects, self.object_q, self.object_v, self.home[self.object_q])
        mujoco.mj_forward(self.model, self.data)

    def place(self, bodies, q, v, pose):
        self.data.qpos[q] = pose
        for values in (
            self.data.qvel,
            self.data.qacc,
            self.data.qacc_warmstart,
            self.data.qfrc_applied,
        ):
            values[v] = 0
        self.data.xfrc_applied[bodies] = 0

    def step(self):
        model, data = self.model, self.data
        dt = model.opt.timestep
        arm_count = len(self.controlled_q)
        np.subtract(
            self.target,
            self.joint_position[:arm_count],
            out=self.joint_velocity[:arm_count],
        )
        self.joint_velocity[:arm_count] /= max(
            dt,
            float(np.max(np.abs(self.joint_velocity[:arm_count]) / self.arm_speed)),
        )
        offset = arm_count
        for hand in self.hands:
            end = offset + len(hand.command)
            self.joint_velocity[offset:end] = np.clip(
                (hand.command - self.joint_position[offset:end]) / dt,
                -hand.speed if self.grippers else -2,
                hand.speed if self.grippers else 2,
            )
            offset = end
        self.limited_position[:] = self.joint_position + self.joint_velocity * dt
        self.collision.filter_position(data, self.limited_position, self.driven)
        self.joint_velocity[:] = (self.limited_position - self.joint_position) / dt
        self.joint_position[:] = self.limited_position
        model.eq_data[self.motion_eq, 0] = (
            self.joint_position[:arm_count] - model.qpos0[self.controlled_q]
        )
        offset = arm_count
        for actuators in self.hand_a:
            end = offset + len(actuators)
            data.ctrl[actuators] = self.joint_position[offset:end]
            offset = end
        if self.servo_a.size:
            self.servo_velocity += (
                self.joint_velocity[:arm_count] - self.servo_velocity
            ) * (dt / (0.025 + dt))
            data.ctrl[self.servo_a] = (
                self.joint_position[:arm_count]
                + (
                    data.qfrc_bias[self.controlled_v]
                    - model.actuator_biasprm[self.servo_a, 2]
                    * self.servo_velocity
                    * self.servo_velocity_feedforward
                )
                / model.actuator_gainprm[self.servo_a, 0]
            )
        mujoco.mj_step(model, data)
        mujoco.mj_kinematics(model, data)
        mujoco.mj_camlight(model, data)
        if data.warning.number[3:].any():
            raise RuntimeError("MuJoCo 检测到无效状态或控制量，已停止仿真")


def main(argv=None):
    parser = argparse.ArgumentParser(description="LV1 腰部、双臂与 WUJI Hand2 桌面操作")
    add_viewer_arguments(parser)
    args = parser.parse_args(argv)
    run_simulation(BasicOperationScene(), args)


if __name__ == "__main__":
    main()
