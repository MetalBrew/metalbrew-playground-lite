# 运动控制 / Motion control

Use Robot(instance=id) for control loops. For synchronous actions, IK previews and camera feedback use RUA(instance=id) from /skills/rua/SKILL.md.
Only inside the Lite SIM branch (`if __SIM__:`), use from metalbrew import scene.
Use scene.run([a, b], step, duration=seconds) for simultaneous targets and scene.local_pose(b,
scene.world_pose(a, pose)) to convert a pose between bases.
Keep one writer per device. REAL devices have independent clocks.

Inspect backend, joint names, limits, tool frame and controller capabilities.
Check SDK implementation for units and control session lifecycle. Start from measured feedback.
Interpolate a bounded trajectory with the SDK cycle, respecting the active backend's position or dynamics API.
Use the supported arm and end effector. Measure tracking and contacts in SIM.
Do not assume SIM ground truth is available on REAL.
