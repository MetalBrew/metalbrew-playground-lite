from typing import NamedTuple

import numpy as np
from numpy.typing import NDArray

from .layout import (
    HANDLE_TOP,
    LABELS,
    MARKER_LIFT,
    PIECES,
    SLOT_FLOOR,
    SLOT_XY,
    TABLE_Z,
)
from .vision import board, rotation2

PIECE_RADIUS = np.array([0.052, 0.063, 0.060, 0.081, 0.076])
SYMMETRY = (0, 1, 4, 2, 2)
PARKING = np.array(
    [
        (x, side * y)
        for side in (-1, 1)
        for x, y in (
            (0.40, 0.35),
            (0.23, 0.40),
            (0.32, 0.53),
            (0.46, 0.46),
        )
    ]
)
WRIST_TO_JAWS = 0.14625
JAW_OFFSET = 0.023
PATH_PHASES = LABELS["phases"]


def joints_settled(previous, current):
    return np.max(np.abs(current - previous)) <= 2e-4


class Transfer(NamedTuple):
    side: str
    pick: NDArray[np.float64]
    place: NDArray[np.float64]
    height: float
    turn: float
    destination: NDArray[np.float64]
    yaw: float


def slot(tags, i):
    origin, yaw = board(tags)
    xy = origin + rotation2(yaw) @ SLOT_XY[i]
    return np.r_[xy, TABLE_Z + SLOT_FLOOR + MARKER_LIFT], yaw


def free_spots(tags, i):
    origin, yaw = board(tags)
    local = (PARKING - origin) @ rotation2(yaw)
    distance = np.linalg.norm(np.maximum(np.abs(local) - [0.140, 0.200], 0), axis=1)
    clear = distance >= PIECE_RADIUS[i] + 0.012
    for j in range(len(PIECES)):
        if j != i:
            clear &= (
                np.linalg.norm(PARKING - tags[j].position[:2], axis=1)
                >= PIECE_RADIUS[j] + PIECE_RADIUS[i] + 0.014
            )
    available = PARKING[clear]
    if len(available) == 0:
        raise RuntimeError(LABELS["no_space"])
    source = tags[i].position[:2]
    distance = np.linalg.norm(available - source, axis=1)
    crosses_center = available[:, 1] * source[1] < 0
    return [
        np.r_[xy, TABLE_Z + MARKER_LIFT]
        for xy in available[np.lexsort((distance, crosses_center))]
    ]


def wrist_pose(side, jaw, yaw):
    lateral = np.array([-np.sin(yaw), np.cos(yaw), 0.0])
    position = (
        jaw
        + [0, 0, WRIST_TO_JAWS]
        - (JAW_OFFSET if side == "left" else -JAW_OFFSET) * lateral
    )
    c, s = np.cos(yaw / 2), np.sin(yaw / 2)
    quat = np.array([c, -s, c, s]) / np.sqrt(2)
    return np.r_[position, quat]


def above(point, z):
    return np.r_[point[:2], z]


def transfer_options(i, tags, to_tray):
    source, source_yaw, _ = tags[i]
    places = (
        [slot(tags, i)]
        if to_tray
        else [(point, source_yaw) for point in free_spots(tags, i)]
    )
    pick = source - [0, 0, 0.006]
    clearance = max(p.position[2] for p in tags.values()) + 0.070
    for point, desired_yaw in places:
        destination = point + [0, 0, HANDLE_TOP]
        place = destination - [0, 0, 0.0055]
        side = "left" if source[1] + destination[1] > 0 else "right"
        turn = angle_error(i, desired_yaw - source_yaw)
        yield Transfer(side, pick, place, clearance, turn, destination, desired_yaw)


def angle_error(i, angle):
    symmetry = SYMMETRY[i]
    if not symmetry:
        return 0.0
    period = 2 * np.pi / symmetry
    return (angle + period / 2) % period - period / 2


