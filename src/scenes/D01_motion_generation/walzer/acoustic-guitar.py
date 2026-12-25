duration = round(music["seconds"] + 0.6, 2)
tracks = {}
motion = {"duration": duration, "loop": False, "tracks": tracks}
strings = ["A", "D", "G", "B", "highE"]
strokes = []
for at, length, track, pitch, velocity, _ in music["events"]:
    if not strokes or at - strokes[-1][-1][0] > 0.1:
        strokes.append([])
    string = strings.index(music["tracks"][track])
    strokes[-1].append((at, string, pitch, at + length, velocity))


def put(name, points, base, scale=0):
    keys = {round(t, 2): round(base + scale * y, 5) for t, y in points}
    keys.setdefault(0, next(iter(keys.values())))
    keys[duration] = keys[max(keys)]
    tracks[name] = sorted(keys.items())


sweep = []
grip = [(0, 0)]
clearance = [(0, 0)]
chords = []
contacts = []
for stroke in strokes:
    start, first, _, _, strength = stroke[0]
    end, last = stroke[-1][:2]
    direction = 1 if first < last else -1
    reach = 0.74 + 0.28 * strength
    if sweep and direction == 1 and sweep[-1][1] > 0:
        clearance.extend(
            [(sweep[-1][0], 0), ((sweep[-1][0] + start) / 2, 1), (start - 0.1, 0)]
        )
    sweep.append((start - 0.12, -direction * reach))
    for at, string, *_ in stroke:
        sweep.append((at, (string - 2) * 0.14))
    sweep.append((end + 0.12, direction * reach))
    center = (start + end) / 2
    grip.extend([(start - 0.12, 0), (center, strength), (end + 0.14, 0)])
    contacts.append((center, "right/r_index_finger_mcp_flex", "max"))
    fret = next(pitch - 64 for _, string, pitch, *_ in stroke if string == 4)
    release = max(note[3] for note in stroke)
    if chords and chords[-1][2] == fret:
        chords[-1][1] = release
    else:
        chords.append([start, release, fret])
sweep.append((duration, 0))

for joint, base, scale in [
    ("shoulder_pitch", -0.67, 0.056),
    ("shoulder_roll", -0.59, -0.033),
    ("shoulder_yaw", 1.05, 0.045),
    ("elbow", -0.4, 0.13),
    ("wrist_roll", 0.42, 0.21),
    ("wrist_pitch", -0.08, 0.16),
]:
    put("right_" + joint + "_joint", sweep, base, scale)
put("right_wrist_yaw_joint", clearance, 0.32, -0.14)
for joint, base, scale in [
    ("cmc_flex", 0.76, 0.08),
    ("cmc_abd", 0.21, 0),
    ("mcp", 0.46, 0.08),
    ("ip", 0.39, 0.06),
]:
    put("right/r_thumb_" + joint, grip if scale else [(0, 0)], base, scale)

shapes = {
    0: (2, [0, 1, 1, 0]),
    2: (1, [1, 1, 1, 1]),
    3: (2, [1, 0, 1, 0]),
    5: (5, [1, 0, 1, 0]),
    7: (7, [1, 1, 1, 1]),
    8: (8, [1, 1, 1, 0]),
    10: (10, [1, 1, 0, 0]),
    12: (12, [1, 0, 1, 0]),
}
neck = []
press = [[(0, 0)] for _ in range(4)]
for start, end, fret in chords:
    position, shape = shapes[fret]
    shift = (position - 6) / 10
    neck.extend([(start - 0.05, shift), (end, shift)])
    for points, held in zip(press, shape):
        if held:
            points.extend(
                [(start - 0.14, 0), (start - 0.03, 1), (end, 1), (end + 0.1, 0)]
            )
for i, name in enumerate(["index_finger", "middle_finger", "ring_finger", "pinky"]):
    right = "right/r_" + name + "_"
    left = "left/l_" + name + "_"
    put(right + "mcp_flex", grip, 0.46 + 0.04 * i, 0.12)
    put(right + "pip", grip, 0.68 + 0.06 * i, 0.14)
    put(right + "dip", grip, 0.35 + 0.03 * i, 0.08)
    put(left + "mcp_flex", press[i], 0.33, 0.32)
    put(left + "pip", press[i], 0.5, 0.44)
    put(left + "dip", press[i], 0.29, 0.28)
    for prefix in (left, right):
        put(prefix + "mcp_abd", [(0, 0)], (i - 1.5) * 0.045)
for joint, base, scale in [
    ("cmc_flex", 0.91, -0.16),
    ("cmc_abd", 0.38, -0.09),
    ("mcp", 0.45, 0.12),
    ("ip", 0.34, 0.11),
]:
    put("left/l_thumb_" + joint, neck, base, scale)
for joint, base, scale in [
    ("shoulder_pitch", -0.22, 0.12),
    ("shoulder_roll", 0.43, 0.105),
    ("shoulder_yaw", 0.43, 0.17),
    ("elbow", -0.22, -0.105),
    ("wrist_roll", -2.14, 0.22),
    ("wrist_yaw", 0.02, 0.12),
    ("wrist_pitch", 0, 0.08),
]:
    put("left_" + joint + "_joint", neck, base, scale)

sway = [(stroke[0][0], 1 if i % 3 == 0 else -0.5) for i, stroke in enumerate(strokes)]
sway.append((duration, 0))
for joint, base, scale in [
    ("waist_yaw", -0.31, 0.052),
    ("waist_roll", -0.025, 0.035),
    ("waist_pitch", 0.067, 0.023),
    ("head_pitch", 0.37, 0.064),
    ("head_yaw", 0.29, -0.19),
]:
    put(joint + "_joint", sway, base, scale)

print(check_sync(contacts))
