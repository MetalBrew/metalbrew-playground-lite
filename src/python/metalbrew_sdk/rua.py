"""Sensor-driven robot operations shared by Notebook and RUA chat."""

import math

import numpy as np

from .camera.vision import Vision
from .geometry import Pose


class Result(dict):
    def __getattr__(self, name):
        if name == "why" and self.get("ok") is True:
            return self.get(name)
        if name not in self:
            raise AttributeError(name)
        return self[name]


class RUA(Vision):
    def __init__(self, *, instance=None, call=None, display=None):
        if call is None:
            from metalbrew_bridge import bridge

            from .rua_device import dispatch

            if instance is None:
                instance = bridge.selected
            device = bridge.resolve(instance)
            generation, serial = bridge.generation, device.serial

            def call(op, **kwargs):
                if bridge.generation != generation:
                    raise RuntimeError("RUA robot changed")
                bridge.resolve(instance, serial)
                result = dispatch(op, instance=instance, **kwargs)
                if (
                    op in ("goto", "arc")
                    and not kwargs.get("dry_run")
                    and not result["ok"]
                ):
                    raise ValueError(f"{op} rejected before motion: {result['why']}")
                return result

            self.instance = instance
        if display is None:
            from IPython.display import display
        self.request = call
        self.display = display
        self.home_joints = None
        self.cameras = {}
        self.objects = {}

    def state(self, side="right", *, hands=False):
        """Read arm state. With hands=True include Wuji feedback in .hands by side."""
        state = Result(self.request("state", hands=hands))
        if hands:
            state["hands"] = {
                key: self._hand_result(value)
                for key, value in state.get("hands", {}).items()
            }
        self.cameras = state.get("cameras", {})
        self.instance = state.instance
        self.backend = state.backend
        if self.home_joints is None:
            self.home_joints = {
                name: row[0]
                for name, row in state.joints.items()
                if name in state.limits
            }
        arm = state.arms[side]
        if "tcp" in arm:
            state["at"] = arm["tcp"][:3]
        return state

    def camera(
        self, cam="head", *, resolution=None, ev=0, crop=None, depth=True, raw=False
    ):
        """Capture head, left or right. raw=True selects the original head fisheye RGB."""
        return self.request(
            "camera",
            cam=cam,
            resolution=resolution,
            ev=ev,
            crop=crop,
            depth=depth,
            raw=raw,
        )

    def frame(self, cam):
        return self.camera(cam) if isinstance(cam, str) else cam

    def image(self, cam="head"):
        return (
            self.camera(cam, raw=True, depth=False).rgb
            if isinstance(cam, str)
            else cam.rgb
        )

    def depth(self, cam="head"):
        return self.frame(cam).depth

    def _tile_layout(self, sizes):
        ratios = [w / h for w, h in sizes]
        height = max(1, min(576, int(2304 / sum(ratios)), *(h for _, h in sizes)))
        return [max(1, round(height * ratio)) for ratio in ratios], height

    def _tile(self, frames):
        from PIL import Image, ImageDraw

        widths, height = self._tile_layout(
            [f.rgb.shape[1::-1] for f in frames.values()]
        )
        sheet = Image.new("RGB", (sum(widths), height))
        draw = ImageDraw.Draw(sheet)
        x = 0
        for (key, frame), width in zip(frames.items(), widths, strict=True):
            image = Image.fromarray(frame.rgb)
            if image.size != (width, height):
                image = image.resize((width, height), Image.Resampling.LANCZOS)
            sheet.paste(image, (x, 0))
            draw.text(
                (x + 9, 7),
                key,
                font_size=max(10, height // 19),
                fill="white",
                stroke_width=2,
                stroke_fill="black",
            )
            x += width
        self.display(sheet)

    def look(
        self, cam="head", *, grid=False, marks=(), crop=None, tile=False, **settings
    ):
        """Display RGB with optional pixel grid and marks, return the clean frame."""
        from .browser import ensure_package

        ensure_package("PIL")
        from PIL import Image, ImageDraw

        if isinstance(cam, str) and cam == "all":
            if not self.cameras:
                self.state()
            from .camera.frame import CameraFrame

            packets = None
            if self.cameras and settings.keys() <= {"raw", "depth"}:
                packets = self.request(
                    "raw_views",
                    depth=settings.get("depth", True),
                )
            frames = {}
            for key in self.cameras:
                try:
                    if packets is None:
                        frames[key] = self.camera(key, **settings)
                        continue
                    packet = packets[key]
                    if "error" in packet:
                        raise RuntimeError(packet["error"])
                    if "rgb" in packet:
                        frame = CameraFrame.from_sim(
                            packet,
                            self.instance,
                            np.asarray(packet["origin"]),
                            np.asarray(packet["base"]),
                        )
                    else:
                        name = "head_camera" if key == "head" else key + "_wrist_camera"
                        frame = CameraFrame.from_packet(packet, name, self.instance)
                    frames[key] = frame if settings.get("raw") else frame.calibrated()
                except (RuntimeError, ValueError, OSError, KeyError, TypeError) as exc:
                    if self.backend != "real":
                        raise
                    print(f"{key} camera unavailable: {exc}")
            if not frames:
                raise ValueError("No camera available")
            if tile:
                self._tile(frames)
            else:
                for f in frames.values():
                    self.look(f, grid=grid, marks=marks, crop=crop)
            return frames
        if isinstance(cam, str):
            frame = self.camera(cam, crop=crop, **settings)
        else:
            if settings:
                raise ValueError("Capture settings require a camera name")
            frame = cam.crop(crop)
        image = Image.fromarray(frame.rgb)
        draw = ImageDraw.Draw(image, "RGBA")

        def label(point, value):
            draw.text(
                point, str(value), fill="white", stroke_width=2, stroke_fill="black"
            )

        if grid:
            step = 100 if grid is True else int(grid)
            for x in range(0, image.width, step):
                draw.line((x, 0, x, image.height), fill=(255, 255, 255, 100))
                label((x, 2), x)
            for y in range(step, image.height, step):
                draw.line((0, y, image.width, y), fill=(255, 255, 255, 100))
                label((2, y), y)
        for i, mark in enumerate(marks):
            x, y = (
                self.to_pixel(mark[1], frame)
                if isinstance(mark[0], str) and mark[0] == "world"
                else mark[:2]
            )
            draw.ellipse((x - 4, y - 4, x + 4, y + 4), outline="yellow", width=2)
            label((x + 5, y), mark[2] if len(mark) == 3 else i)
        self.display(image)
        return frame

    def to_world(self, cam, xy, *, z=None, pair=None):
        """Base xyz from depth, a known base z plane or (second frame, pixel)."""
        f = self.frame(cam)
        if pair is not None:
            other, uv = pair
            g = self.frame(other)
            return self.triangulate((f, xy), (g, uv))["position"]
        if z is None:
            points = f.deproject(xy)
        else:
            rays = f.rays(xy)
            scale = (z - f.position[2]) / rays[:, 2]
            if not np.all(np.isfinite(scale) & (scale > 0)):
                raise ValueError("Plane not visible along this ray")
            points = f.position + rays * scale[:, None]
        return points[0] if np.ndim(xy) == 1 else points

    def to_pixel(self, xyz, cam="head"):
        points = self.frame(cam).project(xyz)
        return points[0] if np.ndim(xyz) == 1 else points

    def tag_pixels(self, cam, family="36h11"):
        """Return AprilTag pixel corners without requiring camera geometry."""
        from .browser import ensure_package

        ensure_package("cv2")
        from .camera.tags import pixels

        return pixels(self.frame(cam), family)

    def tags(self, cam="head", size=0.024, family="36h11"):
        if isinstance(cam, str):
            poses = self.request("tags", cam=cam, size=size, family=family)
            return {int(i): Pose(q[:3], q[3:]) for i, q in poses.items()}
        from .browser import ensure_package

        ensure_package("cv2")
        from .camera.tags import detect

        return detect(cam, size, family)

    def find(
        self, cam, *, at=None, box=None, mask=None, tolerance=0.008, horizontal=False
    ):
        """Select a surface by depth or an RGB object by point, box or mask."""
        f = self.frame(cam)
        if f.depth is None:
            if horizontal:
                raise ValueError("Horizontal surface selection requires depth")
            if mask is None:
                return self.segment(f, at=at, box=box)
            keep = np.asarray(mask, bool)
            if keep.shape != f.rgb.shape[:2]:
                raise ValueError("Mask must match frame")
            if at is not None or box is not None:
                keep = keep & self.segment(f, at=at, box=box)[1]
            return f, keep
        keep = np.isfinite(f.depth) & (f.depth > 0)
        if mask is not None:
            keep &= np.asarray(mask, bool)
        if box is not None:
            x, y, w, h = box
            f.crop(box)
            region = np.zeros_like(keep)
            region[y : y + h, x : x + w] = True
            keep &= region
        if at is not None:
            from .browser import ensure_package

            ensure_package("cv2")
            import cv2

            if not math.isfinite(tolerance) or tolerance < 0:
                raise ValueError("Expected a non-negative finite surface tolerance")
            seed = f.deproject(at)[0]
            x, y = np.rint(at).astype(int)
            if horizontal:
                v, u = np.ogrid[: keep.shape[0], : keep.shape[1]]
                rx, ry, rz = f.rotation[2]
                cx, cy = f.principal
                height = f.position[2] + f.depth * (
                    rz + ((u - cx) * rx + (v - cy) * ry) / f.focal
                )
                keep &= abs(height - seed[2]) <= tolerance
            else:
                keep &= abs(f.depth - f.depth[y, x]) <= tolerance
            if not keep[y, x]:
                raise ValueError("Seed outside selected surface")
            _, labels = cv2.connectedComponents(keep.astype(np.uint8))
            keep = labels == labels[y, x]
        if not keep.any():
            raise ValueError("No valid surface pixels")
        return f, keep

    def measure(self, target, *others):
        """Visible surface statistics in the base frame, not the hidden object centre."""
        frame, mask = target
        points = frame.deproject(np.argwhere(mask)[:, ::-1])
        if others:
            points = np.concatenate(
                [points, *(f.deproject(np.argwhere(m)[:, ::-1]) for f, m in others)]
            )
        valid = np.isfinite(points).all(axis=1)
        if not valid.all():
            points = points[valid]
        if len(points) < 3:
            raise ValueError("Need three or more visible points")
        lo, hi = np.percentile(points, [1, 99], axis=0)
        values, axes = np.linalg.eigh(np.cov(points[:, :2].T))
        from .browser import ensure_package

        ensure_package("cv2")
        import cv2

        center, size, yaw = cv2.minAreaRect(points[:, :2].astype(np.float32))
        return {
            "frame": frame.frame_id,
            "box_xy": {"center": center, "size": size, "yaw": yaw},
            "samples": len(points),
            "center": (lo + hi) / 2,
            "extent": hi - lo,
            "top": hi[2],
            "axis_xy": axes[:, 1] if values[1] > 1.15 * values[0] else None,
        }

    def goto(
        self,
        xyz=None,
        *,
        by=None,
        left=None,
        right=None,
        quaternion=None,
        pitch=None,
        yaw=None,
        roll=None,
        grip=None,
        hand=None,
        hands=None,
        anchor=None,
        side="right",
        speed=0.15,
        linear=True,
        dry_run=False,
    ):
        """Move TCP or a hand anchor in base metres. Use hand=pose or hands={side: pose}."""
        angles = [yaw, pitch, roll]
        other = None
        if left is not None or right is not None:
            if any(v is not None for v in (xyz, by, quaternion, *angles)):
                raise ValueError("Use left/right TCP targets or a single pose")
            side = "right" if right is not None else "left"
            pose = np.asarray(right if right is not None else left, float)
            if pose.shape not in ((3,), (7,)):
                raise ValueError("Expected xyz or xyz + wxyz")
            xyz = pose[:3]
            if pose.size == 7:
                quaternion = pose[3:]
            if left is not None and right is not None:
                other = np.asarray(left, float).tolist()
        if quaternion is not None and any(v is not None for v in angles):
            raise ValueError("Use wxyz or yaw/pitch/roll")
        if (
            xyz is None
            and by is None
            and quaternion is None
            and all(v is None for v in angles)
        ):
            raise ValueError("Expected position, offset or orientation")
        target = np.zeros(3) if xyz is None else np.asarray(xyz, float).reshape(3)
        if by is not None:
            target = target + np.asarray(by, float).reshape(3)
        if quaternion is not None:
            target = np.r_[target, np.asarray(quaternion, float).reshape(4)]
        options = dict(
            side=side,
            target=target.tolist(),
            other=other,
            anchor=anchor,
            hands=hands,
            relative=xyz is None,
            grip=grip,
            hand=hand,
            speed=speed,
            linear=linear,
            dry_run=dry_run,
        )
        for i in (0, 1):
            if np.ndim(angles[i]):
                if not dry_run or np.ndim(angles[i]) != 1 or not len(angles[i]):
                    raise ValueError(
                        "Angle candidates require dry_run=True and nonempty lists"
                    )
                angles[i] = list(map(float, angles[i]))
        return Result(self.request("goto", angles=angles, **options))

    def arc(
        self,
        center,
        angle,
        *,
        axis="z",
        side="right",
        speed=0.15,
        grip=None,
        hand=None,
        dry_run=False,
    ):
        """Rotate TCP and orientation around a base-frame line. Right-hand degrees."""
        if isinstance(axis, str):
            axis = np.eye(3)[("x", "y", "z").index(axis)]
        axis = np.asarray(axis, float).reshape(3)
        length = np.linalg.norm(axis)
        if not 0 < length < np.inf or not math.isfinite(angle) or abs(angle) > 180:
            raise ValueError("Expected a nonzero axis and an angle within ±180 degrees")
        return Result(
            self.request(
                "arc",
                side=side,
                center=np.asarray(center, float).reshape(3).tolist(),
                turn=(axis * (math.radians(angle) / length)).tolist(),
                speed=speed,
                grip=grip,
                hand=hand,
                dry_run=dry_run,
                linear=True,
            )
        )

    def gripper(self, opening, *, side="right"):
        """Desired parallel jaw width in metres, 'open' or 'close'."""
        return Result(self.request("gripper", side=side, opening=opening))

    def home(self, duration=1.0):
        """Return to the joint pose captured at the first state() of this episode."""
        if not self.home_joints:
            raise RuntimeError("Capture state() before moving to establish home")
        self.write(self.home_joints, duration=duration)
        return self.state()

    def lift(self, height):
        """Move to an absolute lift height in metres and return measured height."""
        return self.request("lift", height=height)

    def measure_pose(self, joints=None, *, chain=None):
        """Evaluate FK with radian overrides. Set chain to right or left for joint angles, axes and anchors."""
        return Result(self.request("measure_pose", joints=joints, chain=chain))

    def gaze(self, target="between", *, duration=0.6, dry_run=False):
        """Aim the head camera once at left, right or between using measured FK."""
        plan = self.request("gaze_plan", target=target)
        result = self.write(plan["joints"], duration, dry_run=dry_run)
        if dry_run:
            return Result(plan | result)
        return Result(plan, actual=result)

    def keyframes(self, frames, *, dry_run=False):
        """Smooth [time_s, joint radians] frames from the current measured pose."""
        return Result(self.request("keyframes", frames=frames, dry_run=dry_run))

    def write(self, joints, duration=1.0, *, dry_run=False):
        """Move named joints in radians or preview the path without commanding motion."""
        result = self.request(
            "write", joints=joints, duration=duration, dry_run=dry_run
        )
        return Result(result) if dry_run else result

    def write_chain(self, angles, *, side="right", duration=1.0, dry_run=False):
        """One synchronized target in state.chains[side] order, waist first."""
        names = self.state(side).chains[side]
        joints = dict(zip(names, angles, strict=True))
        return self.write(joints, duration, dry_run=dry_run)

    def hand_pose(
        self, name, *, side="right", amount=None, spread=0, gap_m=None, **fingers
    ):
        """Build a 5×4 Wuji posture without moving. Use amount, thumb-index gap_m or a dict of minimum thumb gaps by finger."""
        return np.asarray(
            self.request(
                "hand_pose",
                side=side,
                name=name,
                amount=amount,
                spread=spread,
                gap_m=gap_m,
                fingers=fingers,
            )
        )

    def hand_geometry(self, side="right", pose=None):
        """Predict tips in base and palm metres, palm orientation and thumb gaps without moving."""
        return self._hand_result(self.request("hand_geometry", side=side, pose=pose))

    def hand(self, side="right"):
        """Read 5 × 4 joint angles and efforts, limits and five base-frame fingertip positions."""
        return self._hand_result(self.request("hand", side=side))

    def _hand_result(self, feedback):
        return Result(
            {
                k: np.asarray(v) if isinstance(v, list) else v
                for k, v in feedback.items()
            }
        )

    def hands(self, *, left=None, right=None, duration=0.8, frames=None):
        """Send whole poses, named fingers or a timed sequence of two-hand poses."""
        return self.request(
            "hands", left=left, right=right, duration=duration, frames=frames
        )

    def wait(self, seconds):
        import asyncio

        from pyodide.ffi import run_sync

        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError("Expected finite non-negative seconds")
        run_sync(asyncio.sleep(seconds))
