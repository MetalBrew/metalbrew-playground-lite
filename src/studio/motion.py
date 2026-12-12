import ast
import base64
import io
import json
import os
import runpy
import tempfile
import traceback
import zipfile
from pathlib import Path

import numpy as np

MOTION_MESSAGES = {
    "zh": {
        "keyframes": "关键帧时间必须从 0 开始并严格递增",
        "generate": "请定义 generate(robot, fps=100) 函数并返回 joint_pos 和 loop",
        "result": "generate 必须返回含 joint_pos 的字典，loop 为可选布尔值",
        "loop_type": "loop 必须为 bool，使用 True 或 False",
        "syntax": "Python 语法错误：修正源码后重新运行",
        "execution": "Python 执行失败：按异常类型与行号修正源码",
        "json": "源文件必须是有效 JSON",
        "fields": "源文件必须包含 duration、loop、tracks",
        "duration": "总时长必须为 0.01–120 秒，精确到 0.01 秒",
        "loop": "loop 必须为布尔值",
        "tracks": "至少提供一个具名关节轨道",
        "joint": "关节名称应与 robot.json 中的完整名称一致",
        "endpoints": "轨道至少包含起点和终点两个 [秒, 弧度] 样本",
        "sample": "样本格式为 [秒, 弧度]",
        "times": "采样时间须在总时长内、精确到 0.01 秒并严格递增",
        "angle": "角度须为限位内的有限数值，单位 rad",
        "boundary": "活动关节须明确写出 0 秒与总时长处的角度",
        "shape": "joint_pos 必须是 T × {} 数组",
        "frames": "动作需包含 2–12001 帧，对应最长 120 秒",
        "finite": "轨迹含 NaN 或 Infinity",
        "range": "关节越限：减小该阶段幅度",
        "velocity": "超过 Studio 表达动作速度上限：延长动作阶段",
        "acceleration_warning": "局部加速度超过常规值，需通过仿真检查",
        "acceleration": "加速度过大：平滑转向或延长该阶段",
        "continuity": "循环首尾位置或速度不连续",
        "edge_warning": "非循环动作起止略快，需通过仿真检查",
        "edge": "动作起止过快：加入准备和收势",
        "mode": "动作包的生成模式无效",
        "size": "动作包过大：最多 100 个动作、解压总量 32 MB",
        "duplicates": "动作包包含重复文件",
        "name": "动作包的名称必须为 1–60 个字符",
        "missing": "动作包缺少 {} 或 motion.npz",
        "speech": "台词元数据与 speech.wav 必须同时存在",
        "audio": "台词音频超过 120 秒",
        "count": "动作包最多包含 100 个动作",
        "npz": "NPZ 解压数据超过 32 MB",
        "package": "请选择包含 metadata.json、动作源文件和 motion.npz 的完整动作包",
    },
    "en": {
        "keyframes": "Keyframe times must start at 0 and increase strictly",
        "generate": "Define generate(robot, fps=100) and return joint_pos and loop",
        "result": "generate must return a dictionary with joint_pos and an optional boolean loop",
        "loop_type": "loop must be True or False",
        "syntax": "Python syntax error. Correct the source and run again.",
        "execution": "Python execution failed. Check the exception type and line number.",
        "json": "Source must be valid JSON",
        "fields": "Source must contain duration, loop and tracks",
        "duration": "Duration must be 0.01–120 seconds with 0.01 s precision",
        "loop": "loop must be a boolean",
        "tracks": "Provide at least one named joint track",
        "joint": "Use the full joint name from robot.json",
        "endpoints": "Provide at least two [seconds, radians] samples including both endpoints",
        "sample": "Expected a [seconds, radians] sample",
        "times": "Sample times must increase strictly within the duration with 0.01 s precision",
        "angle": "Use a finite angle in radians within the joint limits",
        "boundary": "Specify each active joint angle at zero and at the final time",
        "shape": "joint_pos must be a T × {} array",
        "frames": "Expected 2–12001 frames lasting up to 120 seconds",
        "finite": "Trajectory contains NaN or Infinity",
        "range": "Joint limit exceeded. Reduce the amplitude in this phase.",
        "velocity": "Studio motion speed limit exceeded. Extend this phase.",
        "acceleration_warning": "Local acceleration above typical values. Check in simulation.",
        "acceleration": "Excessive acceleration. Smooth the reversal or extend the phase.",
        "continuity": "Position or velocity is discontinuous at the loop boundary",
        "edge_warning": "Fast start or end. Check this non-looping motion in simulation.",
        "edge": "Motion starts or ends too fast. Ease into and out of the motion.",
        "mode": "Invalid motion package generation mode",
        "size": "Motion packages allow up to 100 motions and 32 MB uncompressed",
        "duplicates": "Duplicate files in motion package",
        "name": "Motion package names must contain 1–60 characters",
        "missing": "Motion package missing {} or motion.npz",
        "speech": "Include speech metadata and speech.wav together",
        "audio": "Speech exceeds 120 seconds",
        "count": "A package can contain up to 100 motions",
        "npz": "Uncompressed NPZ data exceeds 32 MB",
        "package": "Select a complete package containing metadata.json, motion source and motion.npz",
    },
}[os.getenv("PLAYGROUND_LANGUAGE", "zh")]


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * x * (10 + x * (-15 + 6 * x))


