import mujoco
import numpy as np

from core.robots.semi_lv1 import SCENE_XML
from playground_lite.resources.scenes.A01_basic.end_effectors import (
    attach_end_effector,
    prepare_end_effector,
)
from visualization.runtime import load_model

HEAD_CAM = "head_left_camera"
HEAD_CAM2 = "head_right_camera"
WRIST_CAM = "right_wrist_camera"
TABLE_TOP = 0.05
TABLE_POS = (0.35, -0.15)
CUBE_HALF_SIZE = (0.015, 0.015, 0.02)
CUBE_MASS = 0.05
CUBE_POS = (0.30, -0.28, TABLE_TOP + CUBE_HALF_SIZE[2])
YAW_ANGLES = np.linspace(0.0, np.pi / 2, 180, endpoint=False)
YAW_AXES = np.stack((np.cos(YAW_ANGLES), np.sin(YAW_ANGLES)))
YAW_NORMALS = np.stack((-np.sin(YAW_ANGLES), np.cos(YAW_ANGLES)))

CONTACT = {
    "contype": 256,
    "conaffinity": 511,
    "condim": 4,
    "friction": (0.8, 0.01, 0.001),
    "solref": (0.02, 1.0),
    "solimp": (0.9, 0.95, 0.001, 0.5, 2.0),
}


def configure(spec):
    spec.option.timestep = 0.0005
    spec.option.integrator = mujoco.mjtIntegrator.mjINT_IMPLICITFAST
    spec.option.noslip_iterations = 10
    for name in ("left_hand_target", "right_hand_target"):
        spec.delete(spec.body(name))
    table = spec.worldbody.add_body(name="table", pos=(*TABLE_POS, TABLE_TOP - 0.04))
    table.add_geom(
        name="table_top",
        type=mujoco.mjtGeom.mjGEOM_BOX,
        size=(0.20, 0.22, 0.04),
        rgba=(0.82, 0.71, 0.55, 1),
        **CONTACT,
    )
    for index, (x, y) in enumerate(
        ((0.17, 0.20), (-0.17, 0.20), (0.17, -0.20), (-0.17, -0.20))
    ):
        table.add_geom(
            name=f"table_leg{index}",
            type=mujoco.mjtGeom.mjGEOM_CYLINDER,
            pos=(x, y, 0.02 - TABLE_TOP / 2),
            size=(0.02, TABLE_TOP / 2 - 0.02),
            rgba=(0.2, 0.2, 0.2, 1),
            **CONTACT,
        )
    cube = spec.worldbody.add_body(name="cube", pos=CUBE_POS)
    cube.add_freejoint()
    cube.add_geom(
        name="cube_geom",
        type=mujoco.mjtGeom.mjGEOM_BOX,
        pos=(0, 0, 0),
        quat=(1, 0, 0, 0),
        size=CUBE_HALF_SIZE,
        rgba=(0.9, 0.15, 0.15, 1),
        mass=CUBE_MASS,
        contype=256,
        conaffinity=511,
        condim=4,
        priority=2,
        friction=(2.0, 0.01, 0.001),
        margin=0,
        gap=0,
        solref=(0.004, 1.0),
        solimp=(0.95, 0.99, 0.0005, 0.5, 2.0),
    )
    mount, asset = prepare_end_effector(spec, "gripper", "right")
    quaternion = np.zeros(4)
    mujoco.mju_mat2Quat(quaternion, mount[:3, :3].ravel())
    attach_end_effector(
        spec,
        "gripper",
        "right",
        asset,
        quaternion=quaternion,
        position=mount[:3, 3],
    )
    spec.body("right/dm_right_gripper_base").add_site(
        name="grasp_tcp", pos=(0.115, 0.023, 0.0), size=0.004
    )
    spec.add_exclude(
        bodyname1="right_wrist_roll_link",
        bodyname2="right/dm_right_gripper_base",
    )
    spec.actuator("right/dm_right_gripper_drive_joint").gainprm[0] = 3.0
    for geom in spec.geoms:
        if geom.name.startswith("right/") and (geom.contype or geom.conaffinity):
            geom.contype, geom.conaffinity = 64, 385 | 4 | 8 | 16 | 32
            geom.group, geom.condim = 3, 4
            geom.solref = (0.006, 1.0)
            if "finger_collision" in geom.name:
                geom.friction = (2.0, 0.01, 0.001)


def build():
    return load_model(
        SCENE_XML,
        max_hull_vertices=64,
        joint_prefix=("right_", "waist_"),
        configure=configure,
    )


