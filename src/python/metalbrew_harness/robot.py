"""RUA robot and team interfaces for a single session."""

import inspect
import json

import numpy as np
from metalbrew_sdk.camera.frame import CameraFrame
from metalbrew_sdk.web.bridge import ensure_package
from pyodide.ffi import run_sync
from rua_session import invoke, reserve

from . import scheduler
from .activity import traced
from .bridge import (
    ACTIONS,
    background,
    call,
    camera_frame,
    display,
    photo,
    scope,
)
from .views import RobotViews, channel_name, model_size


class SessionRobot(RobotViews):
    def mark(self, image, label):
        return call("mark", channel="context", id=image, label=label)

    def marks(self):
        return call("marks", channel="context")

    def recall(self, id, *, section=None, offset=0, resized=None):
        return call(
            "recall",
            channel="context",
            id=id,
            section=section,
            offset=offset,
            resized=model_size(resized),
        )

    def source_pixel(self, id, xy):
        """Map a pixel in the latest visible rendering to the source view."""
        return call("source_pixel", channel="context", id=id, xy=xy)

    def environment(self):
        return call("environment", channel="context")

    def _tile_layout(self, sizes):
        widths, height = super()._tile_layout(sizes)
        reserve([(sum(widths), height)])
        return widths, height

    def _plan_views(self, cam, *, crop=None, tile=False, **_):
        keys = self.cameras if cam == "all" else [cam]
        if not keys:
            return
        sizes = []
        for key in keys:
            size = self.cameras.get(key, {}).get("resolution")
            if (
                not isinstance(size, (tuple, list))
                or len(size) != 2
                or not all(isinstance(v, (int, np.integer)) and v > 0 for v in size)
            ):
                return
            if crop is not None:
                x, y, w, h = crop
                if (
                    min(x, y) < 0
                    or min(w, h) <= 0
                    or x + w > size[0]
                    or y + h > size[1]
                ):
                    return
                size = w, h
            sizes.append(tuple(map(int, size)))
        if tile and cam == "all":
            self._tile_layout(sizes)
        else:
            reserve(sizes)

    def _look(self, cam, **settings):
        if background.get():
            raise ValueError("Use obs.views or robot.camera() in a background policy")
        if isinstance(cam, str):
            if cam != "all":
                self._plan_views(cam, **settings)
                try:
                    return super()._look(cam, **settings)
                finally:
                    reserve([])
            live = settings.pop("live", False)
            if live and settings.keys() - {"grid", "marks", "crop", "tile"}:
                raise ValueError("Live views accept grid, marks, crop and tile only")
            capture = invoke(json.dumps({"op": "views", "live": live}), "views")
            frames = {}
            try:
                if not live:
                    if not hasattr(self, "backend"):
                        self.state()
                    if self.cameras:
                        self._plan_views(cam, **settings)
                        frames = super()._look(cam, **settings)
            except (RuntimeError, ValueError, OSError) as exc:
                print("Onboard views unavailable:", exc)
            finally:
                reserve([])
                result = run_sync(capture).to_py()
            if "error" in result:
                raise RuntimeError(result["error"])
            options = {
                k: settings[k] for k in ("grid", "marks", "crop") if k in settings
            }
            extra = {}
            for key, packet in result["views"].items():
                if "error" in packet:
                    print(key, "unavailable:", packet["error"])
                    continue
                extra[key] = camera_frame(packet)
            if settings.get("tile") and extra:
                ensure_package("PIL")
                self._tile({k: f.crop(settings.get("crop")) for k, f in extra.items()})
            else:
                for frame in extra.values():
                    self.look(frame, **options)
            return frames | extra
        if isinstance(cam, CameraFrame):
            crop = settings.get("crop")
            size = cam.rgb.shape[1::-1] if crop is None else crop[2:]
            if len(size) == 2 and min(size) > 0:
                reserve([tuple(map(int, size))], True)
        return super()._look(cam, **settings)

    def camera(self, cam="head", *, crop=None, depth=True, raw=False):
        if cam.startswith("external/"):
            return self.external(cam.split("/", 1)[1], crop=crop)
        if cam.startswith("onboard/"):
            lens = channel_name(cam.split("/", 1)[1])
            if raw and lens in ("left", "right", "head"):
                return super().camera(lens, crop=crop, depth=depth, raw=True)
            return call(
                "onboard",
                channel="environment",
                id=cam.split("/", 1)[1],
                crop=crop,
            )
        return super().camera(cam, crop=crop, depth=depth, raw=raw)

    def onboard(self, name):
        """Read an onboard CameraFrame by channel or lens name. Use frame.rgb for pixels."""
        return call("onboard", channel="environment", id=name)

    def external_cameras(self):
        return call("list", channel="environment")

    def external(self, id, *, crop=None):
        return call("read", channel="environment", id=id, crop=crop)

    def watch_joints(self, names=None):
        names = list(dict.fromkeys(names or ()))
        if names and not set(names) <= (scope.get("s") or self.state()).limits.keys():
            raise ValueError("Use exact joint names from s.limits")
        return call(
            "watch", channel="monitor", kind="joints", names=names, enabled=bool(names)
        )

    def watch_grip(
        self, side, *, window_s=1.0, drop_m=0.002, closed_m=0.002, enabled=True
    ):
        if enabled and (scope.get("s") or self.state()).arms[side]["tool"] != "gripper":
            raise ValueError("Select a mounted gripper")
        return call(
            "watch",
            channel="monitor",
            kind="grip",
            side=side,
            window_s=window_s,
            drop_m=drop_m,
            closed_m=closed_m,
            enabled=enabled,
        )

    def watch_hand(
        self,
        side,
        *,
        fingers=("thumb", "index"),
        window_s=0.8,
        drop_m=0.003,
        error_rad=0.12,
        empty=False,
        enabled=True,
    ):
        if (
            enabled
            and (scope.get("s") or self.state()).arms[side]["tool"] != "wuji_hand2"
        ):
            raise ValueError("Select a mounted Wuji Hand 2")
        return call(
            "watch",
            channel="monitor",
            kind="hand",
            side=side,
            fingers=fingers,
            window_s=window_s,
            drop_m=drop_m,
            error_rad=error_rad,
            empty=empty,
            enabled=enabled,
        )

    def track(self, cam, box, *, threshold=0.65):
        return call(
            "watch",
            channel="monitor",
            kind="track",
            cam=cam,
            box=box,
            threshold=threshold,
            enabled=box is not None,
        )

    def monitor(self, *, timeout=0, history=False):
        return call("monitor", channel="monitor", timeout=timeout, history=history)

    def _action(self, action, args, kwargs):
        if action not in ACTIONS or kwargs.get("dry_run"):
            raise ValueError("Expected motion: " + ", ".join(ACTIONS))
        return getattr(self, action)(*args, **kwargs)

    def launch(self, action, *args, stop_if=None, **kwargs):
        return scheduler.launch(self, action, args, kwargs, stop_if)

    def join(self, *, stop_if=None):
        return scheduler.collect(stop_if=stop_if)

    def interrupt(self):
        return scheduler.collect(interrupt=True)


class Team:
    def peers(self):
        return call("peers", channel="team")

    def broadcast(self, text, image=None):
        return call("broadcast", channel="team", text=text, photo=photo(image))

    def send(self, peer, text, image=None, *, delegate=False):
        return call(
            "send",
            channel="team",
            peer=peer,
            text=text,
            photo=photo(image),
            delegate=delegate,
        )

    def wake(self, peer, text, image=None, *, delegate=True):
        return call(
            "wake",
            channel="team",
            peer=peer,
            text=text,
            photo=photo(image),
            delegate=delegate,
        )

    def sleep(self):
        return call("sleep", channel="team")

    def history(self, peer=None, *, after=0, before=None):
        return call("history", channel="team", peer=peer, after=after, before=before)

    def wait_for(self, after, *, peer=None, timeout=15):
        return call("wait_for", channel="team", peer=peer, after=after, timeout=timeout)


for cls in (SessionRobot, Team):
    for method, function in inspect.getmembers(cls, inspect.isfunction):
        if not method.startswith("_") and method not in ("frame", "resolve_model"):
            setattr(cls, method, traced(function))
display = traced(display)
