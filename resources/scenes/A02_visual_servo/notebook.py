from playground_lite.resources.scenes.shared.notebook_worktable import (
    notebook_worktable,
)

CUBE = """
<body name="cube" pos=".57 -.15 .762">
  <freejoint/>
  <geom name="red_cube" type="box" size=".015 .015 .02" mass=".05"
        rgba=".9 .1 .1 1" contype="256" conaffinity="511" condim="4"
        friction="2 .01 .001" solref=".006 1"/>
</body>"""


def visual_servo_scene():
    return notebook_worktable(finish="light_gray", objects=CUBE, object_names=("cube",))
