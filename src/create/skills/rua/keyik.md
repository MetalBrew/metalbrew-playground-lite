- robot.goto(xyz, speed=.15) keeps orientation. Add by=delta, relative to current TCP if xyz omitted. Set quaternion=wxyz or yaw,pitch,roll in degrees (Z-Y-X, positive pitch down).
  robot.arc(center, angle, axis='z') rotates TCP and orientation, right-hand degrees up to 180. On gripper sides grip= overlaps opening with travel.
  robot.goto(left=xyz, right=xyz) accepts xyz or xyz+wxyz per side and returns .tcps.
  dry_run=True returns a plan without motion. With dry_run=True, goto accepts yaw and pitch lists and returns the first feasible .yaw and .pitch (yaw varies slowest). Execution accepts scalar angles only. A rejected move raises ValueError before motion.
  .ok reports command completion. .ik_error and .duration are estimates. Measured .at, .tcp, .error_m and .err_deg may lag. Compare fresh samples before correcting.
