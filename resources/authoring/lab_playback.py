"""Exercise studio playback in SIM and through an offline WebRTC peer."""

import os

from playwright.sync_api import sync_playwright

OFFLINE_PEER = """
window.channels = []
window.packets = []
window.RTCPeerConnection = class {
  iceGatheringState = 'complete'
  createOffer() {return {sdp:'offline'}}
  setLocalDescription(offer) {this.localDescription = offer}
  setRemoteDescription() {}
  close() {}
  createDataChannel(channel) {
    channels.push(channel)
    return {readyState:'open', send(data) {
      const frame = JSON.parse(data)
      packets.push({channel, ...frame})
      if(channel !== 'session') return
      const {id,op} = frame
      const joints = ['waist_pitch_joint','left_elbow_joint','head_yaw_joint']
      const result = op === 'hello' ? {
        id:'replay',cameras:{},tools:{left:'wuji_hand2',right:'wuji_hand2'},robot:'LV1',model:'semi_lv1',joints,registered_joints:joints,gains:joints.map(()=>[20,2]),link:{address:'offline',ethernet:true},grippers:[],wuji_hand2:['left','right']
      } : op === 'enter' ? {
        run:'offline',tools:{},config:{},state:{joints:[[0],[0],[0]],hands:{left:[Array(20).fill(0)],right:[Array(20).fill(0)]}}
      } : {}
      queueMicrotask(()=>this.onmessage({data:JSON.stringify({id,result})}))
    }}
  }
}
"""


def check_sdk(page, video):
    page.locator(".sim2real-entry").click()
    page.locator("#sim2real-code").fill("0001")
    page.locator(".sim2real-submit").click()
    page.locator(".is-connected .sim2real-entry").click()
    assert page.evaluate("channels") == ["session", "state", "camera"]
    assert page.evaluate("packets") == [{"channel": "session", "op": "hello", "id": 1}]
    if video:
        page.locator(".video-imitation-play").first.click()
        toggle = page.locator(".video-imitation-playback .demo-toggle")
    else:
        toggle = page.locator(".studio-player .demo-toggle")
        toggle.click()
    page.wait_for_function("packets.filter(p => p.channel === 'state').length > 10")
    toggle.click()
    page.wait_for_function("packets.at(-1).op === 'commit'")
    assert page.evaluate("""() => {
      const [,request,...frames] = packets
      const last=frames.pop()
      return request.op==='enter' && last.run==='offline' && last.op==='commit' &&
        last.sequence > frames.at(-1).sequence && frames.every((p,i) =>
          p.run==='offline' && Object.keys(p.rows).length===3 && p.rows.waist_pitch_joint.length===1 &&
          p.hands.left.length===20 && p.hands.right.length===20 &&
          [...Object.values(p.rows).flat(),...p.hands.left,...p.hands.right].every(Number.isFinite) &&
          p.channel==='state' && (!i || p.sequence > frames[i-1].sequence))
    }""")


def check_motion(page):
    action = page.locator('[data-motion="demo-joint-limits-left"]')
    if not action.is_visible():
        page.locator("details.catalog-group", has=action).locator("summary").click()
    action.click()
    player = page.locator(".studio-player")
    toggle = player.locator(".demo-toggle")
    toggle.wait_for()
    assert toggle.is_enabled()
    assert page.locator(".cr-time").inner_text() == "--:--"
    toggle.click()
    page.wait_for_function(
        "document.querySelector('.studio-player .demo-seek').valueAsNumber > 0"
    )
    toggle.evaluate("button => { button.click(); button.click(); }")
    assert toggle.get_attribute("title") == "暂停动作"
    seek = player.locator(".demo-seek")
    seek.evaluate("""slider => {
      for (let i = 1; i <= 32; i++) {
        slider.value = i;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }""")
    assert toggle.get_attribute("title") == "播放动作"
    assert page.locator(".cr-time").inner_text() == "00:32"
    toggle.click()
    page.wait_for_function(
        "document.querySelector('.studio-player .demo-seek').valueAsNumber > 32.5"
    )
    page.locator('[data-motion="demo-vanishing-coin"]').click()
    page.locator('[data-motion="demo-vanishing-coin"].active').wait_for()
    toggle.click()
    page.wait_for_function(
        "document.querySelector('.studio-player .demo-seek').valueAsNumber > 0.5"
    )
    page.locator(".cr-reset").click()
    page.wait_for_function("document.querySelector('.cr-time').textContent === '--:--'")


def check_video(page):
    page.locator(".video-imitation-play").first.click()
    page.wait_for_function(
        "document.querySelector('.video-imitation-media video').currentTime > 0.5"
    )
    page.locator(".video-imitation-playback .demo-toggle").click()
    page.wait_for_function(
        "document.querySelector('.video-imitation-media video').paused"
    )
    page.locator(".video-imitation-actions .demo-collapse").click()
    assert page.locator(".cr-time").inner_text() == "--:--"


if __name__ == "__main__":
    origin = "http://127.0.0.1:" + os.getenv("VITE_PORT", "5173")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM"),
            args=["--enable-unsafe-swiftshader"],
        )
        for studio, check in [
            ("motion", check_motion),
            ("video", check_video),
        ]:
            page = browser.new_page(
                viewport={"width": 1420, "height": 820}, device_scale_factor=0.55
            )
            page.route_web_socket("**/*", lambda ws: None)
            page.add_init_script(OFFLINE_PEER)
            page.route(
                "**/api/sim2real/**",
                lambda route: route.fulfill(json={"sdp": "offline"}),
            )
            errors = []
            page.on("pageerror", errors.append)
            page.set_default_timeout(60000)
            page.goto(
                f"{origin}/?lang=zh&studio={studio}", wait_until="domcontentloaded"
            )
            page.wait_for_function("""document.querySelector('.cr-time')
                && !document.body.matches('.is-loading,.is-finishing-load')""")
            assert page.locator(".cr-time").inner_text() == "--:--"
            check(page)
            check_sdk(page, check is check_video)
            page.goto("about:blank")
            assert not errors, errors
            page.close()
            print(studio, "passed")
        browser.close()