def keyframes(times, poses, fps=100):
    times = np.asarray(times, dtype=float)
    poses = np.asarray(poses, dtype=float)
    if (
        times.ndim != 1
        or len(times) < 2
        or poses.ndim != 2
        or len(poses) != len(times)
        or not np.isfinite(times).all()
        or times[0] != 0
        or np.any(np.diff(times) <= 0)
    ):
        raise ValueError(MOTION_MESSAGES["keyframes"])
    t = np.arange(round(times[-1] * fps) + 1) / fps
    segment = np.clip(np.searchsorted(times, t, side="right") - 1, 0, len(times) - 2)
    u = smoothstep((t - times[segment]) / (times[segment + 1] - times[segment]))
    return poses[segment] + u[:, None] * (poses[segment + 1] - poses[segment])


def _cross_matrix(axis):
    x, y, z = axis
    return np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])


def finger_tip(robot, pose, side, finger):
    digit = robot["hands"][side]["fingers"][finger]
    origin, rotation = np.zeros(3), np.eye(3)
    for joint in digit["joints"]:
        column = joint["column"]
        spec = robot["kinematics"][column]
        w, *xyz = spec["rotation_in_parent_wxyz"]
        skew = _cross_matrix(xyz)
        fixed = np.eye(3) + 2 * (w * skew + skew @ skew)
        axis = _cross_matrix(spec["axis_in_body"])
        angle = pose[column]
        hinge = np.eye(3) + np.sin(angle) * axis + (1 - np.cos(angle)) * (axis @ axis)
        pivot = np.asarray(joint["pivot_in_body"])
        origin += rotation @ (
            spec["origin_in_parent"] + fixed @ (pivot - hinge @ pivot)
        )
        rotation = rotation @ fixed @ hinge
    return origin + rotation @ digit["tip_in_body"]


