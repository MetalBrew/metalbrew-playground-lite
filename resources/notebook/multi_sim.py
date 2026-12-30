"""Run the multi-robot SDK and workspace round trip against local Lite SIM."""

import os

from playwright.sync_api import sync_playwright

PROGRAM = """
from metalbrew import Pose, Robot, RUA, sim
from metalbrew import scene
import numpy as np

a, b = sim(), sim()
assert a.instance == 'Cyan' and a.instance != b.instance
peer = RUA(instance=b.instance)
assert peer.state().instance == b.instance
assert peer.goto(by=[0, 0, .01], dry_run=True).ok
assert b.head.capture().instance == b.instance
lift = Robot(instance=a.instance).lift
assert lift.status == dict(height=a.lift.height, position_valid=True, motor_enabled=False, faults=[])
a.lift.enable()
assert lift.status["motor_enabled"] and not b.lift.status["motor_enabled"]
a.lift.disable()
assert not lift.status["motor_enabled"]
point = Pose([.1, .2, .3])
assert np.allclose(scene.local_pose(b, scene.world_pose(b, point)).position, point.position)

def step(left, right):
    assert left.index == right.index and left.elapsed == right.elapsed
    for state, angle in ((left, .15), (right, .25)):
        state.target[state.names.index('right_elbow_joint')] = angle

scene.run([a, b], step, duration=1)
assert abs(a.right_elbow.angle - .15) < .01
assert abs(b.right_elbow.angle - .25) < .01
print(b.instance)
"""

AFTER_RELOAD = """
from metalbrew import Pose, Robot, RUA, scene
from metalbrew_playground.scenes.test.geometry import offset
try:
    RUA(instance='Cyan')
except Exception as exc:
    assert 'Cyan' in str(exc)
else:
    raise AssertionError('Deleted robot still available')
robot = Robot(instance=RUA().instance)
assert abs(scene.world_pose(robot, Pose([0,0,0])).position[1] - offset) < .001
assert abs(robot.right_elbow.move(.32) - .32) < .01
"""


def open_scene(page, scene):
    port = int(os.getenv("VITE_PORT", "5173"))
    page.goto(f"http://127.0.0.1:{port}/?scene={scene}", wait_until="domcontentloaded")
    page.wait_for_selector(".cr-nav", timeout=150000)
    page.evaluate("""async () => {
        const module = performance.getEntriesByType('resource').find(e => e.name.includes('/src/create/host.js'));
        window.host = await import(module.name);
    }""")
    page.wait_for_function("() => !!host.runtime()?.status().ready", timeout=150000)


def exercise(page):
    page.route_web_socket("**/*", lambda ws: None)
    page.add_init_script("performance.setResourceTimingBufferSize(5000)")
    open_scene(page, "B01_feedback")
    page.evaluate(
        """async ([code, after]) => {
        const runtime = host.runtime();
        if (runtime.status().backend !== 'sim') throw Error('Expected SIM');
        const result = await runtime.runCode(code, 'multi-robot', 'user', true);
        if (!result.success) throw Error(result.output);
        const manifest = 'playground.json';
        const settings = JSON.parse(runtime.project.files.get(manifest));
        const peer = settings.robots.find(robot => robot.id === result.output.trim());
        settings.robots = [{ ...peer, pos: [0, 1.6, 0] }];
        runtime.project.write(manifest, JSON.stringify(settings), 'agent');
        runtime.project.write('scene/metalbrew_playground/scenes/test/geometry.py', 'offset = 1.6', 'agent');
        const reload = await runtime.resetScene();
        if (reload.error) throw Error(reload.error);
        const current = host.runtime();
        const active = current.status().robots;
        if (active.length !== 1 || active[0].id !== peer.id) throw Error('Stale robot list');
        const check = await current.runCode(after, 'after-reload', 'user');
        if (!check.success) throw Error(check.output);
        const { pack } = await import('/resources/workshop/archive.mjs');
        const { readArchive } = await import('/src/workspace/archive.js');
        const files = await readArchive(pack(current.project.files));
        const robots = JSON.parse(files.get('playground.json')).robots;
        if (robots.length !== 1 || robots[0].id !== result.output.trim() || robots[0].pos[1] !== 1.6)
            throw Error('Robot layout changed after import');
    }""",
        [PROGRAM, AFTER_RELOAD],
    )

    open_scene(page, "B08_hand")
    page.evaluate("""async () => {
        const manifest = 'playground.json';
        const app = host.runtime();
        if (app.status().robots[0].effector !== 'hand') throw Error('Expected a hand on B08');
        const settings = JSON.parse(app.project.files.get(manifest));
        const { prepareScene } = await import('/src/workspace/scene.js');
        async function checkContacts(project) {
            const { xml } = await prepareScene(project, settings.objects);
            const options = new DOMParser().parseFromString(xml, 'application/xml').querySelector('option');
            if (options.getAttribute('cone') !== 'elliptic' || options.getAttribute('impratio') !== '5')
                throw Error('Unexpected contact settings after assembling B08');
        }
        await checkContacts(app.project);
        settings.robots.push({id:'Amber', effector:'gripper', pos:[0,1.6,.72]});
        app.project.write(manifest, JSON.stringify(settings), 'agent');
        const reload = await app.resetScene();
        if (reload.error) throw Error(reload.error);

        const current = host.runtime();
        const ids = current.status().robots.map(robot => robot.identity);
        for (const tool of ['gripper', 'hand']) {
            await current.changeEffector(tool);
            await checkContacts(current.project);
            const [cyan, amber] = current.status().robots;
            if (cyan.identity !== ids[0] || amber.identity !== ids[1] ||
                cyan.effector !== tool || amber.effector !== 'gripper')
                throw Error('Switching tools changed the wrong robot');
        }
        const { pack } = await import('/resources/workshop/archive.mjs');
        const { readArchive } = await import('/src/workspace/archive.js');
        const files = await readArchive(pack(current.project.files));
        const tools = JSON.parse(files.get(manifest)).robots.map(robot => robot.effector);
        if (tools.join() !== 'hand,gripper') throw Error('Tool layout lost in ZIP');
    }""")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
        )
        try:
            exercise(browser.new_page())
        finally:
            browser.close()
