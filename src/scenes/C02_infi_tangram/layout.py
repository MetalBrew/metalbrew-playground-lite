import os

import numpy as np

HEAD = "observation.images.global"
LABELS = {
    "zh": {
        "pieces": ("圆形", "三角形", "正方形", "长方形", "椭圆形"),
        "phases": ("下探", "抬起", "搬运", "放下", "撤离"),
        "no_space": "相机视野内没有足够大的空位",
        "left": "左臂",
        "right": "右臂",
        "separator": "，",
        "count": "{} {} 个",
        "plan": "执行机械臂：{}\n抓取点：[{}] m\n放置点：[{}] m\n路点数：{}",
        "calibration": "贴标偏差（拼板坐标系）",
        "offset": "Tag {:02d}：X {:+z.2f} mm，Y {:+z.2f} mm，偏角 {:+z.2f}°",
        "missing": "未测得",
        "pose": "[{}] m，偏航 {:+.1f}°，双目 Z {}",
        "observation": "拼板 Tag {:02d}：{}\n托盘：[{:.3f}, {:.3f}] m，偏航 {:+.1f}°\n可见托盘标签：{}",
    },
    "en": {
        "pieces": ("circle", "triangle", "square", "rectangle", "oval"),
        "phases": ("Descend", "Lift", "Transfer", "Lower", "Withdraw"),
        "no_space": "No open spot large enough in the camera view",
        "left": "Left arm",
        "right": "Right arm",
        "separator": ", ",
        "count": "{} {}",
        "plan": "Arm — {}\nPick — [{}] m\nPlace — [{}] m\nWaypoints — {}",
        "calibration": "Tag offsets in piece coordinates",
        "offset": "Tag {:02d} · X {:+z.2f} mm, Y {:+z.2f} mm, yaw {:+z.2f}°",
        "missing": "Unavailable",
        "pose": "[{}] m, yaw {:+.1f}°, Stereo Z {}",
        "observation": "Piece tag {:02d} — {}\nTray — [{:.3f}, {:.3f}] m, yaw {:+.1f}°\nVisible tray tags — {}",
    },
}[os.getenv("PLAYGROUND_LANGUAGE", "zh")]
PIECES = LABELS["pieces"]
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