def compile_motion(source, robot, mode="script", legacy=False):
    if mode == "direct":
        return compile_direct(source, robot, legacy)
    errors = []
    report = {"passed": True, "errors": errors, "warnings": [], "metrics": {}}

    def issue(code, message, **details):
        errors.append({"code": code, "message": message, **details})
        report["passed"] = False

    try:
        ast.parse(source, filename="motion.py")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "motion.py"
            path.write_text(source)
            namespace = runpy.run_path(str(path), run_name="motion")
            generate = namespace.get("generate")
            if not callable(generate):
                issue(
                    "interface",
                    MOTION_MESSAGES["generate"],
                )
                return {"report": report}
            result = generate(robot, fps=100)
        if not isinstance(result, dict) or "joint_pos" not in result:
            issue("interface", MOTION_MESSAGES["result"])
            return {"report": report}
        q = np.asarray(result["joint_pos"], dtype=np.float64)
        loop = result.get("loop", False)
        if not isinstance(loop, bool):
            issue("interface", MOTION_MESSAGES["loop_type"])
            return {"report": report}
    except SyntaxError as error:
        issue(
            "python_syntax",
            MOTION_MESSAGES["syntax"],
            line=error.lineno,
            column=error.offset,
            detail=error.msg,
            source=error.text,
        )
        return {"report": report}
    except (
        ArithmeticError,
        LookupError,
        TypeError,
        ValueError,
        RuntimeError,
        OSError,
        ImportError,
        NameError,
        AttributeError,
        AssertionError,
    ) as error:
        frames = [
            frame
            for frame in traceback.extract_tb(error.__traceback__)
            if frame.filename.endswith("motion.py")
            and "studio_motion" not in frame.filename
        ]
        issue(
            "python_runtime",
            MOTION_MESSAGES["execution"],
            exception=type(error).__name__,
            detail=str(error),
            frames=[
                {"line": frame.lineno, "function": frame.name, "source": frame.line}
                for frame in frames
            ],
        )
        return {"report": report}

    return pack_motion(q, loop, robot, "script", legacy)


def interpolate_samples(samples, angles):
    widths = np.diff(samples)
    rates = np.diff(angles) / widths
    slopes = np.zeros(len(samples))
    continuous = np.flatnonzero(rates[:-1] * rates[1:] > 0)
    left, right = widths[continuous], widths[continuous + 1]
    w1, w2 = 2 * right + left, right + 2 * left
    slopes[continuous + 1] = (w1 + w2) / (
        w1 / rates[continuous] + w2 / rates[continuous + 1]
    )
    time = np.arange(samples[-1] + 1)
    seg = np.minimum(np.searchsorted(samples, time, side="right") - 1, len(widths) - 1)
    u = (time - samples[seg]) / widths[seg]
    v = 1 - u
    return v * v * (
        (1 + 2 * u) * angles[seg] + u * widths[seg] * slopes[seg]
    ) + u * u * ((1 + 2 * v) * angles[seg + 1] - v * widths[seg] * slopes[seg + 1])


def compile_direct(source, robot, legacy=False):
    def invalid(path, message, **details):
        return {
            "report": {
                "passed": False,
                "errors": [
                    {
                        "code": "direct_input",
                        "path": path,
                        "message": message,
                        **details,
                    }
                ],
                "warnings": [],
                "metrics": {},
            }
        }

    def tick(value):
        if type(value) not in (int, float) or not 0 <= value <= 120:
            return None
        sample = round(value * 100)
        return sample if abs(value * 100 - sample) < 1e-7 else None

    try:
        data = json.loads(source)
    except (ValueError, RecursionError) as error:
        return invalid("$", MOTION_MESSAGES["json"], detail=str(error))
    if not isinstance(data, dict) or data.keys() != {"duration", "loop", "tracks"}:
        return invalid("$", MOTION_MESSAGES["fields"])
    end = tick(data["duration"])
    if not end:
        return invalid("duration", MOTION_MESSAGES["duration"])
    loop, tracks = data["loop"], data["tracks"]
    if type(loop) is not bool:
        return invalid("loop", MOTION_MESSAGES["loop"])
    if not isinstance(tracks, dict) or not tracks:
        return invalid("tracks", MOTION_MESSAGES["tracks"])
    names = robot["joint_names"]
    q = np.tile(np.asarray(robot["home"], dtype=np.float64), (end + 1, 1))
    for joint, poses in tracks.items():
        path = f"tracks.{joint}"
        if joint not in names:
            return invalid(path, MOTION_MESSAGES["joint"])
        if not isinstance(poses, list) or not 2 <= len(poses) <= end + 1:
            return invalid(path, MOTION_MESSAGES["endpoints"])
        j = names.index(joint)
        lower, upper = robot["lower"][j], robot["upper"][j]
        samples, angles = [], []
        for i, pair in enumerate(poses):
            location = f"{path}[{i}]"
            if not isinstance(pair, list) or len(pair) != 2:
                return invalid(location, MOTION_MESSAGES["sample"])
            sample, angle = tick(pair[0]), pair[1]
            if sample is None or sample > end or (samples and sample <= samples[-1]):
                return invalid(location, MOTION_MESSAGES["times"])
            if (
                type(angle) not in (int, float)
                or not lower - 1e-8 <= angle <= upper + 1e-8
            ):
                return invalid(
                    location,
                    MOTION_MESSAGES["angle"],
                    joint=joint,
                    time=sample / 100,
                    lower=lower,
                    upper=upper,
                )
            samples.append(sample)
            angles.append(angle)
        if samples[0] != 0 or samples[-1] != end:
            return invalid(
                path,
                MOTION_MESSAGES["boundary"],
                start=samples[0] / 100,
                end=samples[-1] / 100,
                duration=end / 100,
            )
        q[:, j] = interpolate_samples(np.asarray(samples), np.asarray(angles))
    return pack_motion(q, loop, robot, "direct", legacy)


