import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np
from calibration import (
    evaluate,
    validate_photo,
)
from estimate import solve
from IPython.display import display
from metalbrew import jaw_angle, robot
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.camera.tags import pixels
from PIL import Image
from waypoints import HOME, VIEWS

CHINESE = True
__SIM__ = robot.connect().environment == "sim"
installed = False
data = None
ROUTINE = "E01_wrist_pair"
SIDES = ["right", "left"]
TOTAL = 40
LOOSE = 0.018
TIGHT = 0.015


def tr(zh, en):
    return zh if CHINESE else en


def names(side):
    return [
        side + "_" + n + "_joint"
        for n in [
            "shoulder_pitch",
            "shoulder_roll",
            "shoulder_yaw",
            "elbow",
            "wrist_roll",
            "wrist_yaw",
            "wrist_pitch",
        ]
    ]


def pose(obj):
    T = np.eye(4)
    T[:3, :3] = obj.rotation
    T[:3, 3] = obj.position
    if not np.isfinite(T).all():
        raise ValueError("Missing pose feedback")
    return T


def identity():
    b = robot.connect()
    if b.environment != ("sim" if __SIM__ else "real"):
        raise ValueError("Check backend")
    if __SIM__:
        return str(robot.name)
    info = b.device_info()
    return str(info.get("id") or (info.get("link") or {}).get("address") or b.instance)


def start(batch):
    global root, data, installed
    installed = False
    data = None
    if not isinstance(batch, int) or not 1 <= batch <= 9999:
        raise ValueError("Batch 1–9999")
    dims = [60, 60]  # left and right black edges in mm
    mode = "SIM" if __SIM__ else "REAL"
    root = Path("calibration") / ROUTINE / mode / str(batch)
    root.mkdir(parents=True, exist_ok=True)
    cfg = {
        "schema": 1,
        "kit": "marked-v4",
        "scene": ROUTINE,
        "mode": mode,
        "device": identity(),
        "batch": batch,
        "mm": dims,
    }
    path = root / "session.json"
    loaded = json.loads(path.read_text()) if path.exists() else dict(**cfg, records=[])
    if any(loaded.get(k) != v for k, v in cfg.items()):
        raise ValueError(
            tr(
                "设备或尺寸已变，请换批次号",
                "New device or dimensions. Change batch number.",
            )
        )
    data = loaded
    if data["records"]:
        try:
            grip_check()
            installed = True
        except ValueError:
            pass
    print(mode, cfg["device"], tr("第", "Batch"), batch, tr("组 · 已载入", "loaded"))
    progress()


def require():
    if not installed or identity() != data["device"] or data.get("kit") != "marked-v4":
        raise ValueError(
            tr("请确认本批次已装夹并检查设备", "Confirm mounting and device first")
        )


def save(rows):
    payload = json.dumps(
        dict(data, records=rows), allow_nan=False, ensure_ascii=False, indent=1
    )
    (root / "session.tmp").write_text(payload)
    (root / "session.tmp").replace(root / "session.json")
    data["records"] = rows
    (root / "candidate.json").unlink(missing_ok=True)


def next_step():
    i = len(data["records"])
    if i >= TOTAL:
        return None, None
    return ("right" if i < 20 else "left"), None


def progress():
    side, _ = next_step()
    n = len(data["records"])
    if not side:
        hint = tr("可以求解并验证", "Ready to validate")
    else:
        hint = (
            tr("右腕看左爪 ID 10", "Right views ID 10")
            if side == "right"
            else tr("左腕看右爪 ID 11", "Left views ID 11")
        )
        hint += f" · {n % 20 + 1}/20"
    print(f"{n}/{TOTAL}   {hint}", flush=True)


def feedback(b, info):
    s = b.device_snapshot()
    t = float(s["t"])
    keys = names("right") + ["waist_" + j + "_joint" for j in ("yaw", "roll", "pitch")]
    keys += names("left")
    q, stamps = {}, {}
    for k in keys:
        j = info["joints"].index(k)
        try:
            stamp = float(s["joint_times"][j])
            a = float(s["joints"][j][0])
        except (TypeError, KeyError, IndexError) as exc:
            raise ValueError(tr("缺少反馈 ", "Missing feedback ") + k) from exc
        if not (0 <= t - stamp <= 0.15 and np.isfinite(a)):
            raise ValueError(tr("反馈过期或缺失 ", "Missing or stale feedback ") + k)
        q[k], stamps[k] = a, stamp
    height = None
    if info.get("lift"):
        lift = s.get("lift") or {}
        if (
            not lift.get("position_valid")
            or lift.get("faults")
            or not np.isfinite(lift["height"])
        ):
            raise ValueError("Check lift feedback")
        height = float(lift["height"])
    return {"t": t, "q": q, "times": stamps, "lift_m": height}


