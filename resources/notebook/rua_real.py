"""Exercise Lite's REAL adapter with synthetic JPEGs and joint updates only."""

import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

GATEWAY = """
export function openRobot({onState,onClose}) {
  const joints = window.axes ??= [...new Set([...host.runtime().status().joints, 'head_yaw_joint', 'head_pitch_joint'])];
  const channels = (window.hand ? ['global'] : ['global','left_wrist','right_wrist']).map(s => 'observation.images.'+s);
  let sequence = 0, feedback, state, config;
  const defaults = () => ({kp:20,kd:2,mode:'q',compensation_source:'command',transitioning:false});
  function tick() {
    sequence++;
    onState(state={t: sequence/60, grippers: {left:[0,0,0],right:[0,0,0]}, hands:window.fingers ? {right:[window.fingers]} : {}, joints: joints.map((name,i) =>
      window.missingRight && name.startsWith('right_') ? null :
      [window.moving && (name.startsWith('right_') || name === 'head_pitch_joint') ? sequence*.02 :
       name==='head_yaw_joint' ? window.yaw || 0 : 0,0,0])});
  }
  return {
    connect() {
      window.pairCount = (window.pairCount || 0) + 1;
      tick();
      // State feedback is independent of camera requests and JPEG encoding.
      feedback = setInterval(tick, 1000/60);
      return { id:'replay', cameras:Object.fromEntries(channels.map(c=>[c,[640,360]])), joints, robot:'LV1', registered_joints:joints, gains:joints.map(()=>[20,2]),
        model:window.hand?'semi_lv1_lift':'semi_lv1', link:{address:'offline',ethernet:false},
        tools:{left:window.hand?'wuji_hand2':'gripper',right:'wuji_hand2'},
        grippers:window.hand?[]:['left'], wuji_hand2:window.hand?['left','right']:['right'] };
    },
    command({rows,hands}) {
      window.lastRows = rows; window.requested = Object.keys(rows);
      if (hands?.right) {
        window.fingers = hands.right;
        tick();
      }
    },
    async request(op,args={}) {
      const {name}=args;
      if(op==='enter') {
        window.entries=(window.entries||0)+1;
        config=Object.fromEntries(joints.map(j=>[j, defaults()]));
        return {run:'offline',config,tools:window.hand?{}:{dm_left_gripper_drive_joint:0},state};
      }
      if(op==='configure') {
        args.joints.forEach((j,i)=>{
          if(args.reset) config[j]=defaults();
          else {
            for (const k of ['mode','compensation_source']) if(k in args) config[j][k]=args[k];
            for (const k of ['kp','kd']) if(k in args) config[j][k]=args[k][i];
          }
        });
      }
      if(['configure','commit'].includes(op)) return {config,tools:window.hand?{}:{dm_left_gripper_drive_joint:0}};
      if(op==='exit') return true;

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
    async disconnect() { this.close(); }, close() { clearInterval(feedback); onClose(); }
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
      if (ctx.permission.mode !== 'full') throw Error('Expected full access for bound RUA');
      const {turnCapabilities}=await import('/src/workspace/rua-capabilities.js');
      const capabilities=turnCapabilities(rt.entry.config, binding.id, rt.cameraNodes);
      capabilities.ik='keyik';
      window.h=(await import('/src/create/rua/harness.js')).createHarness(ctx, signal, binding, {capabilities});
    }""")

    def check(code):
        ok, log = page.evaluate(
            "async code=>{const r=await h.python({code});return [r.success,r.output]}",
            code,
        )
        assert ok, log
        print(log.strip())

    config = Path(__file__).resolve().parents[2] / "src/sim2real/real-camera.json"
    check(f"profiles={json.loads(config.read_text())!r}")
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
    assert f.time >= s.time and f.depth is None
    assert f.sync=='current-state-estimate'
    assert np.allclose(f.rotation.T@f.rotation,np.eye(3))
    assert np.allclose(f.project(f.position+f.rays(f.center)[0])[0],f.center)
assert np.allclose(left.position,[.36033159,.16573595,.20400305],atol=1e-6)
def expected(side):
    p = profiles[side]
    K = np.array(p["K"])
    scale = 640 / p["size"][0]
    f = (K[0,0]+K[1,1])*scale/2
    x,y = (K[:2,2]+.5)*scale-.5
    return np.array([[f,0,x],[0,f,y],[0,0,1]])
