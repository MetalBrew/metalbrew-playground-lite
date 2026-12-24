"""Exercise Lite's REAL adapter with synthetic JPEGs and joint updates only."""

import os

from playwright.sync_api import sync_playwright

GATEWAY = """
export function openRobot({onState,onClose}) {
  const joints = window.axes ??= [...new Set([...host.runtime().status().joints, 'head_yaw_joint', 'head_pitch_joint'])];
  const channels = ['global','left_wrist','right_wrist'].map(s => 'observation.images.'+s);
  let sequence = 0;
  function tick() {
    sequence++;
    onState({t: sequence/60, grippers: {left:[0,0,0],right:[0,0,0]}, hands:{}, joints: joints.map((name,i) =>
      window.missingRight && name.startsWith('right_') ? null :
      [window.moving && (name.startsWith('right_') || name === 'head_pitch_joint') ? sequence*.02 :
       name==='head_yaw_joint' ? window.yaw || 0 : 0,0,0])});
  }
  return {
    connect() {
      window.pairCount = (window.pairCount || 0) + 1;
      tick();
      return { id:'replay', cameras:Object.fromEntries(channels.map(c=>[c,[640,360]])), joints, robot:'LV1',
        model:window.hand?'semi_lv1_lift':'semi_lv1', controlAllowed:false, link:{address:'offline',ethernet:false},
        grippers:window.hand?[]:['left'], wuji_hand2:window.hand?['left','right']:['right'] };
    },
    async request(op,{name}={}) {
      if (op !== 'camera') { window.unexpected = op; throw Error(op); }
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(320,0,320,360);
      const image = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg'));
      tick();
      return {sequence, jpeg:new Uint8Array(await image.arrayBuffer())};
    },
    async disconnect() { this.close(); }, close() { onClose(); }
  };
}
"""


