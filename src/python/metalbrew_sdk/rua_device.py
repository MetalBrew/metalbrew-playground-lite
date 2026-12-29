"""The host side accepts data only. No Python from the isolated session runs here."""

import json
import math
from contextlib import nullcontext
from functools import lru_cache
from itertools import product

import numpy as np
from metalbrew_bridge import bridge

from .browser import SelfCollision, wait
from .camera import CameraFrame
from .geometry import Pose, rotation_error, rotation_vector, target_pose
from .jaw import CLOSED, jaw_angle
from .robot import KeyIKError, Robot, joint_vector
from .rua_hand import HandModel
from .rua_motion import gaze_plan, keyframes, margins, measure_pose, targets


def pack_pose(p):
    return np.r_[p.position, p.quaternion].tolist()


def pose_error(actual, goal):
    return {
        "error_m": float(np.linalg.norm(actual.position - goal.position)),
        "err_deg": math.degrees(
            np.linalg.norm(rotation_error(actual.rotation, goal.rotation))
        ),
    }


def robot_state(robot, hands=False, observation=False):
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
    if backend.environment == "sim":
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
    if observation and np.isfinite(q).all():
        pose = measure_pose(robot, start=q)
        result["posture"] = {
            "elbows_m": [
                pose["landmarks"].get(s + "_elbow") for s in ("left", "right")
            ],
            "arm_ratio": pose["arm_ratio"],
            "near_limit_deg": pose["near_limit_deg"],
        }
    for side in ("right", "left"):
        arm = getattr(robot, side)
        result["chains"][side] = [backend.metadata["joints"][i] for i in arm.chain]
        row = {"tool": backend.tool(side)}
        if backend.environment == "real" and row["tool"] in ("gripper", "wuji_hand2"):
            row["online"] = backend.tool(side, online=True) is not None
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


def preview_pose(robot, side, joints, hand):
    """Evaluate both poses from one body sample. No camera or scene state is read here."""
    start = robot.angles()
    goal = start.copy()
    if joints:
        goal[targets(robot, joints, fk_only=True)] = list(joints.values())
    arm = getattr(robot, side)
    tool = robot.backend.tool(side)
    model = HandModel(arm) if tool == "wuji_hand2" else None
    if hand is not None and not model:
        raise ValueError("Select the side with a mounted hand")
    measured = model.hand.angles if model else None
    width = arm.gripper.feedback()["width_m"] if tool == "gripper" else None

    def points(q, fingers):
        landmarks = robot.backend.transport.posture(q).to_py()["landmarks"]
        result = {
            k.removeprefix(side + "_"): v
            for k, v in landmarks.items()
            if k.startswith(side + "_")
        }
        if width is not None:
            tcp = arm.pose_at(q)
            half = tcp.rotation[:, 1] * width / 2
            result.update(jaw_a=tcp.position + half, jaw_b=tcp.position - half)
        if model and fingers is not None:
            palm = arm.pose_at(q)
            tips = palm.position + model.local(fingers) @ palm.rotation.T
            result.update(zip(model.hand.fingers, tips, strict=True))
            result["normal"] = palm.position + 0.05 * palm.rotation[:, 1] * (
                1 if arm.index else -1
            )
        return result

    candidate = (
        measured if hand is None else model.angles(model.hand.shape(hand), measured)
    )
    return {"current": points(start, measured), "candidate": points(goal, candidate)}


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
            if args.pop("depth", True) is False:
                args["frame"] = cam.capture(depth=False)
            return {i: pack_pose(p) for i, p in cam.tags(**args).items()}
        return cam.capture(**args)
    if op == "raw_views":
        backend = robot.connect()
        selection = args.get("selection")
        if backend.environment == "real":
            return wait(backend.transport.rawViews, False, selection).to_py()
        origin, rotation = backend.base()
        packets = wait(backend.transport.rawViews, args["depth"], selection).to_py()
        for packet in packets.values():
            packet["origin"] = origin.tolist()
            packet["base"] = rotation.tolist()
        return packets
    if op == "state":
        return robot_state(robot, **args)
    if op == "lift":
        return robot.lift.move(**args)
    if op == "preview_pose":
        return preview_pose(robot, side, **args)
    if op == "measure_pose":
        return measure_pose(robot, args["joints"], chain=args["chain"])
    if op == "gaze_plan":
        return gaze_plan(robot, args["target"])
    if op == "keyframes":
        try:
            return keyframes(robot, **args)
        except ValueError as exc:
            if not args["dry_run"]:
                raise
            return {"ok": False, "why": str(exc)}
    if op == "write":
        joints, duration = args["joints"], args["duration"]
        preview = args.get("dry_run")
        try:
            axes = targets(robot, joints)
            meta = robot.backend.metadata
            names = meta["joints"]
            if preview:
                if not 0 < duration < math.inf:
                    raise ValueError("Expected finite positive duration")
                start = joint_vector(names, robot.read())
                if not np.isfinite(start[axes]).all():
                    raise ValueError("Incomplete joint feedback")
                path = [start[axes], list(joints.values())]
                robot.backend.check_path(start, axes, path)
                result = {"ok": True, "joints": joints, "duration": duration}
                result["posture"] = margins(meta, start, axes, path)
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
    if op == "hand_geometry":
        return HandModel(arm).geometry(**args)
    if op == "hand":
        return arm.hand.feedback()
    if op == "gripper":
        return arm.gripper.drive(jaw_goal(args["opening"]))
    if op not in ("goto", "arc"):
        raise ValueError("Unknown robot operation")
    if args["profile"] not in ("normal", "gentle"):
        raise ValueError("Expected profile='normal' or 'gentle'")
    if args.pop("ik") != robot.ik:
        raise ValueError("Unavailable IK solver")
    start = robot.angles(side=side, required=False) if args["dry_run"] else None
    if op == "goto" and args["dry_run"]:
        yaw, pitch, roll = args["angles"]
        if isinstance(yaw, list) or isinstance(pitch, list):
            rejected = []
            for y, p in product(
                yaw if isinstance(yaw, list) else (yaw,),
                pitch if isinstance(pitch, list) else (pitch,),
            ):
                args["angles"] = [y, p, roll]
                result = move(arm, op, args, start)
                if result["ok"]:
                    result.update(yaw=y, pitch=p)
                    break
                rejected.append({"yaw": y, "pitch": p, "why": result["why"]})
            return dict(result, rejected=rejected)
    return move(arm, op, args, start)


