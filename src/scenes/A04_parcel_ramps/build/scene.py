from math import atan2, cos, hypot, sin
from typing import ClassVar

import mujoco
import numpy as np

from ...shared.build.basket import BasketModel
from ...shared.build.parcels import ParcelWorkstation
from ...shared.build.worktable import TABLE_CONTACT

CENTER_X = 0.45
FEED = {"position": (CENTER_X, 0.83, 1.29), "interval": 5, "returnHeight": 0.32}


def add_station(spec):
    spec.add_material(name="worktable_wood", rgba=(0.62, 0.46, 0.32, 1), roughness=0.65)

    def plank(name, position, dimensions, pitch=0, friction=0.9):
        spec.worldbody.add_geom(
            name=name,
            type=mujoco.mjtGeom.mjGEOM_BOX,
            pos=position,
            size=np.array(dimensions) / 2,
            quat=(cos(pitch / 2), sin(pitch / 2), 0, 0),
            material="worktable_wood",
            **{**TABLE_CONTACT, "priority": 1, "friction": (friction, 0.005, 0.0001)},
        )

    def deck(name, low_y, low_z, high_y, high_z, width, thickness, friction):
        pitch = atan2(high_z - low_z, high_y - low_y)
        span = hypot(high_y - low_y, high_z - low_z)
        normal = np.array((0, -sin(pitch), cos(pitch)))
        center = np.array((CENTER_X, (low_y + high_y) / 2, (low_z + high_z) / 2))
        plank(
            name,
            center - normal * thickness / 2,
            (width, span, thickness),
            pitch,
            friction,
        )
        if pitch:
            for sign in (-1, 1):
                edge = center + normal * 0.021
                edge[0] += sign * (width - 0.013) / 2
                plank(
                    f"{name}_guide_{sign}", edge, (0.013, span, 0.042), pitch, friction
                )

    deck("worktop", -0.34, 0.735, 0.34, 0.735, 0.48, 0.033, 1.05)
    deck("infeed", 0.28, 0.785, 0.96, 1.24, 0.39, 0.024, 0.23)
    deck("discharge", -0.85, 0.36, -0.34, 0.735, 0.39, 0.024, 0.18)
    for pair, (y, height) in enumerate(
        ((-0.60, 0.514), (-0.29, 0.702), (0.29, 0.702), (0.91, 1.173))
    ):
        for sign in (-1, 1):
            plank(
                f"leg_{pair}_{sign}",
                (CENTER_X + sign * 0.16, y, height / 2),
                (0.043, 0.043, height),
            )

    BasketModel(spec).shopping_basket()
    body = spec.body("shopping_basket")
    body.pos = (CENTER_X, -1.03, 0)
    scale = 2.45
    for geom in body.geoms:
        geom.pos *= scale
        if geom.type != mujoco.mjtGeom.mjGEOM_MESH:
            geom.size *= scale
        if np.isfinite(geom.fromto).all():
            geom.fromto *= scale
    for name in {geom.meshname for geom in body.geoms if geom.meshname}:
        spec.mesh(name).scale *= scale


class ParcelRampScene(ParcelWorkstation):
    camera: ClassVar = {
        "position": [-1.45, 2.50, 0.75],
        "target": [0.46, 0.68, 0.14],
    }

    def export_metadata(self):
        return {**super().export_metadata(), "parcel_feed": self.parcel_feed}

    title = "Gravity parcel sorting"
    parcel_feed = FEED
    gripper_home_offset = (-0.06, 0, 0.15)

    def __init__(self, *, seed=7, grippers=True):
        super().__init__(seed=seed, layout=add_station, parking_y=6, grippers=grippers)
        self.rng = np.random.default_rng(self.seed)
        self.last_release = np.empty(len(self.objects))
        self.reset_parcels()

    def reset_parcels(self):
        self.place(
            self.moving_bodies, self.object_q, self.object_v, self.home[self.object_q]
        )
        self.last_release.fill(-np.inf)
        mujoco.mj_forward(self.model, self.data)
        self.next_spawn = self.data.time
        self.logistics()
        mujoco.mj_forward(self.model, self.data)

    def reset(self):
        super().reset()
        self.reset_parcels()

    def logistics(self):
        if self.data.time < self.next_spawn:
            return
        self.next_spawn = self.data.time + FEED["interval"]
        heights = self.data.xpos[self.objects, 2].copy()
        for index in self.soft_indices:
            heights[index] = self.data.flexvert_xpos[
                self.vertex_slices[index], 2
            ].mean()
        candidates = np.flatnonzero(heights < FEED["returnHeight"])
        if not len(candidates):
            candidates = np.flatnonzero(self.last_release == self.last_release.min())
        index = self.rng.choice(candidates)
        yaw = self.rng.uniform(-np.pi, np.pi)
        self._place(index, (*FEED["position"], cos(yaw / 2), 0, 0, sin(yaw / 2)))
        self.last_release[index] = self.data.time


create_scene = ParcelRampScene
