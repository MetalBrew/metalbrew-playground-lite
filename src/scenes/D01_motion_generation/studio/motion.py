import io
import json
import os
import zipfile
from pathlib import Path

import numpy as np

MOTION_MESSAGES = {
    "zh": {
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
        "continuity": "循环首尾角度应一致",
        "size": "动作包过大：最多 100 个动作、解压总量 32 MB",
        "duplicates": "动作包包含重复文件",
        "name": "动作包的名称必须为 1–60 个字符",
        "missing": "动作包缺少 {} 或 motion.npz",
        "speech": "台词元数据与台词音频必须同时存在",
        "audio": "台词音频超过 120 秒",
        "count": "动作包最多包含 100 个动作",
        "npz": "NPZ 解压数据超过 32 MB",
        "package": "请选择包含 metadata.json、动作源文件和 motion.npz 的完整动作包",
    },
    "en": {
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
        "continuity": "Match the first and last angles of the loop",
        "size": "Motion packages allow up to 100 motions and 32 MB uncompressed",
        "duplicates": "Duplicate files in motion package",
        "name": "Motion package names must contain 1–60 characters",
        "missing": "Motion package missing {} or motion.npz",
        "speech": "Include speech metadata and audio together",
        "audio": "Speech exceeds 120 seconds",
        "count": "A package can contain up to 100 motions",
        "npz": "Uncompressed NPZ data exceeds 32 MB",
        "package": "Select a complete package containing metadata.json, motion source and motion.npz",
    },
}[os.getenv("PLAYGROUND_LANGUAGE", "zh")]


def sync_report(frames, names, contacts):
    """Match each requested audio cue to a distinct joint extremum at 100 Hz."""
    peaks = {}
    misses, offsets = [], []
    for at, joint, direction in sorted(contacts):
        if direction not in ("max", "min") or not 0 <= at <= 120:
            raise ValueError("Expected (seconds, joint_name, 'max' or 'min')")
        key = joint, direction
        if key not in peaks:
            y = frames[:, names.index(joint)] * (1 if direction == "max" else -1)
            delta = np.diff(y)
            # Pick the start of a hold and include the endpoints of an attack.
            edges = np.flatnonzero(delta)
            peaks[key] = [int(i + 1) for i in edges if delta[i] > 0 and
                          (i + 1 == len(delta) or delta[i + 1] <= 0)]
            if len(edges) and delta[edges[0]] < 0:
                peaks[key].insert(0, 0)
        options = peaks[key]
        nearest = min(options, key=lambda i: abs(i - at * 100), default=None)
        if nearest is None or abs(nearest - at * 100) > 15:
            misses.append((at, joint))
        else:
            options.remove(nearest)
            offsets.append((round(float(nearest * 10 - at * 1000), 2), at, joint))
    errors = [abs(row[0]) for row in offsets]
    return {
        "total": len(contacts), "within_30ms": sum(e <= 30 for e in errors),
        "median_ms": float(np.median(errors)) if errors else None,
        "max_ms": max(errors, default=None), "unmatched": len(misses),
        "missing": misses[:8], "worst_signed_ms": sorted(offsets, key=lambda r: -abs(r[0]))[:8],
    }


def transform_motion(code, robot, motion, reference, music=None, speech=None):
    scope = {"robot": robot, "motion": motion, "reference": reference, "np": np, "json": json}
    def check_sync(contacts):
        result = compile_motion(json.dumps(scope["motion"], allow_nan=False), robot)
        if "positions" not in result:
            return result["report"]
        names = robot["joint_names"]
        frames = np.asarray(result["positions"]).reshape(-1, len(names))
        return sync_report(frames, names, list(contacts))

    scope.update(music=music, speech=speech, check_sync=check_sync)
    exec(compile(code, "edit_motion.py", "exec"), scope)
    return json.dumps(scope["motion"], allow_nan=False)