def smooth_motion(q, loop):
    passes = 8
    samples = q
    if loop:
        samples = q[:-1].copy()
        samples[0] = (q[0] + q[-1]) * 0.5
    frames = np.pad(samples, ((passes, passes), (0, 0)), "wrap" if loop else "edge")
    for _ in range(passes):
        frames = 0.5 * frames[1:-1] + 0.25 * (frames[:-2] + frames[2:])
    if loop:
        return np.concatenate((frames, frames[:1]))
    index = np.arange(len(q))
    weight = smoothstep(np.minimum(index, index[::-1]) / (2 * passes))
    return q + weight[:, None] * (frames - q)


def check_motion(q, loop, robot):
    errors, warnings = [], []
    report = {"passed": True, "errors": errors, "warnings": warnings, "metrics": {}}

    def issue(code, message, *, advisory=False, **details):
        (warnings if advisory else errors).append(
            {"code": code, "message": message, **details}
        )
        if not advisory:
            report["passed"] = False

    if q.ndim != 2 or q.shape[1] != len(robot["joint_names"]):
        issue(
            "shape",
            MOTION_MESSAGES["shape"].format(len(robot["joint_names"])),
            actual=list(q.shape),
        )
        return report
    if not 2 <= len(q) <= 12001:
        issue("duration", MOTION_MESSAGES["frames"], frames=len(q))
        return report
    if not np.isfinite(q).all():
        indices = np.argwhere(~np.isfinite(q))
        issue("non_finite", MOTION_MESSAGES["finite"], locations=indices[:12].tolist())
        return report
    names = robot["joint_names"]
    lower, upper = np.asarray(robot["lower"]), np.asarray(robot["upper"])
    for j in range(q.shape[1]):
        bad = np.flatnonzero((q[:, j] < lower[j] - 1e-8) | (q[:, j] > upper[j] + 1e-8))
        if len(bad):
            i = int(bad[0])
            issue(
                "joint_limit",
                MOTION_MESSAGES["range"],
                joint=names[j],
                time=i / 100,
                value=float(q[i, j]),
                lower=float(lower[j]),
                upper=float(upper[j]),
                frames=len(bad),
            )
    velocity = np.diff(q, axis=0) * 100
    acceleration = np.diff(velocity, axis=0) * 100
    vmax = np.max(np.abs(velocity), axis=0)
    amax = (
        np.max(np.abs(acceleration), axis=0)
        if len(acceleration)
        else np.zeros(q.shape[1])
    )
    speed = np.array([1.5 if n.startswith(("head_", "waist_")) else 4.0 for n in names])
    for j in range(q.shape[1]):
        if vmax[j] > speed[j]:
            i = int(np.argmax(np.abs(velocity[:, j])))
            issue(
                "speed",
                MOTION_MESSAGES["velocity"],
                joint=names[j],
                time=i / 100,
                value=float(vmax[j]),
                limit=float(speed[j]),
                unit="rad/s",
            )
        torso = names[j].startswith(("head_", "waist_"))
        baseline = 10.0 if torso else 35.0
        if amax[j] > baseline + 1e-8:
            magnitudes = np.abs(acceleration[:, j])
            window = np.lib.stride_tricks.sliding_window_view(
                np.pad(q[:, j], 14, mode="edge"), 31
            )
            span = np.ptp(window, axis=1)
            limits = np.full(len(span), baseline)
            if not torso:
                limits += 25.0 * np.clip((0.45 - span) / 0.30, 0.0, 1.0)
            over = magnitudes > limits + 1e-8
            excess = np.flatnonzero(over)
            advisory = not len(excess) or (
                len(excess) <= 2 and np.all(magnitudes[over] <= baseline * 1.1)
            )
            i = (
                int(excess[np.argmax(magnitudes[over] / limits[over])])
                if len(excess)
                else int(np.argmax(magnitudes))
            )
            issue(
                "acceleration",
                MOTION_MESSAGES["acceleration_warning"]
                if advisory
                else MOTION_MESSAGES["acceleration"],
                advisory=advisory,
                joint=names[j],
                time=(i + 1) / 100,
                value=float(magnitudes[i]),
                limit=float(limits[i]),
                baseline=baseline,
                local_span=float(span[i]),
                window_seconds=0.30,
                unit="rad/s²",
            )
    if loop:
        position_gap = float(np.max(np.abs(q[-1] - q[0])))
        velocity_gap = float(np.max(np.abs(velocity[-1] - velocity[0])))
        if position_gap > 0.01 or velocity_gap > 0.1:
            issue(
                "loop_boundary",
                MOTION_MESSAGES["continuity"],
                position_gap=position_gap,
                velocity_gap=velocity_gap,
            )
    else:
        for edge, time in ((0, 0.0), (-1, (len(q) - 1) / 100)):
            j = int(np.argmax(np.abs(velocity[edge])))
            value = float(abs(velocity[edge, j]))
            if value > 0.1 + 1e-8:
                issue(
                    "endpoint_speed",
                    MOTION_MESSAGES["edge_warning"]
                    if value <= 0.25
                    else MOTION_MESSAGES["edge"],
                    advisory=value <= 0.25,
                    joint=names[j],
                    time=time,
                    value=value,
                    limit=0.1,
                    unit="rad/s",
                )
    report["metrics"] = {
        "frames": len(q),
        "duration": (len(q) - 1) / 100,
        "fps": 100,
        "max_speed": float(vmax.max()),
        "max_acceleration": float(amax.max()),
        "per_joint": [
            {
                "joint": n,
                "max_speed": float(vmax[j]),
                "max_acceleration": float(amax[j]),
            }
            for j, n in enumerate(names)
        ],
    }
    return report


