from dataclasses import dataclass
from threading import Event, Lock, Thread

import mujoco
import numpy as np

WIDTH, HEIGHT, FOVY, CAPTURE_HZ = 640, 480, 120.0, 20
SIDES = ("left", "right")
SENSOR_RENDERING = {
    "shadows": False,
    "reflections": False,
    "ambient": 0.55,
    "diffuse": 0.35,
    "specular": 0,
    "light_direction_world": [-0.1, 0, -1],
}


@dataclass(frozen=True, slots=True)
class CameraConfiguration:
    forward: float = 0.0734313514828682
    height: float = 0.09392825171351433
    tilt: float = 45.0
    fovy: float = FOVY


CAMERA_CONFIGURATION = CameraConfiguration()


def configure_cameras(model, configuration=CAMERA_CONFIGURATION):
    angle = np.deg2rad(configuration.tilt)
    axes = np.array(
        (
            (0, np.sin(angle), -np.cos(angle)),
            (-1, 0, 0),
            (0, np.cos(angle), np.sin(angle)),
        )
    )
    quaternion = np.zeros(4)
    mujoco.mju_mat2Quat(quaternion, axes.ravel())
    for side, sign in zip(SIDES, (-1, 1)):
        camera = model.camera(f"{side}/{side}_wrist_camera").id
        model.cam_pos[camera] = (
            configuration.forward,
            sign * 0.023001,
            configuration.height,
        )
        model.cam_quat[camera] = quaternion
        model.cam_fovy[camera] = configuration.fovy
        model.cam_resolution[camera] = (WIDTH, HEIGHT)


@dataclass(frozen=True, slots=True)
class Observation:
    sequence: int
    images: tuple[np.ndarray, np.ndarray]


class WristCameras:
    def __init__(self, model):
        self.ids = tuple(
            next(
                camera
                for name in (f"{side}/{side}_wrist_camera", f"{side}_wrist_camera")
                if (
                    camera := mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_CAMERA, name)
                )
                >= 0
            )
            for side in SIDES
        )
        self.renderer = mujoco.Renderer(model, height=HEIGHT, width=WIDTH)
        self.option = mujoco.MjvOption()
        self.option.geomgroup[3] = 0

    def capture(self, data, sequence):
        frames = []
        for camera in self.ids:
            self.renderer.update_scene(data, camera=camera, scene_option=self.option)
            rendering = self.renderer.scene
            rendering.flags[mujoco.mjtRndFlag.mjRND_SHADOW] = False
            rendering.flags[mujoco.mjtRndFlag.mjRND_REFLECTION] = False
            rendering.flags[mujoco.mjtRndFlag.mjRND_FOG] = False
            rendering.flags[mujoco.mjtRndFlag.mjRND_HAZE] = False
            rendering.nlight = 1
            light = rendering.lights[0]
            light.type = mujoco.mjtLightType.mjLIGHT_DIRECTIONAL
            light.headlight = False
            light.pos[:] = (0.4, 0, 2.5)
            light.dir[:] = SENSOR_RENDERING["light_direction_world"]
            light.ambient[:] = SENSOR_RENDERING["ambient"]
            light.diffuse[:] = SENSOR_RENDERING["diffuse"]
            light.specular[:] = SENSOR_RENDERING["specular"]
            light.castshadow = False
            frames.append(self.renderer.render())
        return Observation(sequence, (frames[0], frames[1]))

    def close(self):
        self.renderer.close()


class CameraFeed:
    def __init__(self, model):
        self.model = model
        self.data = mujoco.MjData(model)
        self.qpos = np.zeros(model.nq)
        self.mocap_pos = np.zeros((model.nmocap, 3))
        self.mocap_quat = np.zeros((model.nmocap, 4))
        self.time = 0.0
        self.lock = Lock()
        self.ready, self.stopping, self.initialized = Event(), Event(), Event()
        self.thread = Thread(
            target=self._run, name="tangram-wrist-cameras", daemon=True
        )
        self.latest: Observation | None = None
        self.error = ""
        self.sequence = 0
        self.generation = 0
        self.last_time = -1.0

    def start(self, data):
        self.submit(data)
        self.thread.start()
        self.initialized.wait()

    def submit(self, data):
        if (
            data.time >= self.last_time
            and data.time - self.last_time < 1 / CAPTURE_HZ - 1e-6
        ):
            return
        if not self.lock.acquire(blocking=False):
            return
        try:
            np.copyto(self.qpos, data.qpos)
            np.copyto(self.mocap_pos, data.mocap_pos)
            np.copyto(self.mocap_quat, data.mocap_quat)
            self.time = float(data.time)
            self.sequence += 1
            self.last_time = self.time
            self.ready.set()
        finally:
            self.lock.release()

    def invalidate(self):
        with self.lock:
            self.generation += 1
            self.latest = None
            self.ready.clear()
            self.last_time = -1.0

    def _run(self):
        cameras = None
        try:
            cameras = WristCameras(self.model)
            while not self.stopping.is_set():
                self.ready.wait()
                if self.stopping.is_set():
                    break
                with self.lock:
                    self.ready.clear()
                    np.copyto(self.data.qpos, self.qpos)
                    np.copyto(self.data.mocap_pos, self.mocap_pos)
                    np.copyto(self.data.mocap_quat, self.mocap_quat)
                    self.data.time = self.time
                    generation = self.generation
                    sequence = self.sequence
                mujoco.mj_kinematics(self.model, self.data)
                mujoco.mj_comPos(self.model, self.data)
                mujoco.mj_camlight(self.model, self.data)
                observation = cameras.capture(self.data, sequence)
                with self.lock:
                    if generation != self.generation:
                        continue
                    self.latest = observation
                self.initialized.set()
        except (OSError, RuntimeError, ValueError) as error:
            self.error = f"{type(error).__name__}: {error}"
        finally:
            self.initialized.set()
            if cameras is not None:
                cameras.close()

    def close(self):
        self.stopping.set()
        self.ready.set()
        if self.thread.ident is not None:
            self.thread.join()