def grasp_options(plan):
    _, pick, place, height, turn, _, _ = plan
    lift, drop = above(pick, height), above(place, height)
    bearing = np.arctan2(*(place - pick)[[1, 0]])
    for yaw in bearing + np.arange(8) * np.pi / 4:
        yield yaw, ((lift, yaw), (pick, yaw), (drop, yaw + turn), (place, yaw + turn))


def vertical(bottom, top, yaw, *, up):
    heights = np.linspace(bottom[2], top, 5)
    return [(above(bottom, z), yaw) for z in (heights[1:] if up else heights[-2::-1])]


def carry(start, end, yaw, turn):
    count = max(
        1,
        int(np.ceil(np.linalg.norm(end - start) / 0.055)),
        int(np.ceil(abs(turn) / 0.25)),
    )
    return [
        (start + u * (end - start), yaw + u * turn)
        for u in np.linspace(0.0, 1.0, count + 1)[1:]
    ]


def choose_grasp(plan, candidates, view, joints):
    yaw, path = min(
        candidates, key=lambda choice: path_cost(view, choice[1], joints, plan.side)
    )
    pick, place, height, turn = plan.pick, plan.place, plan.height, plan.turn
    lift, drop = above(pick, height), above(place, height)
    place_yaw = yaw + turn
    return path[0], (
        vertical(pick, height, yaw, up=False),
        vertical(pick, height, yaw, up=True),
        carry(lift, drop, yaw, turn),
        vertical(place, height, place_yaw, up=False),
        vertical(place, height, place_yaw, up=True),
    )


def path_cost(start, path, joints, side):
    pick_high, pick, place_high, place = path
    changes = np.abs(
        np.diff(
            [start, pick_high, pick, pick_high, place_high, place, place_high, start],
            axis=0,
        )
    )
    secondary = [i for i, name in enumerate(joints) if not name.startswith(side + "_")]
    return (
        np.sum(np.max(changes, axis=1))
        + 0.15 * np.sum(changes)
        + 0.50 * np.sum(changes[:, secondary])
    )


def trajectory(start, targets, speed, dt):
    positions = np.vstack((start, targets))
    changes = np.diff(positions, axis=0)
    durations = np.maximum(dt, 1.5 * np.max(np.abs(changes), axis=1) / speed)
    times = np.r_[0.0, np.cumsum(durations)]
    rates = changes / durations[:, None]
    velocity = np.zeros_like(positions)
    before, after = rates[:-1], rates[1:]
    velocity[1:-1] = np.where(
        before * after > 0,
        np.copysign(np.minimum(np.abs(before), np.abs(after)), before),
        0.0,
    )

    def sample(elapsed):
        if elapsed >= times[-1]:
            return positions[-1]
        i = np.searchsorted(times, elapsed, side="right") - 1
        u = (elapsed - times[i]) / durations[i]
        return (
            positions[i]
            + u * u * (3 - 2 * u) * changes[i]
            + u * (1 - u) * durations[i] * ((1 - u) * velocity[i] - u * velocity[i + 1])
        )

    return times[-1], sample


def at_destination(i, measured, target, yaw, to_tray):
    error = np.linalg.norm(measured.position[:2] - target[:2])
    if not to_tray:
        return error <= 0.018
    height = measured.stereo_height
    return (
        error <= 0.006
        and abs(angle_error(i, measured.yaw - yaw)) <= 0.07
        and height is not None
        and abs(height - target[2]) <= 0.006
    )


def plan_summary(plan, paths):
    arm = LABELS[plan.side]
    pick = ", ".join(f"{value:.3f}" for value in plan.pick)
    place = ", ".join(f"{value:.3f}" for value in plan.place)
    counts = LABELS["separator"].join(
        LABELS["count"].format(phase, len(segment))
        for phase, segment in zip(PATH_PHASES, paths)
    )
    return LABELS["plan"].format(arm, pick, place, counts)
