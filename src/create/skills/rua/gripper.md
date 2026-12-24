## Parallel jaws

- Only on a gripper side. Set side= on gripper, pick_place, goto and arc.
  Use grip='open' or 'close' on goto or arc to overlap jaw travel with arm motion.
- Parallel jaws: robot.gripper('close'), 'open' or width in metres (0–.105). Read .width_m and .effort.
- Prefer a measured width for delicate objects. Check width, motor torque and the wrist image before lifting.
- For a transfer use robot.pick_place(pick,place,clearance=.055) with base TCP xyz and current orientation.
  Compare .stages entries closed, lifted, placed (before opening) and released for width_m and effort.
  When the next move depends on contact, split the transfer into goto and gripper calls with observe().
  For visible tags, use robot.tags(views['head'].calibrated()) and known dimensions.
  Inspect the grasp from a wrist and the destination from the head. Reobserve after release.
