from contextlib import closing
from itertools import pairwise

import numpy as np
from metalbrew_playground._session import Session
from metalbrew_sdk.eef.gripper import DMGripper

from .geometry import tool_pose


class Stock(Session):
    def _call(self, method, value=None):
        result = self.transport.call("A06_engraving", method, value)
        return result.to_py() if hasattr(result, "to_py") else result

    @property
    def surface(self):
        return self._call("configuration")["surface"]

    @surface.setter
    def surface(self, value):
        self._call("surface", value)

    @property
    def surfaces(self):
        return self._call("configuration")["surfaces"]

    @property
    def mount(self):
        return self._call("configuration")["tool"]

    def sample(self, xy):
        return self._call("sample", np.asarray(xy, dtype=float).tolist())

    def reset(self):
        self._call("reset")

    def cutting(self, enabled):
        self._call("cutting", bool(enabled))

    async def engrave(self, sim, points, feed):
        mount = self.mount

        def make_pose(point):
            return tool_pose(point, self.sample(point[:2]), mount)

        self.reset()
        with closing(DMGripper("right", None)) as gripper:
            async with sim.session():
                gripper.control_pos(0.65)
                try:
                    await sim.move(
                        "right_wrist", make_pose(points[0]), duration=5, precision=True
                    )
                    # 到达起点后才启用材料去除。
                    self.cutting(True)
                    for start, end in pairwise(points):
                        length = np.linalg.norm(end - start)
                        segments = max(1, int(np.ceil(length / (feed * sim.dt))))
                        for point in np.linspace(start, end, segments + 1)[1:]:
                            pose = make_pose(point)
                            q = sim.snapshot().qpos
                            await sim.step(
                                sim.model.fit_pose("right_wrist", pose, q, precision=True)
                            )
                    await sim.move(
                        "right_wrist", make_pose(points[-1]), duration=0.3, precision=True
                    )
                finally:
                    self.cutting(False)
