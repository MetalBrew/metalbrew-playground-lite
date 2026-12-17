import itertools
from functools import partial

import cv2
import numpy as np

FACE_COLORS = {
    "unknown": (150, 160, 175),
    "no_label": (235, 155, 70),
    "label": (80, 235, 220),
    "inferred_label": (220, 130, 245),
}
HAND_COLORS = ((255, 160, 65), (80, 195, 255))
BOX_CORNERS = np.array(tuple(itertools.product((-1, 1), repeat=3)))
BOX_EDGES = tuple(
    (first, second)
    for first, second in itertools.combinations(range(8), 2)
    if np.count_nonzero(BOX_CORNERS[first] != BOX_CORNERS[second]) == 1
)


def video_frame(frame, executor, state):
    calibration = executor.perception.calibration
    depth = np.clip((2.2 - frame.depth) / 1.7 * 255, 0, 255).astype(np.uint8)
    output = np.concatenate((frame.rgb, np.repeat(depth[..., None], 3, axis=-1)))

    project = partial(calibration.project, near=0.01)

    def text(message, point, color=(225, 230, 240), scale=0.43):
        cv2.putText(
            output[:480],
            str(message),
            tuple(map(int, point)),
            cv2.FONT_HERSHEY_SIMPLEX,
            scale,
            color,
            1,
            cv2.LINE_AA,
        )

    def arrow(first, second, color, thickness=2):
        a, b = project((first, second))
        cv2.arrowedLine(output[:480, :640], tuple(a), tuple(b), color, thickness)

    roi = project(
        (
            (0.20, -0.42, 0.803),
            (0.52, -0.42, 0.803),
            (0.52, 0.40, 0.803),
            (0.20, 0.40, 0.803),
        )
    )
    cv2.polylines(output[:480, :640], [roi], True, (70, 185, 225), 1)
    text("RGB-D perception / operation area", (12, 22))
    tracks = sorted(executor.perception.tracks, key=lambda track: -track.center[1])
    for track in tracks:
        color = (85, 235, 130) if track.label_up else (245, 195, 80)
        basis = track.basis
        size = track.body_size if track.kind == "box" else track.size
        vertices = track.center + (BOX_CORNERS * size / 2) @ basis.T
        pixels = project(vertices)
        for first, second in BOX_EDGES:
            cv2.line(
                output[:480, :640],
                tuple(pixels[first]),
                tuple(pixels[second]),
                color,
                1,
                cv2.LINE_AA,
            )
        anchor = np.clip(pixels.min(axis=0), (5, 35), (510, 460))
        status = (
            "DONE"
            if track.label_up
            else "WORK"
            if track.locked
            else track.deferred
            if track.deferred
            else "OCCLUDED"
            if track.kind == "box" and not track.top_visible
            else "NEEDS FLIP"
        )
        text(f"#{track.id} {track.kind} {status}", anchor - (0, 6), color)
        if track.support_z > 0.83:
            text("STACKED", anchor + (0, 10), color, 0.35)
        for axis in range(3) if track.kind == "box" else ():
            for sign, suffix in ((1, "+"), (-1, "-")):
                face = f"{axis}{suffix}"
                face_state = track.faces.get(face, "unknown")
                short = {
                    "unknown": "?",
                    "no_label": "N",
                    "label": "L",
                    "inferred_label": "I",
                }[face_state]
                position = track.center + sign * basis[:, axis] * size[axis] / 2
                pixel = project(position)[0]
                if 8 < pixel[0] < 610 and 30 < pixel[1] < 465:
                    cv2.circle(
                        output[:480], tuple(pixel), 3, FACE_COLORS[face_state], -1
                    )
                    text(
                        f"{face}:{short}",
                        pixel + (4, -3),
                        FACE_COLORS[face_state],
                        0.33,
                    )
        normal = track.label_normal
        label_center = track.label_center
        inferred = False
        if normal is None:
            for face, face_state in track.faces.items():
                if face_state in ("label", "inferred_label"):
                    normal = basis[:, int(face[0])] * (1 if face[1] == "+" else -1)
                    label_center = track.center + normal * size[int(face[0])] / 2
                    inferred = face_state == "inferred_label"
                    break
        if normal is not None:
            if label_center is None:
                label_center = track.center
            pixel = project(label_center)[0]
            if 0 <= pixel[0] < 640 and 0 <= pixel[1] < 480:
                cv2.circle(
                    output[:480],
                    tuple(pixel),
                    7,
                    FACE_COLORS["inferred_label" if inferred else "label"],
                    2,
                )
            arrow(
                label_center,
                label_center + normal * 0.085,
                FACE_COLORS["inferred_label" if inferred else "label"],
            )
    for side, action in enumerate(executor.actions):
        if action is None:
            continue
        color = HAND_COLORS[side]
        shift = action.conveyor_velocity * (
            min(state.time - action.start, action.track_until) - action.prediction_time
        )
        path = [state.tcp[side, :3, 3]] + [
            waypoint.pose[:3, 3] + shift
            for waypoint in action.waypoints[action.phase :]
        ]
        cv2.polylines(output[:480], [project(path)], False, color, 2, cv2.LINE_AA)
        tcp = project(state.tcp[side, :3, 3])[0]
        text(
            f"{'L' if side == 0 else 'R'}: {action.waypoints[action.phase].name}",
            tcp + (6, -10),
            color,
        )
        if action.route:
            text(
                " > ".join(step["action"] for step in action.route),
                tcp + (6, 8),
                color,
                0.35,
            )
        if action.name.startswith("box"):
            contact = action.waypoints[1].pose
            track = next((item for item in tracks if item.id == action.track), None)
            if action.name == "box_yaw" and track is not None:
                edge = contact[:3, 3] + shift
                bottom = edge.copy()
                bottom[2] = track.support_z
                top = bottom.copy()
                top[2] += track.size[2]
                ends = project((bottom, top))
                cv2.line(output[:480], tuple(ends[0]), tuple(ends[1]), (255, 85, 85), 4)
                continue
            direction = contact[:3, 0].copy()
            direction[2] = 0
            direction /= max(np.linalg.norm(direction), 1e-9)
            edge_axis = np.cross((0, 0, 1), direction)
            edge = contact[:3, 3] + shift - contact[:3, 0] * 0.02
            ends = project((edge - edge_axis * 0.045, edge + edge_axis * 0.045))
            cv2.line(output[:480], tuple(ends[0]), tuple(ends[1]), (255, 85, 85), 4)
    return output
