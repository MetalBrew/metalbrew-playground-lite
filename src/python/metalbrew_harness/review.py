"""Recorded video and curve review, installed only for recording-enabled sessions."""

import math

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.rua import Result
from metalbrew_sdk.web.bridge import ensure_package

from . import bridge
from .activity import traced
from .bridge import call, preview
from .robot import SessionRobot


def review_image(rgb, geometry, width, rotate, crop, raw):
    """Undo recording letterbox, then use the same full-frame pixel space as look()."""
    ensure_package("PIL")
    from PIL import Image, ImageOps

    w, h = geometry["resolution"]
    scale = min(rgb.shape[1] / w, rgb.shape[0] / h)
    x = round((rgb.shape[1] - w * scale) / 2)
    y = round((rgb.shape[0] - h * scale) / 2)
    rgb = rgb[y : y + round(h * scale), x : x + round(w * scale)]
    angle = geometry.get("fisheye")
    if angle and not raw:
        frame = CameraFrame(
            rgb,
            camera="head_camera",
            sync="raw",
            calibration=("recorded", None, None, None if angle is True else angle),
        )
        rgb = frame.calibrated().rgb
    if rotate % 4:
        rgb = np.rot90(rgb, -rotate)
        if rotate % 2:
            w, h = h, w
    if crop is not None:
        x, y, dx, dy = crop
        if min(x, y) < 0 or min(dx, dy) <= 0 or x + dx > w or y + dy > h:
            raise ValueError(f"Crop outside rotated source {w}x{h}")
        rgb = rgb[
            math.floor(y * scale) : math.ceil((y + dy) * scale),
            math.floor(x * scale) : math.ceil((x + dx) * scale),
        ]
    return np.asarray(
        ImageOps.pad(Image.fromarray(rgb), (width, round(width * 9 / 16)))
    )