def stationary(samples):
    a, z = samples[0], samples[-1]
    spread = {k: float(np.ptp([s["q"][k] for s in samples])) for k in a["q"]}
    if (
        z["t"] - a["t"] < 0.5
        or max(spread.values()) > 0.002
        or any(z["times"][k] <= a["times"][k] for k in spread)
        or (a["lift_m"] is not None and np.ptp([v["lift_m"] for v in samples]) > 0.001)
    ):
        raise ValueError(tr("请停稳，检查反馈后重采", "Hold still and check feedback"))
    return {"window": [a, z], "spread": spread}


def read_sample(side, photo):
    row = {"side": side}
    b = robot.connect()
    frame = jpeg = None
    if not __SIM__:
        info = b.device_info()
        samples = [feedback(b, info)]
        start_time = perf_counter()
        first = None
        while True:
            packet = b.observation("observation.images." + side + "_wrist")
            seq = int(packet["sequence"])
            if first is None:
                first = seq
            samples.append(feedback(b, info))
            elapsed = perf_counter() - start_time
            if elapsed > 5:
                raise TimeoutError(tr("检查相机数据流", "Check camera stream"))
            if elapsed >= 0.65 and seq >= first + 2:
                break
        if photo:
            if (
                packet.get("sync") != "current-state-estimate"
                or packet.get("link") is None
                or not packet.get("intrinsics")
            ):
                raise ValueError(
                    tr(
                        "请检查当前内参和光学位姿",
                        "Check camera profile and optical pose",
                    )
                )
            row.update(
                sequence=seq,
                first=first,
                profile=packet["intrinsics"],
                sync=packet["sync"],
            )
            jpeg = bytes(packet["jpeg"])
            frame = CameraFrame.from_packet(
                packet, side + "_wrist_camera", b.instance
            ).calibrated()
    elif photo:
        frame = getattr(robot, side).camera.capture(depth=False)
    if robot.active:
        robot.control.sample()
    row["W"] = pose(robot.fk(side)).tolist()
    row["fixed"] = pose(robot.fk("left" if side == "right" else "right")).tolist()
    if not __SIM__:
        samples.append(feedback(b, info))
        row.update(stationary(samples))
    if photo:
        row.update(
            G=pose(frame).tolist(),
            K=np.asarray(frame.K).tolist(),
            shape=list(frame.rgb.shape[:2]),
        )
    return row, frame, jpeg


def record(preview=False, show=True):
    require()
    grip_check()
    side, _ = next_step()
    if not side:
        progress()
        return
    history = data["records"]
    row, frame, jpeg = read_sample(side, True)
    wanted = [10] if side == "right" else [11]
    tags = {
        str(k): np.asarray(p).tolist()
        for k, p in pixels(frame, "36h11").items()
        if k in wanted
    }
    row["tags"] = tags
    if show:
        rgb = frame.rgb.copy()
        for tag, corners in tags.items():
            p = np.rint(corners).astype(np.int32)
            cv2.polylines(rgb, [p], True, (0, 220, 160), 4)
            cv2.putText(rgb, tag, p[0], cv2.FONT_HERSHEY_DUPLEX, 1, (0, 220, 160), 3)
        image = Image.fromarray(rgb)
        image.thumbnail((620, 350))
        display(image)
    if len(tags) < 1:
        raise ValueError(
            tr("请完整显示目标标签 ", "Show complete target tags ") + str(wanted)
        )
    validate_photo(row, [] if preview else history)
    if not preview:
        if jpeg:
            row["image"] = f"{len(history) + 1:02d}-{side}-{row['sequence']}.jpg"
            (root / row["image"]).write_bytes(jpeg)
        save([*history, row])
    if show:
        progress()


def undo():
    require()
    if data["records"]:
        save(data["records"][:-1])
    progress()


def enable_gravity(side):
    require()
    if side not in SIDES:
        raise ValueError("Check arm")
    b = robot.connect()
    if robot.active or robot.tool is not None and not __SIM__:
        raise RuntimeError(
            tr(
                "请先结束其他控制会话并重新初始化",
                "Close other sessions and reinitialise",
            )
        )
    grip_check()
    if not __SIM__:
        info = b.device_info()
        feedback(b, info)
        if not set(names(side)) <= set(info["registered_joints"]):
            raise ValueError("Check arm availability")
    if guided():
        raise ValueError(tr("请先恢复位置控制。", "Restore position control first."))
    robot.configure_joints(
        side + "_arm", kp=0, mode="q", compensation_source="feedback", transition=0.4
    )
    print(
        tr(
            "重力补偿已开启。请持续扶稳手臂。结束时运行「恢复位置控制」。",
            "Gravity compensation is active. Support the arm. When done, run “Restore position control”.",
        )
    )
    progress()


