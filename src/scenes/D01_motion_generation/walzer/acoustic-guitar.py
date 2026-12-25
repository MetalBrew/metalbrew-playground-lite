duration = round(music["seconds"] + 0.6, 2)
tracks = {}
motion = {"duration": duration, "loop": False, "tracks": tracks}
contacts = []
fingers = ["thumb", "index_finger", "middle_finger", "ring_finger", "pinky"]
plucks = [[] for _ in fingers]
frets = []
for at, length, track, pitch, velocity, _ in music["events"]:
    if music["tracks"][track] == "melody":
        finger = 3
        fret = pitch - 64
        if frets and frets[-1][2] == fret:
            frets[-1][1] = at + length
        else:
            frets.append([at, at + length, fret])
    else:
        finger = {40: 0, 45: 0, 50: 0, 55: 1, 59: 2}[pitch]
    plucks[finger].append((at, velocity))


def put(name, points, base=0, scale=1):
    keys = {
        round(float(max(0, t)), 2): round(float(base + scale * y), 5) for t, y in points
    }
    keys.setdefault(0, next(iter(keys.values())))
    keys[duration] = keys[max(keys)]
    tracks[name] = sorted(keys.items())


for i, hits in enumerate(plucks):
    prefix = "right/r_" + fingers[i] + "_"
    pulse = [(0, 0)]
    for at, velocity in hits:
        pulse.extend([(at - 0.12, 0), (at, 0.46 + 0.54 * velocity), (at + 0.15, 0)])
        contacts.append((at, prefix + ("cmc_flex" if i == 0 else "mcp_flex"), "max"))
    if i == 0:
        put(prefix + "cmc_flex", pulse, 0.49, 0.39)
        put(prefix + "cmc_abd", [(0, 0.21)])
        put(prefix + "mcp", pulse, 0.24, 0.31)
        put(prefix + "ip", pulse, 0.2, 0.29)
    else:
        put(prefix + "mcp_flex", pulse, 0.19 + 0.05 * i, 0.35)
        put(prefix + "pip", pulse, 0.25 + 0.07 * i, 0.48)
        put(prefix + "dip", pulse, 0.14 + 0.04 * i, 0.27)
        put(prefix + "mcp_abd", [(0, (i - 2.5) * 0.065)])

press = [[(0, 0)] for _ in fingers]
neck = []
for j, (at, end, fret) in enumerate(frets):
    if not fret:
        continue
    finger = {2: 1, 3: 2, 5: 4, 7: 3, 8: 1, 10: 3, 12: 4}[fret]
    position = (fret - finger - 3) / 10
    neck.extend([(at - 0.045, position), (end, position)])
    prepare = max(at - 0.18, frets[j - 1][1]) if j else at - 0.18
    release = min(end + 0.14, frets[j + 1][0]) if j + 1 < len(frets) else end + 0.14
    press[finger].extend([(prepare, 0), (at - 0.035, 1), (end, 1), (release, 0)])
for i in range(1, 5):
    prefix = "left/l_" + fingers[i] + "_"
    put(prefix + "mcp_flex", press[i], 0.32, 0.39)
    put(prefix + "pip", press[i], 0.55, 0.64)
    put(prefix + "dip", press[i], 0.29, 0.36)
    put(prefix + "mcp_abd", [(0, (i - 2.5) * 0.062)])
for joint, base, scale in [
    ("cmc_flex", 0.91, -0.16),
    ("cmc_abd", 0.38, -0.09),
    ("mcp", 0.45, 0.12),
    ("ip", 0.34, 0.11),
]:
    put("left/l_thumb_" + joint, neck, base, scale)

sway = []
for at, velocity in plucks[0]:
    sway.extend([(at, velocity), (at + 1, -velocity)])
sway.append((music["seconds"], 0))
for joint, base, scale in [
    ("waist_yaw", -0.31, 0.052),
    ("waist_roll", -0.025, 0.035),
    ("waist_pitch", 0.067, 0.023),
    ("head_pitch", 0.37, 0.064),
    ("head_yaw", 0.29, -0.19),
]:
    put(joint + "_joint", sway, base, scale)
for joint, left, right in [
    ("shoulder_pitch", (-0.22, 0.12), (-0.67, 0.025)),
    ("shoulder_roll", (0.43, 0.105), (-0.59, 0.018)),
    ("shoulder_yaw", (0.43, 0.17), (1.05, 0.02)),
    ("elbow", (-0.22, -0.105), (-0.4, 0.025)),
    ("wrist_roll", (-2.14, 0.22), (0.42, 0.052)),
    ("wrist_yaw", (0.02, 0.12), (0.32, 0.04)),
    ("wrist_pitch", (0, 0.08), (-0.08, 0.05)),
]:
    put("left_" + joint + "_joint", neck, *left)
    put("right_" + joint + "_joint", sway, *right)

print(check_sync(contacts))