def review_sheet(clip, width):
    ensure_package("PIL")
    from PIL import Image, ImageDraw, ImageFont

    frames, curve = clip["frames"], clip["curve"]
    height = (width * 9 + 8) // 16
    cols = min(3, max(1, math.ceil(math.sqrt(len(frames)))))
    rows = math.ceil(len(frames) / cols)
    # Keep simultaneous pairs together, with the same camera on each row.
    paired = (
        len(clip["cameras"]) == 2
        and len(frames) == 12
        and all(frames[i]["slot"] == frames[i + 1]["slot"] for i in range(0, 12, 2))
    )
    bottom = rows * (height + 36)
    size = max(420, cols * width)
    sheet = Image.new("RGB", (size, bottom + 50 + 54 * len(clip["sides"])), "#142333")
    draw = ImageDraw.Draw(sheet)
    if width >= 480:
        draw.font = ImageFont.load_default(size=15)
    for i, (frame, rgb) in enumerate(zip(frames, clip["images"], strict=True)):
        col, row = (i // 2 % 3, i // 6 * 2 + i % 2) if paired else (i % cols, i // cols)
        x, y = col * width, row * (height + 36)
        sheet.paste(Image.fromarray(rgb), (x, y))
        if width >= 480:
            label = f"#{i + 1}  {frame['cam'][:22]}    t={frame['time']:.3f}  ({frame['t']:+.3f} s)"
            draw.text((x + 8, y + height + 7), label, fill="white", font_size=19)
            continue
        draw.text(
            (x + 3, y + height + 1),
            f"#{i + 1} {frame['cam']}"[: width // 6],
            fill="white",
        )
        stamp = (
            f"{frame['time']:.3f} ({frame['t']:+.3f})"
            if width >= 140
            else f"{frame['time']:.3f}"
        )
        draw.text((x + 3, y + height + 16), stamp, fill="#b8eaff")
    lo, hi = clip["from"], clip["to"]
    title = f"t={lo:.3f} to {hi:.3f} s    {clip['origin']}={clip['anchor']:.3f}    now={clip['now']:.3f}"
    draw.text((8, bottom + 4), title, fill="white")

    def time_x(t):
        return 112 + (size - 127) * (t - lo) / max(hi - lo, 0.001)

    for i, side in enumerate(clip["sides"]):
        color = "#60e5d3" if side == "left" else "#ffc368"
        y = bottom + 29 + 54 * i
        hand = clip["tools"][side] == "wuji_hand2"
        draw.text((8, y), side + (" T-I mm" if hand else " gap mm"), fill=color)
        gaps = [
            row[side].get("gaps_m", {}).get("index")
            if hand
            else row[side].get("width_m")
            for row in curve
        ]
        values = [v * 1000 for v in gaps if v is not None]
        if not values:
            draw.text((112, y), "No samples", fill=color)
            continue
        low, high = min(values), max(values)
        draw.text((8, y + 16), f"{low:.2f} - {high:.2f}", fill=color)
        for frame in frames:
            x = time_x(frame["time"])
            draw.line((x, y, x, y + 35), fill="#40566c")
        last = None
        for row, gap in zip(curve, gaps, strict=True):
            if gap is None:
                last = None
                continue
            x = time_x(row["time"])
            point = (x, y + 35 - 35 * (gap * 1000 - low) / max(0.1, high - low))
            if last and row["time"] - last[0] <= 0.15:
                draw.line((last[1], point), fill=color, width=2)
            else:
                draw.point(point, fill=color)
            last = row["time"], point
    for event in clip["events"]:
        x = time_x(event["time"])
        draw.line((x, bottom + 24, x, sheet.height - 18), fill="#ff8c86")
        draw.text((min(x, size - 45), sheet.height - 16), event["id"], fill="#ff8c86")
    return sheet


class Review(Result):
    def __repr__(self):
        return f"Review({len(self.frames)} frames, {len(self.curve)} samples)"


class RecordingRobot(SessionRobot):
    @traced
    def recording(self):
        return call("recording", channel="recording")

    @traced
    def review(
        self,
        start=None,
        end=None,
        *,
        origin=None,
        action=None,
        event=None,
        interval=None,
        count=12,
        width=640,
        cam=None,
        side=None,
        rotate=0,
        crop=None,
        raw=None,
        samples=None,
        show=True,
    ):
        """Review the whole interval. show=False keeps explicit sampling for data analysis."""
        transform = bool(rotate or crop is not None or raw is False)
        if transform and (not isinstance(cam, str) or cam == "all"):
            raise ValueError("Select one camera to reuse a rotated or cropped view")
        clip = call(
            "review",
            channel="recording",
            start=start,
            end=end,
            origin=origin,
            action=action,
            event=event,
            interval=interval,
            count=count,
            width=width,
            cam=cam,
            side=side,
            transform=transform,
            crop=None if rotate else crop,
            raw=raw,
            samples=samples,
            show=show,
        )
        if not clip.pop("cropped") and transform:
            for i, row in enumerate(clip["frames"]):
                rgb = review_image(
                    clip["images"][i],
                    clip["geometry"][row["cam"]],
                    width,
                    rotate,
                    crop,
                    raw,
                )
                clip["images"][i] = rgb
                row["height"], row["width"] = rgb.shape[:2]
        for name in clip["sides"]:
            if clip["tools"][name] != "wuji_hand2":
                continue
            for row in clip["curve"]:
                point = row[name]
                tips = point.pop("tips", None)
                if tips is not None:
                    tips = np.reshape(tips, (5, 3))
                    gaps = np.linalg.norm(tips[1:] - tips[0], axis=1)
                    point["gaps_m"] = dict(
                        zip(("index", "middle", "ring", "little"), gaps.tolist())
                    )
                for key in ("angles", "target", "effort"):
                    if point.get(key) is not None:
                        point[key] = np.reshape(point[key], (5, 4))
        clip["frame_age_s"] = min((r["ago"] for r in clip["frames"]), default=None)
        clip["curve_age_s"] = clip["curve"][-1]["ago"] if clip["curve"] else None
        clip["shown"] = bool(show and (clip["frames"] or clip["curve"]))
        if not show:
            return Review(clip)
        if clip["shown"]:
            preview(
                review_sheet(clip, width),
                camera=",".join(clip["cameras"]),
                resized=False,
                timestamp=max((f["time"] for f in clip["frames"]), default=clip["to"]),
                review={"origin": clip["origin"], "action": clip.get("action")},
            )
            bridge.review_cell = bridge.cell
        print(
            "review",
            clip["origin"],
            clip["anchor"],
            "range",
            clip["from"],
            "to",
            clip["to"],
            "now",
            clip["now"],
            len(clip["frames"]),
            "frames",
            len(clip["curve"]),
            "samples",
            "clipped" if clip["truncated"] else "",
            clip["errors"] or "",
        )
        for name, stats in clip["coverage"].items():
            print(
                name,
                f"{stats['selected']}/{stats['frames']} frames shown",
                stats.get("selected_first", "-"),
                "to",
                stats.get("selected_last", "-"),
                "max gap s",
                stats["max_gap_s"],
            )
        if (
            clip.get("event")
            and clip["cameras"]
            and not any(
                stat["selected"]
                and stat["selected_first"] <= clip["anchor"] <= stat["selected_last"]
                for stat in clip["coverage"].values()
            )
        ):
            print(clip["event"], "outside the displayed frame range")
        for step in clip["actions"]:
            print(
                step["id"],
                step["op"],
                step.get("side", ""),
                step["start"],
                step.get("end", "pending"),
            )
        for entry in clip["events"]:
            print(
                entry["id"],
                entry["time"],
                entry.get("key", ""),
                entry.get("alert") or entry.get("motion"),
                entry.get("action", ""),
                f"+{entry['elapsed']:.3f}s" if "elapsed" in entry else "",
            )
        return Review(clip)
