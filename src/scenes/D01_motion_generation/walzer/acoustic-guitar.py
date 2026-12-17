contacts = []
# Alternate the picking fingers on actual melody events. Thumb plays the low strings.
attacks = [[] for _ in range(5)]
for at, length, track, pitch, velocity, _ in music["events"]:
    voice = music["tracks"][track]
    if voice == "guitar":
        # Alternate fingers through the tremolo, giving each string time to release.
        finger = min((1, 2, 3), key=lambda i: attacks[i][-1][0] if attacks[i] else i - 4)
    elif voice == "fingers":
        finger = 0
    else:
        continue
    if not attacks[finger] or at - attacks[finger][-1][0] > 0.03:
        attacks[finger].append((at, velocity))
for i, finger_name in enumerate(["thumb", "index_finger", "middle_finger", "ring_finger", "pinky"]):
    contact = "right/r_" + finger_name + ("_cmc_flex" if i == 0 else "_mcp_flex")
    contacts.extend((at, contact, "max") for at, _ in attacks[i])

T = {}
motion = dict(duration=16, loop=False, tracks=T)
bar = 240 / music["bpm"]
changes = [bar * n for n in range(1, 6)]
for i in range(0, 1601, 4):
    t = i / 100

    def s(x):
        return 0.5 - 0.5 * np.cos(np.pi * np.clip(x, 0, 1))

    def put(k, v):
        T.setdefault(k, []).append([t, round(float(v), 6)])

    e = s((t - 14.91) / 0.95)
    a = np.cos(4 * np.pi * t / bar) * (1 - e)
    b = np.cos(np.pi * 2 * t / bar) * (1 - e)
    c = np.cos(np.pi * 4 * t / bar) * (1 - e)
    q = [s((t - x + 0.65) / 0.7) for x in changes]
    d = .72 * q[0] - .45 * q[1] - .6 * q[2] + .6 * q[3] - .6 * q[4]
    for k, v in zip(
        "waist_yaw waist_roll waist_pitch head_pitch head_yaw".split(),
        [
            -0.31 + 0.04 * b,
            0.022 * b - 0.025,
            0.067 + 0.01 * c - 0.06 * e,
            0.37 + 0.048 * c - 0.47 * e,
            0.29 - 0.19 * b,
        ],
    ):
        put(k + "_joint", v)

    def pulse(o, finger=0):
        return sum(
            (0.48 + 0.56 * v) * np.exp(-(((t - x - o) / 0.121) ** 2))
            for x, v in attacks[finger]
        )

    for side, vals in [
        (
            "right",
            [
                -0.67 + 0.041 * a,
                -0.59 + 0.028 * a,
                1.05 + 0.042 * a,
                -0.4 + 0.041 * a,
                0.42 + 0.04 * a,
                0.32 + 0.04 * a,
                -0.08 + 0.04 * a,
            ],
        ),
        (
            "left",
            [
                -0.22 + 0.035 * d,
                0.43 + 0.045 * d,
                0.43 + 0.068 * d,
                -0.22 - 0.045 * d,
                -2.14 + 0.08 * d,
                0.02,
                0.03 * b,
            ],
        ),
    ]:
        for k, v in zip(
            "shoulder_pitch shoulder_roll shoulder_yaw elbow wrist_roll wrist_yaw wrist_pitch".split(),
            vals,
        ):
            put(side + "_" + k + "_joint", v)
        p = side + "/" + side[0] + "_"
        L = side == "left"
        for k, v in zip(
            ["cmc_flex", "cmc_abd", "mcp", "ip"],
            (
                [0.91, 0.38, 0.45, 0.34]
                if L
                else [
                    0.49 + 0.19 * pulse(0),
                    0.21,
                    0.24 + 0.17 * pulse(0.03),
                    0.2 + 0.16 * pulse(0.05),
                ]
            ),
        ):
            put(p + "thumb_" + k, v)
        for n, f in enumerate(["index", "middle", "ring", "pinky"]):
            h = [0.88, 0.72, 0.98, 0.38][n]
            for m, r in enumerate(q):
                h = (
                    h * (1 - r)
                    + r
                    * [
                        [0.99, 0.42, 0.77, 0.91],
                        [0.56, 0.94, 0.48, 0.89],
                        [0.88, 0.72, 0.98, 0.38],
                        [0.56, 0.94, 0.48, 0.89],
                        [0.88, 0.72, 0.98, 0.38],
                    ][m][n]
                )
            h -= 0.29 * sum(
                np.exp(-(((t - x + 0.26) / 0.15) ** 2)) for x in changes
            )
            u = 0.29 + 0.065 * n + 0.165 * pulse(0, n + 1)
            for k, v in zip(
                ["mcp_flex", "pip", "dip", "mcp_abd"],
                (
                    [h * 0.74, h * 1.25, h * 0.68, (n - 1.5) * 0.062]
                    if L
                    else [u * 0.79, u * 1.09, u * 0.61, (n - 1.5) * 0.065]
                ),
            ):
                put(p + f + "_finger_" + k, v)

motion["tracks"] = {
    k.replace("pinky_finger", "pinky"): v for k, v in motion["tracks"].items()
}

for k, v in motion["tracks"].items():
    if k.startswith("right_") or "/" in k:
        x = np.array(v)[:, 1]
        w = np.arange(-10, 11)
        g = np.exp(-0.5 * (w / (3 if "/" not in k else 2.1)) ** 2)
        y = np.convolve(np.pad(x, 10, mode="reflect"), g / g.sum(), "valid")
        if "/" in k:
            y[0] = y[1]
        for a, r in zip(v, y):
            a[1] = round(r, 6)

print(check_sync(contacts))
