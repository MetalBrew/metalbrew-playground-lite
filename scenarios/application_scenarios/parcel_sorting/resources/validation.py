import numpy as np


def check_xr(scene):
    import socket
    import struct
    from time import perf_counter, sleep

    from input_devices.vr.vr import VRController
    from playground_lite.scenarios.application_scenarios.basic_operation.controllers import (
        RelativeHands,
    )

    targets = RelativeHands(scene)
    expected = scene.wrist_offsets["controllers"].copy()
    expected[:, :3, 3] += (
        np.array(((0.3, 0.167, -0.35), (0.3, -0.167, -0.35))) + targets.anchor
    )
    controller = scene.hands[0]
    controller.reset()
    controller.command.fill(0)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    receiver = VRController("127.0.0.1", port)
    node = struct.Struct("<6hB6hB")
    sequence = 0

    def frame(
        sender,
        *,
        enabled=True,
        tracked=True,
        held=False,
        trigger=0.5,
        grip=0.9,
        rotated=False,
        world_shift=(0, 0, 0),
        hand_shift=(0, 0, 0),
    ):
        nonlocal sequence
        sequence += 1
        flags = 127 if tracked else 67
        payload = bytearray(2099)
        struct.pack_into("<I", payload, 0, 4)
        head = np.array((0.0, 0.0, 1.6)) + world_shift
        rotation = (
            np.array(((0, -1, 0), (1, 0, 0), (0, 0, 1))) if rotated else np.eye(3)
        )

        def write_node(offset, position, orientation_rotated, node_flags):
            position_mm = np.rint(np.asarray(position) * 1000).astype(int)
            node.pack_into(
                payload,
                offset,
                *position_mm,
                0,
                0,
                32767 if orientation_rotated else 0,
                0,
                *([0] * 6),
                node_flags,
            )

        write_node(4, head, rotated, flags)
        for index, position in enumerate(
            ((0.231, 0.167, 0.148), (0.231, -0.167, 0.148)), 1
        ):
            offset = 4 + index * 39
            write_node(offset, position, False, flags | (128 if held else 0))
            struct.pack_into(
                "<HHB4h",
                payload,
                offset + 26,
                0,
                0,
                7,
                0,
                0,
                round(trigger * 32767),
                round(grip * 32767),
            )
        for offset, lateral in ((121, 0.167), (797, -0.167)):
            position = head + rotation @ np.array((0.3, lateral, -0.35)) + hand_shift
            write_node(offset, position, rotated, flags)
        app_flags = 1 | 8 | (2 if enabled else 0)
        for stream, (offset, length) in enumerate(
            ((0, 121), (121, 676), (797, 676), (1473, 626))
        ):
            packet = (
                struct.pack(
                    "<IIQH", 17, sequence, sequence * 10000000, app_flags | stream << 8
                )
                + payload[offset : offset + length]
            )
            sender.sendto(packet, ("127.0.0.1", port))
        deadline = perf_counter() + 1
        while perf_counter() < deadline:
            raw = receiver.read()
            if raw is not None and raw.seq == sequence:
                targets.update(raw)
                return
            sleep(0.001)
        raise RuntimeError("本机 XR 协议收包超时")

    def update_fingers():
        for _ in range(50):
            controller.update(None, targets.controls[0])

    try:
        receiver.start()
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
            frame(sender, held=True)
            if not all(targets.valid) or not np.allclose(targets.targets, expected):
                raise RuntimeError("XR 原始手柄到胸前 VIEW 的映射错误")
            update_fingers()
            if abs(controller.command[0] - 0.45) > 0.001:
                raise RuntimeError("夹爪未由扳机驱动，或错误使用 grip 拖动轴")
            frame(sender, world_shift=(0.8, -1.1, 0.5), held=True, grip=0)
            if not np.allclose(targets.targets, expected):
                raise RuntimeError("操作者整体移动导致夹爪目标偏移")
            frame(sender, world_shift=(0.8, -1.1, 0.5), rotated=True)
            if not np.allclose(targets.targets, expected, atol=1e-4):
                raise RuntimeError("VIEW 与手柄共同旋转后胸前目标发生偏移")
            frame(sender, hand_shift=(0.04, 0, 0))
            moved = expected.copy()
            moved[:, 0, 3] += 0.04
            if not np.allclose(targets.targets, moved):
                raise RuntimeError("胸前相对手部运动未正确传递")
            saved = targets.targets.copy()
            for options in ({"enabled": False}, {"tracked": False}):
                frame(sender, hand_shift=(0.2, 0, 0), **options)
                update_fingers()
                if (
                    any(targets.valid)
                    or not np.array_equal(saved, targets.targets)
                    or abs(controller.command[0] - 0.45) > 0.001
                ):
                    raise RuntimeError("失能或 VIEW 失跟踪后未保持目标")
            frame(sender, trigger=0)
            update_fingers()
            if controller.command[0] > 0.001:
                raise RuntimeError("扳机释放后夹爪未张开")
            targets.space = None
            frame(sender, world_shift=(1.2, -0.8, 1), trigger=0)
            if not np.allclose(targets.targets, expected):
                raise RuntimeError("输入参考复位后未保持胸前相对映射")
            sleep(0.11)
            targets.update(receiver.read())
            if any(targets.valid):
                raise RuntimeError("超时输入仍然有效")
    finally:
        receiver.close()
    return {
        "xr_udp": "passed",
        "chest_relative_pose": "passed",
        "walking_invariant": "passed",
        "common_rotation_invariant": "passed",
        "relative_hand_motion": "passed",
        "trigger_vs_grip": "passed",
        "disable_tracking_timeout": "passed",
    }