def interpolate_samples(samples, angles, loop):
    if loop:
        angles[0] = angles[-1] = (angles[0] + angles[-1]) * 0.5
    widths = np.diff(samples)
    rates = np.diff(angles) / widths
    # Each knot uses the incoming and outgoing secants. Zero outside a
    # one-shot track gives resting endpoints, wrapping joins a moving loop.
    rates = np.pad(rates, 1, mode="wrap" if loop else "constant")
    intervals = np.pad(widths, 1, mode="wrap")
    slopes = np.zeros(len(samples))
    continuous = np.flatnonzero(rates[:-1] * rates[1:] > 0)
    left, right = intervals[continuous], intervals[continuous + 1]
    w1, w2 = 2 * right + left, right + 2 * left
    slopes[continuous] = (w1 + w2) / (
        w1 / rates[continuous] + w2 / rates[continuous + 1]
    )
    time = np.arange(samples[-1] + 1)
    seg = np.minimum(np.searchsorted(samples, time, side="right") - 1, len(widths) - 1)
    u = (time - samples[seg]) / widths[seg]
    v = 1 - u
    return v * v * (
        (1 + 2 * u) * angles[seg] + u * widths[seg] * slopes[seg]
    ) + u * u * ((1 + 2 * v) * angles[seg + 1] - v * widths[seg] * slopes[seg + 1])


def compile_motion(source, robot):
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
        if loop and abs(angles[-1] - angles[0]) > 0.01:
            return invalid(path, MOTION_MESSAGES["continuity"], joint=joint)
        q[:, j] = interpolate_samples(
            np.asarray(samples), np.asarray(angles, dtype=float), loop
        )
    return pack_motion(q, loop, robot)


def check_motion(q, loop, robot):
    errors = []
    report = {"passed": True, "errors": errors, "warnings": [], "metrics": {}}

    def issue(code, message, **details):
        errors.append({"code": code, "message": message, **details})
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


def pack_motion(frames, loop, robot):
    report = check_motion(frames, loop, robot)
    if not report["passed"]:
        return {"report": report}
    output = io.BytesIO()
    np.savez_compressed(
        output,
        joint_pos=frames,
        joint_names=np.asarray(robot["joint_names"]),
        fps=np.array(100.0),
        loop=np.array(loop),
        robot=np.array(robot["id"]),
        source=np.array("studio-json"),
    )
    return {
        "report": report,
        "positions": memoryview(frames.ravel()),
        "npz": output.getvalue(),
        "loop": loop,
        "robot": robot["id"],
        "modelVersion": robot["version"],
    }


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
            archive.writestr(prefix + "motion.json", record["source"])
            archive.write(
                directory / f"{index}.npz", prefix + "motion.npz", zipfile.ZIP_STORED
            )
            if record["metadata"].get("speech") is not None:
                archive.write(directory / f"{index}.flac", prefix + "speech.flac", zipfile.ZIP_STORED)


def import_package(directory):
    directory = Path(directory)
    with zipfile.ZipFile(directory / "motion.zip") as archive:
        files = archive.infolist()
        if len(files) > 400 or sum(f.file_size for f in files) > 32 * 1024 * 1024:
            raise ValueError(MOTION_MESSAGES["size"])
        by_name = {file.filename: file for file in files}
        if len(by_name) != len(files):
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
            filename = "motion.json"
            if prefix + filename not in by_name or prefix + "motion.npz" not in by_name:
                raise ValueError(MOTION_MESSAGES["missing"].format(filename))
            tracks = [prefix + name for name in ("speech.flac", "speech.wav") if prefix + name in by_name]
            if len(tracks) != int(metadata.get("speech") is not None):
                raise ValueError(MOTION_MESSAGES["speech"])
            if tracks:
                speech = tracks[0]
                if by_name[speech].file_size > 44 + 120 * 24000 * 2:
                    raise ValueError(MOTION_MESSAGES["audio"])
                (directory / f"{len(records)}.flac").write_bytes(archive.read(speech))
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
                        "positions": memoryview(clip["joint_pos"].ravel()),
                        "names": clip["joint_names"].tolist(),
                        "fps": float(clip["fps"]),
                        "loop": bool(clip["loop"]),
                        "robot": str(clip["robot"]),
                    }
                )
        if not records:
            raise ValueError(MOTION_MESSAGES["package"])
        return records
