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
    "waist_yaw": 0.115 * np.sin(p / 2 - 0.7) * a,
    "waist_roll": 0.062 * np.sin(p / 2 + 0.4) * a,
    "waist_pitch": 0.084 + 0.044 * np.cos(p - 0.2) * a - 0.046 * L,
    "head_yaw": (-0.12 + 0.32 * np.cos(p / 2 + 1)) * a,
    "head_pitch": 0.41 + 0.076 * np.cos(b - 0.5) * a - 0.19 * L,
}.items():
    put(k + "_joint", v)
for side, s in [("left", 1), ("right", -1)]:
    w = p + 0.85 * s
    m = 0.72 if s == 1 else 1
    for k, v in {
        "shoulder_roll": s * (0.23 + 0.078 * m * np.sin(w) * a),
        "shoulder_pitch": -0.14 + 0.055 * np.sin(w - 0.4) * a - 0.034 * L,
        "shoulder_yaw": s * (-0.055 + 0.16 * m * np.sin(w - 1) * a),
        "elbow": 0.077
        + (0.038 * np.cos(b - 0.5) - 0.053 * np.sin(w - 0.4)) * a
        - 0.112 * L,
        "wrist_roll": s * (1.37 + 0.12 * np.sin(w + 0.4) * a),
        "wrist_pitch": 0.07 * np.cos(b - 0.65) * a + 0.084 * np.sin(w) * a,
        "wrist_yaw": s * 0.15 * np.cos(w - 0.65) * a,
    }.items():
        put(side + "_" + k + "_joint", v)
    voice = "melody" if s < 0 else "leftHand"
    notes = [e for e in music["events"] if music["tracks"][e[2]] == voice]
    fingering = [[] for _ in range(5)]
    if s < 0:
        for start, _, _, pitch, velocity, _ in notes:
            finger = int(np.clip(np.rint((pitch - 76) / 2.3), 0, 4))
            fingering[finger].append((start, velocity))
    else:
        chords = []
        for note in notes:
            if not chords or note[0] - chords[-1][0][0] > 0.04:
                chords.append([])
            chords[-1].append(note)
        for chord in chords:
            for j, note in enumerate(sorted(chord, key=lambda e: -e[3])):
                finger = round(j * 4 / max(1, len(chord) - 1))
                fingering[finger].append((note[0], note[4]))
    for i, f in enumerate(
        ["thumb", "index_finger", "middle_finger", "ring_finger", "pinky"], 1
    ):
        hits = fingering[i - 1]

        def pulse(delay, hits=hits):
            return sum(
                (0.45 + 0.56 * v)
                * np.exp(-(((t - (0 if at < 0.025 else at) - delay) / 0.105) ** 2))
                for at, v in hits
            )

        r = side + "/" + side[0] + "_" + f + "_"
        contact = r + ("cmc_flex" if i == 1 else "mcp_flex")
        contacts.extend((at, contact, "max") for at, _ in hits)
        if i == 1:
            put(r + "cmc_flex", 0.31 + 0.35 * pulse(0) - 0.09 * L)
            put(r + "cmc_abd", -0.24 + 0.09 * np.sin(w))
            put(r + "mcp", 0.12 + 0.24 * pulse(0.01))
            put(r + "ip", 0.116 + 0.23 * pulse(0.02) - 0.09 * L)
        else:
            put(r + "mcp_flex", 0.112 + 0.31 * pulse(0) - 0.09 * L)
            put(r + "pip", 0.24 + 0.37 * pulse(0.02) - 0.125 * L + 0.02 * np.sin(w + i))
            put(r + "dip", 0.095 + 0.19 * pulse(0.04) - 0.046 * L)
            put(r + "mcp_abd", (i - 3.3) * 0.056 + 0.062 * np.sin(w + i))

print(check_sync(contacts))