# Start envelope and photo stops for the paired arms.
MIRROR = np.array([1, -1, -1, 1, -1, -1, 1])
READY = np.r_[HOME, HOME * MIRROR]
REST = np.array(
    [
        0.086,
        -0.207,
        -0.039,
        -0.485,
        -0.038,
        0,
        0.332,
        0.086,
        0.205,
        0.041,
        -0.478,
        0.043,
        0,
        0.333,
    ]
)


def grip_check():
    for side in SIDES:
        check_width(side)


def check_width(side):
    width = getattr(robot, side).gripper.width
    if width is None or not 0.01535 <= width <= 0.0175:
        raise ValueError(
            tr(
                "夹持开度不符，请托住工装，松开后重新安装。",
                "Check seating and grip width. Support the tool before releasing.",
            )
        )
    return width


def guided():
    config = robot.joint_config([side + "_arm" for side in SIDES])
    if not config:
        return []
    return [
        side + "_arm"
        for side in SIDES
        if all(config[name]["kp"] == 0 for name in names(side))
    ]


def hold():
    if arms := guided():
        robot.reset_joint_config(arms, target="measured", transition=0.4)
        print(
            tr(
                "已恢复位置控制。托住工装后，可用 ② 松开。",
                "Position control restored. Support the fixture before opening with ②.",
            )
        )
    else:
        print(tr("当前没有手臂处于重力补偿。", "No arm is being guided."))


def clamp(side, close):
    """The operator holds the outside of the tool. The motor supplies the preload."""
    global installed
    if side not in SIDES or not data or identity() != data["device"] or robot.active:
        raise ValueError(tr("检查连接和所选夹爪", "Check connection and selected jaw"))
    if guided():
        raise ValueError(
            tr(
                "请先扶稳手臂，运行「恢复位置控制」。",
                "Support the arm and run “Restore position control” first.",
            )
        )
    if close and data["records"]:
        raise ValueError(
            tr(
                "重新装夹请先在 ① 选择新组。",
                "Choose a fresh group in ① before remounting.",
            )
        )
    if __SIM__ and not close and robot.joint_config() is None:
        # Align the simulated fingers with the loose fixtures on the table.
        robot.home(duration=3.0)
    jaw = getattr(robot, side).gripper
    if jaw.width is None:
        raise ValueError(tr("缺少夹爪反馈", "Missing gripper feedback"))
    installed = False
    with robot.control_session(gripper=True, tool_only=True):
        # Both SDK targets are initialized from the gateway. Change only this jaw.
        idx = jaw.index
        start = float(robot.eef.command[idx])
        if not np.isfinite(start):
            raise ValueError("Missing jaw target")

        def travel(width, rate):
            origin = float(robot.eef.command[idx])
            target = jaw_angle(width)
            seconds = max(0.3, 1.5 * abs(target - origin) / rate)

            def tick(s):
                t = min(1.0, (s.elapsed + s.dt) / seconds)
                robot.eef.command[idx] = origin + (target - origin) * t * t * (
                    3 - 2 * t
                )

            robot.execute(seconds, tick)
            robot.execute(0.35)

        if close:
            if not 0.0175 < jaw.width < 0.0195:
                raise ValueError(
                    tr(
                        "请先选松开，等到位后放入腕牌。",
                        "Select Release first, then insert the tag.",
                    )
                )
            travel(TIGHT, 0.13)
            measured = check_width(side)
        else:
            travel(LOOSE, 0.85 if jaw.width > 0.024 else 0.13)
            measured = jaw.width
            if measured is None or not 0.0175 < measured < 0.0195:
                raise ValueError(
                    tr(
                        "夹爪未到松开档，请继续托住工装。",
                        "Keep supporting the tool. Check release width.",
                    )
                )
    print(
        tr("左爪", "Left") if side == "left" else tr("右爪", "Right"),
        tr("已夹紧，请检查工装是否坐正。", "Clamped. Check seating.")
        if close
        else tr(
            "已到松开档，握柄从指尖滑入。",
            "Release position. Slide the grip in from the fingertips.",
        ),
        round(measured * 1000, 1),
        "mm",
    )
    if close:
        try:
            grip_check()
        except ValueError:
            print(tr("请装好另一侧。", "Mount the other side."))
            return
        installed = True
        progress()


def arm_keys():
    return names("right") + names("left")


def waypoint(n):
    if n < 20:
        return np.r_[VIEWS[n], READY[7:]]
    return np.r_[READY[:7], VIEWS[n - 20] * MIRROR]


LOADING = np.array(
    [-0.506946, -0.765596, 0.792126, 0.270827, 1.032713, -0.351986, -0.281598]
)


