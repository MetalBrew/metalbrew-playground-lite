import numpy as np

HEAD = "observation.images.global"
PIECES = ("圆形", "三角形", "正方形", "长方形", "椭圆形")
SLOT_XY = np.array(
    [
        [-0.0548404, -0.1124855],
        [-0.0452701, 0.0007709],
        [-0.0534396, 0.1207669],
        [0.0553063, 0.0796065],
        [0.0578874, -0.0889006],
    ]
)
TABLE_Z = 0.020
LIFT_MODEL_BASE_Z = 0.365
TRAY_TOP = 0.0182462
SLOT_FLOOR = 0.0060821
HANDLE_TOP = 0.0674401
MARKER_LIFT = 0.00025
TRAY_TAGS = {
    20: [-0.114, -0.173],
    21: [-0.114, 0.173],
    22: [0.114, -0.173],
    23: [0.114, 0.173],
}
TAG_EDGE = 0.024
TAG_IDS = {*range(5), *range(10, 15), *TRAY_TAGS}

FOCAL_PIXELS = 2.02 / 0.0045
IMAGE_SIZE = (1280, 720)
K = np.array([[FOCAL_PIXELS, 0, 639.5], [0, FOCAL_PIXELS, 359.5], [0, 0, 1.0]])
K_LEFT, K_RIGHT = K, K.copy()
D_LEFT, D_RIGHT = None, None
RIGHT_FROM_LEFT = np.c_[np.eye(3), [-0.060, 0, 0]]
LEFT_ORIGIN = np.array([0.05669615, 0.030, 0.61197784])
s, c = np.sin(np.deg2rad(64)), np.cos(np.deg2rad(64))
LEFT_BASIS = np.array([[0, -s, c], [-1, 0, 0], [0, -c, -s]])
