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

CHINESE = True
__SIM__ = robot.connect().environment == "sim"
clamped = set()
data = None
ROUTINE = "E02_probe"
SIDES = ["right"]
TOTAL = 37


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
    dims = [56, 184, 144, 10, 16]
    mode = "SIM" if __SIM__ else "REAL"
    root = Path("calibration") / ROUTINE / mode / str(batch)
    root.mkdir(parents=True, exist_ok=True)
    cfg = {
        "schema": 2,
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
                "采集顺序、设备或尺寸已变，请换批次号",
                "New sequence, device or dimensions. Change batch number.",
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
        return None, None
    return "right", i - 16 if i >= 16 else None


def progress():
    side, seat = next_step()
    n = len(data["records"])
    if not side:
        hint = tr("可以求解并验证", "Ready to validate")
    elif seat is None:
        hint = (
            tr("右腕拍工装板，至少两个完整码", "Photograph at least two board tags")
            + f" · {n + 1}/16"
        )
    elif seat < 9:
        tilt = tr(
            "正中 左 右 前 后 左前 右前 左后 右后",
            "upright left right forward back front-left front-right back-left back-right",
        ).split()[seat]
        hint = (
            tr("中心窝，球心不动，约 10°", "Centre pivot, tilt about 10°")
            + f" · {tilt} · {seat + 1}/9"
        )
    else:
        lap, index = divmod(seat - 9, 6)
        point = tr(
            "左上（20） 右上（21） 右中 右下（23） 左下（22） 左中",
            "Top-left(20) Top-right(21) Middle-right Bottom-right(23) Bottom-left(22) Middle-left",
        ).split()[index]
        hint = tr(
            f"顺时针第 {lap + 1} 圈 · 下一窝 {point} · {index + 1}/6",
            f"Clockwise lap {lap + 1} · Next {point} · {index + 1}/6",
        )
    print(f"{n}/{TOTAL}   {hint}", flush=True)


def read_sample(side, photo):
    row = {"side": side}
    jpeg = None
    if not photo:
        row["W"] = pose(robot.fk(side))
        return row, None, None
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
    return row, frame, jpeg


def record(preview=False, show=True, seated=False):
    require()
    side, seat = next_step()
    if not side:
        progress()
        return
    history = data["records"]
    if not preview and seated != (seat is not None):
        progress()
        return
    row, frame, jpeg = read_sample(side, seat is None)
    if seat is None:
        wanted = [20, 21, 22, 23]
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
                cv2.putText(
                    rgb, tag, p[0], cv2.FONT_HERSHEY_DUPLEX, 1, (0, 220, 160), 3
                )
            scale = min(620 / rgb.shape[1], 350 / rgb.shape[0], 1)
            image = cv2.resize(
                rgb, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA
            )
            jpeg_preview = cv2.imencode(".jpg", cv2.cvtColor(image, cv2.COLOR_RGB2BGR))[
                1
            ]
            show_image(jpeg_preview.tobytes(), image.shape[1], image.shape[0], "{}")
        if len(tags) < 2:
            raise ValueError(
                tr(
                    "请移动右臂，让 20 至 23 号中至少两个完整黑框入镜，再点「拍照」。",
                    "Guide the right arm until at least two tags (20–23) are fully visible, then retry.",
                )
            )
        validate_photo(row, [] if preview else history)
    else:
        row["seat"] = seat
        if show:
            print(
                tr("腕部位置 mm", "Wrist mm"),
                np.round(np.array(row["W"])[:3, 3] * 1000, 2),
            )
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
        print(tr("球心 mm", "Tip mm"), np.round(np.array(r["wrist_tip_m"]) * 1000, 3))
        print(
            tr("变姿 / 第一圈配准最大误差 mm", "Max pivot / registration mm"),
            np.round([max(r["pivot_mm"]), max(r["fit_mm"])], 3),
        )
        print(tr("两圈重复误差 mm", "Lap differences mm"), np.round(r["repeat_mm"], 3))
        print(
            tr("第二圈落窝复核 mm", "Lap 2 touch test mm"),
            np.round(r["touch_test_mm"], 3),
        )
        print(
            tr("视觉复核 mm", "Vision test mm"),
            np.round(r["vision_before_mm"], 3),
            "→",
            np.round(r["vision_test_mm"], 3),
        )
        print(
            {
                "verify": tr("有改善，请独立复测", "Improved, repeat independently"),
                "retain": tr("保留原参数", "Keep existing settings"),
                "repeat": tr("需重新采集", "Retake batch"),
            }[r["decision"]],
            *[k for k, v in r["checks"].items() if not v],
        )
    print(root / "candidate.json")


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
