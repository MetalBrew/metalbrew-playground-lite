from collections import deque
from contextlib import ExitStack, contextmanager
from time import perf_counter, sleep
from types import SimpleNamespace

import mujoco
import numpy as np

from core.process import DISPLAY_HZ, GracefulExit
from input_devices.vr.vr import UDP_IP, UDP_PORT
from playground_lite.resources.scenes.A01_basic.controllers import (
    RelativeHands,
)


@contextmanager
def simulation_viewer(
    model,
    data,
    *,
    renderer,
    callback,
    keys,
    camera,
    option,
    image_sizes=(),
    choices=(),
):
    from importlib import import_module

    module = import_module(f"visualization.{renderer}")
    viewer = module.Visualization(
        model,
        data,
        key_callback=callback,
        key_codes=keys,
        interactive=True,
        camera=camera,
        option=option,
        image_sizes=image_sizes,
        choices=choices,
    )
    try:
        yield viewer
    finally:
        viewer.close()


def add_viewer_arguments(parser):
    parser.add_argument("--renderer", choices=("web", "mujoco"), default="web")
    parser.add_argument(
        "--xr", action="store_true", help="使用 XR 输入；默认拖动末端目标"
    )
    parser.add_argument("--ip", default=UDP_IP)
    parser.add_argument(
        "--port",
        type=int,
        default=UDP_PORT,
        help="XR UDP 端口；网页端口使用 WEB_VIEWER_PORT",
    )
    parser.add_argument(
        "--view-to-head",
        type=float,
        nargs=3,
        default=(0, 0, 0.35),
        metavar=("X", "Y", "Z"),
    )


class DesktopControl:
    def __init__(self, scene):
        self.scene = scene
        self.closure = np.zeros(2)
        self.targets = scene.ik_targets.copy()
        self.rotation = np.zeros(9)

    def reset(self):
        self.closure.fill(0)

    def take_over(self):
        scene = self.scene
        for side, hand in enumerate(scene.hands):
            mid, wrist = scene.target_mocap[side], scene.wrists[side]
            scene.data.mocap_pos[mid] = scene.data.xpos[wrist]
            scene.data.mocap_quat[mid] = scene.data.xquat[wrist]
            limit = hand.limits[0, 1] if scene.grippers else 0.9
            self.closure[side] = np.clip(hand.command[0] / limit, 0, 1)

    def update(self):
        scene = self.scene
        for side, mid in enumerate(scene.target_mocap):
            self.targets[side, :3, 3] = scene.data.mocap_pos[mid]
            mujoco.mju_quat2Mat(self.rotation, scene.data.mocap_quat[mid])
            self.targets[side, :3, :3] = self.rotation.reshape(3, 3)
        scene.control_arms(self.targets, (True, True))
        for side, hand in enumerate(scene.hands):
            desired = hand.command
            if scene.grippers:
                desired[0] = self.closure[side] * hand.limits[0, 1]
            else:
                desired.reshape(5, 4)[1:] = hand.closed * self.closure[side]
                desired[:4] = (
                    np.array((0.8, -0.5 if side == 0 else 0.5, 0.8, 0.8))
                    * self.closure[side]
                )
                np.clip(desired, hand.limits[:, 0], hand.limits[:, 1], out=desired)


