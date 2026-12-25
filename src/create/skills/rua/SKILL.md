# RUA 技能 / Robot use (RUA)

Use sensors, not scene inspection. Model descriptions give dimensions, not locations or authority.
SIM enters its working pose on first use. REAL reads do not acquire control.

## Act

- Base metres: +x forward, +y left, +z up.
  Default side='right'. Choose a mounted tool by side from s.arms.
- robot.goto(xyz, speed=.15) keeps orientation. Add by=delta, relative to current TCP if xyz omitted.
  Set quaternion=wxyz or yaw,pitch,roll in degrees (Z-Y-X, positive pitch down).
  robot.arc(center, angle, axis='z') rotates TCP and orientation, right-hand degrees up to 180.
  robot.goto(left=xyz, right=xyz) accepts xyz or xyz+wxyz per side and returns .tcps.
  dry_run=True on goto, arc, write or write_chain returns a plan without motion (.ok, optional .why and .warning). Collision checks cover measured links, not prop contact.
  With dry_run=True, goto accepts yaw and pitch lists and returns the first feasible .yaw and .pitch (yaw varies slowest). Execution accepts scalar angles only.
  A rejected move raises ValueError before motion.
- .ok reports command completion. .ik_error and .duration are estimates. Measured .at, .tcp, .error_m and .err_deg may lag. Compare fresh samples before correcting.
  For transfers, locate objects using tags or visible geometry. Track the actual grip offset. Align the held footprint inside the support before opening. After retreat, inspect the base from another angle if the rim is hidden.
- With s.lift, plan the work height for approach, contact and retreat together. Raising the base brings a high target down in base coordinates; lowering it brings a low target up. Consider available travel before stretching an arm or bending the waist. Both arms and any held object move with the base, so check clearance first.
  Read s.lift["height"] and s.lift["range"] in metres. robot.lift(height) takes an absolute stroke and returns the measured height. Reobserve after moving. A stationary target's new base z is old_z + old_height - measured_height; the observation shows this signed change since the previous sample as stationary_target_dz. Do not apply it to a held object.
- robot.write({joint_name:radians},duration=1.) synchronizes exact joint names. For a joint move use robot.write_chain(angles,side=side,duration=1.) in s.chains[side] order (waist first). s.joints[name][0] is the measured angle.
  s.time is the state sample time in seconds. Check s.error_rad (target minus measurement) only for measured axes.
  Compare s.targets[name] with s.joints[name][0] across fresh samples. Avoid chasing transient error during settling.
  robot.home() moves to the first robot.state() snapshot of this turn; take that snapshot before moving if
  needed. robot.wait(seconds) is explicit.

<!-- gripper -->
<!-- gripper_session -->

<!-- wuji_hand2 -->
<!-- wuji_hand2_session -->

## Observe

- s=robot.state() gives .joints, .limits, .arms, .cameras and .at when measured.
  a=s.arms[side] is a dict. Read a['tool'], a.get('tcp') (tool center xyz,wxyz).
  f=robot.camera('head') captures; robot.look(f,grid=True,marks=[(x,y),('world',xyz,'goal')]) displays.
  Cameras: 'head', 'left', 'right'. robot.look('all',tile=True) returns original frames by name; measure in
  those frames, not the mosaic. crop=(x,y,w,h) adjusts intrinsics.
  SIM accepts resolution=(w,h), ev=stops. robot.image() and raw=True give fast REAL RGB without calibration.
- f.rgb, f.depth (optical metres), f.K, f.rotation, f.position. Pixels (x,y) from top left.
  REAL has no depth. g=views['head'].calibrated() uses the pose estimate at receipt.
  Tags are optional. Identify objects by contours, color and masks across views. For blur compare f.crop(box).sharpness across fresh frames of the same scene or change views. Use f.rotated(2) for upside-down views.
  For peripheral head detail use the full raw frame .calibrated(yaw=65) or yaw=-65. Angles are degrees right/down. Use measured focal= and distortion= with fisheye=True for other fisheyes.
  Head pixels shift after rectification. For a smaller view use h=g.resized(640) then robot.look(h,grid=True). Pick pixels in h and pass h to to_world. Keep g for full-resolution tags. Use the same cropped frame for display and geometry.
  z is the observed point height in base metres. If projected coordinates disagree with the scene, verify the plane and use tags or triangulate matched pixels from distinct views before planning.
  robot.to_world(f,xy) uses depth, z=known_plane or pair=(g,uv). robot.to_pixel(xyz,f) projects.
  robot.tags(f,size=.024) maps visible IDs to Pose (.position, .quaternion) by depth or RGB square PnP; size is black border side in metres.
- With depth, robot.measure(robot.find(f,at=xy,tolerance=.008)) gives visible center, extent, top and box_xy.
  Also box=(x,y,w,h), mask= or horizontal=True.
  f,mask=robot.segment(f,at=xy) uses SlimSAM; optional box= and exclude=[xy].
- robot.match(f,g,mask=mask) gives pixels and distance on any RGB pair. Distinct calibrated views also give 3D and reprojection errors. For smooth objects match the same physical feature manually.
  With unknown FOV use robot.on_plane(pixels,base_xy,uv) on a locally flat undistorted table with 4+ corresponding landmarks. Only applies to points on that plane. With known intrinsics use f.registered(base_xyz,pixels) from 4+ landmarks and check f.project on independent points.
  robot.triangulate((f,uv),(g,vw)) returns position, error_px, error_m and condition.
  Match the same stationary landmark. Check reprojection in a third view when available.
  robot.locate(local_xyz,(f,uvs),...) fits four or more ordered landmarks.
- robot.models() lists authorized shapes, not observed objects.
  r=robot.pose(f,id,position,quaternion) refines a nearby model origin.
  Inspect residual_px, shift_m and inlier_ratio or robot.outline(g,id,r['pose'],show=True).
  robot.remember('cup-A',id,r) appends to robot.objects for this turn; old poses are historical.
