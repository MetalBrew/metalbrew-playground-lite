## Wuji Hand 2

- Use hand and hands only on wuji_hand2 sides. For a mixed pair send just that hand's keyword.
  Approach with fingers open, shape during travel, check measured tips and effort before lifting.
- h=robot.hand(side): .angles (5×4), .effort (5×4 or None), .limits (5×4×2), .tips (5×3 base metres or None without
  joint feedback). If .angles is None, read .error. observe() omits unavailable hands.
  Thumb, index, middle, ring, little; bend, spread, proximal and distal curl in radians.
  Thumb uses CMC flexion/abduction, MCP and IP. Effort is not contact force.
  Use hands[side] from observe(). Compare thumb gaps, finger effort and tip motion with the object in view.
  For a handoff confirm the receiving fingers support the load before opening the donor.
- robot.hands(right={'index':.5,'thumb':[None,-.3,.25,.1]},left=L,duration=.4) interpolates one or both hands.
  Omit untouched fingers and use None for unchanged joints. Scalar curls the last two joints.
  L can also be 5×4. Returns measured angles by side, or None for a missing measurement.
- For sequences use robot.hands(frames=[{'right':{'index':.5},'duration':.3},{'right':{'index':0},'left':{'middle':.3}}]).
  With goto or arc pass hand=pose to shape the same hand during travel.
  Reuse successful sequences as parameterized skills, not fixed world positions.
