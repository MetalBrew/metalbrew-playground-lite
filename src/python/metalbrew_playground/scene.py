"""Shared clock and coordinate frames for Playground Lite SIM."""

from contextlib import ExitStack

from metalbrew_sdk.robot import Pose, _loop

__all__ = ["run", "world_pose", "local_pose"]


def run(robots, step, *, duration=None):
    """Run a synchronized SIM control loop with one state per robot."""
    robots = tuple(robots)
    if not robots or len({robot.instance for robot in robots}) != len(robots):
        raise ValueError("Expected distinct SIM robots")
    for robot in robots:
        robot._simulation()
    with ExitStack() as sessions:
        for robot in robots:
            sessions.enter_context(robot.session())
        _loop(robots, step, duration)


def world_pose(robot, pose):
    """Transform a base-relative Pose into SIM world coordinates."""
    origin, rotation = robot._simulation().base()
    return Pose.from_rotation(
        origin + rotation @ pose.position, rotation @ pose.rotation
    )


def local_pose(robot, pose):
    """Transform a SIM world Pose into this robot's base coordinates."""
    origin, rotation = robot._simulation().base()
    return Pose.from_rotation(
        rotation.T @ (pose.position - origin), rotation.T @ pose.rotation
    )