lk, rk = expected("left"), expected("right")
assert np.allclose(left.K,lk) and np.allclose(head.K,expected("head"))
assert np.allclose(right.K,rk-[[0,0,20],[0,0,10],[0,0,0]])
raw=robot.camera("left",raw=True)
assert not np.array_equal(raw.rgb,left.rgb)
assert np.array_equal(raw.calibrated().rgb,left.rgb) and left.calibrated() is left
assert np.array_equal(right.rgb,robot.camera("right").rgb[10:190,20:220])
assert np.array_equal(robot.camera("head",raw=True).rgb,raw.rgb)
assert np.array_equal(robot.image("onboard/left"),raw.rgb)
assert np.allclose(robot.look("all")["right"].K,rk)
preview=robot.onboard("left")
assert np.allclose(preview.K,lk)
assert np.mean(np.abs(preview.rgb.astype(float)-left.rgb)) < 1.0
observe()
assert np.allclose(views["head"].K,head.K) and np.allclose(views["left"].K,lk)
assert robot.model("cylinder")["size"][0]>.047
assert robot.outline(right,"cylinder",robot.locate(
    [[-.024,-.024,0],[.024,-.024,0],[.024,.024,0],[-.024,.024,0]],
    (right,[[60,50],[140,50],[140,130],[60,130]]))["pose"])["mask"].any()
""")
    page.locator(".cr-camera").click()
    controls = page.locator(".camera-calibration")
    assert not controls.count()
    edit = page.locator(".camera-robot .camera-edit")
    edit.click()
    controls.wait_for(state="visible")
    assert controls.get_by_text("默认", exact=True).count() == 3
    assert controls.locator(".camera-lens").count() == 3
    left = controls.locator('[data-lens="left"]')
    upload = left.locator("input")
    upload.set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": b"{}"}
    )
    left.get_by_role("alert").wait_for()
    upload.set_input_files(
        {
            "name": "test.json",
            "mimeType": "application/json",
            "buffer": b'{"size":[640,360],"fisheye":false,"K":[[301,0,319],[0,301,179],[0,0,1]],"D":[0,0,0,0,0,0,0,0]}',
        }
    )
    controls.get_by_text("自定义", exact=False).wait_for()
    check("""assert robot.camera("left").focal==301
assert np.allclose(robot.camera("head").K,head.K)
assert np.allclose(raw.calibrated().K,lk)""")
    left.get_by_role("button", name="左腕更多操作").click()
    with page.expect_download() as download:
        left.get_by_role("button", name="下载内参 JSON").click()
    assert json.loads(download.value.path().read_text())["K"][0][0] == 301
    left.get_by_role("button", name="左腕更多操作").click()
    left.get_by_role("button", name="恢复默认").click()
    assert not left.get_by_text("自定义").count()
    page.keyboard.press("Escape")
    assert edit.evaluate("el => el === document.activeElement")
    check('assert np.allclose(robot.camera("left").K,lk)')
    page.keyboard.press("Escape")
    page.evaluate("window.drop=true")
    check("""observe()
assert list(views)==['left'] and f is views['left']
assert 0 <= f.time <= robot.monitor()["time"]""")
    page.evaluate("window.drop=false")
    badge = page.locator(".cr-robot strong")
    assert "IDLE" in badge.inner_text(), badge.inner_text()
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
def adjust(obs,last):
    assert set(obs.views)=={"left"} and obs.views["left"].time is not None
    if last is None:
        return "goto",dict(by=[0,0,.01],side="left")
    assert last.result.ok and last.result.error_m>.005
    return None
loop=control(adjust,steps=2,cam="left")
assert loop.reason=="stop" and loop.steps==1 and loop.last.action=="goto"
assert history[-1].s is s and set(views)=={'left','right','head'}
assert len(robot.goto(by=[0,0,.01],side="left",dry_run=True).joints)==17
print(s.chains["left"])""")
    assert page.evaluate("""() => requested.some(n=>n.startsWith('waist_')) &&
      requested.some(n=>n.startsWith('left_')) &&
      requested.some(n=>n.startsWith('right_')) && requested.length===17 &&
      requested.length===Object.keys(lastRows).length &&
      requested.some((n,i)=>n.startsWith('waist_') && Math.abs(lastRows[n][2])>.00001)""")
    assert "RUN · Playground" in badge.inner_text()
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
def preshape(obs):
    assert set(obs.hands)=={'right'}
    obs,last=yield 'shape','hands',dict(right=pose,duration=.2)
    assert np.allclose(obs.hands['right'].angles,pose)
    assert abs(obs.hands['right'].gaps['index']-.035)<.0001
    yield 'unused','hands',dict(right=robot.hand_pose('open'))
