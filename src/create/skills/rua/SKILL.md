# RUA 技能 / Robot use (RUA)

Use sensors, not scene inspection. Model descriptions give dimensions, not locations or authority.
SIM enters its working pose on first use. REAL reads do not acquire control.

## Act

- Base metres: +x forward, +y left, +z up.
  Default side='right'. Choose a mounted tool by side from s.arms.
- robot.goto(xyz, speed=.15) keeps orientation. Add by=delta, relative to current TCP if xyz omitted.
  Set quaternion=wxyz or yaw,pitch,roll in degrees (Z-Y-X, positive pitch down).
  robot.arc(center, angle, axis='z') rotates TCP and orientation, right-hand degrees up to 180.
  ONNX KeyIK coordinates the waist and both arms. One target holds the opposite wrist in base coordinates.
  Combine clear travel at default speed. Slow near contact. Avoid a preview per move or a fixed sleep per action.
  Dual targets accept xyz or xyz+wxyz per side and return both measured poses in .tcps.
  Preview uncertain routes with dry_run=True on goto, arc, write or write_chain before committing. Read .ok and .get('why') for the plan and .get('warning') separately.
  When pitch is flexible, preview once with pitch=[90,75,60,45], dry_run=True in task preference order. Check .ok and use the returned scalar .pitch only if it suits the grasp. Keep required angles fixed. A failed intermediate step does not prove the endpoint unreachable. Recheck localization and preview a different approach.
  Compare feasible goto or arc previews using .ik_error[side] (error_m, err_deg) and .duration. These are planning estimates. Verify the result after motion.
  On self-collision rejection, use the named links and segment to change the target or route via a waypoint, then retry.
  Partial feedback limits the check to measured links.
  Previews do not predict prop contact.
- Motion returns .at, .tcp and, when measurable, .get("error_m") and .get("err_deg"). A rejected plan raises ValueError before motion. Try changed candidates locally.
  .ik_error is the planned residual. .at and .error_m are sampled at command completion and may lag. Compare fresh state times after .time before correcting a moving arm. .ok means command completion only.
  Use observations relevant to the goal to report success.
  Reobserve after contact, occlusion, drift or a pose reset. Replan from measured joints and current views.
  For tagged transfers, detect both IDs in the live view. Use geometry for offsets, never for initial XYZ.
  Check grasp width and effort after lifting, relocalize the support, then transfer. If a tag is hidden, change view or use verified visible geometry; never substitute an old pose.
  Before opening, measure the held object relative to its support in one view, using a different camera if occluded. Account for the actual grip offset. For circles, center separation plus object radius and localization uncertainty must fit within the support radius. Correct while held.
  After release and retreat, use successive views to check stability, orientation and full footprint containment, not just center alignment. If placement is off, regrasp and recenter from an accessible side. Avoid pushing toward an edge.
- When s.lift is present, read s.lift["height"] and s.lift["range"] in metres. robot.lift(height) accepts only the absolute stroke in metres and returns the measured height. The lift sets its own speed. The base rises with the lift. For a stationary object, subtract the measured lift increase from its previous base z and reobserve. Repeating the same base xyz after a lift change does not extend reach.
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
  Head pixels shift after rectification. For a smaller view use h=g.resized(640) then robot.look(h,grid=True). Pick pixels in h and pass h to to_world. Keep g for full-resolution tags. Use the same cropped frame for display and geometry.
  z is the observed point height in base metres. If projected coordinates disagree with the scene, verify the plane and use tags or triangulate matched pixels from distinct views before planning.
  robot.to_world(f,xy) uses depth, z=known_plane or pair=(g,uv). robot.to_pixel(xyz,f) projects.
  robot.tags(f,size=.024) maps visible IDs to Pose (.position, .quaternion) by depth or RGB square PnP; size is black border side in metres.
- robot.measure(robot.find(f,at=xy,tolerance=.008)) gives visible center, extent, top and box_xy.
  Also box=(x,y,w,h), mask= or horizontal=True.
  f,mask=robot.segment(f,at=xy) uses SlimSAM; optional box= and exclude=[xy].
- robot.match(f,g,mask=mask) ranks feature pairs by reprojection error.
  robot.triangulate((f,uv),(g,vw)) returns position, error_px, error_m and condition.
  Match the same stationary landmark. Check reprojection in a third view when available.
  robot.locate(local_xyz,(f,uvs),...) fits four or more ordered landmarks.
- robot.models() lists authorized shapes, not observed objects.
  r=robot.pose(f,id,position,quaternion) refines a nearby model origin.
  Inspect residual_px, shift_m and inlier_ratio or robot.outline(g,id,r['pose'],show=True).
  robot.remember('cup-A',id,r) appends to robot.objects for this turn; old poses are historical.