def pack_motion(q, loop, robot, mode, legacy=False):
    original = check_motion(q, loop, robot)
    if not original["passed"]:
        return {"report": original}
    frames = smooth_motion(q, loop)
    report = check_motion(frames, loop, robot)
    report["warnings"].extend(
        {**issue, "stage": "source"} for issue in original["warnings"]
    )
    output = io.BytesIO()
    np.savez_compressed(
        output,
        joint_pos=frames,
        joint_names=np.asarray(robot["joint_names"]),
        fps=np.array(100.0),
        loop=np.array(loop),
        robot=np.array(robot["id"]),
        source=np.array("studio-direct" if mode == "direct" else "studio-python"),
    )
    return {
        "report": report,
        "positions": frames.ravel().tolist(),
        **({"originalPositions": q.ravel().tolist()} if legacy else {}),
        "npz": list(output.getvalue()),
        "loop": loop,
        "mode": mode,
        "robot": robot["id"],
        "modelVersion": robot["version"],
    }


def load_examples(records, robot):
    for record in records:
        result = record["result"]
        result["mode"] = record.get("mode", "script")
        result["npz"] = base64.b64decode(result.pop("npzBase64"), validate=True)
        with np.load(io.BytesIO(result["npz"]), allow_pickle=False) as clip:
            result["positions"] = clip["joint_pos"].ravel().tolist()
            result["loop"] = bool(clip["loop"])
            result["robot"] = robot["id"]
            result["modelVersion"] = robot["version"]
    return records


