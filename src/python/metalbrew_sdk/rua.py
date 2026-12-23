"""Sensor-driven robot operations shared by Notebook and RUA chat."""

import math

import numpy as np

from .camera.vision import Vision


class _Result(dict):
    """Plain feedback that can also be read with Fast-RUA field notation."""

    def __getattr__(self, name):
        if name not in self:
            raise AttributeError(name)
        return self[name]


class RUA(Vision):
    def __init__(self, *, instance=None, solver="key_ik", call=None, display=None):
        """Choose key_ik (preferred) or ik for Cartesian moves on this robot."""
        if solver not in ("key_ik", "ik"):
            raise ValueError("Expected solver='key_ik' or 'ik'")
        self.solver = solver
        if call is None:
            from _metalbrew import bridge

            from ._rua_device import dispatch

            if instance is None:
                instance = bridge.selected
            device = bridge.resolve(instance)
            generation, serial = bridge.generation, device.serial

            def call(op, **kwargs):
                if bridge.generation != generation:
                    raise RuntimeError("RUA robot changed")
                bridge.resolve(instance, serial)
                return dispatch(op, instance=instance, **kwargs)

            self.instance = instance
        if display is None:
            from IPython.display import display
        self._call = call
        self._display = display
        self._start = None
        self._cameras = {}
        self.objects = {}

    def skill(self, name=None):
        """List or read Fast-RUA FR3 task notes, which describe a different robot."""
        from _metalbrew_notebook import taskNote
        from pyodide.ffi import run_sync

        names = (
            "hanoi_three_disks",
            "classify_by_color_tube",
            "sort_color_drawers",
            "insert_pen",
            "solve_equation",
            "write_whiteboard_math",
            "christmas_tree_upright",
        )
        if name is None:
            return names
        if name not in names:
            raise ValueError(f"Choose one of {names}")
        return run_sync(taskNote(name))

    def state(self, side="right"):
        state = _Result(self._call("state"))
        self._cameras = state.get("cameras", {})
        if self._start is None:
            self._start = {
                name: row[0]
                for name, row in state.joints.items()
                if name in state.limits
            }
        arm = state.arms[side]
        if "tcp" in arm:
            state["at"] = arm["tcp"][:3]
        return state

    def camera(self, cam="head", *, resolution=None, ev=0, crop=None, depth=True, raw=False):
        """Capture head, left or right. REAL raw=True reads the latest uncalibrated RGB."""
        return self._call(
            "camera",
            cam={"wrist": "right", "over_shoulder": "head"}.get(cam, cam),
            resolution=resolution,
            ev=ev,
            crop=crop,
            depth=depth,
            raw=raw,
        )

    def _frame(self, cam):
        return self.camera(cam) if isinstance(cam, str) else cam

    def image(self, cam="head"):
        return self.camera(cam, raw=True, depth=False).rgb if isinstance(cam, str) else cam.rgb

    def depth(self, cam="head"):
        return self._frame(cam).depth

    def look(
        self, cam="head", *, grid=False, marks=(), crop=None, tile=False, **settings
    ):
        """Display RGB with optional pixel grid and marks, return the clean frame."""
        from ._browser import ensure_package

        ensure_package("PIL")
        from PIL import Image, ImageDraw

        if isinstance(cam, str) and cam == "all":
            frames = {}
            for key in ("head", "left", "right"):
                if self._cameras and key not in self._cameras:
                    continue
                profile = self._cameras.get(key, {})
                options = settings
                if (
                    tile
                    and "resolution" not in settings
                    and profile.get("configurable")
                    and profile.get("resolution") == [320, 240]
                ):
                    options = dict(settings, resolution=(640, 480))
                frames[key] = self.camera(key, **options)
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
                self._display(sheet)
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
        image = Image.fromarray(frame.rgb).copy()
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
        self._display(image)
        return frame

    def to_world(self, cam, xy, *, z=None, pair=None):
        """Base xyz from depth, a known base z plane or (second frame, pixel)."""
        f = self._frame(cam)
        if pair is not None:
            other, uv = pair
            g = self._frame(other)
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
        points = self._frame(cam).project(xyz)
        return points[0] if np.ndim(xyz) == 1 else points

    def tags(self, cam="head", size=0.024, family="36h11"):
        from ._browser import ensure_package

        ensure_package("cv2")
        from .camera._tags import detect

        return detect(self._frame(cam), size, family)

    def find(
        self, cam, *, at=None, box=None, mask=None, tolerance=0.008, horizontal=False
    ):
        """Select a depth-connected surface at a pixel, or pixels inside a box / boolean mask."""
        f = self._frame(cam)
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
            from ._browser import ensure_package

            ensure_package("cv2")
            import cv2

            if not math.isfinite(tolerance) or tolerance < 0:
                raise ValueError("Expected a non-negative finite surface tolerance")
            seed = f.deproject(at)[0]
            x, y = np.rint(at).astype(int)
            if not keep[y, x]:
                raise ValueError("Invalid seed depth")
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
        frame, _ = target
        points = np.concatenate(
            [f.deproject(np.argwhere(m)[:, ::-1]) for f, m in (target, *others)]
        )
        points = points[np.isfinite(points).all(axis=1)]
        if len(points) < 3:
            raise ValueError("Need three or more visible points")
        lo, hi = np.percentile(points, [1, 99], axis=0)
        values, axes = np.linalg.eigh(np.cov(points[:, :2].T))
        from ._browser import ensure_package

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
        quaternion=None,
        pitch=None,
        yaw=None,
        roll=None,
        grip=None,
        side="right",
        speed=0.18,
        linear=True,
        dry_run=False,
        contact=False,
        solver=None,
    ):
        """Move TCP in base metres. Absolute wxyz or yaw/pitch/roll in degrees."""
        angles = [yaw, pitch, roll]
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
        return _Result(
            self._call(
                "goto",
                side=side,
                target=target.tolist(),
                relative=xyz is None,
                angles=angles,
                grip=grip,
                speed=speed,
                linear=linear,
                dry_run=dry_run,
                contact=contact,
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
        speed=0.18,
        grip=None,
        dry_run=False,
        contact=False,
        solver=None,
    ):
        """Rotate TCP and orientation around a base-frame line. Right-hand degrees."""
        if isinstance(axis, str):
            axis = np.eye(3)[("x", "y", "z").index(axis)]
        axis = np.asarray(axis, float).reshape(3)
        length = np.linalg.norm(axis)
        if not 0 < length < np.inf or not math.isfinite(angle) or abs(angle) > 180:
            raise ValueError("Expected a nonzero axis and an angle within ±180 degrees")
        return _Result(
            self._call(
                "arc",
                side=side,
                center=np.asarray(center, float).reshape(3).tolist(),
                turn=(axis * (math.radians(angle) / length)).tolist(),
                speed=speed,
                grip=grip,
                dry_run=dry_run,
                contact=contact,
                solver=self.solver if solver is None else solver,
                linear=True,
            )
        )

    def gripper(self, opening, *, side="right"):
        """Desired parallel jaw width in metres, 'open' or 'close'."""
        return _Result(self._call("gripper", side=side, opening=opening))

    def home(self, duration=1.0):
        """Return to the joint pose captured at the first state() of this episode."""
        if not self._start:
            raise RuntimeError("Capture state() before moving to establish home")
        self.write(self._start, duration=duration)
        return self.state()

    def write(self, joints, duration=1.0):
        """Move named joints to absolute angles in radians."""
        return self._call("write", joints=joints, duration=duration)

    def hand(self, angles, side="right", duration=0.8):
        return self._call(
            "hand", angles=np.asarray(angles).tolist(), side=side, duration=duration
        )

    def wait(self, seconds):
        import asyncio

        from pyodide.ffi import run_sync

        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError("Expected finite non-negative seconds")
        run_sync(asyncio.sleep(seconds))
