"""The host side accepts data only. No Python from the isolated session runs here."""

import json
import math
from contextlib import nullcontext
from functools import lru_cache

import numpy as np
from metalbrew_bridge import bridge

from .arm import CLOSED, IKError, JAW_SPEED, jaw_angle, target_pose
from .browser import SelfCollision, wait
from .camera import CameraFrame
from .geometry import Pose, rotation_error, rotation_vector
from .robot import Robot, joint_vector
from .rua_hand import HandModel


def pack_pose(p):
    return np.r_[p.position, p.quaternion].tolist()


def pose_error(actual, goal):
    return {
        "error_m": float(np.linalg.norm(actual.position - goal.position)),
        "err_deg": math.degrees(
            np.linalg.norm(rotation_error(actual.rotation, goal.rotation))
        ),
    }


def robot_state(robot, hands=False):
    backend = robot.connect()
    result = {
        "backend": backend.environment,
        "instance": backend.instance,
        "joints": robot.read(),
        "time": backend.transport.sampleTime,
        "limits": {
            name: (lo, hi)
            for name, lo, hi in zip(
                backend.metadata["joints"],
                backend.metadata["lower"],
                backend.metadata["upper"],
                strict=True,
            )
        },
        "capabilities": sorted(backend.capabilities),
        "cameras": backend.transport.cameraInfo.to_py(),
        "arms": {},
        "chains": {},
    }
    if backend.environment == "real":
        result["joints"] = {name: row[:1] for name, row in result["joints"].items()}
    else:
        result["command"] = robot.rua_command
    result["targets"] = {name: row[2] for name, row in robot.rua_command.items()}
    result["error_rad"] = {
        name: target - result["joints"][name][0]
        for name, target in result["targets"].items()
        if name in result["joints"]
    }
    if "lift" in backend.capabilities:
        result["lift"] = {
            "height": robot.lift.height,
            "range": backend.metadata["lift"]["range"],
        }
    q = joint_vector(backend.metadata["joints"], result["joints"])
    for side in ("right", "left"):
        arm = getattr(robot, side)
        result["chains"][side] = [backend.metadata["joints"][i] for i in arm.chain]
        row = {"tool": backend.tool(side)}
        if side + "_tcp" in backend.metadata.get("sites", {}):
            if arm.kinematic_angles(q, required=False) is None:
                row["why"] = f"Missing waist or {side} arm feedback"
            else:
                row["tcp"] = pack_pose(arm.pose_at(q))
        if row["tool"] == "gripper":
            row.update(arm.gripper.feedback())
        elif hands and row["tool"] == "wuji_hand2":
            try:
                value = arm.hand._feedback(q if "tcp" in row else None)
            except (RuntimeError, ValueError) as exc:
                value = {"angles": None, "error": str(exc)}
            result.setdefault("hands", {})[side] = value
        result["arms"][side] = row
    return result


def jaw_goal(opening):
    if opening == "open":
        return 0.0
    if opening == "close":
        return CLOSED
    return jaw_angle(opening)


def orient(goal, angles):
    if all(v is None for v in angles):
        return goal
    r = goal.rotation
    horizontal = math.hypot(r[0, 0], r[1, 0])
    yaw = (
        math.atan2(r[1, 0], r[0, 0])
        if horizontal > 1e-6
        else math.atan2(-r[0, 1], r[1, 1])
    )
    pitch = math.atan2(-r[2, 0], horizontal)
    roll = math.atan2(r[2, 1], r[2, 2]) if horizontal > 1e-6 else 0.0
    rotation = np.eye(3)
    for axis, old, value in zip(
        np.eye(3)[::-1], (yaw, pitch, roll), angles, strict=True
    ):
        rotation = rotation @ rotation_vector(
            axis * (old if value is None else math.radians(value))
        )
    return Pose.from_rotation(goal.position, rotation)


@lru_cache(maxsize=32)
def bound_robot(generation, task, instance, serial):
    robot = Robot(backend=bridge.environment, instance=instance)
    robot.backend.rua = True
    robot.rua_command = {}
    return robot


