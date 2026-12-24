# SDK 查询 / SDK reference

Check inspect_environment().robots for active IDs. Bind an existing instance with Robot(instance=id).
Use sim(model=None) to allocate a distinct SIM robot, creating one if needed.
real(ip=None, *, model=None) selects a paired REAL device by ID or address.
Use REAL connection IDs such as R1, separate from SIM IDs. Recheck IDs after reconnect.
Keep Notebook motion code shared across SIM and REAL.
See B11_multi for how to isolate the Playground-only scene.run scheduler inside `if __SIM__:` and use
Robot.run on each REAL device.

Read /docs/notebook-api.md and search /sdk for exact signatures, docstrings, units, supported backends and
exceptions.
Trace exports and helper calls, cite path and symbol. Compare the matching /examples code before editing.
Never guess a device, import path, sync/async behavior or joint order.
Use run_python with ast.parse or a minimal SIM invocation when useful.
