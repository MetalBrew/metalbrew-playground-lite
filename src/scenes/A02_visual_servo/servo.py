from contextlib import closing

import numpy as np
from IPython.display import Markdown, display
from PIL import Image

from metalbrew_playground import Pose
from metalbrew_playground.geometry import rotation_error
from metalbrew_sdk.eef.gripper import DMGripper


def red_cube(frame, red_min, contrast):
    r, g, b = frame.rgb.astype(np.int16).transpose(2, 0, 1)
    mask = (
        (r > red_min) & (r - g > contrast) & (r - b > contrast) & (frame.depth > 0) & (frame.depth < 10)
    )
    mask[:3] = False
    mask[-3:] = False
    mask[:, :3] = False
    mask[:, -3:] = False
    pixels = np.argwhere(mask)
    if len(pixels) < 12:
        return None
    points = frame.deproject(pixels)
    top = points[points[:, 2] > np.quantile(points[:, 2], 0.95) - 0.006]
    if len(top) < 8:
        return None
    angles = np.linspace(0, np.pi / 2, 180, endpoint=False)
    axes = np.stack((np.cos(angles), np.sin(angles)), axis=1)
    normals = np.stack((-np.sin(angles), np.cos(angles)), axis=1)
    u, v = top[:, :2] @ axes.T, top[:, :2] @ normals.T
    areas = np.ptp(u, axis=0) * np.ptp(v, axis=0)
    index = np.argmin(areas)
    center = (u[:, index].max() + u[:, index].min()) / 2 * axes[index] + (
        v[:, index].max() + v[:, index].min()
    ) / 2 * normals[index]
    return np.r_[center, np.median(top[:, 2])], angles[index]


async def observe(sim, red_min, contrast, *, required=True):
    names = sorted(sim.camera_names, key=lambda name: "right_wrist" not in name)
    for name in names:
        frame = await sim.capture(name)
        estimate = red_cube(frame, red_min, contrast)
        if estimate is not None:
            return estimate, frame
    if required:
        raise RuntimeError("No red cube in view / 相机中未检测到红色方块")
    return None


def show_cube(estimate, frame, label):
    position, yaw = estimate
    display(Markdown(f"**{label}** · `{np.round(position, 4)} m` · {np.degrees(yaw):.1f}°"))
    display(Image.fromarray(frame.rgb))


def grasp_pose(observation, offset, reference):
    position, yaw = observation
    current = np.arctan2(reference[1, 1], reference[0, 1])
    yaw += round((current - yaw) / (np.pi / 2)) * (np.pi / 2)
    c, s = np.cos(yaw), np.sin(yaw)
    return Pose(position + (0, 0, offset), [[0, c, s], [0, s, -c], [-1, 0, 0]])


async def hold(sim, seconds):
    start = sim.snapshot().time
    while sim.running and sim.snapshot().time - start < seconds:
        await sim.step()


async def track(sim, red_min, contrast, *, offset, interval, timeout=12):
    model = sim.model
    state = sim.snapshot()
    start = next_observation = state.time
    desired = model.site_pose("grasp_tcp", state.qpos)
    observation = None
    occluded = False
    while sim.running:
        now = state.time
        if now >= next_observation:
            seen = await observe(sim, red_min, contrast, required=observation is None)
            if seen is None:
                if not occluded:
                    print("Target occluded, using last observation / 目标遮挡，沿用最近观测")
                occluded = True
            else:
                occluded = False
                observation, _ = seen
                desired = grasp_pose(observation, offset, desired.rotation)
            next_observation = now + interval
        await sim.step(model.fit_pose("grasp_tcp", desired, state.qpos))
        state = sim.snapshot()
        current = model.site_pose("grasp_tcp", state.qpos)
        if (
            np.linalg.norm(current.position - desired.position) < 0.003
            and np.linalg.norm(rotation_error(current.rotation, desired.rotation))
            < 0.04
        ):
            return observation
        if now - start > timeout:
            raise RuntimeError("Target not reached / 请检查遮挡或碰撞")
    raise RuntimeError("Tracking interrupted / 跟踪中断")


async def grasp(sim, red_min, contrast, hover, offset, interval):
    with closing(DMGripper("right", None)) as gripper:
        async with sim.session():
            gripper.control_pos(0)
            await hold(sim, 1)
            estimate = await track(sim, red_min, contrast, offset=hover, interval=interval)
            current = sim.model.site_pose("grasp_tcp", sim.snapshot().qpos)
            await sim.move("grasp_tcp", grasp_pose(estimate, offset, current.rotation), duration=2)
            gripper.control_pos(1.05)
            await hold(sim, 1.5)
            await lift_after_contact(sim, height=0.1)


async def lift_after_contact(sim, height):
    contacts = {
        geom
        for first, second, force in sim.contacts()
        if force > 0.01 and "cube" in first + second
        for geom in (first, second)
    }
    if not all(
        any(f"right_gripper_{side}_finger" in geom for geom in contacts)
        for side in ("left", "right")
    ):
        raise RuntimeError("Missing two-finger contact / 没有形成双指接触")
    raised = sim.model.site_pose("grasp_tcp", sim.snapshot().qpos)
    raised.position[2] += height
    await sim.move("grasp_tcp", raised, duration=2)
    await hold(sim, 2)