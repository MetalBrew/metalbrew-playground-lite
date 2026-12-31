import asyncio
from time import monotonic

from metalbrew_bridge import bridge
from metalbrew_output import preview


async def stream(lens):
    device = bridge.resolve()
    task = bridge.taskId
    cameras = device.cameraInfo.to_py()
    if lens not in cameras:
        print("offline")
        return
    width, height = cameras[lens]["resolution"]
    if device.environment == "sim":
        suffix = "head_camera" if lens == "head" else lens + "_wrist_camera"
        name = next(n for n in device.meta.cameras.to_py() if n.split("/")[-1] == suffix)
    while task == bridge.taskId:
        start = monotonic()
        if device.environment == "real":
            jpeg = (await device.trackFrame(lens)).jpeg
        else:
            jpeg = await device.cameraJpeg(name, 45)
        if task != bridge.taskId:
            return
        preview(bytes(jpeg.to_py()), width, height, "{}")
        await asyncio.sleep(max(0, 0.125 - (monotonic() - start)))