def source_filename(metadata):
    mode = metadata.get("mode", "script")
    if mode not in ("script", "direct"):
        raise ValueError(MOTION_MESSAGES["mode"])
    return "motion.json" if mode == "direct" else "motion.py"


def export_package(records, directory):
    directory = Path(directory)
    with zipfile.ZipFile(
        directory / "motion.zip", "w", zipfile.ZIP_DEFLATED
    ) as archive:
        for index, record in enumerate(records):
            prefix = f"{record['id']}/" if len(records) > 1 else ""
            archive.writestr(
                prefix + "metadata.json",
                json.dumps(record["metadata"], ensure_ascii=False),
            )
            archive.writestr(
                prefix + source_filename(record["metadata"]), record["source"]
            )
            archive.writestr(prefix + "motion.npz", bytes(record["npz"]))
            if record["metadata"].get("speech") is not None:
                archive.write(directory / f"{index}.wav", prefix + "speech.wav")


def import_package(directory):
    directory = Path(directory)
    with zipfile.ZipFile(directory / "motion.zip") as archive:
        files = archive.infolist()
        if len(files) > 400 or sum(f.file_size for f in files) > 32 * 1024 * 1024:
            raise ValueError(MOTION_MESSAGES["size"])
        if len({f.filename for f in files}) != len(files):
            raise ValueError(MOTION_MESSAGES["duplicates"])
        records = []
        for file in files:
            if not file.filename.endswith("metadata.json"):
                continue
            prefix = file.filename.removesuffix("metadata.json")
            metadata = json.loads(archive.read(file.filename))
            if (
                not isinstance(metadata, dict)
                or not isinstance(metadata.get("name"), str)
                or not 1 <= len(metadata["name"].strip()) <= 60
            ):
                raise ValueError(MOTION_MESSAGES["name"])
            filename = source_filename(metadata)
            if (
                prefix + filename not in archive.namelist()
                or prefix + "motion.npz" not in archive.namelist()
            ):
                raise ValueError(MOTION_MESSAGES["missing"].format(filename))
            speech = prefix + "speech.wav"
            if (speech in archive.namelist()) != (metadata.get("speech") is not None):
                raise ValueError(MOTION_MESSAGES["speech"])
            if metadata.get("speech") is not None:
                if archive.getinfo(speech).file_size > 44 + 120 * 24000 * 2:
                    raise ValueError(MOTION_MESSAGES["audio"])
                (directory / f"{len(records)}.wav").write_bytes(archive.read(speech))
            if len(records) >= 100:
                raise ValueError(MOTION_MESSAGES["count"])
            source = archive.read(prefix + filename).decode("utf-8")
            npz = archive.read(prefix + "motion.npz")
            with zipfile.ZipFile(io.BytesIO(npz)) as arrays:
                if sum(f.file_size for f in arrays.infolist()) > 32 * 1024 * 1024:
                    raise ValueError(MOTION_MESSAGES["npz"])
            with np.load(io.BytesIO(npz), allow_pickle=False) as clip:
                records.append(
                    {
                        "metadata": metadata,
                        "source": source,
                        "positions": clip["joint_pos"].tolist(),
                        "names": clip["joint_names"].tolist(),
                        "fps": float(clip["fps"]),
                        "loop": bool(clip["loop"]),
                        "robot": str(clip["robot"]),
                    }
                )
        if not records:
            raise ValueError(MOTION_MESSAGES["package"])
        return records
