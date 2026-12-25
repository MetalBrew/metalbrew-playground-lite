"""Exercise the lab controls in a local SIM browser session."""

import os

from playwright.sync_api import sync_playwright


def check_motion(page):
    page.locator('[data-motion="demo-joint-limits-left"]').click()
    player = page.locator(".studio-player")
    toggle = player.locator(".demo-toggle")
    toggle.wait_for()
    assert toggle.is_enabled()
    assert page.locator(".cr-time").inner_text() == "--:--"
    toggle.click()
    page.wait_for_function("document.querySelector('.studio-player .demo-seek').valueAsNumber > 0")
    # Both clicks must take effect even before the worker acknowledges pause.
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
    page.wait_for_function("document.querySelector('.studio-player .demo-seek').valueAsNumber > 32.5")
    page.locator('[data-motion="demo-vanishing-coin"]').click()
    page.locator('[data-motion="demo-vanishing-coin"].active').wait_for()
    toggle.click()
    page.wait_for_function("document.querySelector('.studio-player .demo-seek').valueAsNumber > 0.5")
    page.locator(".cr-reset").click()
    page.wait_for_function("document.querySelector('.cr-time').textContent === '--:--'")


def check_video(page):
    page.locator(".video-imitation-play").first.click()
    page.wait_for_function("document.querySelector('.video-imitation-media video').currentTime > 0.5")
    page.locator(".video-imitation-playback .demo-toggle").click()
    page.wait_for_function("document.querySelector('.video-imitation-media video').paused")
    page.locator(".video-imitation-actions .demo-collapse").click()
    assert page.locator(".cr-time").inner_text() == "--:--"


if __name__ == "__main__":
    origin = "http://127.0.0.1:" + os.getenv("VITE_PORT", "5173")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM"),
            args=["--enable-unsafe-swiftshader"],
        )
        for scene, check in [
            ("D01_motion_generation", check_motion),
            ("D03_video_imitation", check_video),
        ]:
            page = browser.new_page(viewport={"width": 1420, "height": 820}, device_scale_factor=0.55)
            page.route_web_socket("**/*", lambda ws: None)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.set_default_timeout(60000)
            page.goto(f"{origin}/?lang=zh&scene={scene}", wait_until="domcontentloaded")
            page.wait_for_function("""document.querySelector('.cr-time')
                && !document.body.matches('.is-loading,.is-finishing-load')""")
            assert page.locator(".cr-time").inner_text() == "--:--"
            page.locator('a[href="#library"]').first.click()
            check(page)
            assert not errors, errors
            page.close()
            print(scene, "passed")
        browser.close()
