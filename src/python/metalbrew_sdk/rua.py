"""Sensor-driven robot operations shared by Notebook and RUA chat."""

import math

import numpy as np

from .camera.vision import Vision
from .geometry import Pose


class Result(dict):
    def __getattr__(self, name):
        if name not in self:
            raise AttributeError(name)
        return self[name]


class RUA(Vision):
    def __init__(self, *, instance=None, solver="ik", call=None, display=None):
        """Use numerical IK by default. Select solver='keyik' to coordinate waist and arms."""
        self.solver = solver
        if call is None:
            from metalbrew_bridge import bridge

            from .browser import wait
            from .rua_device import dispatch

            if instance is None:
                instance = bridge.selected
            device = bridge.resolve(instance)
            generation, serial = bridge.generation, device.serial

            def call(op, **kwargs):
                if bridge.generation != generation:
                    raise RuntimeError("RUA robot changed")
                device = bridge.resolve(instance, serial)
                if bridge.environment == "sim" and (
                    op in ("state", "camera", "tags", "hand", "raw_views")
                    or kwargs.get("dry_run")
                ):
                    wait(device.acquireSimulation)
                return dispatch(op, instance=instance, **kwargs)

            self.instance = instance
        if display is None:
            from IPython.display import display
        self.request = call
        self.display = display
        self.home_joints = None
        self.cameras = {}
        self.objects = {}

    def state(self, side="right"):
        state = Result(self.request("state"))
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
        """Capture head, left or right. REAL raw=True reads the latest uncalibrated RGB."""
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
            if self.cameras and settings.keys() <= {"raw", "depth"}:
                from .camera.frame import CameraFrame

                frames = {}
                for key, packet in self.request(
                    "raw_views", depth=settings.get("depth", True)
                ).items():
                    if "rgb" in packet:
                        frames[key] = CameraFrame.from_sim(
                            packet,
                            self.instance,
                            np.asarray(packet["origin"]),
                            np.asarray(packet["base"]),
                        )
                        continue
                    name = "head_camera" if key == "head" else key + "_wrist_camera"
                    frame = CameraFrame.from_packet(packet, name, self.instance)
                    frames[key] = frame if settings.get("raw") else frame.calibrated()
            else:
                frames = {key: self.camera(key, **settings) for key in self.cameras}
            if not frames:
                raise ValueError("No camera available")
            if tile:
                images = [Image.fromarray(f.rgb) for f in frames.values()]
                ratios = [im.width / im.height for im in images]
                height = max(
                    1, min(576, int(2304 / sum(ratios)), *(im.height for im in images))
                )
                widths = [max(1, round(height * ratio)) for ratio in ratios]
                sheet = Image.new("RGB", (sum(widths), height))
                draw = ImageDraw.Draw(sheet)
                x = 0
                for key, image, width in zip(frames, images, widths, strict=True):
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
        """Select a depth-connected surface at a pixel, or pixels inside a box / boolean mask."""
        f = self.frame(cam)
        if f.depth is None:
            raise ValueError("Depth required")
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
        side="right",
        speed=0.15,
        linear=True,
        dry_run=False,
        solver=None,
    ):
        """Move TCP in base metres. Absolute wxyz or yaw/pitch/roll in degrees."""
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
        return Result(
            self.request(
                "goto",
                side=side,
                target=target.tolist(),
                other=other,
                relative=xyz is None,
                angles=angles,
                grip=grip,
                hand=hand,
                speed=speed,
                linear=linear,
                dry_run=dry_run,
                solver=self.solver if solver is None else solver,
            )
        )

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
        solver=None,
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
                solver=self.solver if solver is None else solver,
                linear=True,
            )
        )

    def pick_place(self, pick, place, *, side="right", clearance=0.055):
        """Transfer between base TCP points in metres."""
        return Result(
            self.request(
                "pick_place",
                side=side,
                pick=pick,
                place=place,
                clearance=clearance,
                solver=self.solver,
            )
        )

    def gripper(self, opening, *, side="right"):
        """Width in metres, 'open' or 'close'."""
        return Result(self.request("gripper", side=side, opening=opening))

    def home(self, duration=1.0):
        """Return to the joint pose captured at the first state() of this episode."""
        if not self.home_joints:
            raise RuntimeError("Capture state() before moving to establish home")
        self.write(self.home_joints, duration=duration)
        return self.state()

    def write(self, joints, duration=1.0):
        """Move named joints to absolute angles in radians."""
        return self.request("write", joints=joints, duration=duration)

    def hand(self, side="right"):
        """Read 5 × 4 joint angles and efforts, limits and five base-frame fingertip positions."""
        return Result(
            {
                k: np.asarray(v) if isinstance(v, list) else v
                for k, v in self.request("hand", side=side).items()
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