def move(arm, op, args, start):
    robot, side = arm.robot, arm.name
    axes = robot.body_axes
    opening = args.get("grip")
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
        if not preview:
            start = robot.angles(side=side)
        if start is None or not np.isfinite(start[axes]).all():
            return {
                "ok": False,
                "submitted": False,
                "why": "KeyIK requires waist and both arm positions",
            }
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
            gentle = args["profile"] == "gentle"
            path, timing = arm.plan(
                start,
                current,
                goal,
                args["speed"],
                args["linear"],
                arc=arc,
                anchor_path=anchor_path,
                jaw=grip,
                hands=frame,
                other_goal=other,
                acceleration=0.25 if gentle else 0.8,
                angular_acceleration=5.0 if gentle else 15.0,
            )
        except KeyIKError as exc:
            return {"ok": False, "submitted": False, **exc.result}
        except (ValueError, RuntimeError) as exc:
            return {"ok": False, "submitted": False, "why": str(exc)}
        duration = timing.duration
        q = start.copy()
        q[axes] = path[-1]
        predicted = arm.pose_at(q)
        residual = {side: pose_error(predicted, goal)}
        if other is not None:
            residual["left"] = pose_error(robot.left.pose_at(q), other)
        if preview:
            names = robot.backend.metadata["joints"]
            result = {
                "ok": True,
                "target": pack_pose(goal),
                "ik_error": residual,
                "posture": margins(robot.backend.metadata, start, axes, path),
                "joints": {
                    names[i]: float(v) for i, v in zip(axes, path[-1], strict=True)
                },
                "duration": duration,
                "timing": {
                    "segments": timing.n,
                    "joint_limited": timing.limited,
                    "peak_joint": robot.body_names[timing.peak_joint],
                    "peak_step_rad": round(timing.peak_step, 4),
                },
            }
            if anchor is not None:
                result["anchor_target"] = target_point.tolist()
                point = predicted.position + predicted.rotation @ end_offset
                result["anchor_ik_error_m"] = float(
                    np.linalg.norm(point - target_point)
                )
            if other is not None:
                result["targets"] = {"left": pack_pose(other), "right": pack_pose(goal)}
            if not np.isfinite(start).all():
                result["warning"] = (
                    "Partial joint feedback. Only measured links checked."
                )
            return result
        robot.rua_command = {}
        before = arm.gripper.feedback() if gripper and jaw is None else None
        actual = arm.follow(
            state,
            path,
            timing,
            grip,
            [hand.interpolate(values) for hand, values in shapes.items()],
        )
        robot.rua_command = {state.names[i]: state.applied[:, i].tolist() for i in axes}
        result = {
            "ok": True,
            "submitted": True,
            "duration": duration,
            "ik_error": residual,
            "time": robot.backend.transport.sampleTime,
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
        if before is not None:
            for key in ("width_m", "effort"):
                if before[key] is not None and result[key] is not None:
                    result["delta_" + key] = result[key] - before[key]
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
