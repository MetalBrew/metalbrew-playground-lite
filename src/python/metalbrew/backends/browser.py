import numpy as np
from _metalbrew import bridge
from pyodide.ffi import jsnull


class BrowserBackend:
    def __init__(self, model=None):
        if bridge.meta.mode == "python":
            raise ValueError("此项目只有 Python 计算环境")
        if model is not None and model != bridge.meta.robot:
            raise ValueError("机器人型号与当前场景不一致")
        self.generation = bridge.generation
        self.metadata = bridge.meta.to_py()
        self.capabilities = frozenset(bridge.capabilities.to_py())

    @property
    def transport(self):
        if self.generation != bridge.generation:
            raise RuntimeError("机器人对象所属的会话已结束")
        return bridge

    @property
    def running(self):
        return bool(self.transport.running)

    def start(self, dt):
        self.transport.start(dt)

    def stop(self):
        self.transport.stop()

    def read(self):
        value = self.transport.read().to_py()
        return {
            key: None
            if item is jsnull
            else np.asarray(item, dtype=float)
            if isinstance(item, list)
            else item
            for key, item in value.items()
        }

    async def cycle(self):
        await self.transport.cycle()

    def control_mit(self, *command):
        self.transport.control(*(np.asarray(row).tolist() for row in command))

    def command(self, q):
        self.transport.position(np.asarray(q, dtype=float).tolist())

    def gripper(self, side, value):
        self.transport.gripper(side, value)

    def gravity(self, q):
        return np.array(self.transport.gravity(np.asarray(q).tolist()).to_py())

    def pose(self, site, q):
        return np.array(self.transport.pose(site, np.asarray(q).tolist()).to_py())

    def jacobian(self, site, q):
        return np.array(self.transport.jacobian(site, np.asarray(q).tolist()).to_py())

    def centers_of_mass(self):
        return np.array(self.transport.com().to_py()).reshape(-1, 3)

    def model_gravity(self, q, com):
        return np.array(
            self.transport.gravityModel(
                np.asarray(q).tolist(), com.ravel().tolist()
            ).to_py()
        )

    async def solve(self, site, pose, seed, solver, precision):
        result = await self.transport.solve(
            site,
            np.r_[pose.position, pose.rotation.ravel()].tolist(),
            np.asarray(seed).tolist(),
            solver,
            precision,
        )
        return np.array(result.to_py())

    def qp(self, H, f, lower, upper):
        return np.array(
            self.transport.qp(
                np.asarray(H).ravel().tolist(),
                np.asarray(f).tolist(),
                np.asarray(lower).tolist(),
                np.asarray(upper).tolist(),
            ).to_py()
        )

    async def capture(self, name):
        return (await self.transport.camera(name)).to_py()