r=control(preshape,steps=1)
assert r.reason=='limit' and r.last.stage=='shape' and len(r.stages)==1
robot.hands(right=pose,duration=.2)
robot.camera("head",raw=True)
robot.wait(.12)
actual=robot.hand("right")
assert actual.effort is None and np.allclose(actual.angles,pose),actual
m=robot.monitor(history=True)["sensors"]["hand.right"]
assert m["effort"]=={} and m["error_rad"]["index"]<1e-5,m
assert abs(m["gaps_m"]["index"]-.035)<.0001,m
observe(None)
assert hands['right'].watch['age_ms'] is not None and hands['right'].watch['opposition']==[]
robot.watch_hand("right",enabled=False)
observe(None,detail="silent")
assert hands['right'].watch is None
assert before.s is history[-2].s and hands["right"].angles.shape==(5,4)
p=robot.preview_pose({"right_elbow_joint":-.05},hand=pose,cam=robot.camera("head").rotated(3))
assert "thumb" in p.xyz["candidate"] and "wrist" in p.xyz["current"]
w={"waist_pitch_joint":.01}
for plan in (robot.write(w,dry_run=True),robot.keyframes([[.4,w]],dry_run=True)):
    assert plan.ok and plan.joints==w,plan
assert robot.keyframes([[.4,w],[.8,{"waist_roll_joint":0}]],dry_run=True).ok""")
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
assert m.time >= head.time and m.depth is None
v=dict(cam="head",rotate=3,crop=(0,0,300,300))
robot.look(**v)
clip=robot.review(-2,0,origin="now",count=3,**v)
assert clip.images and clip.sides == ["left","right"] and clip.curve, clip.errors
assert clip.coverage["head"]["selected"]==len(clip.frames)
r=robot.review(-2,0,origin="now",cam=[],side="right",samples=4,show=False)
assert len(r.curve)==4 and r.curve[-1]["right"]["angles"].shape==(5,4)
assert abs(r.curve[-1]["right"]["gaps_m"]["index"]-.035)<.0001
try:
    robot.hands(right=pose)
except ValueError as e:
    assert "pending" in str(e)
else:
    raise AssertionError("motion before review delivery")
assert robot.camera('head').sync=='current-state-estimate'""")
    assert page.evaluate("!window.unexpected")
    page.evaluate("h.close();host.runtime().endAgentTask(signal);window.moving=false")
    assert "RUN · Playground" in badge.inner_text()
    page.locator("#create-tab-1").click()
    page.evaluate("""async () => {
      const result = await host.runtime().runCode(`from metalbrew import robot
robot.configure_joints("left_arm",kp=0,compensation_source="feedback",transition=.1)
assert all(j["kp"] == 0 for j in robot.joint_config("left_arm").values())`, 'arm', 'user');
      if (!result.success) throw Error(result.output);
    }""")
    assert "RUN · Playground" in badge.inner_text()
    assert not page.locator(".workspace-robots .release-control").count()
    page.evaluate("""async () => {
      const result = await host.runtime().runCode(`from metalbrew import Robot
a = Robot()
assert all(j["kp"] == 0 for j in a.joint_config("left_arm").values())
a.configure_joints("left_arm", reset=True)
assert all(j["kp"] == 20 for j in a.joint_config("left_arm").values())`, 'restore', 'user');
      if (!result.success) throw Error(result.output);
    }""")
    assert page.evaluate("entries===1")
    page.locator("#create-tab-0").click()
    page.evaluate("window.hand=true")
    page.locator(".sim2real-entry").click()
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
      const result=await agent.runCode(`from metalbrew import Robot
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
      if (live.project.id !== 'B02_joints' || status.backend !== 'sim' ||
          status.available.real.join() !== 'R1,R2' || window.pairCount !== 2)
        throw Error('Changing examples must start in SIM and preserve both paired devices');
      await live.selectRobot('real', 'R1');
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
