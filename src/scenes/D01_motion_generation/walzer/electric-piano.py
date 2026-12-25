duration = round(music["seconds"] + 0.8, 2)
tracks = {}
motion = {"duration": duration, "loop": False, "tracks": tracks}
contacts = []
fingers = ["thumb", "index_finger", "middle_finger", "ring_finger", "pinky"]


def put(name, points, base=0, scale=1):
    keys = {
        round(float(max(0, t)), 2): round(float(base + scale * y), 5) for t, y in points
    }
    keys.setdefault(0, next(iter(keys.values())))
    keys[duration] = keys[max(keys)]
    tracks[name] = sorted(keys.items())


sway = [(t, np.sin(np.pi * t / 2)) for t in np.arange(0, music["seconds"] + 0.5, 0.5)]
for joint, base, scale in [
    ("waist_yaw", 0, 0.044),
    ("waist_roll", 0, 0.03),
    ("waist_pitch", 0.084, 0.027),
    ("head_yaw", -0.12, 0.25),
    ("head_pitch", 0.41, 0.057),
]:
    put(joint + "_joint", sway, base, scale)

for side, s in [("left", 1), ("right", -1)]:
    voice = "leftHand" if s == 1 else "melody"
    chords = {}
    for at, length, track, pitch, velocity, _ in music["events"]:
        if music["tracks"][track] == voice:
            chords.setdefault(at, []).append((pitch, length, velocity))
    hand = []
    strikes = [[] for _ in fingers]
    for at, chord in chords.items():
        chord.sort()
        position = (chord[0][0] - (32 if s == 1 else 76)) / 5
        hand.append((at, position))
        if s == 1:
            hand.append((at + chord[0][1], position))
        for j, (pitch, length, velocity) in enumerate(chord):
            finger = 4 - 2 * j if s == 1 else [72, 74, 76, 77, 79].index(pitch)
            strikes[finger].append((at, length, velocity))
    for joint, base, scale in [
        ("shoulder_roll", s * 0.23, -0.044),
        ("shoulder_pitch", -0.14, 0.013),
        ("shoulder_yaw", -s * 0.055, -0.065),
        ("elbow", 0.077, 0.022),
        ("wrist_roll", s * 1.37, 0.041),
        ("wrist_pitch", 0, 0.026),
        ("wrist_yaw", 0, -0.083),
    ]:
        put(side + "_" + joint + "_joint", hand, base, scale)
    for i, hits in enumerate(strikes):
        prefix = side + "/" + side[0] + "_" + fingers[i] + "_"
        keys = [(0, 0)]
        for j, (at, length, velocity) in enumerate(hits):
            end = at + length
            lift = min(0.09, (hits[j + 1][0] - end) / 2) if j + 1 < len(hits) else 0.11
            keys.extend(
                [
                    (max(keys[-1][0], at - 0.1), 0),
                    (at, 0.6 + 0.4 * velocity),
                    (end, 0.76),
                    (end + lift, 0),
                ]
            )
            contacts.append(
                (at, prefix + ("cmc_flex" if i == 0 else "mcp_flex"), "max")
            )
        if i == 0:
            put(prefix + "cmc_flex", keys, 0.31, 0.35)
            put(prefix + "cmc_abd", [(0, -0.24)])
            put(prefix + "mcp", keys, 0.12, 0.24)
            put(prefix + "ip", keys, 0.116, 0.23)
        else:
            put(prefix + "mcp_flex", keys, 0.112, 0.31)
            put(prefix + "pip", keys, 0.24, 0.37)
            put(prefix + "dip", keys, 0.095, 0.19)
            put(prefix + "mcp_abd", [(0, (i - 2.3) * 0.056)])

print(check_sync(contacts))
