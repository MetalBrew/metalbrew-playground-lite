# RUA 机器人操作 / Robot operation (RUA)

Use Python in `run`. Pick the requested ID from `inspect_environment().robots`, with cameras, depth, IK and models under `rua`. Bind one handle per robot. The toolbar selection stays unchanged.

```python
from metalbrew import RUA
robot = RUA(instance=robot_id)  # default ik="keyik", also "policyik"
s = robot.observe()             # concise output, full state
```

- `s.arms[side]` has tool and available TCP (xyz metres, wxyz). Base axes forward, left, up. Joint angles in radians. Check `s.cameras`, `s.joints`, `s.chains`, `s.limits` and optional `s.lift`. Silent read with `robot.state(hands=True)`.
- `f=robot.look("left",grid=True)`, `robot.look("all",tile=True)`, `robot.look(f,crop=(x,y,w,h),resized=False)`. Use source pixels for `robot.to_world(f,xy)`. `robot.models()` lists CAD IDs. See /skills/vision/SKILL.md.
- The `source_pixel` tool maps a model pixel from the latest `look` rendering at a /media/ path to the source camera and pixel, including crop and tile offsets.
- `p=robot.goto(by=[0,0,.01],side="left",dry_run=True)`. If `p.ok`, check `p.duration`, `robot.measure_pose(p.joints)` or `robot.preview_pose(p.joints,side="left",cam="head")`. Otherwise read `p.why`. Omit dry_run to execute synchronously.
- Also `robot.arc`, `robot.write`, `robot.write_chain`, `robot.keyframes`, `robot.gaze`, `robot.lift`. See /docs/sdk.md and /sdk/index.jsonl for signatures.
<!-- gripper -->
<!-- wuji_hand2 -->
