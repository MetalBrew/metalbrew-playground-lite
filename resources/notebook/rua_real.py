"""Exercise Lite's REAL adapter with synthetic JPEGs and joint updates only."""

import os

from playwright.sync_api import sync_playwright

GATEWAY = """
export function openRobot({onState,onClose}) {
  const joints = window.axes ??= [...new Set([...host.runtime().status().joints, 'head_yaw_joint', 'head_pitch_joint'])];
  const channels = (window.hand ? ['global'] : ['global','left_wrist','right_wrist']).map(s => 'observation.images.'+s);
  let sequence = 0;
  function tick() {
    sequence++;
    onState({t: sequence/60, grippers: {left:[0,0,0],right:[0,0,0]}, hands:window.fingers ? {right:[window.fingers]} : {}, joints: joints.map((name,i) =>
      window.missingRight && name.startsWith('right_') ? null :
      [window.moving && (name.startsWith('right_') || name === 'head_pitch_joint') ? sequence*.02 :
       name==='head_yaw_joint' ? window.yaw || 0 : 0,0,0])});
  }
  return {
    connect() {
      window.pairCount = (window.pairCount || 0) + 1;
      tick();
      return { id:'replay', cameras:Object.fromEntries(channels.map(c=>[c,[640,360]])), joints, robot:'LV1', registered_joints:joints, gains:joints.map(()=>[20,2]), buses:[], robot_config:{}, lift_bus:null,
        model:window.hand?'semi_lv1_lift':'semi_lv1', link:{address:'offline',ethernet:false},
        grippers:window.hand?[]:['left'], wuji_hand2:window.hand?['left','right']:['right'] };
    },
    command({rows,hands}) {
      window.lastRows = rows;
      if (hands?.right) {
        window.fingers = hands.right;
        tick();
      }
    },
    async request(op,{name,joints:selection,hands}={}) {
      if(op==='acquire-hand' && Object.keys(hands).join()==='right')
        return {lease:'offline',joints:[],hands:['right']};
      if(op==='acquire-joints') {
        window.requested = selection;
        return {lease:'offline',joints:selection,hands:[]};
      }
      if(op==='release' || op==='exit')return {};

      if (op !== 'camera') { window.unexpected = op; throw Error(op); }
      if (!channels.includes(name)) { window.unexpected = name; throw Error(name); }
      if (window.drop && name.endsWith('.global')) throw Error('Frame timeout');
      if (window.drop && name.endsWith('.right_wrist')) return {sequence,jpeg:new Uint8Array([0])};
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(320,0,320,360);
      ctx.fillRect(55,30,50,80);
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
    page.locator("#sim2real-code").fill("0001")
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
      ctx.permission.set("full"); // Synthetic replay device only.
      const {turnCapabilities}=await import('/src/workspace/rua-capabilities.js');
      const capabilities=turnCapabilities(rt.entry.config, binding.id, rt.cameraNodes);
      capabilities.keyik=true;
      window.h=(await import('/src/create/rua/harness.js')).createHarness(ctx, signal, binding, {capabilities});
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
pose=robot.hand_pose("pinch",side="right",gap_m=.035)
assert abs(robot.hand_geometry("right",pose).gaps["index"]-.035)<.0001
for wrong in (lambda:robot.hand_pose("open",side="left"),lambda:robot.watch_hand("left"),lambda:robot.watch_grip("right")):
    try:
        wrong()
    except (RuntimeError,ValueError):
        continue
    raise ValueError("Incorrect EEF side accepted")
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
focal = 180 / np.tan(np.deg2rad(50))
assert np.allclose(right.K,[[focal,0,299.5],[0,focal,169.5],[0,0,1]])
raw=robot.camera("left",raw=True)
assert np.array_equal(raw.rgb,raw.calibrated().rgb) and np.array_equal(raw.rgb,left.rgb)
assert robot.model("cylinder")["size"][0]>.047
assert robot.outline(right,"cylinder",robot.locate(
    [[-.024,-.024,0],[.024,-.024,0],[.024,.024,0],[-.024,.024,0]],
    (right,[[60,50],[140,50],[140,130],[60,130]]))["pose"])["mask"].any()
""")
    page.evaluate("window.drop=true")
    check("""observe()
assert list(views)==['left'] and f is views['left']""")
    page.evaluate("window.drop=false")
    check("""p=robot.goto(by=[0,-.24,0],side="left",dry_run=True)
assert not p.ok and not p.submitted and "Self-collision" in p.why, p
for action in ("goto","write","launch"):
    try:
        if action=="goto":
            robot.goto(by=[0,-.24,0],side="left")
        elif action=="write":
            robot.write({"left_shoulder_roll_joint":-.6})
        else:
            robot.launch("write",{"left_shoulder_roll_joint":-.6})
            robot.join()
    except ValueError as e:
        print(e)
        assert "rejected before motion" in str(e) and "Self-collision" in str(e), e
    else:
        raise AssertionError(action)""")
    assert page.evaluate("!window.lastRows")
    check("""observe()
assert set(views)=={'left','right','head'}
r=robot.goto(by=[0,0,.01],side="left")
assert r.ok and r.error_m>.005
assert len(robot.goto(by=[0,0,.01],side="left",dry_run=True).joints)==17
print(s.chains["left"])""")
    assert page.evaluate("""() => requested.some(n=>n.startsWith('waist_')) &&
      requested.some(n=>n.startsWith('left_')) &&
      requested.some(n=>n.startsWith('right_')) && requested.length===17 &&
      requested.length===lastRows.length &&
      requested.some((n,i)=>n.startsWith('waist_') && Math.abs(lastRows[i][2])>.00001)""")
    check("""robot.watch_grip("left")
robot.track("left",(40,20,85,100))
for _ in range(40):
    result=robot.monitor(history=True)
    if "lost" in result["sensors"]["track.left"]:
        break
    robot.wait(.15)
assert result["sensors"]["track.left"].get("lost") is False,result
assert result["sensors"]["grip.left"].get("width_m")>.104,result
robot.track("left",None)
robot.watch_grip("left",enabled=False)""")
    page.evaluate("window.fingers=Array(20).fill(0)")
    check("""robot.camera("head",raw=True)
robot.watch_hand("right")
robot.hands(right=pose,duration=.2)
robot.camera("head",raw=True)
robot.wait(.12)
actual=robot.hand("right")
assert actual.effort is None and np.allclose(actual.angles,pose),actual
m=robot.monitor(history=True)["sensors"]["hand.right"]
assert m["effort"]=={} and m["error_rad"]["index"]<1e-5,m
assert abs(m["gaps_m"]["index"]-.035)<.0001,m
robot.watch_hand("right",enabled=False)
observe(None)""")
    page.evaluate("window.missingRight=true")
    check("""robot.camera('head',raw=True)
p=robot.goto(by=[0,0,0],side='left',dry_run=True)
assert not p.ok and not p.submitted and 'both arm positions' in p.why,p
partial=robot.write({'left_elbow_joint':-.05},dry_run=True)
assert partial.ok and partial.warning,partial
blocked=robot.write({'left_shoulder_roll_joint':-.6},dry_run=True)
assert not blocked.ok and 'Self-collision' in blocked.why,blocked
assert not robot.goto(by=[0,0,0],side='right',dry_run=True).ok
local=robot.hand_geometry("right")
assert local.tips is None and local.local_tips.shape==(5,3)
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
    assert page.locator(".sim2real-devices").is_visible()
    page.locator(".sim2real-devices button").last.click()
    page.locator("#sim2real-code").fill("0002")
    page.locator(".sim2real-submit").click()
    page.wait_for_function("host.runtime().status().selected==='R2'")
    page.locator(".sim2real-entry").click()
    page.locator(".cr-robot").click()
    panel = page.locator(".cr-robot-console")
    assert panel.locator(".nb-robot-row .real-badge").count() == 2
    assert not panel.locator(".cr-hmi").is_visible()
    sim = panel.locator(".nb-robot-row[data-backend=sim] > button").first
    real = panel.locator(".nb-robot-row[data-backend=real] > button:first-child").first
    for button, mode, name in [
        (sim, "sim", "Cyan"),
        (real, "real", "R1"),
        (sim, "sim", "Cyan"),
    ]:
        assert not panel.locator(".nb-robot-row[inert]").count()
        button.click()
        page.wait_for_function(
            """([mode,name]) => {
              const s = host.runtime().status();
              return s.backend === mode && s.selected === name && s.ready && !s.switching;
            }""",
            arg=[mode, name],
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
      const result=await agent.runCode(`from metalbrew_sdk.robot import Robot
from metalbrew_sdk.rua import RUA
assert __REAL__ and Robot().instance=="R1" and Robot(instance="R2").instance=="R2"
r2=RUA(instance="R2", display=lambda image: None)
assert list(r2.state().cameras)==["head"]
assert list(r2.look("all", raw=True))==["head"]`);
      if (!result.success || window.unexpected) throw Error(window.unexpected || JSON.stringify(result));
      live.endAgentTask(session);
    }""")
    page.evaluate("""async () => {
      const main = performance.getEntriesByType('resource').find(e => e.name.includes('/src/main.js'));
      const { app } = await import(main.name);
      await host.runtime().selectRobot('real', 'R1');
      await app.select('B02_joints');
      const live = host.runtime(), status = live.status();
      if (live.project.id !== 'B02_joints' || status.backend !== 'real' ||
          status.available.real.join() !== 'R1,R2' || window.pairCount !== 2)
        throw Error('Changing examples must preserve REAL and both paired devices');
    }""")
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
