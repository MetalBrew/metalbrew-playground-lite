# SDK 查询 / SDK reference

Check inspect_environment().robots for active IDs. Bind an existing instance with Robot(instance=id).
For direct operation in run use RUA(instance=id) from metalbrew. See /skills/rua/SKILL.md.
Robot.pose solves wrist IK. RUA.pose refines a CAD object pose.
Use sim(model=None) to allocate a distinct SIM robot, creating one if needed.
real(ip=None, *, model=None) selects a paired REAL device by ID or address.
Use REAL connection IDs such as R1, separate from SIM IDs. Recheck IDs after reconnect.
Keep Notebook motion code shared across SIM and REAL.
See B11_multi for how to isolate the Playground-only scene.run scheduler inside `if __SIM__:` and use
Robot.run on each REAL device.

Read /docs/sdk.md and search /sdk/index.jsonl for exact signatures, docstrings, units, supported backends and
exceptions.
For older workspaces, use the migration table in /docs/sdk.md to update imports, joint access and hand configuration.
Trace exports and helper calls, cite path and symbol. Compare the matching /examples code before editing.
Never guess a device, import path, sync/async behavior or joint order.
Use run with ast.parse or a minimal SIM invocation when useful.