def dispatch(op, *, instance, side="right", **args):
    if side not in ("left", "right"):
        raise ValueError("Expected left or right")
    robot = bound_robot(
        bridge.generation, bridge.taskId, instance, bridge.resolve(instance).serial
    )
    if op in ("camera", "tags"):
        cam = {
            "head": robot.head,
            "left": robot.left.camera,
            "right": robot.right.camera,
        }[args.pop("cam")]
        if op == "tags":
            return {i: pack_pose(p) for i, p in cam.tags(**args).items()}
        return cam.capture(**args)
    if op == "raw_views":
        backend = robot.connect()
        if backend.environment == "real":
            return wait(backend.transport.rawViews, False).to_py()
        origin, rotation = backend.base()
        packets = wait(backend.transport.rawViews, args["depth"]).to_py()
        for packet in packets.values():
            packet["origin"] = origin.tolist()
            packet["base"] = rotation.tolist()
        return packets
    if op == "state":
        return robot_state(robot, **args)
    if op == "lift":
        return robot.lift.move(**args)
    if op == "write":
        joints, duration = args["joints"], args["duration"]
        preview = args.get("dry_run")
        try:
            if not joints or not set(joints) <= set(robot.available_joints()):
                raise ValueError("Use exact available joint names")
            meta = robot.backend.metadata
            names = meta["joints"]
            axes = [names.index(name) for name in joints]
            for i, target in zip(axes, joints.values(), strict=True):
                if not meta["lower"][i] <= target <= meta["upper"][i]:
                    raise ValueError(f"Target outside joint limits: {names[i]}")
            if preview:
                if not 0 < duration < math.inf:
                    raise ValueError("Expected finite positive duration")
                start = joint_vector(names, robot.read())
                if not np.isfinite(start[axes]).all():
                    raise ValueError("Incomplete joint feedback")
                path = [start[axes], list(joints.values())]
                robot.backend.check_path(start, axes, path)
                result = {"ok": True, "joints": joints, "duration": duration}
                if not np.isfinite(start).all():
                    result["warning"] = (
                        "Partial joint feedback. Only measured links checked."
                    )
                return result
        except ValueError as exc:
            if not preview:
                raise
            return {"ok": False, "why": str(exc)}
        robot.rua_command = {}
        actual = robot.write(duration=duration, **joints)
        state = robot.control
        robot.rua_command = {
            name: state.applied[:, state.joint_index[name]].tolist() for name in joints
        }
        return [float(q) if math.isfinite(q) else None for q in actual]
    if op == "hands":
        return {
            side: None if q is None else q.tolist()
            for side, q in robot.hands(**args).items()
        }
    arm = getattr(robot, side)
    if op == "hand_pose":
        return HandModel(arm).pose(**args)
    if op in ("hand_geometry", "hand_ik"):
        return HandModel(arm).geometry(**args)
    if op == "hand":
        return arm.hand.feedback()
    opening = args.get("opening", args.get("grip"))
    if op == "gripper":
        return arm.gripper.drive(jaw_goal(opening))
    if op not in ("goto", "arc"):
        raise ValueError("Unknown robot operation")
    solver = args["solver"]
    if solver not in ("keyik", "key_ik", "ik"):
        raise ValueError("Expected solver='keyik' or 'ik'")
    keyik = solver != "ik"
    waist = args.get("waist", False)
    axes = robot.body_axes if keyik else arm.chain if waist else arm.axes
    if args.get("other") is not None and not keyik:
        raise ValueError("Two TCP targets require KeyIK")
    jaw = None if opening is None else jaw_goal(opening)
    gripper = robot.connect().tool(side) == "gripper"
    if jaw is not None and not gripper:
        raise ValueError(f"No gripper on {side}")
    preview = args["dry_run"]
    poses = args.get("hands")
    if poses is not None:
        if not poses or not isinstance(poses, dict) or poses.keys() - {"left", "right"}:
            raise ValueError("Expected hands keyed by left or right")
        if args["hand"] is not None or jaw is not None:
            raise ValueError("Use only one of hands, hand or grip")
    else:
        poses = {side: args["hand"]} if args["hand"] is not None else {}
    shapes = {}
    for name, pose in poses.items():
        hand = getattr(robot, name).hand
        shapes[hand] = hand.shape(pose)
    frame = {hand.index: values for hand, values in shapes.items()}
    anchor = args.get("anchor")
    anchor_path = None
    if anchor is not None:
        if args.get("other") is not None:
            raise ValueError("Use one hand target at a time with anchor")
        model = HandModel(arm)
        if anchor == "palm":
            anchor = None
    with (
        nullcontext()
        if preview
        else robot.control_session(
            gripper=jaw is not None,
            axes=axes,
            hands=tuple(frame),
        ) as state
    ):
        start = robot.angles(side=side, required=not preview)
        if start is None:
            return {"ok": False, "solver": solver, "why": "Incomplete joint feedback"}
        current = arm.pose_at(start)
        arc = None
        if op == "arc":
            center, turn = np.asarray(args["center"]), np.asarray(args["turn"])
            arc = center, turn
            rotation = rotation_vector(turn)
            goal = Pose.from_rotation(
                center + rotation @ (current.position - center),
                rotation @ current.rotation,
            )
        else:
            goal = orient(target_pose(args["target"], current), args["angles"])
            if args["relative"]:
                goal.position += current.position
        other = None
        if args.get("other") is not None:
            other = target_pose(args["other"], robot.left.pose_at(start))
        try:
            if anchor is not None:
                measured = (
                    robot.eef.command.reshape(2, 5, 4)[arm.index]
                    if not preview and arm.hand in shapes
                    else arm.hand.angles
                )
                target_point, end_offset, anchor_path = model.anchor_path(
                    anchor,
                    current,
                    goal,
                    measured,
                    shapes.get(arm.hand),
                    args["relative"],
                    args["linear"],
                )
                goal.position = target_point - goal.rotation @ end_offset
            grip = None
            if jaw is not None:
                opening = (
                    arm.gripper.sample()[0][0]
                    if preview
                    else arm.gripper.start_angle(jaw)
                )
                if not math.isfinite(opening):
                    raise ValueError("Missing starting gripper angle")
                grip = jaw, opening
            path, duration = arm.plan(
                start,
                current,
                goal,
                args["speed"],
                args["linear"],
                axes,
                arc=arc,
                anchor_path=anchor_path,
                jaw=grip,
                keyik=keyik,
                other_goal=other,
            )
            robot.backend.check_path(
                start,
                axes,
                path,
                frames=[frame] if frame else (),
                jaw=(arm.index, jaw, JAW_SPEED, duration) if jaw is not None else None,
            )
        except (ValueError, RuntimeError) as exc:
            result = {"ok": False, "submitted": False, "solver": solver, "why": str(exc)}
            if isinstance(exc, IKError):
                result.update(
                    ik_error={side: {"error_m": exc.error_m, "err_deg": exc.err_deg}},
                    segment=exc.segment,
                    segments=exc.segments,
                )
            return result
        if preview:
            names = robot.backend.metadata["joints"]
            q = start.copy()
            q[axes] = path[-1]
            predicted = arm.pose_at(q)
            result = {
                "ok": True,
                "solver": solver,
                "target": pack_pose(goal),
                "ik_error": {side: pose_error(predicted, goal)},
                "joints": {
                    names[i]: float(v) for i, v in zip(axes, path[-1], strict=True)
                },
                "duration": duration,
            }
            if waist and not keyik:
                opposite = robot.left if arm.index else robot.right
                if opposite.kinematic_angles(q, required=False) is not None:
                    result["opposite_wrist"] = pack_pose(opposite.pose_at(q, wrist=True))
            if anchor is not None:
                result["anchor_target"] = target_point.tolist()
                point = predicted.position + predicted.rotation @ end_offset
                result["anchor_ik_error_m"] = float(
                    np.linalg.norm(point - target_point)
                )
            if other is not None:
                result["targets"] = {"left": pack_pose(other), "right": pack_pose(goal)}
                result["ik_error"]["left"] = pose_error(robot.left.pose_at(q), other)
            if not np.isfinite(start).all():
                result["warning"] = (
                    "Partial joint feedback. Only measured links checked."
                )
            return result
        robot.rua_command = {}
        actual = arm.follow(
            state,
            path,
            duration,
            axes,
            grip,
            [hand.interpolate(values) for hand, values in shapes.items()],
        )
        robot.rua_command = {state.names[i]: state.applied[:, i].tolist() for i in axes}
        result = {
            "ok": True,
            "submitted": True,
            "solver": solver,
            "at": None,
            "tcp": None,
        }
        if actual is not None:
            result.update(
                at=actual.position.tolist(),
                tcp=pack_pose(actual),
                **pose_error(actual, goal),
            )
        if other is not None:
            result["tcps"] = {
                "left": pack_pose(robot.left.pose_at(state.q)),
                "right": result["tcp"],
            }
        if gripper:
            result.update(arm.gripper.feedback())
        if args.get("hands") is not None:
            result["hands"] = {h.side: h.angles for h in shapes}
        if args["hand"] is not None or anchor is not None:
            angles = arm.hand.angles
            result["angles"] = None if angles is None else angles.tolist()
            if anchor is not None and actual is not None and angles is not None:
                point = actual.position + actual.rotation @ model.anchor(anchor, angles)
                result.update(
                    anchor_at=point.tolist(),
                    anchor_error_m=float(np.linalg.norm(point - target_point)),
                )
        return result


def request(payload, instance):
    args = json.loads(payload)
    try:
        result = dispatch(instance=instance, **args)
    except SelfCollision as exc:
        result = {"ok": False, "submitted": False, "why": str(exc)}
    except (RuntimeError, ValueError) as exc:
        return {"error": str(exc) or type(exc).__name__}
    if args["op"] == "raw_views":
        for packet in result.values():
            for key, dtype in (
                ("jpeg", np.uint8),
                ("rgb", np.uint8),
                ("depth", np.float32),
            ):
                if packet.get(key) is not None:
                    packet[key] = np.frombuffer(packet[key], dtype=dtype)
        return {"views": result}
    if isinstance(result, CameraFrame):
        meta = {k: v for k, v in vars(result).items() if k not in ("rgb", "depth")}
        meta["shape"] = result.rgb.shape
        frame = {
            "frame": json.dumps(meta, default=lambda v: v.tolist()),
            "rgb": result.rgb.ravel(),
        }
        if result.depth is not None:
            frame["depth"] = result.depth.ravel()
        return frame
    return {"json": json.dumps(result, default=lambda v: v.tolist(), allow_nan=False)}
