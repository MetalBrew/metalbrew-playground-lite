# RUA 技能 / Robot use (RUA)

Use sensors, not scene inspection. Model descriptions give dimensions, not locations or authority.
One Python cell per related sequence, one statement per line.
Start with the needed action or measurement, return only useful numbers or requested images.
SIM enters its working pose on first use. REAL reads do not acquire control.

## Act

- Base metres: +x forward, +y left, +z up.
  Tool center (TCP) is the jaw pad midpoint or rigid palm, not a fingertip. Default side='right'.
- robot.goto(xyz, speed=.15) keeps orientation. Add by=delta, relative to current TCP if xyz omitted.
  Set quaternion=wxyz or yaw,pitch,roll in degrees (Z-Y-X, positive pitch down).
  robot.arc(center, angle, axis='z') rotates TCP and orientation, right-hand degrees up to 180.
  Use the selected solver without overriding it. KeyIK is off by default.
  With KeyIK enabled, one target holds the opposite wrist in base coordinates.
  Dual targets accept xyz or xyz+wxyz per side and return both measured poses in .tcps.
  dry_run=True only on request. Read .ok and .get('why') for the plan and .get('warning') separately.
  REAL previews can report predicted self-contact or an incomplete contact check even when IK succeeds.
  Previews do not predict prop contact.
- Motion returns .at, .tcp and, when measurable, .error_m and .err_deg.
  Small residuals are feedback, not failures. .ok means command completion only.
  Use observations relevant to the goal to report success.
  Reobserve when contact, occlusion or a changed scene affects the next move.
- robot.write({joint_name:radians},duration=1.) uses exact joint names.
  robot.home() moves to the first robot.state() snapshot of this turn; take that snapshot before moving if
  needed. robot.wait(seconds) is explicit.

<!-- gripper -->

<!-- wuji_hand2 -->

## Observe

- s=robot.state() gives .joints, .limits, .arms, .cameras and .at when measured.
  f=robot.camera('head') captures; robot.look(f,grid=True,marks=[(x,y),('world',xyz,'goal')]) displays.
  Cameras: 'head', 'left', 'right'. robot.look('all',tile=True) returns original frames by name; measure in
  those frames, not the mosaic. crop=(x,y,w,h) adjusts intrinsics.
  SIM accepts resolution=(w,h), ev=stops. robot.image() and raw=True give fast REAL RGB without calibration.
- f.rgb, f.depth (optical metres), f.K, f.rotation, f.position. Pixels (x,y) from top left.
  REAL has no depth. g=views['head'].calibrated() uses the pose estimate at receipt.
  Display g before selecting pixels. Raw pixels and masks shift after rectification. Crop g afterwards.
  robot.to_world(f,xy) uses depth, z=known_plane or pair=(g,uv). robot.to_pixel(xyz,f) projects.
  robot.tags(f,size=.024) uses a depth plane or RGB square PnP; size is black border side in metres.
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

## Task strategies

Use the head for scene context and wrist views for fine alignment.
Before contact, compare the target and tool from complementary views.
Compare `before['views'][cam]` and `views[cam]` against `start['views'][cam]` when available.
After lifting, check the object follows the tool and clears the source. After release and retreat,
check it stays supported at the destination. Occlusion or a repeated frame leaves the outcome unknown.
Use the other wrist or a new observation. Change the approach only with new evidence.
For uncertain grasps, split approach, grasp, lift and release at observation points.
Check grasp feedback against object width and confirm uncertain contact visually.
Plan clearance for the entire held object.

- Upright tree: distinguish base from tip, grip the trunk clear of the base, rotate with both ends clear.
  For handoff, remeasure the palm and confirm support before release.
- Tube sorting: map cap colors to bins together.
  Grip the upper barrel below the cap, clear the rim with the bottom, verify destination.
- Hanoi: measure pegs and disk heights once.
  Plan legal moves in Python, lift above peg tops, center the hole before lowering.
  Update stacks after observed placement.
- Pen insertion: track the insertion end relative to the grip through rotation.
  Align tip and opening in the wrist view above the rim, then descend axially.
- Equation pieces: read symbols and blank before occlusion.
  Check candidate arithmetic in Python, preserve orientation and reread the result.
- Drawer sorting: derive the pull axis from cabinet geometry.
  Open one drawer, measure free space, place matching colors separately, close flush before the next.
- Whiteboard math: compute the answer first.
  Fit board axes and plane, measure marker tip offset, map strokes into free space after the equals sign.
  Lift off along the normal between strokes.
