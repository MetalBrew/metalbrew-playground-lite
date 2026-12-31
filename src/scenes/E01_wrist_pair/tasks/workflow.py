import json
from pathlib import Path

import cv2
import numpy as np
from calibration import evaluate, validate_photo
from estimate import solve
from metalbrew import jaw_angle, robot
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.camera.tags import pixels
from metalbrew_output import preview as show_image
from waypoints import HOME, VIEWS

CHINESE = True
__SIM__ = robot.connect().environment == "sim"
clamped = set()
data = None
ROUTINE = "E01_wrist_pair"
SIDES = ["right", "left"]
TOTAL = 40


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
    return T.tolist()


def identity():
    b = robot.connect()
    if b.environment != ("sim" if __SIM__ else "real"):
        raise ValueError("Check backend")
    if __SIM__:
        return str(robot.name)
    info = b.device_info()
    return str(info.get("id") or (info.get("link") or {}).get("address") or b.instance)


def start(batch):
    global root, data
    clamped.clear()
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
        clamped.update(SIDES)
    print(mode, cfg["device"], tr("第", "Batch"), batch, tr("组 · 已载入", "loaded"))
    progress()


def mounted():
    return clamped.issuperset(SIDES)


def require():
    if not mounted() or identity() != data["device"]:
        raise ValueError(
            tr("请确认本批次已装夹并检查设备", "Confirm mounting and device first")
        )


def save(rows):
    payload = json.dumps(dict(data, records=rows), allow_nan=False, ensure_ascii=False)
    (root / "session.tmp").write_text(payload)
    (root / "session.tmp").replace(root / "session.json")
    data["records"] = rows
    (root / "candidate.json").unlink(missing_ok=True)


def next_step():
    i = len(data["records"])
    if i >= TOTAL:
        return None
    return "right" if i < 20 else "left"


def progress():
    side = next_step()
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


def read_sample(side):
    row = {"side": side}
    jpeg = None
    if __SIM__:
        frame = getattr(robot, side).camera.capture(depth=False)
        q = robot.angles(side=side)
    else:
        b = robot.connect()
        packet = b.observation("observation.images." + side + "_wrist")
        if "link" not in packet or not packet.get("intrinsics"):
            raise ValueError(
                tr("请检查相机内参和位姿", "Check camera profile and pose")
            )
        q = np.asarray(packet["q"], float)
        row.update(sequence=packet["sequence"], profile=packet["intrinsics"])
        jpeg = bytes(packet["jpeg"])
        frame = CameraFrame.from_packet(
            packet, side + "_wrist_camera", b.instance
        ).calibrated()
    row.update(
        W=pose(getattr(robot, side).pose_at(q, wrist=True)),
        G=pose(frame),
        K=frame.K.tolist(),
        shape=list(frame.rgb.shape[:2]),
    )
    other = robot.left if side == "right" else robot.right
    row["fixed"] = pose(other.pose_at(other.kinematic_angles(q), wrist=True))
    return row, frame, jpeg


def record(preview=False, show=True):
    require()
    side = next_step()
    if not side:
        progress()
        return
    history = data["records"]
    row, frame, jpeg = read_sample(side)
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
        scale = min(620 / rgb.shape[1], 350 / rgb.shape[0], 1)
        image = cv2.resize(rgb, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        jpeg_preview = cv2.imencode(".jpg", cv2.cvtColor(image, cv2.COLOR_RGB2BGR))[1]
        show_image(jpeg_preview.tobytes(), image.shape[1], image.shape[0], "{}")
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
    if guided():
        raise ValueError(tr("请先恢复位置控制。", "Restore position control first."))
    robot.configure_joints(
        side + "_arm",
        kp=0,
        kd=0.1,
        mode="q",
        compensation_source="feedback",
        transition=0.5,
    )
    print(
        tr(
            "重力补偿已开启。请持续扶稳手臂。结束时运行「恢复位置控制」。",
            "Gravity compensation is active. Support the arm. When done, run “Restore position control”.",
        )
    )
    progress()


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
        robot.configure_joints(arms, reset=True, transition=0.5)
        print(
            tr(
                "正在恢复位置控制，请扶稳手臂 0.5 秒。托住工装后，可点「松开」。",
                "Restoring position control. Support the arm for 0.5 s. Support the fixture before releasing.",
            )
        )
    else:
        print(tr("当前没有手臂处于重力补偿。", "No arm is being guided."))


def clamp(side, close):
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
                "重新装夹请先载入新组。",
                "Choose a fresh group before remounting.",
            )
        )
    if __SIM__ and not close and robot.joint_config() is None:
        robot.home(duration=3.0)
    jaw = getattr(robot, side).gripper
    clamped.discard(side)
    measured = jaw.close() if close else jaw.drive(jaw_angle(0.0525))["width_m"]
    if close:
        clamped.add(side)
        if mounted():
            progress()
    print(
        tr("左爪", "Left") if side == "left" else tr("右爪", "Right"),
        f"{measured * 1000:.1f} mm"
        if measured is not None and np.isfinite(measured)
        else "—",
        tr("已发送夹紧指令，请确认工装稳固。", "Clamp commanded. Check seating.")
        if close
        else tr("已发送松开指令，请确认间隙。", "Release commanded. Check clearance."),
    )


ARM_KEYS = names("right") + names("left")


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


def drive_pair(state, goal):
    idx = state.indices(ARM_KEYS)
    start = state.target[idx]
    for key, value in zip(ARM_KEYS, goal):
        state.check_target(key, value)
    diff = goal - start
    duration = max(
        0.28 if __SIM__ else 0.85, max(abs(diff)) * (1.3 if __SIM__ else 4.0)
    )

    def step(s):
        t = min(1.0, (s.elapsed + s.dt) / duration)
        s.target[idx] = start + diff * (t * t * (3 - 2 * t))

    robot.execute(duration, step, fast=__SIM__)


def pair_cycle(single=False):
    require()
    if guided():
        raise ValueError(tr("请先恢复位置控制。", "Restore position control first."))
    n = len(data["records"])
    if n == 40:
        finish()
        return
    if not __SIM__ and (robot.tool is not None or robot.active):
        raise RuntimeError("End other control sessions first")
    previous = robot.control
    try:
        if __SIM__:
            context = robot.motion()
        else:
            robot.prepare(joints=ARM_KEYS, mode="q", compensation_source="feedback")
            context = robot.session()
        with context as state:
            if state.simulation != __SIM__:
                raise ValueError("Backend mismatch")
            if __SIM__:
                for side in SIDES:
                    getattr(robot, side).gripper.close()
            at = classify(state.q[state.indices(ARM_KEYS)], n)
            if at in ("rest", "loading") or (at == 19 and n == 20):
                drive_pair(state, READY)
            for j in range(n, 40):
                drive_pair(state, waypoint(j))
                record(show=single)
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
