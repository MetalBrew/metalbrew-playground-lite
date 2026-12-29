"""Local C01 and two browser peers. Chromium generates the camera feed."""

import os

from playwright.sync_api import sync_playwright


def check_reorder(page):
    tiles = page.locator(".camera-group figure")

    def order():
        return tiles.evaluate_all("items => items.map(item => item.dataset.cameraId)")

    before = order()
    assert len(before) == 2
    tiles.first.hover()
    page.mouse.down()
    page.locator("figure.lifted").wait_for()
    last = tiles.last.bounding_box()
    page.mouse.move(last["x"] + last["width"] / 2, last["y"] + last["height"] / 2)
    expected = before[1:] + before[:1]
    assert order() == expected
    page.mouse.up()
    assert order() == expected


def camera_layout(page):
    return page.locator(
        ".camera-group"
    ).evaluate_all("""groups => groups
      .sort((a,b)=>a.style.zIndex-b.style.zIndex)
      .map(g=>[g.style.translate,g.style.width,Array.from(g.querySelectorAll('figure'),p=>
        [p.dataset.cameraId,p.classList.contains('selected'),p.querySelector('.camera-picture').style.objectFit])])""")


def check_color(browser, origin):
    page = browser.new_page()
    page.route(
        origin + "/camera-test",
        lambda route: route.fulfill(
            content_type="text/html",
            body='<canvas style="width:1920px;height:1080px"></canvas>',
        ),
    )
    page.goto(origin + "/camera-test")
    page.evaluate("""async () => {
      const {createStage} = await import('/src/rendering/stage.js');
      const {createCameraCapture} = await import('/src/notebook/camera.js');
      const {virtualCamera} = await import('/src/workspace/observation.js');
      const {setThemeMode, setHolidayDecorations} = await import('/src/ui/theme.js');
      const {Mesh, BoxGeometry, MeshStandardMaterial} = await import('/node_modules/three/src/Three.js');
      setThemeMode('light');
      setHolidayDecorations(false);
      const canvas = document.querySelector('canvas');
      const stage = createStage(canvas);
      const capture = createCameraCapture(stage);
      const box = new Mesh(new BoxGeometry(.5,.5,.1), new MeshStandardMaterial({color:0xc32930}));
      box.position.y = .4;
      stage.setModel(box, {frameCamera:false});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const {camera} = stage;
      camera.position.set(0,.4,1);
      camera.lookAt(0,.4,0);
      camera.near = .005;
      camera.far = 10;
      camera.updateProjectionMatrix();
      stage.withCameraScene(() => stage.renderFrame());
      const ctx = new OffscreenCanvas(1920,1080).getContext('2d');
      ctx.drawImage(canvas,0,0,1920,1080);
      const reference = ctx.getImageData(0,0,1920,1080).data;
      const pose = virtualCamera({position:[0,-1,.4], target:[0,0,.4], fov:camera.fov});
      const frame = await capture({...pose, depth:true});
      if (Math.abs(frame.depth[540*1920+960] - .95) > .001) throw Error('Depth changed');
      let error = 0;
      for (let i=0; i<frame.rgb.length; i++) error += Math.abs(frame.rgb[i]-reference[i+Math.floor(i/3)]);
      if (error/frame.rgb.length > 1) throw Error('Camera color differs from the viewport');
      const overlay = box.clone();
      overlay.position.z = .5;
      overlay.layers.set(1);
      stage.scene.add(overlay);
      setThemeMode('dark');
      const dark = await capture(pose);
      if (dark.rgb.some((v,i)=>v!==frame.rgb[i])) throw Error('Theme or overlay leaked into camera');
      capture.dispose();
      stage.dispose();
    }""")
    page.close()
    print("Camera RGB, depth and theme isolation passed")