def exercise(page):
    port = int(os.getenv("VITE_PORT", "5173"))
    page.route_web_socket("**/*", lambda ws: None)
    page.route(
        "**/src/sim2real/connection.js*",
        lambda route: route.fulfill(content_type="text/javascript", body=GATEWAY),
    )
    page.add_init_script(
        "window.RTCPeerConnection=undefined;performance.setResourceTimingBufferSize(5000)"
    )
    page.on("pageerror", lambda e: print("Error", e))
    page.on("console", lambda e: print(e.text) if e.type == "error" else None)
    page.goto(
        f"http://127.0.0.1:{port}/?lang=zh&scene=C01_tag_pick",
        wait_until="domcontentloaded",
    )
    page.wait_for_selector(".cr-nav", timeout=120000)
    page.evaluate("""async () => {
      window.host=await import(performance.getEntriesByType('resource').find(e=>e.name.includes('/src/create/host.js')).name);
    }""")
    page.wait_for_function("host.runtime()?.status().ready", timeout=90000)
    page.locator(".sim2real-entry").click()
    page.locator("#sim2real-code").fill("TEST")
    page.locator(".sim2real-submit").click()
    page.wait_for_function(
        "host.runtime().status().backend==='real' && !host.runtime().status().switching"
    )
    page.evaluate("""async () => {
      const rt=host.runtime();
      if (rt.status().device !== 'replay') throw Error('Expected offline replay');
      const binding={ project: rt.project.id, backend: 'real', id:'R1', identity:'R1' };
      if (rt.status().selected !== 'R1') throw Error(JSON.stringify(rt.status()));
      const signal=window.signal=new AbortController().signal;
      const ctx=await host.readyRuntime(rt.project.id, signal, Object.assign([],{binding,robots:new Map()}));
      window.h=(await import('/src/create/rua/harness.js')).createHarness(ctx, signal, binding, {});
    }""")

    def check(code):
        ok, log = page.evaluate(
            "async code=>{const r=await h.python({code});return [r.success,r.output]}",
            code,
        )
        assert ok, log
        print(log.strip())

    check("""s=robot.state()
assert s.arms['right']['tool']=='wuji_hand2' and 'width_m' not in s.arms['right']
h=robot.hand('right')
assert h.angles is None and h.error and h.tips is None
assert s.arms['left']['tool']=='gripper' and np.isclose(s.arms['left']['width_m'],.105)
head=robot.camera('head')
right=robot.camera('right',crop=(20,10,200,180))
left=robot.camera('left')
assert head.rgb.shape[:2]==(360,640) and head.rgb[180,160,0]<10 and head.rgb[180,480,0]>240
for f in [head,right,left]:
    assert f.time is None and f.depth is None
    assert f.sync=='current-state-estimate'
    assert np.allclose(f.rotation.T@f.rotation,np.eye(3))
    assert np.allclose(f.project(f.position+f.rays(f.center)[0])[0],f.center)
assert np.allclose(left.position,[.36033159,.16573595,.20400305],atol=1e-6)
assert np.allclose(right.K,[[174.615709,0,299.5],[0,174.615709,169.5],[0,0,1]])
assert robot.model("cylinder")["size"][0]>.047
assert robot.outline(right,"cylinder",robot.locate(
    [[-.024,-.024,0],[.024,-.024,0],[.024,.024,0],[-.024,.024,0]],
    (right,[[60,50],[140,50],[140,130],[60,130]]))["pose"])["mask"].any()
""")
    page.evaluate("window.missingRight=true")
    check("""robot.camera('head',raw=True)
p=robot.goto(by=[0,0,0],side='left',dry_run=True)
assert p.ok and p.warning
assert not robot.goto(by=[0,0,0],side='right',dry_run=True).ok
""")
    page.evaluate("window.missingRight=false;window.yaw=.3")
    check("""rotated=robot.camera('head')
assert rotated.sync=='current-state-estimate'
assert np.isclose(np.trace(rotated.rotation @ head.rotation.T),1+2*np.cos(.3))
""")
    page.evaluate("window.moving=true")
    check("""m=robot.camera('right')
assert m.sync=='current-state-estimate' and not np.allclose(m.rotation,right.rotation)
assert m.time is None and m.depth is None
assert robot.camera('head').sync=='current-state-estimate'""")
    assert page.evaluate("!window.unexpected")
    page.evaluate("h.close();host.runtime().endAgentTask(signal);window.hand=true")
    page.locator(".sim2real-devices button").last.click()
    page.locator("#sim2real-code").fill("NEXT")
    page.locator(".sim2real-submit").click()
    page.wait_for_function("host.runtime().status().selected==='R2'")
    page.locator(".sim2real-entry").click()
    page.locator(".cr-robot").click()
    panel = page.locator(".cr-robot-console")
    assert panel.locator(".nb-robot-row .real-badge").count() == 2
    assert not panel.locator(".cr-hmi").is_visible()
    panel.locator(".nb-robot-row").first.locator("button").first.click()
    page.wait_for_function(
        "host.runtime().status().backend==='sim' && host.runtime().status().ready"
    )
    page.locator(".cr-robot").click()
    tabs = page.locator(".chat-tabs .chat-robot")
    tabs.filter(has_text="R2").click()
    page.wait_for_function(
        "host.runtime().status().selected==='R2' && host.runtime().status().ready"
    )
    tabs.filter(has_text="Cyan").click()
    page.wait_for_function(
        "host.runtime().status().selected==='Cyan' && host.runtime().status().ready"
    )
    page.evaluate("""async () => {
      const live=host.runtime();
      if (live.roster().real[1].effector!=='hand') throw Error('Missing Hand2');
      if (live.status().available.real.join()!=='R1,R2') throw Error('Lost connections');
      const session=new AbortController().signal;
      let agent=await host.readyRuntime(live.project.id,session,Object.assign([],{robots:new Map()}));
      await agent.selectRobot('real','R1');
      agent=await host.readyRuntime(live.project.id,session);
      if (agent.status().selected!=='R1') throw Error('Wrong robot');
      const result=await agent.runCode('from metalbrew_sdk.robot import Robot\\nassert __REAL__ and Robot().instance=="R1" and Robot(instance="R2").instance=="R2"');
      if (!result.success) throw Error(JSON.stringify(result));
      live.endAgentTask(session);
    }""")
    page.evaluate("""async () => {
      const main = performance.getEntriesByType('resource').find(e => e.name.includes('/src/main.js'));
      const { app } = await import(main.name);
      await app.select('B02_joints');
      const live = host.runtime(), status = live.status();
      if (live.project.id !== 'B02_joints' || status.backend !== 'sim' ||
          status.available.real.join() !== 'R1,R2' || window.pairCount !== 2)
        throw Error('Changing examples must preserve both paired devices in SIM');
    }""")
    page.locator(
        ".cr-topbar:not([inert]) .notebook-environment [data-mode=real]"
    ).click()
    page.wait_for_function(
        "host.runtime().status().selected==='R1' && host.runtime().status().ready"
    )
    page.locator(".sim2real-entry").click()
    page.locator(".sim2real-end button").click()
    page.wait_for_function("host.runtime().status().selected==='R2'")
    page.locator(".sim2real-end button").click()
    page.wait_for_function(
        "host.runtime().status().backend==='sim' && host.runtime().status().ready"
    )
    assert page.evaluate("!host.runtime().roster().real.length && !window.unexpected")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM"), args=["--enable-unsafe-swiftshader"]
        )
        try:
            exercise(browser.new_page())
        finally:
            browser.close()
