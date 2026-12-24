t = np.arange(761) * 0.02
tracks = {}
motion = {"duration": 15.2, "loop": False, "tracks": tracks}
marks = [
    0,
    0.45,
    1.85,
    3.1,
    4.11,
    5.51,
    6.3,
    7.93,
    8.92,
    10.61,
    11.55,
    12.67,
    13.25,
    14.8,
    15.2,
]


def phrase(values, lag=0):
    return np.interp(t - lag, marks, values)


def put(joint, values, width):
    radius = round(3 * width / 0.02)
    weights = np.exp(-0.5 * (np.arange(-radius, radius + 1) * 0.02 / width) ** 2)
    y = np.convolve(
        np.pad(values, radius, mode="reflect"), weights / weights.sum(), "valid"
    )
    step = 4 if "/" in joint else 2
    tracks[joint] = [
        [round(float(a), 2), round(float(b), 5)] for a, b in zip(t[::step], y[::step])
    ]


snare = [
    at
    for at, _, i, _, _, sound in music["events"]
    if music["tracks"][i] == "snap" and "sd" in sound
]
active = phrase([0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0])
phase = (t - snare[0]) * np.pi * music["bpm"] / 60
beat = np.cos(phase) * active
swing = np.sin(phase / 2) * active
nod = sum(np.exp(-(((t - at) / 0.14) ** 2)) for at in snare)
put("head_pitch_joint", 0.26 * nod - 0.13 * active, 0.065)
put("head_yaw_joint", -0.36 * swing, 0.11)
put("waist_yaw_joint", 0.32 * swing, 0.15)
put("waist_roll_joint", 0.145 * np.cos(phase / 2) * active, 0.13)
put("waist_pitch_joint", 0.048 * active + 0.115 * beat, 0.1)

for side, sign in [("right", -1), ("left", 1)]:
    if side == "right":
        poses = [
            [-0.76, -0.37, 0.62, -0.82],
            [-1.55, -0.89, 0.08, 0.22],
            [-0.47, -0.62, 0.31, -0.5],
        ]
        sequence = [0, 0, 1, 1, 3, 1, 1, 2, 2, 1, 3, 1, 1, 0, 0]
    else:
        poses = [
            [-0.43, 0.48, -0.18, 0.12],
            [-1.83, 0.94, -0.04, 0.24],
            [-0.31, 0.43, -0.83, -0.57],
            [-1.01, 0.68, -0.08, 0.52],
        ]
        sequence = [0, 0, 4, 1, 3, 4, 1, 2, 2, 3, 1, 4, 4, 0, 0]
    poses.insert(0, [0, sign * 0.18, 0, 0])
    for i, joint in enumerate(
        ["shoulder_pitch", "shoulder_roll", "shoulder_yaw", "elbow"]
    ):
        path = phrase([poses[n][i] for n in sequence], 0.07 if i == 3 else -0.06)
        put(
            side + "_" + joint + "_joint",
            path + [0.125, sign * 0.062, 0, 0.14][i] * beat,
            0.17,
        )
    put(side + "_wrist_pitch_joint", 0.28 * np.cos(phase - 0.62) * active, 0.09)
    put(side + "_wrist_yaw_joint", sign * (0.23 * beat - 0.12), 0.09)
    put(side + "_wrist_roll_joint", -sign * (0.38 * active + 0.33 * swing), 0.13)
    prefix = side + "/" + side[0] + "_"
    pressure = [0, 0.94 if sign == -1 else 0.25, 0.04, 0.94, 0.94]
    grip = phrase([pressure[n] for n in sequence])
    for i, name in enumerate(["index_finger", "middle_finger", "ring_finger", "pinky"]):
        curl = phrase(
            [0.04 if n == 4 and i == 0 else pressure[n] for n in sequence],
            0.032 * i + 0.03,
        )
        for axis, scale in [("mcp_flex", 1.08), ("pip", 1.54), ("dip", 0.84)]:
            put(prefix + name + "_" + axis, (curl + 0.095 * beat) * scale, 0.075)
        put(prefix + name + "_mcp_abd", (i - 1.4) * 0.14 * (active - curl), 0.095)
    for axis, scale in [
        ("cmc_flex", 0.95),
        ("cmc_abd", -0.26),
        ("mcp", 0.55),
        ("ip", 0.46),
    ]:
        put(prefix + "thumb_" + axis, scale * (0.33 * active + 0.67 * grip), 0.085)

print(check_sync([(at, "head_pitch_joint", "max") for at in snare]))
