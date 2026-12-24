"""The host side accepts data only. No Python from the isolated session runs here."""

import json
import math
from contextlib import nullcontext
from functools import lru_cache

import numpy as np
from metalbrew_bridge import bridge

from .arm import CLOSED, jaw_angle, target_pose
from .camera import CameraFrame
from .geometry import Pose, rotation_error, rotation_vector
from .robot import Robot, joint_vector


def pack_pose(p):
    return np.r_[p.position, p.quaternion].tolist()


def robot_state(robot):
    backend = robot.connect()
    result = {
        "backend": backend.environment,
        "instance": backend.instance,
        "joints": robot.read(),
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
    }
    q = joint_vector(backend.metadata["joints"], result["joints"])
    for side in ("right", "left"):
        arm = getattr(robot, side)
        row = {"tool": backend.tool(side)}
        if side + "_tcp" in backend.metadata.get("sites", {}):
            if arm.kinematic_angles(q, required=False) is None:
                row["why"] = f"Missing waist or {side} arm feedback"
            else:
                row["tcp"] = pack_pose(arm.pose_at(q))
        if row["tool"] == "gripper":
            row.update(arm.gripper.feedback())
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
    return Robot(backend=bridge.environment, instance=instance)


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
        from .browser import wait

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
        return robot_state(robot)
    if op == "write":
        joints = args["joints"]
        if not joints or not set(joints) <= set(robot.available_joints()):
            raise ValueError("Use exact available joint names")
        actual = robot.write(duration=args["duration"], **joints)
        return [float(q) if math.isfinite(q) else None for q in actual]
    if op == "hands":
        return {
            side: None if q is None else q.tolist()
            for side, q in robot.hands(**args).items()
        }
    arm = getattr(robot, side)
    if op == "hand":
        return arm.hand.feedback()
    opening = args.get("opening", args.get("grip"))
    if op == "gripper":
        return arm.gripper.drive(jaw_goal(opening))
    if op not in ("goto", "arc", "pick_place"):
        raise ValueError("Unknown robot operation")
    solver = args["solver"]
    if solver not in ("keyik", "key_ik", "ik"):
        raise ValueError("Expected solver='keyik' or 'ik'")
    keyik = solver != "ik"
    if op == "pick_place":
        return arm.pick_place(
            args["pick"], args["place"], clearance=args["clearance"], keyik=keyik
        )
    if args.get("other") is not None and not keyik:
        raise ValueError("Two TCP targets require KeyIK")
    jaw = None if opening is None else jaw_goal(opening)
    gripper = robot.connect().tool(side) == "gripper"
    if jaw is not None and not gripper:
        raise ValueError(f"No gripper on {side}")
    preview = args["dry_run"]
    shape = arm.hand.shape(args["hand"]) if args["hand"] is not None else None
    hands = (arm.hand.index,) if shape else None
    with (
        nullcontext()
        if preview
        else robot.control_session(
            gripper=jaw is not None,
            axes=robot.body_axes if keyik else arm.axes,
            hands=hands,
        ) as state
    ):
        start = robot.angles(side=side, required=not preview)
        if start is None:
            return {"ok": False, "solver": solver, "why": "Incomplete joint feedback"}
        warnings = [] if preview and np.isfinite(start).all() else None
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
            path, duration, axes = arm.plan(
                start,
                current,
                goal,
                args["speed"],
                args["linear"],
                arc=arc,
                keyik=keyik,
                other_goal=other,
                preview_warnings=warnings,
            )
        except (ValueError, RuntimeError) as exc:
            if not preview:
                raise
            return {"ok": False, "solver": solver, "why": str(exc)}
        if preview:
            result = {"ok": True, "solver": solver, "target": pack_pose(goal)}
            if other is not None:
                result["targets"] = {"left": pack_pose(other), "right": pack_pose(goal)}
            if warnings is None:
                result["warning"] = (
                    "Partial joint feedback. Self-collision was not evaluated."
                )
            elif warnings:
                result["warning"] = warnings[0]
            return result
        actual = arm.follow(
            state,
            path,
            duration,
            axes,
            jaw,
            arm.hand.interpolate(shape) if shape else None,
        )
        result = {"ok": True, "solver": solver, "at": None, "tcp": None}
        if actual is not None:
            result.update(
                at=actual.position.tolist(),
                tcp=pack_pose(actual),
                error_m=float(np.linalg.norm(actual.position - goal.position)),
                err_deg=math.degrees(
                    np.linalg.norm(rotation_error(actual.rotation, goal.rotation))
                ),
            )
        if other is not None:
            result["tcps"] = {
                "left": pack_pose(robot.left.pose_at(state.q)),
                "right": result["tcp"],
            }
        if gripper:
            result.update(arm.gripper.feedback())
        if shape:
            angles = arm.hand.angles
            result["angles"] = None if angles is None else angles.tolist()
        return result


def request(payload, instance):
    args = json.loads(payload)
    result = dispatch(instance=instance, **args)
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
