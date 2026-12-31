# 场景搭建 / Scene design

Edit robots in playground.json and props in MJCF.
Check inspect_environment for active robot IDs and models.
If robots is absent, include the existing default Cyan when adding a peer.
An empty robots array keeps just the environment.
Specify id, model, pos in metres, quat in wxyz and optional color such as "#9974f5".
A world may omit the embedded robot entirely.
Resolve named props and robot links per instance with nodes.body(id) and nodes.geom(id) in frame callbacks.

After editing scene files in SIM, use scene(action="reload") and verify the result.
Reload recreates the project sandboxes and Python state, retaining files and chat.
For a state-only reset within the same model use simulation(action="reset").
Reset returns the simulated robot to IDLE. Keep the current project and chat active.
Direct script edits are accepted on reload. Do not ask for a second approval or import untrusted scripts.

## Project layout

Reserve scene/ for the standard scene files, including models, assets, home pages, teleop demos
and scene/scripts/ runtime hooks. Keep notebooks in notebooks/, standalone HTML pages and their
local CSS and browser code in panels/<name>/, and Python or Worker JS task scripts in tasks/.
Declare panels in playground.json in sidebar order. The first opens by default.
Read /docs/formats/playground.md and /docs/javascript.md. Use lite.script("tasks/capture.js", args)
from a user action to run async code with deviceBridge in SIM or REAL. Keep all workflow logic in the project.
Verify the panel, links, script output and ZIP round trip.

## Scene physics

Both dynamics (including shared/lift with teleop=false) and workcell run scene/scripts/physics.js.
Keep the model’s mode. Read /examples/A03_parcel/scripts/physics.js and /examples/A03_parcel/scripts/index.js
for working examples. Export initialize(r), reset(r), beforeStep(r), step(r), status(r, out) as needed.
r.model and r.data are the live MuJoCo model and data. Resolve named joints once at initialization.
Report small serializable readings via out or a returned object.
Check inspect_environment().simulation for those readings.
Custom SIM controls are available through scene_command when declared by the active project.
In scene/scripts/index.js, export sceneCommand with description, schema(z) returning Zod Mini fields,
and message(input, status) shared with the panel. The idle SIM sends that message to the physics
extension and returns the new frame status. See /docs/scene.md and /examples/C02_desk_tidy/scripts/index.js.
Idle SIM supports run(language="javascript", code="return data.qpos.slice(0, 6)").
See /docs/javascript.md for live objects, MuJoCo indices, physics hooks and reset behavior.
Use simulation(action="inspect") for joint addresses, qpos and contact pairs.
Inspect actual feedback before attributing a missed target to any particular contact.
Reload, MJCF apply and reset release your own SIM controls. Other tasks must finish first.
Recreate SDK/RUA objects after replacing the model. A full reload starts a fresh Python kernel.
Stop on errors and correct the source before retrying.
In shell, chain dependent commands with && so an earlier failure cannot be masked by the final command.

## Scene coordinates

- Use right-handed metres, Z up. An unrotated robot faces +X with +Y to its left.
  Check its pos and quat before converting base targets to world positions.
  MJCF and frame.poses use wxyz quaternions. Three.js uses quaternion.set(x,y,z,w).
  Visual JSON rotation is intrinsic XYZ in radians.
  MJCF box sizes are half extents, visual JSON and Three.js box sizes are full lengths.
- scene/scripts/visual.js exports initialize(root, invalidate). Import three directly.
  Use root.add(mesh) for world coordinates and return (frame, nodes) => { … } for
  dynamic effects. See /docs/scene.md. A retained view receives frame.reset
  on reload. Retained panels receive context.reset and a fresh context.state.
- observe and visual JSON cameras use Z-up world coordinates.
  Only the outer viewer camera (scene/models/camera.json) uses Three.js Y-up.
  Convert both eye and target from simulation [x,y,z] to viewer [x,z,-y].
  Verify a new layer from the side as well as from above.

Read playground.json, both scene/ui/home_*.html pages and /docs/scene.md.
Use inspect_environment to check the active runtime. Work in the intended project.
Start a new task from a compatible robot base, removing unneeded task content only if authorized.
Keep bindings and visual assets consistent with the remaining objects.
You can create new objects, task scripts, a notebook and both home pages.
Export the project ZIP on request.

- Inspect the SIM first. Use metres, radians, wxyz quaternions, unique body names and box half extents.
  Use a freejoint for a loose object. List /assets/index.json for shared robot components and the table.
  Read or copy a file with read_file or write_file(path=destination, from=source). Store private assets in scene/assets/.
- Put additional objects, lights and cameras inside the objects file's mujoco/worldbody.
  Mesh and texture paths are relative to that file.
  Use collision masks contype=128 and conaffinity=511 for props.
  Check all referenced names after editing constraints. Use scene preview, then apply.
  Apply records the file path in playground.json. Revert clears the active addition.
  Check contacts and settling.
- Keep a single environment in world.xml. Lite assembles shared robots from playground.json.
  Set robots[].effector to gripper (default) or hand for each LV1. LV1 Lift uses grippers.
  Use playground with effector to switch the selected SIM robot. Keep robot.json bindings and scene.gltf in sync with environment edits.
  Use scene reload for full model, config or script changes. Reload waits for the current SIM to restart.
  Check the tool result, then inspect and continue. Recreate Python objects after a full restart.