def setup():
    model = build()
    data = mujoco.MjData(model)
    mujoco.mj_forward(model, data)
    site = model.site("grasp_tcp").id
    body = model.site_bodyid[site]
    center = np.mean(
        [
            data.geom_xpos[
                model.geom(f"right/dm_right_gripper_{side}_finger_collision").id
            ]
            for side in ("left", "right")
        ],
        axis=0,
    )
    model.site_pos[site] = data.xmat[body].reshape(3, 3).T @ (center - data.xpos[body])
    mujoco.mj_forward(model, data)
    return model, data


class Camera:
    def __init__(self, model, data, name=HEAD_CAM, width=320, height=240):
        self.data = data
        self.cam_id = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_CAMERA, name)
        if self.cam_id < 0:
            raise ValueError(f"相机 {name} 不存在")
        self.renderer = mujoco.Renderer(model, height=height, width=width)
        fovy = float(model.cam_fovy[self.cam_id])
        self.f = (height / 2) / np.tan(np.radians(fovy) / 2)
        self.cx, self.cy = width / 2, height / 2

    def rgb(self):
        self.renderer.update_scene(self.data, camera=self.cam_id)
        self.frame = self.renderer.render()
        return self.frame

    def depth(self):
        self.renderer.enable_depth_rendering()
        self.renderer.update_scene(self.data, camera=self.cam_id)
        depth = self.renderer.render()
        self.renderer.disable_depth_rendering()
        return depth

    def deproject(self, u, v, z):
        z = np.asarray(z, float)
        ray = np.stack(
            (
                (np.asarray(u, float) - self.cx) * z / self.f,
                -(np.asarray(v, float) - self.cy) * z / self.f,
                -z,
            ),
            axis=-1,
        )
        return (
            self.data.cam_xpos[self.cam_id]
            + ray @ self.data.cam_xmat[self.cam_id].reshape(3, 3).T
        )

    def close(self):
        self.renderer.close()


def red_pixels(rgb, min_area=15):
    r, g, b = (
        rgb[..., 0].astype(np.int16),
        rgb[..., 1].astype(np.int16),
        rgb[..., 2].astype(np.int16),
    )
    mask = (r > 110) & (r - g > 50) & (r - b > 50)
    ys, xs = np.nonzero(mask)
    return None if xs.size < min_area else (xs, ys)


def _edge_yaw(points):
    projected = np.empty((len(points), 16))
    best, yaw = float("inf"), 0.0
    for start in range(0, len(YAW_ANGLES), projected.shape[1]):
        stop = min(start + projected.shape[1], len(YAW_ANGLES))
        block = projected[:, : stop - start]
        np.matmul(points, YAW_AXES[:, start:stop], out=block)
        width = np.ptp(block, axis=0)
        np.matmul(points, YAW_NORMALS[:, start:stop], out=block)
        area = width * np.ptp(block, axis=0)
        index = int(np.argmin(area))
        if area[index] < best:
            best, yaw = area[index], YAW_ANGLES[start + index]
    return float(yaw)


def estimate_cube_pose(cam, min_area=30, edge=3, *, frame=None):
    rgb = cam.rgb() if frame is None else frame
    pixels = red_pixels(rgb, min_area)
    if pixels is None:
        return None
    xs, ys = pixels
    h, w = rgb.shape[:2]
    if (
        xs.min() < edge
        or ys.min() < edge
        or xs.max() > w - 1 - edge
        or ys.max() > h - 1 - edge
    ):
        return None
    depth = cam.depth()
    zs = depth[ys, xs]
    good = np.isfinite(zs) & (0 < zs) & (zs < 10)
    if np.count_nonzero(good) < min_area:
        return None
    xs, ys, zs = xs[good], ys[good], zs[good]
    points = cam.deproject(xs, ys, zs)
    top = points[:, 2] > points[:, 2].max() - 0.006
    top_points = points[top]
    yaw = _edge_yaw(top_points[:, :2])
    axes = np.array(((np.cos(yaw), -np.sin(yaw)), (np.sin(yaw), np.cos(yaw))))
    projected = top_points[:, :2] @ axes
    low, high = projected.min(axis=0), projected.max(axis=0)
    pos = np.empty(3)
    pos[:2] = ((low + high) / 2) @ axes.T
    pos[2] = np.median(top_points[:, 2])
    if not TABLE_TOP - 0.03 < pos[2] < TABLE_TOP + 0.09:
        return None
    return pos, yaw
