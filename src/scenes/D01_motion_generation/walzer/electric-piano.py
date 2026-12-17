contacts = []
T = {}
motion = {"duration": 9.6, "loop": False, "tracks": T}
t = np.arange(241) * 0.04
p = t * np.pi / 1.2
b = 2 * p
L = (1 - np.cos(np.pi * np.clip((t - 8.32) / 1.15, 0, 1))) / 2
a = 1 - 0.85 * L


def put(k, v):
    T[k] = [[round(float(x), 2), round(float(y), 5)] for x, y in zip(t, v)]


for k, v in {
    "waist_yaw": 0.042 * np.sin(p / 2 - 0.7) * a,
    "waist_roll": 0.021 * np.sin(p / 2 + 0.4) * a,
    "waist_pitch": 0.084 + 0.014 * np.cos(p) * a - 0.046 * L,
    "head_yaw": (-0.12 + 0.18 * np.cos(p / 2 + 1)) * a,
    "head_pitch": 0.41 + 0.039 * np.cos(b - 0.5) * a - 0.19 * L,
}.items():
    put(k + "_joint", v)
for side, s in [("left", 1), ("right", -1)]:
    w = p + 0.85 * s
    m = 0.5 if s == 1 else 1
    for k, v in {
        "shoulder_roll": s * (0.065 + 0.024 * m * np.sin(w) * a),
        "shoulder_pitch": -0.14 + 0.019 * np.sin(w - 0.4) * a - 0.034 * L,
        "shoulder_yaw": s * (-0.055 + 0.086 * m * np.sin(w - 1) * a),
        "elbow": 0.077 + (0.012 * np.cos(b) - 0.018 * np.sin(w - 0.4)) * a - 0.112 * L,
        "wrist_roll": s * (1.51 + 0.046 * np.sin(w + 0.4) * a),
        "wrist_pitch": 0.021 * np.cos(b - 0.3) * a + 0.03 * np.sin(w) * a,
        "wrist_yaw": s * 0.065 * np.cos(w - 0.65) * a,
    }.items():
        put(side + "_" + k + "_joint", v)
    for i, f in enumerate(
        ["thumb", "index_finger", "middle_finger", "ring_finger", "pinky"], 1
    ):
        # Assign melody notes by pitch. The left hand voices each simultaneous chord.
        voice = "melody" if s < 0 else "leftHand"
        notes = [e for e in music["events"] if music["tracks"][e[2]] == voice]
        hits = []
        if s < 0:
            for start, length, _, pitch, velocity, _ in notes:
                finger = 1 + int(np.clip(np.rint((pitch - 76) / 2.3), 0, 4))
                if finger == i:
                    hits.append((start, velocity))
        else:
            chords = []
            for e in notes:
                if not chords or e[0] - chords[-1][0][0] > 0.04:
                    chords.append([])
                chords[-1].append(e)
            for chord in chords:
                for j, e in enumerate(sorted(chord, key=lambda e: -e[3])):
                    if 1 + round(j * 4 / max(1, len(chord) - 1)) == i:
                        hits.append((e[0], e[4]))

        def pulse(delay):
            return sum(
                (0.45 + 0.56 * v)
                * np.exp(-(((t - (0 if at < 0.025 else at) - delay) / 0.137) ** 2))
                for at, v in hits
            )

        r = side + "/" + side[0] + "_" + f + "_"
        contact = r + ("cmc_flex" if i == 1 else "mcp_flex")
        contacts.extend((at, contact, "max") for at, _ in hits)
        if i == 1:
            put(r + "cmc_flex", 0.31 + 0.16 * pulse(0) - 0.09 * L)
            put(r + "cmc_abd", -0.24 + 0.02 * np.sin(w))
            put(r + "ip", 0.116 + 0.12 * pulse(0.02) - 0.09 * L)
        else:
            put(r + "mcp_flex", 0.112 + 0.129 * pulse(0) - 0.09 * L)
            put(
                r + "pip", 0.24 + 0.192 * pulse(0.02) - 0.125 * L + 0.02 * np.sin(w + i)
            )
            put(r + "dip", 0.095 + 0.082 * pulse(0.04) - 0.046 * L)
            put(r + "mcp_abd", (i - 3.3) * 0.056 + 0.021 * np.sin(w + i))

for k, v in motion["tracks"].items():
    y = np.array(v)[:, 1]
    n = 2 if "/" in k else 5
    x = np.arange(-n, n + 1)
    w = np.exp(-0.5 * (x / (1.22 if n == 2 else 2.5)) ** 2)
    z = np.convolve(np.pad(y, n, mode="reflect"), w / w.sum(), "valid")
    z[0] = z[1]
    z[-1] = z[-2]
    motion["tracks"][k] = [[q[0], round(float(r), 6)] for q, r in zip(v, z)]

for k, v in motion["tracks"].items():
    if "/" not in k or k == "right/r_thumb_cmc_flex":
        y = np.array(v)[:, 1]
        n = 3 if "/" in k else 9
        x = np.arange(-n, n + 1)
        w = np.exp(-0.5 * (x / (n / 2)) ** 2)
        z = np.convolve(np.pad(y, n, mode="reflect"), w / w.sum(), "valid")
        for i in range(16):
            v[i][1] = float(z[i] + (y[i] - z[i]) * (1 - np.cos(np.pi * i / 16)) / 2)

for k, v in motion["tracks"].items():
    if "shoulder_roll" in k or "wrist_roll" in k:
        for q in v:
            q[1] += (0.15 if "shoulder" in k else -0.14) * (
                1 if k.startswith("left") else -1
            )

print(check_sync(contacts))
