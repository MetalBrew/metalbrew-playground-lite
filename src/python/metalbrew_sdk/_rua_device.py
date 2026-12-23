"""The host side accepts data only. No Python from the isolated session runs here."""

import math
from functools import lru_cache

import numpy as np
from _metalbrew import bridge

from ._arm import _CLOSED, _jaw_angle, _motion_frames, _target
from ._browser import wait
from .geometry import Pose, rotation_vector
from .robot import Robot


def _pose(p):
    return np.r_[p.position, p.quaternion].tolist()


def _state(robot):
    backend = robot._connect()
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
    joints = result["joints"]
    q = np.array([joints.get(name, (np.nan,))[0] for name in backend.metadata["joints"]])
    measured = np.isfinite(q).all()
    for side in ("right", "left"):
        arm = getattr(robot, side)
        row = {"tool": backend.tool(side)}
        if measured and side + "_tcp" in backend.metadata.get("sites", {}):
            row["tcp"] = _pose(arm._pose(q))
        if row["tool"] == "gripper":
            row.update(arm.gripper.feedback())
        result["arms"][side] = row
    return result


def _jaw(opening):
    if opening == "open":
        return 0.0
    if opening == "close":
        return _CLOSED
    return _jaw_angle(opening)


def _orient(goal, angles):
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
def _device(generation, task, instance, serial):
    return Robot(backend=bridge.environment, instance=instance)


def dispatch(op, *, instance, side="right", **args):
    if side not in ("left", "right"):
        raise ValueError("Expected left or right")
    if op not in ("state", "camera", "write", "hand", "gripper", "goto", "arc"):
        raise ValueError("Unknown robot operation")
    if op in ("goto", "arc") and args["solver"] not in ("key_ik", "ik"):
        raise ValueError("Expected solver='key_ik' or 'ik'")
    robot = _device(
        bridge.generation, bridge.taskId, instance, bridge.resolve(instance).serial
    )
    if bridge.environment == "sim":
        wait(robot._backend.transport.acquireSimulation)
    if op in ("goto", "arc") and not args["dry_run"]:
        grip = args["grip"] is not None
        if grip and robot._connect().tool(side) != "gripper":
            raise ValueError(f"No gripper on {side}")
        with robot._motion(gripper=grip, arm=getattr(robot, side)):
            return _dispatch(robot, op, side, args)
    return _dispatch(robot, op, side, args)


def _dispatch(robot, op, side, args):
    backend = robot._connect()
    arm = getattr(robot, side)
    if op == "camera":
        cam = {
            "head": robot.head,
            "left": robot.left.camera,
            "right": robot.right.camera,
        }[args.pop("cam")]
        return cam.capture(**args)
    if op == "state":
        return _state(robot)
    if op == "write":
        joints = args["joints"]
        if not joints or not set(joints) <= set(robot.available_joints()):
            raise ValueError("Use exact available joint names")
        actual = robot.write(duration=args["duration"], **joints)
        return [float(q) if math.isfinite(q) else None for q in actual]
    if op == "hand":
        return arm.hand.move(
            np.array(args["angles"]).reshape(5, 4), duration=args["duration"]
        ).tolist()
    if op == "gripper":
        return arm.gripper._drive(_jaw(args["opening"]))
    if op in ("goto", "arc"):
        current = arm.tcp
        arc = None
        if op == "arc":
            center, turn = np.array(args["center"]), np.array(args["turn"])
            arc = center, turn
            rotation = rotation_vector(turn)
            goal = Pose.from_rotation(
                center + rotation @ (current.position - center),
                rotation @ current.rotation,
            )
        else:
            goal = _orient(_target(args["target"], current), args["angles"])
            if args["relative"]:
                goal.position += current.position
        jaw = None if args["grip"] is None else _jaw(args["grip"])
        solver = args["solver"]

        if args["dry_run"]:
            try:
                if jaw is not None and backend.tool(side) != "gripper":
                    raise ValueError("No gripper available")
                path, distance, angle = arm._path(
                    robot._angles(), goal, args["linear"], arc, key_ik=solver == "key_ik"
                )
                _motion_frames(path, distance, angle, 1 / robot.control_hz, args["speed"], jaw)
            except (ValueError, TimeoutError) as exc:
                return {
                    "ok": False,
                    "reachable": False,
                    "solver": solver,
                    "target": _pose(goal),
                    "why": str(exc),
                }
            return {
                "ok": True,
                "reachable": True,
                "solver": solver,
                "why": None,
                "target": _pose(goal),
                "distance": distance,
                "angle": angle,
            }

        def feedback():
            if backend.tool(side) != "gripper":
                return {}
            return arm.gripper.feedback()

        simulated = backend.environment == "sim"
        contact = args["contact"]
        carrying = simulated and not contact and jaw is None and feedback().get("holding")
        unloaded = 0

        def monitor(pose):
            nonlocal unloaded
            placing = (
                current.position[2] > goal.position[2]
                and np.linalg.norm(pose.position - goal.position) < 0.02
            )
            if not placing:
                unloaded = 0 if feedback()["holding"] else unloaded + 1
                if unloaded >= 3:
                    raise RuntimeError("Dropped: grip lost in transit")

        actual = arm._move(
            goal,
            speed=args["speed"],
            linear=args["linear"],
            arc=arc,
            jaw=jaw,
            monitor=monitor if carrying else None,
            settle=0 if contact else 1,
            key_ik=solver == "key_ik",
        )
        if actual is None:
            return {"ok": None, "at": None, "tcp": None, "solver": solver, **feedback()}
        result = {
            "ok": True,
            "solver": solver,
            "at": actual.position.tolist(),
            "tcp": _pose(actual),
            **feedback(),
        }
        if not simulated:
            return result
        error = float(np.linalg.norm(actual.position - goal.position))
        rotation = float(
            np.arccos(
                np.clip((np.trace(actual.rotation.T @ goal.rotation) - 1) / 2, -1, 1)
            )
        )
        blocked = error > 0.001 or rotation >= 0.01
        result.update(
            ok=not blocked, blocked=blocked, error_m=error, err_deg=math.degrees(rotation)
        )
        if blocked and not contact:
            raise RuntimeError(f"Blocked: {result}")
        return result
    raise ValueError("Unknown robot operation")


def request(payload, instance):
    import json

    from .camera import CameraFrame

    try:
        result = dispatch(instance=instance, **json.loads(payload))
        if isinstance(result, CameraFrame):
            meta = {k: v for k, v in vars(result).items() if k not in ("rgb", "depth")}
            meta["shape"] = result.rgb.shape
            return {
                "frame": json.dumps(meta, default=lambda v: v.tolist()),
                "rgb": result.rgb.copy().ravel(),
                **(
                    {"depth": result.depth.copy().ravel()}
                    if result.depth is not None
                    else {}
                ),
            }
        return {
            "json": json.dumps(result, default=lambda v: v.tolist(), allow_nan=False)
        }
    except Exception as exc:
        return {"error": str(exc)}
