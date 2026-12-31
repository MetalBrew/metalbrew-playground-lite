import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np
from calibration import (
    delta,
    evaluate,
    validate_photo,
)
from estimate import solve
from IPython.display import display
from metalbrew import jaw_angle, robot
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.camera.tags import pixels
from PIL import Image

CHINESE = True
__SIM__ = robot.connect().environment == "sim"
installed = False
data = None
ROUTINE = "E02_probe"
SIDES = ["right"]
TOTAL = 37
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
    dims = [
        56,
        184,
        144,
        10,
        16,
    ]  # tag edge, socket pitch X/Y, sphere and mouth diameters (mm)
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


def feedback(b, info):
    s = b.device_snapshot()
    t = float(s["t"])
    keys = names("right") + ["waist_" + j + "_joint" for j in ("yaw", "roll", "pitch")]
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


def record(preview=False, show=True, seated=False):
    require()
    grip_check()
    side, seat = next_step()
    if not side:
        progress()
        return
    history = data["records"]
    if seat is not None and not (preview or seated):
        raise ValueError(
            tr("请先确认球头已轻触落稳", "Confirm that the ball is seated")
        )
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
            image = Image.fromarray(rgb)
            image.thumbnail((620, 350))
            display(image)
        if len(tags) < 2:
            raise ValueError(
                tr(
                    "请移动右臂，让 20 至 23 号中至少两个完整黑框入镜，再点 ④。",
                    "Guide the right arm until at least two tags (20–23) are fully visible, then retry ④.",
                )
            )
        validate_photo(row, [] if preview else history)
    else:
        row["seat"] = seat
        if seat >= 9:
            row["lap"], row["socket"] = divmod(seat - 9, 6)
            row["lap"] += 1
            if delta(history[-1]["W"], row["W"])[0] < 3:
                raise ValueError(
                    tr("请抬起探针，移到下一窝。", "Lift and move to the next socket.")
                )
        if seat < 9 and any(delta(r["W"], row["W"])[1] < 2 for r in history[16:]):
            raise ValueError(tr("换一个倾角再落窝", "Change pivot tilt"))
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


def run(action, *args):
    try:
        action(*args)
    except (ValueError, RuntimeError, TimeoutError, FileNotFoundError) as exc:
        print(tr("未完成 · ", "Incomplete · "), str(exc))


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
                        "请先选松开，等到位后放入探针。",
                        "Select Release first, then insert the probe.",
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
        installed = True
        progress()


def check_compensation():
    require()
    if "right_arm" not in guided():
        raise ValueError(
            tr(
                "请先托住右臂，点 ③ 开启重力补偿。",
                "Support the right arm and press ③ first.",
            )
        )


def take_photo():
    check_compensation()
    if next_step() != ("right", None):
        progress()
        return
    record()


def accept_seat():
    check_compensation()
    if next_step()[1] is None:
        progress()
        return
    record(seated=True)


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
