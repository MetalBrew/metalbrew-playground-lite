"""Use the S8 lift at fixed travel in recorded scenes without changing joint indices."""

from xml.etree import ElementTree

import mujoco
import numpy as np

from core.robots import semi_lv1_lift


def mount_lift(spec):
    base = spec.body("base_link")
    xml = ElementTree.parse(semi_lv1_lift.MODEL_XML)
    mast = xml.find("worldbody/body")
    carriage = mast.find("body")
    colors = {
        m.get("name"): np.fromstring(m.get("rgba"), sep=" ")
        for m in xml.findall("asset/material")
    }
    stroke = np.fromstring(carriage.find("joint").get("range"), sep=" ")
    top = float(carriage.find("frame").get("pos").split()[-1])
    travel = base.pos[2] - top - float(carriage.get("pos").split()[-1])
    stand = travel - np.clip(travel, *stroke)
    for body, z in [(mast, stand - base.pos[2]), (carriage, -top)]:
        for geom in body.findall("geom"):
            base.add_geom(
                name=geom.get("name"),
                type=mujoco.mjtGeom.mjGEOM_BOX,
                size=np.fromstring(geom.get("size"), sep=" "),
                pos=np.fromstring(geom.get("pos", "0 0 0"), sep=" ") + [0, 0, z],
                rgba=colors[geom.get("material")],
                contype=0,
                conaffinity=0,
                mass=0,
            )
    if stand > 0:
        base.add_geom(
            name="lift_plinth",
            type=mujoco.mjtGeom.mjGEOM_BOX,
            size=(0.075, 0.115, stand / 2),
            pos=(0, 0, stand / 2 - base.pos[2]),
            rgba=colors["carriage_mat"],
            contype=0,
            conaffinity=0,
            mass=0,
        )