def check_angle(page, editor, default):
    slider = editor.get_by_role("slider")
    degrees = editor.get_by_role("spinbutton")
    slider.fill("120")
    slider.hover()
    editor.evaluate("""async el => {
      for (; el; el = el.parentElement)
        await Promise.allSettled(el.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity)
          .map(a => a.finished));
    }""")
    box = slider.bounding_box()
    inset = slider.evaluate("el => parseFloat(getComputedStyle(el).paddingLeft) + 16")
    y = box["y"] + box["height"] / 2

    def x(angle):
        return box["x"] + inset + (box["width"] - 2 * inset) * (angle - 1) / 178

    page.mouse.move(x(120), y)
    page.mouse.down()
    page.mouse.move(x(default), y)
    page.mouse.up()
    assert slider.input_value() == degrees.input_value() == str(default)
    slider.press("ArrowRight")
    assert degrees.input_value() == str(default + 0.1)
    degrees.fill(str(default - 0.1))
    assert slider.input_value() == str(default - 0.1)


def exercise(browser):
    origin = "http://127.0.0.1:" + os.getenv("VITE_PORT", "5173")
    check_color(browser, origin)
    errors = []

    def visit(path, width):
        page = browser.new_page(
            viewport={"width": width, "height": 910}, device_scale_factor=0.6
        )
        page.add_init_script("performance.setResourceTimingBufferSize(5000)")
        page.route_web_socket("**/*", lambda ws: None)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(90000)
        page.goto(origin + path, wait_until="domcontentloaded")
        return page

    page = visit("/?lang=zh&scene=C01_tag_pick", 1500)
    page.wait_for_selector(".cr-nav")
    page.evaluate("""async () => {
      const load = suffix => import(performance.getEntriesByType('resource')
        .find(e=>e.name.includes('/src/create/'+suffix+'.js')).name);
      window.host=await load('host');
      window.storage=await load('storage');
    }""")
    page.wait_for_function("""host.runtime()?.status().ready &&
        !document.body.matches('.is-loading,.is-finishing-load')""")
    page.evaluate("window.rt=host.runtime();window.nodes=rt.cameraNodes")
    assert page.evaluate("nodes.visible('Cyan')") == []
    assert not page.locator(".camera-label").count()
    cam = page.locator(".cr-camera")
    menu = page.locator(".cr-camera-menu")
    page.wait_for_timeout(600)
    cam.click()
    menu.wait_for(state="visible")
    add = menu.get_by_role("button", name="添加相机")
    assert add.is_visible()
    assert int(cam.locator("b").inner_text()) == 4
    assert (
        len(
            set(
                menu.locator(".nb-robot-row").evaluate_all(
                    "items=>items.map(e=>e.offsetHeight)"
                )
            )
        )
        == 1
    )
    assert menu.locator(".camera-robot [data-wrist-camera-side] svg").count() == 3
    add.click()
    editor = menu.locator(".camera-editor")
    slider = editor.get_by_role("slider", name="视场角")
    degrees = editor.get_by_role("spinbutton", name="视场角")
    assert slider.input_value() == degrees.input_value() == "60"
    check_angle(page, editor, 60)
    slider.fill("78.5")
    assert degrees.input_value() == "78.5"
    degrees.fill("71.2")
    assert slider.input_value() == "71.2"
    degrees.fill("180")
    assert not editor.evaluate("form => form.checkValidity()")
    degrees.fill("71.2")
    note = "相机位置，例如桌子对面"
    assert editor.get_by_placeholder(note).is_visible()
    assert editor.locator(".nb-position").inner_text() == "编辑位置"
    editor.locator("input").first.fill("Desk")
    editor.locator("button[type=submit]").click()
    assert int(cam.locator("b").inner_text()) == 5
    menu.locator(".nb-robot-row").filter(has_text="Desk").get_by_role(
        "button", name="编辑", exact=True
    ).click()
    assert slider.input_value() == degrees.input_value() == "71.2"
    menu.locator("input[type=text]").last.fill("侧面")
    menu.locator("button[type=submit]").click()
    page.evaluate("""async () => {
      const list = await nodes.agent({action:'edit',id:'Desk',name:'Front',fov:35});
      const {image,width,height} = await nodes.agent({action:'read',id:'Cyan/head'});
      if(width!==1920 || height!==1080 || list.mounted.length!==3)throw Error('Head camera');
      if(!image.startsWith('data:image/jpeg')||list.nodes[1].note!=='侧面'||list.nodes[1].fov!==35)throw Error('Camera edit');
      await nodes.agent({action:'remove',id:'Front'});
      if(JSON.parse(rt.project.files.get('playground.json')).cameras.length!==1)throw Error('Camera manifest');
    }""")
    head = menu.locator('[data-wrist-camera-side="2"]')
    head.click()
    page.wait_for_function("document.querySelector('.camera-picture')?.width===1920")
    assert "头部广角" in page.locator(".camera-group").text_content()
    assert page.locator(".camera-group").count() == 1
    page.keyboard.press("Escape")
    menu.wait_for(state="hidden")
    cam.click()
    head.click()
    menu.locator('[data-wrist-camera-side="0"]').click()
    page.wait_for_selector(".camera-picture")
    assert int(cam.locator("b").inner_text()) == page.evaluate(
        "nodes.mounted().length+1"
    )
    menu.locator(".nb-robot-row").filter(has_text="Top").locator("button").first.click()
    page.wait_for_selector('[data-camera-id="Top"] canvas.camera-picture')
    top = menu.locator(".nb-robot-row").filter(has_text="Top")
    top.get_by_role("button", name="编辑", exact=True).click()
    saved = degrees.input_value()
    check_angle(page, editor, 84)
    slider.fill("45")
    assert degrees.input_value() == "45"
    assert page.evaluate("nodes.list('sim')[0].fov") == float(saved)
    editor.get_by_role("button", name="取消").click()
    top.get_by_role("button", name="编辑", exact=True).click()
    assert degrees.input_value() == saved
    editor.get_by_role("button", name="取消").click()
    cam.click()
    menu.wait_for(state="hidden")
    windows = page.locator(".camera-group")
    assert windows.count() == 2
    assert page.locator("figure.selected").count() == 1
    sprite = page.locator(".camera-label .scene-badge")
    assert sprite.get_attribute("aria-pressed") == "true"
    page.locator("#scene").click(position={"x": 730, "y": 750})
    assert page.locator("figure.selected").count() == 0
    assert sprite.get_attribute("aria-pressed") == "false"
    sprite.press("Enter")
    assert windows.count() == 2
    assert sprite.get_attribute("aria-pressed") == "true"
    menu.wait_for(state="hidden")
    first, second = windows.first.bounding_box(), windows.last.bounding_box()
    page.mouse.move(first["x"] + 50, first["y"] + 50)
    page.mouse.down()
    page.mouse.move(
        second["x"] + second["width"] / 2, second["y"] + second["height"] / 2, steps=6
    )
    assert page.locator(".camera-group.manipulating").count() == 1
    page.mouse.up()
    assert windows.count() == 1
    page.wait_for_timeout(350)
    check_reorder(page)
    box = windows.first.bounding_box()
    page.mouse.move(box["x"] + box["width"] - 2, box["y"] + box["height"] - 2)
    page.mouse.down()
    page.mouse.move(
        box["x"] + box["width"] - 70, box["y"] + box["height"] - 35, steps=6
    )
    page.mouse.up()
    assert windows.first.bounding_box()["width"] < box["width"] - 30
    width = windows.first.bounding_box()["width"]
    tile = page.locator('[data-camera-id="Top"]')
    page.locator("#scene").click(position={"x": 730, "y": 750})
    assert not windows.locator(".camera-header .camera-info").count()
    other = windows.locator("figure:not([data-camera-id=Top])")
    other.click()
    assert "selected" in other.get_attribute("class")
    tile.click()
    assert "selected" in tile.get_attribute("class")
    page.mouse.wheel(0, 120)
    page.wait_for_function(
        "w=>document.querySelector('.camera-group').offsetWidth<w-1", arg=width
    )
    tile.hover()
    windows.first.locator(".camera-header button[aria-haspopup]").click()
    options = tile.locator(".camera-options")
    assert not options.locator(".camera-info").count()
    options.locator("input[type=checkbox]").last.uncheck()
    assert tile.locator(".camera-fill").is_visible()
    page.keyboard.press("Escape")
    tile.hover()
    windows.first.locator(".camera-ungroup").click()
    assert windows.count() == 2
    page.locator(".chat-tabs .chat-robot").filter(has_text="Cyan").click()
    page.locator(".cr-heading button[aria-label=能力]").click()
    capabilities = page.locator(".rua-capabilities")
    camera = capabilities.locator("[data-key=camera]")
    assert "已启用 3 台" in camera.inner_text()
    assert not camera.locator("input").count()
    camera.locator("button").click()
    assert "下一轮会话生效" not in capabilities.inner_text()
    assert capabilities.locator("[name=depth]").count() == 2
    recording = capabilities.locator("[data-key=recording] input")
    assert recording.is_checked()
    assert capabilities.locator("[name=record]:checked:enabled").count() == 3
    assert not capabilities.locator('[data-key="external/Top"] [name=record]').is_checked()
    recording.uncheck()
    assert capabilities.locator("[name=record]:disabled").count() == 4
    for side in ("right", "left"):
        capabilities.locator(f"[data-key={side}] [name=enabled]").uncheck()
    assert capabilities.locator("[data-key=head] [name=enabled]").is_disabled()
    assert capabilities.locator("[name=depth]:disabled").count() == 2
    for side in ("right", "left"):
        capabilities.locator(f"[data-key={side}] [name=enabled]").check()
    page.wait_for_function(
        "document.querySelectorAll('body > .focus-backdrop:not([hidden])').length === 1"
    )
    capabilities.locator('[data-key="external/Top"] [name=enabled]').check()
    recording.check()
    assert capabilities.locator("[name=record]:checked:enabled").count() == 3
    capabilities.locator('[data-key="external/Top"] .toggle-field:has([name=record])').click()
    capabilities.locator('[data-key=right] .toggle-field:has([name=record])').click()
    capabilities.locator(".rua-team-bar button").first.click()
    assert "已启用 4 台" in camera.inner_text()
    assert not recording.count()
    page.keyboard.press("Escape")
    page.evaluate("""async () => {
      const chat=storage.conversations.get(storage.ruaId('Cyan'));
      chat.robots=new Map();
      const signal=new AbortController().signal;
      const scoped=await host.readyRuntime(rt.project.id,signal,chat);
      const h=(await import('/src/create/rua/harness.js')).createHarness(scoped,signal,chat.binding,{});
      try{
        if('external' in JSON.parse(h.card))throw Error('Dynamic metadata in static card');
        const result=await h.python({code:[
          "assert set(robot.recording()['cameras'])=={'head','left','external/Top'}",
          "meta=robot.external_cameras()[0]",
          "assert meta['id']=='Top' and 'position' not in meta and 'target' not in meta",
          "e=robot.external('Top')",
          "assert e.rgb.shape==(1080,1920,3) and e.focal>0 and e.position is None and e.rotation is None",
          "assert robot.onboard('head').rgb.shape==(1080,1920,3)",
          "robot.look(e)"
        ].join('\\n')});
        if(!result.success||result.framesForChat.length!==1)throw Error(result.output);
        const replay=await h.python({code:"r=robot.review(-3,0,origin='now',cam='external/Top')\\nassert r.images, r.errors"});
        if(!replay.success)throw Error(replay.output);
        await nodes.agent({action:'access',id:'Top',robot:'Cyan',enabled:false});
        const current=await h.python({code:"assert robot.external('Top').rgb.shape==(1080,1920,3)"});
        if(!current.success)throw Error(current.output);
        if(nodes.visible('Cyan').length)throw Error('Access was not updated for the next turn');
      }finally{h.close();rt.endAgentTask(signal)}
    }""")
    page.locator(".cr-heading button[aria-label=能力]").click()
    assert "已启用 3 台" in camera.inner_text()
    page.keyboard.press("Escape")
    print("SIM cameras and per-turn RUA access passed")
    cam.click()
    menu.locator(".camera-robot").first.locator("button").first.click()
    page.wait_for_selector(".camera-group.grouped")
    sim_layout = camera_layout(page)
    node = visit("/phone/?mode=node&lang=zh", 390)
    lenses = node.locator(".camera-picker input[type=checkbox]")
    lenses.first.wait_for()
    assert lenses.count() == 3 and lenses.first.is_checked()

    node.locator(".camera-hub output b").wait_for()
    assert node.get_by_placeholder(note).first.is_visible()
    for width, height in [(844, 390), (390, 910)]:
        node.set_viewport_size({"width": width, "height": height})
        node.wait_for_timeout(350)
        assert node.evaluate("""() => {
          const root = document.documentElement;
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const label = rect('output>span'), code = rect('output b');
          return root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight
            && label.bottom <= code.top && Math.abs(label.left-code.left)<1
            && !document.querySelector('.camera-session button:not([hidden])');
        }""")
    first_code = node.locator(".camera-hub output b").text_content()
    node.locator(".camera-picker .toggle-field").last.click()
    node.locator(".camera-hub output b").wait_for()
    assert node.locator(".camera-hub video:visible").count() == 2
    assert node.locator(".camera-picker b").inner_text() == "已选 2 台"
    node.locator("[data-estimate]").first.click()
    node.locator(".camera-hub output b").wait_for()
    node.locator("input[name=node]").fill("工作台")
    node.locator(".camera-hub input[type=number]").first.fill("52")
    node.locator(".camera-hub input[type=text]").first.fill("桌子前方")
    node.locator(".camera-hub input[type=number]").last.fill("70")
    node.locator(".camera-hub input[type=text]").last.fill("顶部")
    code = node.locator(".camera-hub output b").text_content()
    assert code == first_code and len(code) == 4 and code.isascii() and code.isdigit()
    assert node.locator(".camera-hub output b span").evaluate_all(
        "slots => slots.every(s => /^[A-Z0-9]{4}$/.test(s.dataset.strip.replaceAll('\\n','')))"
    )
    cam.click()
    menu.locator(".nb-connect").click()
    pair = menu.locator(".camera-remote")
    pair.locator("button").click()
    page.wait_for_function(
        "document.querySelector('.camera-pair-link img')?.naturalWidth>0"
    )
    assert "mode=node" in pair.locator("a").get_attribute("href")
    assert page.evaluate("""() => {
      const top = document.querySelector('.cr-topbar');
      const cameras = document.querySelector('.wrist-camera-area');
      return +getComputedStyle(top).zIndex > +getComputedStyle(cameras).zIndex;
    }""")
    page.locator("#sim2real-code").fill(code)
    page.locator(".sim2real-submit").click()
    page.wait_for_function("rt.status().backend==='real'&&!rt.status().switching")
    node.locator("[data-stop]").wait_for()
    assert node.locator(".camera-session button:visible").count() == 1
    assert node.locator(".camera-hub output b").is_hidden()
    assert menu.is_visible() and page.locator("#sim2real-code").is_visible()
    assert page.locator(".cr-robot-name").inner_text() == "暂无机器人"
    assert menu.locator(".nb-robot-row[data-backend=sim][inert]").count() >= 2
    page.wait_for_function("""()=>{const views=document.querySelectorAll('video.camera-picture');
      return views.length===2 && [...views].every(v=>v.videoWidth>300 && v.videoHeight>0 && !v.paused)}""")
    page.evaluate("""async()=>{
      const {nodes:[camera,top]}=await nodes.agent({action:'list'});
      if(top.nodeName!=='工作台'||top.note!=='顶部'||top.fov!==70||nodes.visible('R1').length!==2)throw Error('Second camera metadata');
      const [a,b]=await Promise.all([camera,top].map(c=>nodes.rua({op:'read',id:c.id},'R1')));
      if(!a.rgb.length||!b.rgb.length||a.rgb.every((v,i)=>v===b.rgb[i]))throw Error('Expected independent camera feeds');
      if(camera.nodeName!=='工作台'||camera.note!=='桌子前方'||camera.fov!==52||nodes.visible('R1')[0].id!==camera.id)throw Error('REAL metadata');
      const {image,width,height}=await nodes.agent({action:'read',id:camera.id});
      if(!width||!height||image.length<1000) throw Error('Missing JPEG');
      const frame=await nodes.rua({op:'read',id:camera.id},'R1');
      if(frame.rgb.length!==3*width*height||JSON.parse(frame.frame).position!==null)throw Error('REAL image');
      if(await nodes.agent({action:'read',id:'Top'}).then(()=>true,()=>false))throw Error('SIM leaked into REAL');
    }""")
    assert page.locator(".cr-robot .empty path[stroke-dasharray]").count() == 1
    for button in [
        menu.locator(".sim2real-row button"),
        menu.locator(".nb-robot-row .disconnect-button").first,
    ]:
        assert button.inner_text() == "断开" and button.locator("svg").count() == 1
    real_layout = camera_layout(page)
    assert len(real_layout) == 1 and len(real_layout[0][2]) == 2
    for backend, expected in [("sim", sim_layout), ("real", real_layout)]:
        page.locator(f".notebook-environment [data-mode={backend}]").click()
        page.wait_for_function(
            "mode => rt.status().backend===mode && !rt.status().switching", arg=backend
        )
        assert camera_layout(page) == expected, (backend, expected, camera_layout(page))
    cam.click()
    menu.locator(".nb-connect").click()
    node.locator("[data-rotate]").first.click()
    page.wait_for_function(
        """async()=>{const image=await nodes.agent({action:'read',id:nodes.visible('R1')[0].id}); return image.width < image.height}"""
    )
    page.wait_for_function(
        "[...document.querySelectorAll('video.camera-picture')].some(v=>v.clientHeight>v.clientWidth)"
    )
    node.locator("video").last.evaluate(
        "v => v.srcObject.getVideoTracks()[0].dispatchEvent(new Event('ended'))"
    )
    page.wait_for_function("nodes.visible('R1').length===1")
    assert page.evaluate("""async () => {
      const [remaining] = nodes.visible('R1');
      const frame = await nodes.rua({op:'read',id:remaining.id},'R1');
      return remaining.note==='桌子前方' && frame.rgb.length>0;
    }""")
    menu.locator(".sim2real-row button").click()
    node.locator(".camera-hub output b").wait_for()
    assert (
        node.locator("[data-stop]").is_hidden()
        and node.locator("[data-start]").is_hidden()
    )
    assert node.locator(".camera-picker input:checked").count() == 1
    assert node.locator(".camera-note input:visible").input_value() == "桌子前方"
    assert node.locator(".camera-note input:visible").is_enabled()
    page.wait_for_function("rt.status().backend==='sim'&&!rt.status().switching")
    assert camera_layout(page) == sim_layout
    page.locator("#sim2real-code").fill(
        node.locator(".camera-hub output b").text_content()
    )
    page.locator(".sim2real-submit").click()
    node.locator("[data-stop]").wait_for()
    page.wait_for_function("rt.status().backend==='real'&&!rt.status().switching")
    node.locator("[data-stop]").click()
    node.locator(".camera-hub output b").wait_for()
    page.wait_for_function("rt.status().backend==='sim'&&!rt.status().switching")
    assert node.locator(".camera-note input:visible").input_value() == "桌子前方"
    node.locator(".camera-picker .toggle-field").first.click()
    assert node.locator(".lens-empty svg").is_visible()
    local = menu.locator(".camera-local")
    local.locator(":scope > button").click()
    local.locator(".local-lenses button").first.click()
    page.wait_for_function("rt.status().backend==='real'&&!rt.status().switching")
    page.wait_for_function("document.querySelector('video.camera-picture')?.videoWidth>300")
    assert menu.is_visible() and "本机" in menu.locator(".sim2real-row").inner_text()
    assert page.evaluate("""async()=>{const id=nodes.visible('R1')[0].id;
      const frame=await nodes.rua({op:'read',id},'R1');return frame.rgb.length>0}""")
    menu.locator(".nb-robot-row[data-backend=real] [data-camera]").click()
    page.wait_for_function("!document.querySelector('.camera-picture')")
    page.evaluate(
        "nodes.edit({action:'edit',id:nodes.visible('R1')[0].id,note:'本机相机'})"
    )
    assert not page.locator(".camera-picture").count()
    menu.locator(".sim2real-row button").click()
    page.wait_for_function("rt.status().backend==='sim'&&!rt.status().switching")
    assert not errors, errors
    print("Four-digit pairing, WebRTC, REAL-only access and disconnect passed")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        instance = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM"),
            args=[
                "--enable-unsafe-swiftshader",
                "--use-fake-device-for-media-stream=device-count=3,fps=30",
                "--use-fake-ui-for-media-stream",
            ],
        )
        try:
            exercise(instance)
        finally:
            instance.close()
