## Wuji Hand 2

- Use only on wuji_hand2 sides. The TCP is the rigid palm. Palm axes: +X toward thumb, −Z along extended fingers, +Y out of right palm, −Y out of left.
- p=robot.hand_pose("pinch",side=side,amount=.65) returns 5×4 radians without moving.
  Choose open, relax, pinch, tripod, lateral, wrap, sphere, hook, point or fist. amount 0–1 scales from straight to full (default).
  Instead of amount, gap_m=.035 solves thumb-index tip distance along the chosen shape. This is site spacing, not object clearance.
  Adjust fan spread=0.2 or override individual fingers, e.g. index=dict(bend=.6,curl=.3,spread=-.1), thumb=dict(oppose=.8,curl=.4). Bend/curl/oppose 0–1, spread −1 to 1 (negative finger spread toward thumb).
- g=robot.hand_geometry(side,p) predicts .tips (base), .local_tips (palm), .palm, .palm_normal, .finger_direction and .gaps["index"] etc in metres. Omit p for measured angles.
- robot.hands(right=p,duration=.35) or left= or both. Use frames=[dict(right=p,duration=.3),dict(left=L,right=R,duration=.4)] for a timed sequence.
  Exact partial poses work too: right={"index":.5,"thumb":[None,-.3,.25,.1]}. Scalar sets last two joints. None and omitted joints stay unchanged.
  In mixed installations send gripper and hand actions separately.
- h=robot.hand(side) gives .angles, .effort (5×4 or None), .limits (5×4×2), .tips (5×3 base metres or None), .error if unavailable.
  Thumb, index, middle, ring, little. Bend, spread, proximal and distal curl. Thumb CMC flexion/abduction, MCP and IP.
  Predicted geometry can differ from the measured pose under load or gravity. For precise spacing measure again and adjust gap_m by the observed error.
  Check measured gaps, effort and vision for support before lifting or releasing a handoff. Effort is not contact force.
