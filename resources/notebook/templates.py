"""Export the same compact robot spec used by the browser, without visual assets."""

from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

import mujoco

from playground_lite.resources.models import export as models
from playground_lite.resources.notebook import model as lift

root = Path(__file__).resolve().parents[2]
target = root / "src/notebook/templates"
target.mkdir(exist_ok=True)


def template(model, name):
    with TemporaryDirectory() as temp:
        compiled, spec = models.compact(model, Path(temp) / "robot.mjb")
        tree = ET.fromstring(spec.to_xml())
        for key in ("meshdir", "texturedir", "assetdir"):
            tree.find("compiler").attrib.pop(key, None)
        xml = ET.tostring(tree, encoding="unicode")
        check = mujoco.MjModel.from_xml_string(xml)
        assert (check.nq, check.ngeom) == (compiled.nq, compiled.ngeom)
        (target / f"{name}.xml").write_text(xml)


if __name__ == "__main__":
    template(lift.create_model()[0], "lift")
    mujoco.MjSpec.compile = models.capture_spec
    for name, factory in [
        ("table", models.TagPick),
        ("hand", models.BasicOperationScene),
    ]:
        scene = factory() if name == "table" else factory(grippers=False)
        try:
            offset = getattr(scene, "wrist_home_offset", None)
            if scene.grippers:
                offset = getattr(scene, "gripper_home_offset", offset or (0, 0, 0))
            if offset is not None:
                models.align_wrist_home(scene, offset)
            template(scene.model, name)
        finally:
            scene.close()
