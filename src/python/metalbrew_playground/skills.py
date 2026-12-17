import math
from contextlib import ExitStack

import numpy as np
from IPython.display import Image, Markdown, display
from metalbrew_sdk.camera.camera import Cameras
from metalbrew_sdk.client import available_devices
from metalbrew_sdk.eef.wuji_hand2 import available_hands
from metalbrew_sdk.lift.lift import LiftControl
from metalbrew_sdk.motor.DM_CANFD import DM_Motor_Type, Motor, MotorControl
from metalbrew_sdk.robot import Runtime
from metalbrew_sdk.waist_encoder.waist_encoder import ExoSystem


class DeviceReport:
    """Read robot feedback without requesting control or changing enable state."""

    def __init__(self, *, real, language):
        self.zh = language == "zh"
        self.runtime = Runtime(backend="real" if real else "sim")
        self.robot = self.runtime.robot()
        if real:
            self.simulation = None
            self.online = available_devices(robot=self.robot.NAME)
        else:
            from metalbrew_playground import Simulation

            self.simulation = Simulation()

    def show_devices(self):
        display(Markdown(f"**{self.robot.NAME}**"))
        if self.simulation is None:
            label = "已注册设备" if self.zh else "Registered devices"
            print(label, ", ".join(sorted(self.online)))

    def _read_motors(self, bus, devices):
        samples = {}
        if bus["interface"] in self.online:
            motors = [
                Motor(DM_Motor_Type[spec["type"]], spec["id"], spec["master_id"])
                for spec in devices
            ]
            with ExitStack() as stack:
                reader = MotorControl(bus["interface"], motors, group=bus["group"])
                stack.callback(reader.close, disable=False)
                samples = dict(reader.refresh_status())
        return {
            spec.get("joint", spec.get("side")): samples.get(spec["id"])
            for spec in devices
        }

    def show_joints(self):
        if self.simulation is None:
            feedback = {}
            for bus in self.robot.BUSES:
                feedback.update(self._read_motors(bus, bus["motors"]))
        else:
            state = self.simulation.snapshot()
            torques = state.torque if state.torque is not None else [None] * len(state.qpos)
            values = zip(state.qpos, state.qvel, torques)
            feedback = dict(zip(self.simulation.model.joints, values))

        header = (
            "| 关节 | 角度 / rad | 速度 / rad·s⁻¹ | 力矩 / N·m |"
            if self.zh else "| Joint | Angle / rad | Velocity / rad·s⁻¹ | Torque / N·m |"
        )
        offline = "离线" if self.zh else "Offline"
        rows = [header, "| --- | ---: | ---: | ---: |"]
        for name, values in feedback.items():
            if values is None:
                rows.append(f"| {name} | {offline} | — | — |")
            else:
                angle, speed, torque = values[:3]
                effort = "—" if torque is None else f"{torque:.3f}"
                rows.append(f"| {name} | {angle:.3f} | {speed:.3f} | {effort} |")
        display(Markdown("\n".join(rows)))

    def _show_gripper(self, side, angle, effort):
        position = "夹爪位置" if self.zh else "gripper position"
        torque = "rad，力矩" if self.zh else "rad, torque"
        print(side, position, angle, torque, effort, "N·m")

    def show_peripherals(self):
        if self.simulation is not None:
            jaws = self.runtime.end_effector(self.runtime.eef_specs["gripper"], self.robot)
            jaws.poll()
            for side, angle, effort in zip(("left", "right"), jaws.position, jaws.effort):
                self._show_gripper(side, angle, effort)
            return

        config = self.robot.ROBOT_CONFIG
        gripper = config.get("eef", {}).get("gripper", {})
        for bus in self.robot.BUSES:
            interface = bus["interface"]
            jaws = [
                jaw for jaw in gripper.get("devices", ()) if jaw["interface"] == interface
            ]
            if jaws:
                for side, values in self._read_motors(bus, jaws).items():
                    if values is None:
                        print(side, "夹爪离线" if self.zh else "gripper offline")
                    else:
                        self._show_gripper(side, values[0], values[2])
            if f"{interface}-lift" in self.online:
                with ExitStack() as stack:
                    lift = LiftControl(interface)
                    stack.callback(lift.close, disable=False)
                    print("升降柱高度" if self.zh else "Lift height", lift.read_height(), "m")
        if "waist-encoder" in self.online:
            label = "腰部编码器" if self.zh else "Waist encoder"
            with ExoSystem(config["waist_encoder"]["port"]) as encoder:
                for node, status in encoder.get_status().items():
                    if status is not None:
                        print(label, node, status.angle, "rad")

    async def show_cameras(self):
        frame = "帧" if self.zh else "Frame"
        for channel, label in (
            ("global", "头部双目" if self.zh else "Stereo head camera"),
            ("left_wrist", "左腕相机" if self.zh else "Left wrist camera"),
            ("right_wrist", "右腕相机" if self.zh else "Right wrist camera"),
        ):
            name = f"observation.images.{channel}"
            async with Cameras(name) as camera:
                sequence, jpeg = await camera.next_frame(name)
            display(Markdown(f"**{label}** · {frame} {sequence}"))
            display(Image(data=jpeg, format="jpeg"))


class Hand:
    def __init__(self, *, real, language):
        self.runtime = runtime = Runtime(backend="real" if real else "sim", state_machine=False)
        sides = available_hands()
        if not sides:
            raise RuntimeError(
                "没有可用的 Wuji Hand 2，请检查网关版本和手的连接"
                if language == "zh"
                else "No Wuji Hand 2 available. Check gateway version and hand connection."
            )
        side = "left" if "left" in sides else sides[0]
        eef = runtime.end_effector(
            runtime.eef_specs["wuji_hand2"],
            runtime.robot(),
            hands={side: {}} if real else None,
        )
        self.hand = eef.hand(side)
        self.control = runtime.prepare(body=not real)
        print(f"Wuji Hand 2: {side}")

    async def move(self, pinch, wrap, thumb, transition):
        if not math.isfinite(transition) or transition <= 0:
            raise ValueError("Transition time must be positive and finite")
        if not all(math.isfinite(value) and 0 <= value <= 1 for value in (pinch, wrap)):
            raise ValueError("Grip amount must be within [0, 1]")
        if len(thumb) != 2 or not all(
            math.isfinite(value) and -1 <= value <= 1 for value in thumb
        ):
            raise ValueError("Thumb inputs must be within [-1, 1]")
        hand = self.hand
        async with self.runtime.session(self.control):
            start = hand.get_status().reshape(-1)
            target = hand._backend.transport.handSkill(hand._side, pinch, wrap, *thumb).to_py()
            delta = target - start
            target = np.empty_like(delta)

            def step(state):
                u = min(1.0, state.active_elapsed / transition)
                blend = u**3 * (10.0 + u * (-15.0 + 6.0 * u))
                np.multiply(delta, blend, out=target)
                np.add(start, target, out=target)
                hand.control_pos(target)

            await self.runtime.run(self.control, step, duration=transition + 0.5)
            return hand.get_status()

    async def edit(self, update):
        async with self.runtime.session(self.control):
            target = self.hand.get_status()
            update(target)
            self.hand.control_pos(target)
            await self.runtime.run(self.control, None, duration=1.0)
            return self.hand.get_status()