- Read /docs/scene-home.md and /docs/home.css for the shared HTML classes and search /assets/icons/index.txt
  for IconPark names.
  Use explicit `<i data-icon="Camera"></i>` elements in your HTML.
  Add guide links #chat, #teleop, #teleop/headset (headset setup), #demo (if playground.json specifies a
  recording), #workspace or #file/notebooks/notebook.ipynb to the bilingual pages.
  Use output data-state for frame values and button data-run for user-triggered Python or JS in SIM.
  For custom behavior, see the script hooks and @lite imports in the runtime guide.
  Run only trusted scripts. Keep REAL authorization separate.

For a new part, prefer editable MJCF primitives or a plain triangle OBJ (v and positive 1-based triangle f
rows, comments allowed).
Keep the generator script for parametric work.
In SIM, scene with `{"action":"export_obj","body":"objects/cylinder","path":"scene/models/part.obj"}` extracts
the currently loaded C01 rigid body into a new file.
Use actual body names.
This merges local geometry in metres without world pose, material, texture or collision data.
Edit the copy with Python.
Reference it as `file="part.obj"` in objects.xml, or use a visual node
`{"id":"part","type":"mesh","body":"objects/cylinder","replace":true,"file":"scene/models/part.obj"}` to
replace just the appearance.
Update MJCF separately for contact changes. Keep the original glTF for materials and UVs.
Reload changed sources before extracting.

Use MJCF primitives for simple shapes and plain OBJ for ordinary meshes.
Small CAD sources compile on demand.
For large or frequently reused CAD files call scene with
`{"action":"precompile","source":"scene/models/part.step"}`.
Keep referencing the source.
The matching .lite.obj.gz travels with local exports and is skipped on WorkShop publication.
Regenerate after editing the source.
Retain editable sources and Meshopt glTF for detailed built-in models.
Preserve distinct parts, joint bindings and collision hulls.

For imported geometry, keep the original.
File uploads arrive under tmp/attachments/. For chat images and videos, look up /media/index.jsonl and use write_file with from to copy a requested original into the project. Use a project-relative path and place assets next to objects.xml for
MJCF.
STEP/STP and IGES/IGS are tessellated in the browser in metres, BREP assumes mm, OBJ/STL retain raw units,
static self-contained GLB converts from Y up to Z up.
Check extents and up-axis before placement. Reference CAD directly as a named MJCF mesh or a visual mesh.
To edit triangles run scene with
`{"action":"export_obj","source":"tmp/attachments/part.step","path":"scene/models/part.obj"}`.
This also accepts static GLB, STL or an attributed OBJ. Inspect min/max.
Conversion merges parts, preserves the source frame and discards materials.
Retain separate parts for articulated assemblies.
In ordinary Python, load the original CAD or a plain OBJ via RUA().model(path, scale=1.0).
Match MJCF units. RUA chat does not mount projects.

For a native Three.js layer, write a project .json file. No MJCF required.
Use scene with action preview or apply and that path. Example:

```json
{"nodes":[{"id":"box","type":"box","position":[0.5,0,1],"size":[0.12,0.12,0.12],"color":"#c05040"}],"cameras":[{"id":"top","position":[0.5,0,1.6],"target":[0.5,0,1],"fov":45}]}
```

Z up, XYZ Euler radians.
Nodes accept position, rotation, scale and either parent (earlier node id) or body (existing rigid body name).
Use group, light (intensity), plane [w,h], box [w,d,h], cylinder [radius,height], sphere [radius], mesh
(inline vertices and zero-based triangles as arrays of triples, or file with that JSON, plain triangle OBJ,
CAD, STL or static GLB), glb (file containing embedded GLB).
Materials use color, roughness, metalness. Dimensions are full lengths.
Visuals alone create no collisions. Apply MJCF first for physics, then apply visual JSON to augment it.
Observe with view="top" and save frames for checks via Python.
Revert with a JSON path removes just the visual layer. Revert without a path removes both.

Use a single project source for rendering and fitting.
Example visual node `{"id":"part","type":"mesh","file":"scene/models/part.step","position":[0.5,0,1]}`.
To let RUA fit a known shape, declare `"models":{"part":{"source":"scene/models/part.step"}}` in
playground.json.
Alternatively reference a rigid body via `{"body":"objects/part"}` or a visual subtree via `{"node":"part"}`.
Name one type per shape. Only include approved object-local geometry.
Exclude entire environments and scene answers.
Confirm dimensions with robot.model("part") and see /docs/scene.md for scan cleanup and axes.

Use web_fetch with path to save public images or self-contained GLB files.
Set texture to a project image path on a box, plane, cylinder or sphere.
Use observe(view="top",save="check.png") after apply to verify geometry, framing and lighting.
SIM captures 1920×1080. Pixel coordinates and saved files use this size. resized=false sends the full image to the model.

For a three-ring Hanoi task on C01_tag_pick, copy /assets/hanoi.xml to the project and apply it as MJCF.
The user can then open /RUA for camera-only manipulation.
