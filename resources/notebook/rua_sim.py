"""Run the isolated Python harness against C01, C02 (--desk) or B08 on a local Vite dev server."""

import os
import sys
from math import dist
from pathlib import Path

from playwright.sync_api import sync_playwright


def exercise(page):
    port = int(os.getenv("VITE_PORT", "5173"))
    page.route_web_socket("**/*", lambda ws: None)
    page.add_init_script("performance.setResourceTimingBufferSize(5000)")
    hand = "--hand" in sys.argv
    motion = "--motion" in sys.argv
    capabilities = "--capabilities" in sys.argv
    desk = motion or capabilities or "--desk" in sys.argv
    scene = "C02_desk_tidy" if desk else "B08_hand" if hand else "C01_tag_pick"
    page.goto(
        f"http://127.0.0.1:{port}/?lang=zh&scene={scene}",
        wait_until="domcontentloaded",
    )
    page.wait_for_selector(".cr-nav", timeout=150000)
    page.evaluate("""async () => {
        const module = performance.getEntriesByType('resource').find(e => e.name.includes('/src/create/host.js'));
        window.host = await import(module.name);
    }""")
    page.wait_for_function("() => !!host.runtime()?.status().ready", timeout=150000)
    if desk and not (motion or capabilities):
        page.evaluate("""async () => {
            const rt = host.runtime();
            const message = await rt.sceneCommand.message({action:'scatter', seed:1730});
            await rt.lab({action:'scene_command', message});
        }""")
        page.wait_for_function("host.runtime().status().simulation.deskSeed === 1730")
    tower = "--hanoi" in sys.argv
    page.evaluate(
        """async ([tower,scene,limited]) => {
        const rt = host.runtime();
        if (rt.status().backend !== 'sim' || rt.project.id !== scene) throw Error('SIM required');
        if (rt.status().simulation.robot.state !== 'IDLE') throw Error('Expected IDLE before the task');
        if (tower) {
            const { scene } = await import('/src/workspace/scene.js');
            const { reference } = await import('/src/create/tree.js');
            rt.project.write('hanoi.xml', reference.get('/assets/hanoi.xml'), 'agent');
            await scene(rt, {action:'apply', path:'hanoi.xml'}, new AbortController().signal);
        }
        const { conversations, ruaId } = await import(performance.getEntriesByType('resource').find(e => e.name.includes('/src/create/storage.js')).name);
        const chat = conversations.get(ruaId('Cyan'));
        chat.robots = new Map();
        const signal = new AbortController().signal;
        const scoped = await host.readyRuntime(rt.project.id, signal, chat);
        const {turnCapabilities} = await import('/src/workspace/rua-capabilities.js');
        const config = { ...rt.entry.config, ruaCapabilities: { Cyan: limited ? {
            cameras: {left:{depth:false},right:{enabled:false}},
            ik:"off", team:false, recording:false, autoObserve:false, gripDetection:false, models:{coffee:false},
        } : {} } };
        const options = turnCapabilities(config, chat.binding.id, rt.cameraNodes);
        const {createHarness} = await import('/src/create/rua/harness.js');
        window.h = createHarness(scoped, signal, chat.binding, {capabilities:options});
        window.endTask = () => { h.close(); rt.endAgentTask(signal); };
    }""",
        [tower, scene, capabilities],
    )

    def run(code, *, success=True):
        ok, output = page.evaluate(
            """async code => {
            const { success, output } = await h.python({code});
            return [success, output];
        }""",
            code,
        )
        if ok != success:
            raise AssertionError(output)
        return output

    run("from js import fetch", success=False)
    run("robot.request('state')", success=False)

    page.evaluate(r"""() => {
        window.prefix = 'display(np.zeros((8, 8, 3), dtype=np.uint8))\n';
        window.streamed = [];
        window.progress = Object.assign(() => {}, { frame: frame => streamed.push(frame.shared) });
        h.stream(prefix, progress);
    }""")
    page.wait_for_function("streamed.length > 0")
    assert page.evaluate("""async () => {
        const result = await h.python({code: prefix + 'print("done")'}, progress);
        return [result.success, result.output.trim().endsWith("done"), streamed, result.framesForChat.map(f => f.shared)];
    }""") == [True, True, [True], [True]]
    if capabilities:
        run("""observe()
assert start.s is start["s"] and start.arms is s.arms and start.views is views
assert robot.onboard("left").rgb.shape == robot.camera("left_wrist_camera").rgb.shape
assert "recording" not in robot.environment() and "review" not in dir(robot) and "recording" not in dir(robot)
assert set(s.cameras) == {"left", "head"} and set(views) == set(s.cameras)
assert not s.cameras["left"]["depth"] and views["left"].depth is None
assert robot.camera("left", depth=True).depth is None
assert set(robot.look("all", live=True)) == {"head", "left_wrist_camera"}
assert not any(m["id"] == "coffee" for m in robot.models())
assert robot.model("flask")["id"] == "flask"
observe(None)
assert before.s is history[-2].s and before.hands is start.hands
count = len(history)""")
        run('''def adjust(obs,last):
    assert last is None and not obs.views
    return "gripper",dict(opening="open",side="left")
try:
    control(lambda obs,last:robot.gripper("close",side="left"),steps=1)
except ValueError as e:
    assert "Return the action" in str(e)
else:
    raise ValueError("Policy moved directly")
loop=control(adjust,steps=1)
assert loop.reason=="limit" and loop.steps==1 and loop.last.result.width_m>.05
assert loop.last.action_ms>0 and loop.last.decision_ms>=0 and loop.last.sample_ms>0
def staged(obs):
    for i in range(2):
        obs,last=yield "adjust","gripper",dict(opening="open",side="left")
    return last.result.width_m
robot.launch("control",staged,steps=2)''')
        run('''done=robot.join()
r=done.result
assert done.motion=="completed" and r.reason=="stop" and r.outcome>.05
assert r.steps==r.stages[0].steps==2 and r.stages[0].elapsed_ms>0
assert len(history)==count''')
        prefix = 'robot.gripper("open", side="left")\n'
        page.evaluate("code => h.stream(code)", prefix)
        error = run(prefix + 'robot.onboard("right")\ncount = 0', success=False)
        assert "completed" in error and "line 2" in error and "frame.rgb" in error and "<exec>" not in error, error
        run("assert len(history) == count")
        assert ".keys()" in run("s.__dict__", success=False)
        run("""joint = 'right_shoulder_roll_joint'
preview = robot.write({joint: robot.state().joints[joint][0]}, dry_run=True)
assert preview.ok and joint in preview.joints, preview""")
        for code in (
            "robot.goto(by=[0,0,.01], dry_run=True)",
            "robot.arc([0,0,0], 5, dry_run=True)",
        ):
            error = run(code, success=False)
            assert "requires IK" in error, error
        for code in (
            "robot.camera('right')",
            "robot.onboard('right_wrist_camera')",
            "robot.track('right',(1,1,2,2))",
            "robot.watch_grip('left')",
            "robot.model('coffee')",
            "team.peers()",
        ):
            run(code, success=False)
        page.evaluate("endTask()")
        print("C02 passed. Per-camera access, depth, CAD, grip, observation and team settings.")
        return
    if motion:
        run("""observe(None)
p = robot.measure_pose()
turn = robot.goto([.40,-.25,.15],yaw=130,pitch=25,roll=0,dry_run=True)
assert turn.ok and turn.duration < 5 and turn.timing["joint_limited"] > 0, turn
assert "elbows_m" in s.posture
assert not s.cameras["head"]["depth"] and s.cameras["left"]["depth"]
assert all(0 <= v <= 1 for v in p.arm_ratio.values())
overlay=robot.preview_pose({"left_elbow_joint": -.4},side="left",cam="head")
assert "jaw_a" in overlay.xyz["candidate"]
for side in ("left", "right", "between"):
    g = robot.gaze(side, dry_run=True)
    assert g.ok and g.aim_error_deg < 1, g
    assert set(g.joints) == {"head_yaw_joint", "head_pitch_joint"}
robot.gaze("left")
p = robot.measure_pose()
ray = np.subtract(p.landmarks["left_tcp"], p.eye)
assert np.dot(ray/np.linalg.norm(ray), p.view) > .995, p
q = s.joints["left_elbow_joint"][0]
path = [[.4, {"left_elbow_joint":q-.12}], [.8, {"left_elbow_joint":q-.04}]]
assert not robot.keyframes(path[::-1], dry_run=True).ok
assert not robot.keyframes([[.2,{"left_elbow_joint":20}]], dry_run=True).ok
blocked = robot.keyframes([[1,{"left_shoulder_roll_joint":-1.0}]],dry_run=True)
assert not blocked.ok and "Self-collision" in blocked.why, blocked
plan = robot.keyframes(path, dry_run=True)
assert plan.ok and plan.posture["largest_joint"] == "left_elbow_joint", plan
assert robot.recording()["active"]
actual = robot.keyframes(path).actual
assert abs(actual["left_elbow_joint"] - q + .04) < .02
r = robot.goto(by=[0,0,.015], side="left", dry_run=True)
assert r.ok and "posture" in r, r
assert robot.goto(by=[0,0,.015],side="left",profile="gentle",dry_run=True).duration > r.duration
assert robot.goto(by=[0,0,.015], side="left").error_m < .01
robot.gripper(.08, side="left")
observe(None)""")
        run("""info = robot.recording()
assert info["samples"] > 0 and set(info["cameras"]) == {"head","left","right"}, info
assert [a["op"] for a in info["actions"]][-3:] == ["keyframes","goto","gripper"], info
r = robot.review(action=info["actions"][-3]["id"],cam=["left","head"],width=192)
assert {row["cam"] for row in r.frames} == {"left","head"} and len(r.images) <= 12, info
assert all("left" in row and "right" in row and abs(row["time"]-r.anchor-row["t"]) < .001 for row in r.curve)
assert all(im.shape == (108,192,3) for im in r.images)
for name, stats in r.coverage.items():
    times = [row["time"] for row in r.frames if row["cam"] == name]
    assert (stats["selected_first"], stats["selected_last"]) == (min(times), max(times))
assert r.frame_age_s == min(row["ago"] for row in r.frames) and r.curve_age_s == r.curve[-1]["ago"]
r = robot.review(-1,0,cam="right")
assert r.anchor == info["anchor"] and r.images[0].shape == (360,640,3)""")
        preview = run("p=robot.goto(by=[0,0,.02],speed=.002,dry_run=True)")
        assert "robot.launch" in preview and "10.0" in preview, preview
        receipt = run("""robot.launch("goto", by=[0,0,.01], side="left")
print(robot.join().motion)
observe(None, detail="silent")""")
        assert "goto left" in receipt and '"error_m":' in receipt and '"width_m":' in receipt, receipt
        run("""robot.watch_grip("right")
t0 = robot.monitor()["time"]
a = robot.launch("goto", by=[0,0,.02], speed=.002, stop_if=lambda m: m["sensors"]["grip.right"].get("time",0) > t0+.4)
done = robot.join()
assert done.motion == "interrupted" and done.time < a.time + 2, done
r = robot.review(-.5,0,event=done.event,cam="left")
assert r.anchor == done.time and r.action == done.action and r.curve
assert r.images or r.errors.get("left")""")
        page.evaluate("endTask()")
        print(
            "C02 passed. FK gaze, smooth joint motion, KeyIK refinement and recording."
        )
        return
    if desk:
        # Fixed trajectory for seed 1730. Only the test runner sees the judge.
        assert page.evaluate("JSON.parse(h.card).ik === 'keyik'")
        run("""side = "left"
# KeyIK holds this free wrist pose throughout the left-arm transfer.
robot.goto(left=[.24,.23,.32], right=[.36,-.32,.22])
def step(z, x=.438, y=.142, yaw=15):
    held = "grip."+side in robot.monitor()["sensors"]
    robot.launch("goto",[x,y,z],pitch=90,roll=0,yaw=yaw,side=side,speed=.16,profile="gentle" if held else "normal")
    def lost(m):
        return m["sensors"].get("grip."+side,{}).get("warning") == "closed"
    done = robot.join(stop_if=lost if held else None)
    assert done.motion == "completed", done
    r = done.result
    assert r["error_m"] < .005 and not r.get('warning'), r
    return r
step(.15)
robot.gripper(.082, side=side)
z = .744 - .55 - robot.state().lift['height'] + .025
step(z)
grasp = robot.gripper("close", side=side)
assert grasp.width_m > .055, grasp
step(z+.035)
step(.12)
step(.10,.35,.26,0)
observe(None)""")
        run("""robot.wait(3)
m = robot.monitor(history=True)
g = m['sensors']['grip.left']
assert len(g['history']) > 2 and g['width_m'] > .055 and not g['warning'], g
step(.09,.279,.307,0)
step(z+.004,.279,.307,0)
robot.gripper(.083, side=side)
assert 'grip.left' not in robot.monitor()['sensors']
step(.09,.279,.307,0)
observe(None)""")
        page.wait_for_function("host.runtime().status().simulation.books === 1")
        page.evaluate("endTask()")
        print(
            "C02 passed. Journal held through transfer and pause, released and scored."
        )
        return
    if hand:
        card = page.evaluate("JSON.parse(h.card)")
        assert set(card["tools"].values()) == {"wuji_hand2"}, card
        print(
            run("""# Leave the animated idle pose before comparing FK across several reads.
robot.write({"left_elbow_joint": -.47}, duration=.4)
observe(None)
assert set(hands)==set(s.hands)=={"left","right"}
assert np.allclose(robot.hand("right").tips,s.hands["right"].tips,atol=.001)
for side in hands:
    h = hands[side]
    g = robot.hand_geometry(side,h.angles)
    assert np.allclose(h.tips,g.tips,atol=.001), (h.tips,g.tips)
    assert abs(h.gaps['index']-g.gaps['index'])<.0001 and h.watch is None
    assert np.allclose(h.pinch_center,h.tips[:2].mean(axis=0))
    assert np.allclose(h.tripod_center,h.tips[:3].mean(axis=0))
    for name in "open relax pinch tripod lateral wrap sphere hook point fist".split():
        q=robot.hand_pose(name,side=side)
        assert np.all(q>=h.limits[:,:,0]) and np.all(q<=h.limits[:,:,1])
    p=robot.hand_pose("pinch",side=side,gap_m=.035)
    g=robot.hand_geometry(side,p)
    print(side,g.gaps,g.local_tips)
    assert abs(g.gaps['index']-.035)<.0001
    assert robot.hand_pose("open",side=side,index=dict(bend=.6,curl=.3),thumb=dict(oppose=.8,curl=.4))[1,0]>.8
    current=robot.hand_geometry(side)
    target=current.tips[1]+[0,0,.01]
    plan=robot.goto(target,side=side,anchor="index_tip",dry_run=True)
    assert plan.ok and np.allclose(plan.anchor_target,target),plan
    assert np.allclose(np.subtract(plan.target[:3],current.palm),[0,0,.01],atol=.001),plan
    assert np.allclose(robot.hand(side).angles,h.angles,atol=.01)
""")
        )
        print(
            run("""robot.watch_hand("right",fingers=["thumb","index","middle"])
robot.launch("hands",right=p,left=robot.hand_pose("point",side="left"),duration=.4)
robot.wait(.1)
robot.join()
robot.wait(.25)
m=robot.monitor(history=True)
print(m['sensors']['hand.right']['gaps_m'],m['events'])
assert len(m['sensors']['hand.right']['history'])>2
robot.watch_hand("right",enabled=False)
observe(None)
assert hands["left"].angles[2,0]>.5
assert hands["right"].angles[1,2]>.5
""")
        )
        print(
            run("""p=robot.hand_pose('pinch',gap_m=.045)
move=robot.goto(by=[0,0,.012],anchor="pinch_center",hand=p,speed=.04)
print(move.anchor_error_m)
assert move.ok and move.anchor_error_m < .012
def release(obs):
    obs,last=yield 'loosen','hands',dict(right={'index':.45},duration=.25)
    assert last.stage=='loosen' and 'right' in last.result
    obs,last=yield 'release','hands',dict(right=robot.hand_pose('open'),left=robot.hand_pose('open',side='left'),duration=.4)
    assert set(last.result)=={'left','right'}
    return obs.hands['right'].gaps['index']
r=control(release,steps=2)
assert r.reason=='stop' and r.outcome>.06 and [v.stage for v in r.stages]==['loosen','release'],r
assert all(v.steps==1 and v.elapsed_ms>0 for v in r.stages)
robot.hands(frames=[dict(right={"index":.45},duration=.25),dict(right=robot.hand_pose("open"),left=robot.hand_pose("open",side="left"),duration=.4)])
observe(None)
""")
        )
        print(
            run("""s=robot.state()
both=robot.goto(left=np.array(s.arms["left"]["tcp"][:3])+[0,0,.015],right=np.array(s.arms["right"]["tcp"][:3])+[0,0,.015],hands={side:robot.hand_pose("relax",side=side) for side in hands},speed=.035)
assert set(both.hands)==set(both.tcps)=={"left","right"}
assert all(q[2][2]>.15 for q in both.hands.values())
p=robot.hand_geometry("left")
test=robot.goto(p.tips[1],anchor="index_tip",side="left",dry_run=True)
assert test.ok and len(test.joints)==17,test
observe(None)""")
        )
        page.evaluate("endTask()")
        print("B08 hand passed")
        return
    if tower:
        print(
            1,
            run(
                Path(__file__).with_name("rua_hanoi.py").read_text()
                + "\nmoves = hanoi(robot)\nnext(moves)"
            ).strip(),
        )
        for step in range(2, 8):
            print(step, run("next(moves)").strip())
        post, *rings = page.evaluate("""async () => {
            endTask();
            const { bodies } = await host.runtime().lab({action:'inspect'});
            return ['post2','ring0','ring1','ring2'].map(id =>
                bodies.find(b => b.name.split('/').at(-1) === id).position);
        }""")
        errors = [dist(post[:2], ring[:2]) for ring in rings]
        for i, ring in enumerate(rings):
            if errors[i] > 0.004 or abs(ring[2] - post[2] - 0.014 - 0.020 * i) > 0.001:
                raise AssertionError((post, rings))
        print(f"Hanoi passed. Maximum offset {max(errors) * 1000:.2f} mm")
        return

    run('''observe()
assert set(views) == {"head", "left", "right"}
assert all(c["resolution"] == [1920, 1080] for c in s.cameras.values())
assert all(f.rgb.shape == (1080, 1920, 3) for f in views.values())
assert views["head"].sync == "raw"''')
    state = page.evaluate("host.runtime().status().simulation.robot")
    assert state["state"] == "IDLE" and state["task"] is None, state
    activity, shape = page.evaluate(
        """async code => {
        const events = [];
        const result = await h.python({code}, e => events.push(e));
        if (!result.success) throw Error(result.output);
        if (result.framesForChat.some(f => f.shared)) throw Error('Observation shared in reply');
        const frame = await createImageBitmap(new Blob([result.framesForChat[0].data]));
        const shape = [frame.width, frame.height];
        frame.close();
        return [events, shape];
    }""",
        """robot.state()
if False:
    robot.home()
views = robot.look("all", tile=True)
for i in range(2):
    robot.image(views["head"])
try:
    robot.wait(-1)
except ValueError:
    pass""",
    )
    assert [e["method"] for e in activity if "method" in e] == [
        "state",
        "look",
        "image",
        "image",
        "wait",
    ], activity
    assert shape == [5760, 1080] and activity[-1]["failed"], (shape, activity)

    error = run("robot.write({'left_shoulder_roll_joint':-1.0})", success=False)
    assert "Self-collision" in error and "rejected before motion" in error, error
    run("""s = robot.state()
t = np.array(s['arms']['right']['tcp'])
chain=s.chains["right"]
assert "waist_yaw_joint" in chain and all(not j.startswith("left_") for j in chain)
delta = [0,.045,0]
preview=robot.goto(by=delta, dry_run=True)
assert preview.ok,preview
assert len(preview.joints)==17 and set(chain)<=set(preview.joints)
assert max(abs(preview.joints[n]-s.joints[n][0]) for n in chain if n.startswith('waist'))>.001
result=robot.goto(by=delta)
assert result.error_m<.003,result
measured=robot.state()
assert max(abs(measured.joints[n][0]-s.joints[n][0]) for n in chain if n.startswith('waist'))>.001
robot.write_chain([s.joints[n][0] for n in chain],side="right")
robot.home()""")
    run("""center = t[:3] + [.06,0,0]
assert robot.arc(center, 5, dry_run=True).ok
assert robot.arc(center, 5, grip='open')['error_m'] < .001
assert robot.arc(center, -5)['error_m'] < .001
robot.home()
g = robot.camera("left", crop=(20,12,512,400))
assert g.rgb.shape == (400,512,3)
assert np.allclose(robot.to_pixel(robot.to_world(g,g.center),g),g.center)
f = robot.camera()
tags = robot.tags(f)
a = tags[1]
estimate = robot.pose(f,'cylinder',a.position-a.rotation[:,2]*.03,a.quaternion)
assert np.isfinite(estimate['residual_px'])
assert {row['id'] for row in robot.models()} == {'cylinder','pad'}
model = robot.model('cylinder')
assert 'vertices' not in model and 'source' not in model and 'body' not in model
assert np.allclose(model['size'], [.048,.048,.060], atol=.0001)
assert robot.outline(f,model,estimate['pose'])['median_px'] < 3
robot.remember('first', 'cylinder', estimate)
assert robot.objects['first'][0]['frames'] == [f.frame_id]
rgb = robot.camera(depth=False)
assert rgb.depth is None and np.linalg.norm(robot.tags(rgb)[1].position-a.position)<.004
uv = rgb.project(estimate['pose'].position)[0]
_, mask = robot.segment(rgb,at=uv)
overlap = robot.outline(rgb,model,estimate['pose'],mask=mask)['iou']
assert overlap>.5, overlap
assert robot.outline(rgb,model,estimate['pose'].offset(x=.025),mask=mask)['iou'] < overlap
ys, xs = np.nonzero(robot.outline(rgb,model,estimate['pose'])['mask'])
box = (int(xs.min()), int(ys.min()), int(np.ptp(xs))+1, int(np.ptp(ys))+1)
_, refined_mask = robot.segment(rgb, box=box, at=uv)
assert refined_mask[tuple(np.rint(uv[::-1]).astype(int))]


pick = a.position - [0.,0.,.03]
place = tags[2].position + [0.,0.,.044]
up = [0.,0.,.055]""")
    run("""robot.track("head",box)
robot.watch_grip("right")
for _ in range(60):
    live=robot.monitor()
    if "box" in live["sensors"]["track.head"]:
        break
    robot.wait(.1)
first=live["sensors"]["track.head"]
assert first.get("lost") is False,live
robot.launch("goto",by=[0,0,.02],speed=.002,side="right")
for _ in range(60):
    robot.wait(.1)
    live=robot.monitor(history=True)
    if live["sensors"]["track.head"].get("time",0)>first["time"]:
        break
assert live["motion"]=="running",live
assert live["sensors"]["track.head"]["time"]>first["time"],live
assert len(live["sensors"]["grip.right"]["history"])>=2,live
interrupted=robot.interrupt()
assert interrupted.motion=="interrupted",interrupted
robot.track("head",None)
robot.watch_grip("right",enabled=False)
observe("head",crop=box)
assert list(views)==["head"] and views["head"].rgb.shape==rgb.rgb.shape""")
    error = run("robot.goto([5,0,0],linear=False)", success=False)
    assert "rejected before motion" in error and "partially" not in error, error
    run("robot.model('scene/models/part.obj')", success=False)
    run("robot.model('other')", success=False)
    run("""robot.gripper('open')
# An idle robot may have moved since calibration. Approach vertically.
vertical = dict(yaw=48, pitch=90, roll=0)
robot.goto(pick, by=[0,0,.08], **vertical)
w = robot.camera('right', depth=False)
close = robot.pose(w,model,pick+[.005,0,0],a.quaternion)
assert close['converged'] and np.linalg.norm(close['pose'].position-pick)<.002
assert robot.outline(w,model,close['pose'])['median_px'] < 4
assert robot.outline(w,model,close['pose'].offset(x=.01))['p90_px']>4
assert np.linalg.norm(robot.tags(w)[1].position-a.position)<.002
assert len(robot.match(rgb,w))>0
xyz = np.array([[0,0,0],[.01,0,0],[0,.01,0],[0,0,.01],[.01,.01,.01]])
views = [(v,v.project(pick+xyz)) for v in (rgb,w)]
joint = robot.locate(xyz,*views)
assert np.linalg.norm(joint['pose'].position-pick)<.0001
assert np.allclose(robot.to_world(rgb,views[0][1][0],pair=(w,views[1][1][0])),pick)
pick = close['pose'].position + [0., 0., .014]
robot.goto(pick, speed=.05, **vertical)
robot.gripper('close')
robot.watch_grip('right',window_s=2)""")
    run("""robot.launch("goto",pick,by=up,**vertical)
lift=robot.join()
assert lift.motion=="completed",lift
grasp=robot.monitor(history=True)
assert len(grasp["sensors"]["grip.right"]["history"])>1,grasp
robot.watch_grip("right",enabled=False)
width = robot.state()['arms']['right']['width_m']
robot.goto(place, by=up, **vertical)
placement = robot.goto(place, speed=.05, **vertical)
robot.gripper('open')
robot.goto(place, by=up, **vertical)
robot.home()
robot.wait(.5)
assert width > .04
assert placement.error_m < .004""")
    cylinder, pad = page.evaluate("""async () => {
        endTask();
        const { bodies } = await host.runtime().lab({action:'inspect'});
        return ['cylinder', 'pad'].map(id => bodies.find(b => b.name === 'objects/' + id).position);
    }""")
    page.wait_for_function("host.runtime().status().simulation.robot.task === null")
    assert page.evaluate("host.runtime().status().simulation.robot.state") == "IDLE"
    xy = dist(cylinder[:2], pad[:2])
    height = cylinder[2] - pad[2]
    if xy > 0.005 or abs(height - 0.0314) > 0.002:
        raise AssertionError((cylinder, pad))
    print(f"C01 passed. Offset {xy * 1000:.2f} mm, height {height * 1000:.2f} mm")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM"),
            args=["--enable-unsafe-swiftshader"],
        )
        try:
            exercise(browser.new_page())
        finally:
            browser.close()
