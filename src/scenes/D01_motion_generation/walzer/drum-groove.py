contacts = []
t = np.arange(241) * 0.04
motion = {"duration": 9.6, "loop": False, "tracks": {}}


def wave(p):
    y = t * 0 + p[0][1]
    for (a, u), (b, v) in zip(p, p[1:]):
        y += (v - u) * (0.5 - 0.5 * np.cos(np.pi * np.clip((t - a) / (b - a), 0, 1)))
    return y


def put(k, y):
    motion["tracks"][k] = [
        [round(float(a), 2), round(float(b), 6)] for a, b in zip(t, y)
    ]


z = np.cos(np.pi * t / 1.2)
for s, d in [("right", 1), ("left", -1)]:
    p = [
        (
            0.6 * i,
            d
            * (-1) ** i
            * [1, 0.87, 0.93, 1, 0.96, 0.92, 0.86, 1, 0.99, 0.88, 0.95, 0.97, 1, 0.92][
                i
            ],
        )
        for i in range(14)
    ]
    p += (
        [(8.4, 0.65), (8.7, 0.19), (9, 0.69), (9.45, -0.27)]
        if d == 1
        else [(8.33, -0.62), (8.7, 0.16), (8.84, 0.09), (9, 0.22), (9.42, -0.54)]
    )
    w = wave(p)
    f = wave([(0, 0), (7.2, 0), (8.35, 1), (9, 0)])
    for k, y in {
        "shoulder_pitch": -0.32 + 0.105 * w,
        "elbow": 0.085 + 0.118 * w,
        "wrist_pitch": 0.18 + 0.12 * w,
        "shoulder_roll": -d * (0.32 + 0.046 * z + 0.09 * f),
        "shoulder_yaw": d * (0.24 + 0.07 * z - 0.06 * f),
        "wrist_roll": -d * (0.23 + 0.102 * w),
        "wrist_yaw": d * (0.05 + 0.077 * w),
    }.items():
        put(s + "_" + k + "_joint", y)
    # Finger pressure follows each contact, even when the arm follows a longer arc.
    events = [
        e
        for e in music["events"]
        if music["tracks"][e[2]] in (("hats", "cymbals") if d == 1 else ("snare",))
    ]
    hits = [(0 if e[0] < 0.025 else e[0], e[4]) for e in events]
    g = sum((0.6 + 0.4 * v) * np.exp(-(((t - at) / 0.112) ** 2)) for at, v in hits)
    h = s + "/" + s[0] + "_"
    # One stick attack can trigger layered cymbal samples.
    for i, e in enumerate(events):
        if i == 0 or e[0] - events[i - 1][0] > 0.015:
            contacts.append((e[0], h + "index_finger_mcp_flex", "max"))
    for k, v in zip(["cmc_flex", "cmc_abd", "mcp", "ip"], [0.92, 0.33, 0.51, 0.63]):
        put(h + "thumb_" + k, v + 0.047 * g)
    for i, n in enumerate(["index", "middle", "ring", "pinky"]):
        for k, v in zip(
            ["mcp_flex", "pip", "dip"],
            [0.86 + 0.056 * i, 1.21 + 0.064 * i, 0.63 + 0.05 * i],
        ):
            put(h + n + "_finger_" + k, v + 0.10 * g)
put("waist_yaw_joint", 0.105 * z)
put("waist_roll_joint", -0.038 * z)
put("waist_pitch_joint", 0.073 + 0.041 * np.cos(np.pi * t / 0.6))
put(
    "head_pitch_joint",
    wave(
        [
            (i * 0.3, 0.216 if i % 4 == 0 else 0.19 if i % 2 == 0 else 0.071)
            for i in range(31)
        ]
        + [(9.47, 0.035)]
    ),
)
put("head_yaw_joint", -0.13 * z)

motion["tracks"] = {
    k.replace("pinky_finger", "pinky"): v for k, v in motion["tracks"].items()
}

for k, v in motion["tracks"].items():
    if "/" in k:
        continue
    x = np.arange(961)
    y = np.interp(x, np.arange(241) * 4, np.array(v)[:, 1])
    a = 7 if "head" in k else 12
    b = np.exp(-0.5 * (np.arange(-48, 49) / a) ** 2)
    y = np.convolve(np.pad(y, 48, "reflect"), b / b.sum(), "valid")
    motion["tracks"][k] = [[i / 100, round(float(y[i]), 7)] for i in range(0, 961, 2)]

for k, v in motion["tracks"].items():
    if "/" in k:
        continue
    for n, r in [
        ("shoulder_pitch", 0.84),
        ("elbow", 0.74),
        ("wrist_pitch", 0.73),
        ("wrist_roll", 0.85),
    ]:
        if n in k:
            m = np.mean(np.array(v)[:, 1])
            motion["tracks"][k] = [[t, round(float(m + (a - m) * r), 7)] for t, a in v]

print(check_sync(contacts))