def classify(q, n):
    if not np.isfinite(q).all():
        raise ValueError("Missing joint angles")
    if max(abs(q - np.r_[LOADING, LOADING * MIRROR])) <= 0.045:
        return "loading"
    if max(abs(q - REST)) <= 0.065:
        return "rest"
    if max(abs(q - READY)) <= 0.045:
        return "ready"
    for j in (n - 1, n):
        if 0 <= j < 40 and max(abs(q - waypoint(j))) <= 0.045:
            return j
    raise ValueError(
        tr(
            "当前姿态不在已检查路径上。请从桌前待机位或准备位开始。",
            "Outside tested path. Start from desk idle or the ready pose.",
        )
    )


def joint_check(b):
    samples = feedback(b, b.device_info())
    if max(abs(v) for k, v in samples["q"].items() if k.startswith("waist")) > 0.085:
        raise ValueError(tr("请将腰部调回中位", "Centre the waist"))
    grip_check()
    return np.array([samples["q"][k] for k in arm_keys()])


def drive_pair(state, goal):
    keys = arm_keys()
    idx = state.indices(keys)
    start = state.target[idx].copy()
    for key, value, i in zip(keys, goal, idx):
        state.check_target(key, value)
        if not state.lower[i] <= value <= state.upper[i]:
            raise ValueError(key)
    diff = goal - start
    duration = max(
        0.28 if __SIM__ else 0.85, max(abs(diff)) * (1.3 if __SIM__ else 4.0)
    )

    def step(s):
        t = min(1.0, (s.elapsed + s.dt) / duration)
        s.target[idx] = start + diff * (t * t * (3 - 2 * t))
        if not __SIM__ and (
            not np.isfinite(s.q[idx]).all() or max(abs(s.q[idx] - s.target[idx])) > 0.12
        ):
            raise RuntimeError(tr("跟踪偏差过大", "Tracking error"))

    robot.execute(duration, step, fast=__SIM__)
    robot.execute(0.24 if __SIM__ else 0.55, fast=__SIM__)
    state.sample()
    if not __SIM__ and max(abs(joint_check(robot.connect()) - goal)) > 0.045:
        raise ValueError(tr("未到达指定姿态", "Pose error"))


def pair_cycle(single=False):
    require()
    if guided():
        raise ValueError(tr("请先恢复位置控制。", "Restore position control first."))
    n = len(data["records"])
    if n == 40:
        finish()
        return
    grip_check()
    b = robot.connect()
    if not __SIM__:
        classify(joint_check(b), n)
        if robot.tool is not None or robot.active:
            raise RuntimeError("End other control sessions first")
    previous = robot.control
    try:
        if __SIM__:
            context = robot.motion()
        else:
            robot.prepare(joints=arm_keys(), mode="q", compensation_source="feedback")
            context = robot.session()
        with context as state:
            if state.simulation != __SIM__:
                raise ValueError("Backend mismatch")
            if __SIM__:
                for side in SIDES:
                    getattr(robot, side).gripper.drive(jaw_angle(TIGHT))
            at = classify(state.q[state.indices(arm_keys())], n)
            if at in ("rest", "loading"):
                drive_pair(state, READY)
            if at == 19 and n == 20:
                drive_pair(state, READY)
            for j in range(n, 40):
                grip_check()
                drive_pair(state, waypoint(j))
                record(show=single)
                if not single:
                    progress()
                if j in (19, 39):
                    drive_pair(state, READY)
                if single:
                    break
    finally:
        if not __SIM__:
            robot.control = previous
    if len(data["records"]) == 40:
        finish()


def finish():
    require()
    output = evaluate(data, solve)
    (root / "candidate.json").write_text(json.dumps(output, indent=2, allow_nan=False))
    for side, r in output["results"].items():
        print(
            side,
            r["n"],
            tr("张 · 留出中位数 / P95 px", "views · held-out median / P95 px"),
            np.round(r["test_before_px"], 3),
            "→",
            np.round(r["test_after_px"], 3),
        )
        print(tr("修正量 mm / °", "Correction mm / °"), np.round(r["change_mm_deg"], 3))
        print(
            {
                "verify": tr("有改善，请独立复测", "Improved, repeat independently"),
                "retain": tr("保留原参数", "Keep existing settings"),
                "repeat": tr("需重新采集", "Retake batch"),
            }[r["decision"]],
            *[k for k, v in r["checks"].items() if not v],
        )
    print(root / "candidate.json")


def run(action, *args):
    try:
        action(*args)
    except (ValueError, RuntimeError, TimeoutError, FileNotFoundError) as exc:
        print(tr("未完成 · ", "Incomplete · "), str(exc))


def review(option):
    if option == 0:
        progress()
    elif option == 1:
        record(preview=True)
    elif option == 2:
        undo()
    elif option == 3:
        finish()
    else:
        path = root / "candidate.json"
        print(
            path.read_text()
            if path.exists()
            else tr("请先完成本组采集并计算", "Complete the group and calculate first")
        )