def run_simulation(scene, args, automatic_factory=None):
    actions = deque(maxlen=32)
    with ExitStack() as resources:
        resources.callback(scene.close)
        relative = receiver = None
        desktop = DesktopControl(scene)
        automatic = None

        def automatic_runner(factory):
            nonlocal automatic
            if automatic is None:
                automatic = factory()
                resources.callback(lambda runner=automatic: print(runner.close()))
            else:
                automatic.reset()
            return automatic

        if automatic_factory is not None and args.auto:
            automatic_runner(automatic_factory)
        active_automatic = automatic
        if args.xr:
            from input_devices.vr.vr import VRController

            relative = RelativeHands(scene, args.view_to_head)
            receiver = VRController(
                args.ip, args.port, hand_tracking=not scene.grippers
            )
            resources.callback(receiver.close)
            receiver.start()
        exiting = resources.enter_context(GracefulExit())
        camera, option = mujoco.MjvCamera(), mujoco.MjvOption()
        scene.configure_viewer(SimpleNamespace(cam=camera, opt=option))
        keys = {
            32: "启动 / 暂停",
            259: "重置场景",
            79: "重置物体",
            81: "退出",
            **scene.action_labels,
        }
        choices = (
            ("IK 解算器", {"KeyIK": 87, "QP": 77}, "KeyIK"),
            *scene.viewer_choices,
        )
        for _, options, _ in choices:
            keys.update({code: label for label, code in options.items()})
        if scene.start_key is not None:
            keys = {scene.start_key: keys[scene.start_key], **keys}
        keys.update({72: "张开双手", 74: "左手抓取 / 松开", 75: "右手抓取 / 松开"})
        if automatic_factory is not None:
            keys[65] = "自动 / 手动"
        if relative is not None:
            keys[82] = "重置输入参考"
        viewer = resources.enter_context(
            simulation_viewer(
                scene.model,
                scene.data,
                renderer=args.renderer,
                callback=actions.append,
                keys=keys,
                camera=camera,
                option=option,
                image_sizes=scene.image_sizes,
                choices=choices,
            )
        )
        commands = scene.viewer_keys(viewer)
        paused = False
        tick = rate_tick = 0
        realtime = 1.0
        deadline = published = rate_started = perf_counter()
        while viewer.is_running() and not exiting.stop:
            with viewer.lock():
                viewer.poll()
                while actions:
                    code = actions.popleft()
                    if code == 81:
                        exiting.stop = True
                    elif code == 32:
                        paused = not paused
                        if relative is not None:
                            relative.space = None
                    elif code == 259:
                        scene.reset()
                        desktop.reset()
                        if automatic is not None:
                            automatic.reset()
                        if relative is not None:
                            relative.space = None
                    elif code in (87, 77):
                        scene.ik.backend = "keyik" if code == 87 else "qp"
                        scene.target[:] = scene.data.qpos[scene.controlled_q]
                    elif code == scene.start_key and automatic_factory is not None:
                        commands[code]()
                        active_automatic = automatic_runner(automatic_factory)
                        paused = False
                    elif code == 65 and automatic_factory is not None:
                        if active_automatic is None:
                            active_automatic = automatic_runner(automatic_factory)
                        else:
                            active_automatic = None
                            desktop.take_over()
                            if relative is not None:
                                relative.space = None
                    elif code == 72 and active_automatic is None:
                        desktop.closure.fill(0)
                        scene.reset_hands(open_hand=True)
                    elif code in (74, 75) and active_automatic is None:
                        desktop.closure[code - 74] = desktop.closure[code - 74] < 0.5
                    elif code == 82 and relative is not None:
                        relative.space = None
                    elif code in commands:
                        commands[code]()
                        if code == 79 and automatic is not None:
                            automatic.reset()
                    elif code == 79:
                        scene.reset_objects()
                if exiting.stop:
                    break
                if not paused:
                    if tick % scene.control_steps == 0:
                        if active_automatic is not None:
                            active_automatic.update()
                        elif relative is not None:
                            relative.drive(receiver)
                        else:
                            desktop.update()
                    if tick % scene.logistics_steps == 0:
                        scene.logistics()
                    scene.step()
                    tick += 1
            now = perf_counter()
            if now - published >= 1 / DISPLAY_HZ:
                if now - rate_started >= 1:
                    realtime = (
                        (tick - rate_tick)
                        * scene.model.opt.timestep
                        / (now - rate_started)
                    )
                    rate_started, rate_tick = now, tick
                images = (
                    active_automatic.images()
                    if active_automatic is not None
                    else scene.viewer_images()
                )
                mode = (
                    "paused"
                    if paused
                    else "auto"
                    if active_automatic is not None
                    else relative.mode
                    if relative is not None
                    else "desktop"
                )
                message = f"{scene.title}\n{scene.instructions}\n{scene.viewer_text()}\nMode: {mode} | Realtime: {realtime:.2f}x | IK: {scene.ik.backend.upper()} {scene.error}"
                if receiver is not None:
                    message += f" | UDP: {receiver.error}"
                viewer.publish(message, images)
                published = now
            deadline += scene.model.opt.timestep
            if deadline < now - 0.05:
                deadline = now
            remaining = deadline - perf_counter()
            if remaining > 0:
                sleep(remaining)
