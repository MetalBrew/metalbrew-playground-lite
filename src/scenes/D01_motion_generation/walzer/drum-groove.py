import itertools

contacts = []
t = np.arange(241) * 0.04
motion = {"duration": 9.6, "loop": False, "tracks": {}}


def wave(p):
    y = t * 0 + p[0][1]
    for (a, u), (b, v) in itertools.pairwise(p):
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
    events = [
        e
        for e in music["events"]
        if music["tracks"][e[2]]
        in (("hats", "cymbals") if d == 1 else ("snare", "ghosts", "toms"))
    ]
    hits = [(0 if e[0] < 0.025 else e[0], e[4]) for e in events]

    def strike(offset, width, hits=hits):
        return np.maximum.reduce(
            [
                (0.42 + 0.58 * v) * np.exp(-(((t - at - offset) / width) ** 2))
                for at, v in hits
            ]
        )

    g = strike(0, 0.073)
    rebound = strike(0.115, 0.095)
    for k, y in {
        "shoulder_pitch": -0.43 + 0.16 * w,
        "elbow": 0.045 + 0.15 * w + 0.08 * (g - rebound),
        "wrist_pitch": 0.065 + 0.11 * w + 0.29 * g - 0.19 * rebound,
        "shoulder_roll": -d * (0.32 + 0.088 * z + 0.18 * f),
        "shoulder_yaw": d * (0.24 + 0.135 * z - 0.06 * f),
        "wrist_roll": -d * (0.23 + 0.21 * w),
        "wrist_yaw": d * (0.05 + 0.16 * w),
    }.items():
        put(s + "_" + k + "_joint", y)
    h = s + "/" + s[0] + "_"
    for i, e in enumerate(events):
        if i == 0 or e[0] - events[i - 1][0] > 0.015:
            contacts.append((e[0], h + "index_finger_mcp_flex", "max"))
    for k, v in zip(["cmc_flex", "cmc_abd", "mcp", "ip"], [0.92, 0.33, 0.51, 0.63]):
        put(h + "thumb_" + k, v + 0.135 * g)
    for i, n in enumerate(["index_finger", "middle_finger", "ring_finger", "pinky"]):
        put(h + n + "_mcp_abd", (i - 1.5) * (0.016 + 0.045 * rebound))
        for k, v in zip(
            ["mcp_flex", "pip", "dip"],
            [0.72 + 0.056 * i, 1.07 + 0.064 * i, 0.53 + 0.05 * i],
        ):
            put(h + n + "_" + k, v + (0.25 + 0.035 * i) * g - 0.07 * i * rebound)
put("waist_yaw_joint", 0.209 * z)
put("waist_roll_joint", -0.086 * z)
put("waist_pitch_joint", 0.073 + 0.076 * np.cos(np.pi * t / 0.6))
put(
    "head_pitch_joint",
    wave(
        [
            (i * 0.3, 0.32 if i % 4 == 0 else 0.235 if i % 2 == 0 else 0.045)
            for i in range(31)
        ]
        + [(9.47, 0.035)]
    ),
)
put("head_yaw_joint", -0.235 * z)

print(check_sync(contacts))
