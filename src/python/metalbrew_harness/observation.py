"""Shared sampling for control loops and foreground observations."""

import math
from collections import deque

import numpy as np
from metalbrew_sdk.rua import Result

from . import bridge
from .bridge import channel_name, scope

history = deque(maxlen=10)


def brief(value, digits=5):
    if isinstance(value, dict):
        return {k: brief(v, digits) for k, v in value.items()}
    if isinstance(value, list):
        return [brief(v, digits) for v in value]
    return round(value, digits) if isinstance(value, float) else value


class Snapshot(Result):
    def __getattr__(self, name):
        if name not in self and self["s"] is not None and name in self["s"]:
            return self["s"][name]
        return super().__getattr__(name)


reported = {}


def changed(key, value, tolerance=0):
    old = reported.get(key)
    if key in reported:
        if old is None or value is None:
            if old is value:
                return False
        elif tolerance:
            if np.max(np.abs(np.subtract(value, old))) < tolerance:
                return False
        elif old == value:
            return False
    reported[key] = value
    return True


def report_state(state, detail):
    full = detail == "full" or not reported
    if full:
        reported.clear()
    print("state t_s", state.time, "full" if full else "changes")
    if changed("devices", (state.capabilities, state.cameras)):
        print(state.capabilities, state.cameras)
    if full:
        print("waist+arm order", state.chains)
        for side, names in state.chains.items():
            print(side, "limits rad", brief([state.limits[n] for n in names]))
        if "posture" in state:
            print("FK", brief(state.posture))
    if "lift" in state:
        height = state.lift["height"]
        if changed("lift", height, 0.001):
            print("lift (m)", brief(state.lift if full else height))
    angles = {}
    for name in state.limits:
        q = state.joints.get(name, (None,))[0]
        if changed(name, q, math.radians(0.5)):
            angles[name] = q
    if angles:
        print("joints rad", brief(angles, 4))
    errors = {k: round(v, 3) for k, v in state.error_rad.items() if abs(v) >= 0.01}
    if changed("errors", errors) and (errors or not full):
        print("target - measured rad", errors)
    missing = sorted(state.targets.keys() - state.error_rad.keys())
    if changed("missing", missing) and (missing or not full):
        print("missing feedback", missing)
    for side, arm in state.arms.items():
        summary = {}
        status = {k: v for k, v in arm.items() if k not in ("tcp", "width_m", "effort")}
        if changed((side, "status"), status):
            summary.update(status)
        tcp = arm.get("tcp")
        key = (side, "tcp")
        old = reported.get(key)
        if tcp is None or old is None:
            moved_tcp = tcp != old
        else:
            moved_tcp = np.linalg.norm(np.subtract(tcp[:3], old[:3])) >= 0.002 or abs(
                np.dot(tcp[3:], old[3:])
            ) < math.cos(math.radians(0.5))
        if moved_tcp:
            summary["tcp"] = reported[key] = tcp
        for field, threshold in (("width_m", 0.0005), ("effort", 0.05)):
            if field in arm and changed((side, field), arm[field], threshold):
                summary[field] = arm[field]
        if summary:
            print(side, brief(summary, 5))
        if arm["tool"] != "wuji_hand2":
            continue
        hand = state.hands.get(side)
        if hand is None or hand.angles is None:
            if changed((side, "angles"), None):
                print(side, "hand unavailable", hand and hand.error)
            continue
        summary = {}
        key = (side, "angles")
        prior = reported.get(key)
        if changed(key, hand.angles, math.radians(0.5)):
            if prior is None:
                summary["angles"] = hand.angles.round(3).tolist()
            else:
                delta = np.abs(hand.angles - prior).max(axis=1)
                summary["max_delta_rad"] = delta.round(3).tolist()
        peak = None if hand.effort is None else np.abs(hand.effort).max(axis=1)
        if changed((side, "peak"), peak, 0.025):
            summary["peak_effort"] = None if peak is None else peak.round(3).tolist()
        gaps = None if hand.gaps is None else np.fromiter(hand.gaps.values(), float)
        if changed((side, "gaps"), gaps, 0.0005):
            summary["thumb_gaps_m"] = None if gaps is None else gaps.round(4).tolist()
        if full and hand.tips is not None:
            summary["pinch_center"] = hand.pinch_center.round(4).tolist()
            summary["tripod_center"] = hand.tripod_center.round(4).tolist()
        opposition = hand.watch and hand.watch.get("opposition")
        if changed((side, "opposition"), opposition) and (opposition or not full):
            summary["opposition"] = opposition
        if summary:
            print(side, "hand", summary)


def sample(robot, cam=None):
    token = bridge.observing.set(True)
    try:
        state = robot.state(hands=True)
    finally:
        bridge.observing.reset(token)
    hands = {
        side: hand for side, hand in state.hands.items() if hand.angles is not None
    }
    for hand in hands.values():
        tips = hand.tips
        hand.update(gaps=None, pinch_center=None, tripod_center=None)
        if tips is not None:
            gaps = np.linalg.norm(tips[1:] - tips[0], axis=1)
            hand.update(
                gaps=dict(
                    zip(("index", "middle", "ring", "little"), gaps, strict=True)
                ),
                pinch_center=tips[:2].mean(axis=0),
                tripod_center=tips[:3].mean(axis=0),
            )
    views = {}
    if cam is not None:
        channel = channel_name(cam)
        views[cam] = robot.camera(channel, raw=channel == "head")
    return Snapshot(s=state, views=views, hands=hands)


def observe(cam="all", crop=None, *, resized=None, detail="brief"):
    """Refresh full snapshots. Silent reads default to state only."""
    if bridge.background.get():
        raise ValueError("Use the policy snapshot for background observations")
    if detail not in ("brief", "full", "silent"):
        raise ValueError("Expected detail='brief', 'full' or 'silent'")
    robot = scope["robot"]
    before = history[-1] if history else Snapshot(s=None, views={}, hands={})
    snapshot = sample(robot, cam if detail == "silent" and cam != "all" else None)
    state = snapshot.s
    bridge.moved = False
    scope.update(snapshot, f=snapshot.views.get(cam), before=before)
    history.append(snapshot)
    scope["history"] = tuple(history)
    scope.setdefault("start", snapshot)
    if detail == "silent":
        return
    report_state(state, detail)
    if cam is not None:
        try:
            if cam == "all":
                if crop is not None:
                    raise ValueError("Select a camera for crop")
                views = robot.look("all", tile=True, raw=True, resized=resized)
            else:
                channel = channel_name(cam)
                robot._plan_views(channel, crop=crop)
                frame = robot.camera(channel, raw=channel == "head")
                views = {cam: frame}
                robot.look(frame, crop=crop, resized=resized)
                if crop is not None:
                    print(cam, "ROI xywh", crop)
        except (RuntimeError, ValueError, OSError) as exc:
            print("Views unavailable:", exc)
        else:
            scope["views"].update(views)
            first = next(iter(views), None)
            scope["f"] = views.get(first)
            if cam == "all" and robot.backend == "real":
                missing = state.cameras.keys() - views.keys()
                if missing:
                    print("Missing current views", sorted(missing), "f source", first)
            for key, frame in views.items():
                prior = before["views"].get(key)
                if (
                    prior is None
                    or prior.rgb.shape != frame.rgb.shape
                    or prior.sync != frame.sync
                ):
                    print(key, frame.rgb.shape[1::-1], frame.sync)
