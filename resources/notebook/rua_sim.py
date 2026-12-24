"""Run the isolated Python harness against C01 on a local Vite dev server."""

import os
import sys
from math import dist
from pathlib import Path

from playwright.sync_api import sync_playwright


def exercise(page):
    port = int(os.getenv("VITE_PORT", "5173"))
    page.route_web_socket("**/*", lambda ws: None)
    page.add_init_script("performance.setResourceTimingBufferSize(5000)")
    page.goto(
        f"http://127.0.0.1:{port}/?lang=zh&scene=C01_tag_pick",
        wait_until="domcontentloaded",
    )
    page.wait_for_selector(".cr-nav", timeout=150000)
    page.evaluate("""async () => {
        const module = performance.getEntriesByType('resource').find(e => e.name.includes('/src/create/host.js'));
        window.host = await import(module.name);
    }""")
    page.wait_for_function("() => !!host.runtime()?.status().ready", timeout=150000)
    tower = "--hanoi" in sys.argv
    page.evaluate(
        """async tower => {
        const rt = host.runtime();
        if (rt.status().backend !== 'sim' || rt.project.id !== 'C01_tag_pick') throw Error('C01 SIM required');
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
        window.h = (await import('/src/create/rua/harness.js')).createHarness(scoped, signal, chat.binding, {});
        window.endTask = () => { h.close(); rt.endAgentTask(signal); };
    }""",
        tower,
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
        if ok:
            state = page.evaluate("host.runtime().status().simulation.robot")
            assert state["state"] == "RUN" and state["task"] == "rua", state
        return output

    run("from js import fetch", success=False)
    run("robot.request('state')", success=False)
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

    activity, shape = page.evaluate(
        """async code => {
        const events = [];
        const result = await h.python({code}, e => events.push(e));
        if (!result.success) throw Error(result.output);
        const frame = await createImageBitmap(new Blob([result.framesForChat[0].data]));
        const shape = [frame.width, frame.height];
        frame.close();
        return [events, shape];
    }""",
        """robot.state()
if False:
    robot.home()
views = robot.look("all", tile=True, resolution=(160, 120))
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
    assert shape == [480, 120] and activity[-1]["failed"], (shape, activity)

    run("""s = robot.state()
t = np.array(s['arms']['right']['tcp'])
center = t[:3] + [.06,0,0]
assert robot.arc(center, 5, dry_run=True).ok
assert robot.arc(center, 5, grip='open')['error_m'] < .001
assert robot.arc(center, -5)['error_m'] < .001
robot.home()
g = robot.camera(resolution=(640,480), ev=-1, crop=(20,12,512,400))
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
    run("robot.model('scene/models/part.obj')", success=False)
    run("robot.model('other')", success=False)
    run("""robot.gripper('open')
# An idle robot may have moved since calibration. Approach vertically.
vertical = dict(yaw=48, pitch=90, roll=0)
robot.goto(pick, by=[0,0,.08], **vertical)
w = robot.camera('right', depth=False, resolution=(2304,2304))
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
robot.gripper('close')""")
    run("""robot.goto(pick, by=up, **vertical)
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
    assert page.evaluate("host.runtime().status().simulation.robot.state") == "RUN"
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
