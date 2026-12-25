## Parallel jaws

- The TCP is the jaw pad midpoint. For a cylinder, straddle the axis at mid-body with both pad faces, clear of the table. A top tag is not the grasp center. Open wider than the object and check measured clearance. Use grip= on goto or arc to overlap opening with travel.
- robot.gripper('open',side=side), 'close' or width in metres (0–.105). Close after alignment, not during approach. Read .width_m, .effort and .jaw_state (reached, stationary or unconfirmed). Stationary can mean contact or obstruction.
- Compare opening with object thickness and effort with the unloaded reading. During moves without grip=, compare .delta_width_m and .delta_effort. A shrinking gap with weakening effort suggests slip. Verify a short lift by checking that the object follows and the gap holds. If it slips, lower and recenter deeper on the body before adjusting closure. Respect material and force limits.
