from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageDraw, ImageFont

CACHE = Path(__file__).resolve().parents[3] / "tmp/roboapi/assets"
SCANS = (
    (
        "orange_robot",
        "Orange Android robot figure",
        "Android_Figure_Orange",
        "3fdf4a98a5cf6443b83813d9f6e100a7fa019832c3baf4cb9ae74d11d7c21b65",
        0.058,
        (0.282, -0.278),
        0.25,
    ),
    (
        "triceratops",
        "Triceratops dinosaur toy",
        "Dino_5",
        "6ebd8705cb4c63e0584b3c2365529e196d3b4531aab4a55c787acd332bdda68c",
        0.064,
        (0.342, -0.275),
        -0.50,
    ),
    (
        "elephant",
        "Dark gray elephant toy with a trunk",
        "Elephant",
        "cc30bd19102fa621789eb4f82593082423297609e5d78a9b284f4d93204d5cc6",
        0.054,
        (0.245, -0.070),
        -0.40,
    ),
    (
        "pink_toy",
        "Pink rubber toy",
        "Kong_Puppy_Teething_Rubber_Small_Pink",
        "c8715bff272c1818db61567d41c5608d553b256c40f7dfe4d0781f30f5fff26a",
        0.056,
        (0.316, -0.174),
        0.15,
    ),
    (
        "crayons",
        "Crayola crayon box",
        "Crayola_Crayons_24_count",
        "60f05ddebb7984d47a8a9f025cbce5ee295caa5dd61648e6d79e6215cf12a596",
        0.061,
        (0.255, -0.163),
        0.50,
    ),
    (
        "turtle_cart",
        "Turtle toy on wheels",
        "Melissa_Doug_Cart_Turtle_Block",
        "adf49e6a918e274dcb473d288c0531fbd6f31919c09735b9251ed01d7e567a77",
        0.060,
        (0.306, -0.069),
        -0.25,
    ),
)
CUBES = (
    ("red_cube", "Red cube", (0.229, -0.224), ".86 .045 .055 1"),
    ("green_cube", "Green cube", (0.309, -0.123), ".045 .60 .18 1"),
)
CUBE_EDGE = 0.032
BASKET = (
    "Spritz_Easter_Basket_Plastic_Teal",
    "5799f0c9c3f8b67282017c97c5619147102603235d6403c9bc2ee0391e5fca74",
)
PAPER_CENTER = (0.408, -0.165)
PAPER_RESOLUTION = (814, 450)
PAPER_SCALE = 0.260 / PAPER_RESOLUTION[0]
PAPER_SIZE = tuple(pixels * PAPER_SCALE for pixels in PAPER_RESOLUTION)
BASKET_CENTER = (0.321, -0.383)
BASKET_RADIUS = 0.058
BASKET_OUTER_RADIUS = 0.064
BASKET_HEIGHT = 0.052
SURFACE = 0.740


def scan(slug, source, checksum, size):
    archive_path = CACHE / f"{source}.zip"
    if not archive_path.exists():
        raise FileNotFoundError(
            f"需要下载 Gazebo Fuel GoogleResearch/{source}/1 到 {archive_path}"
        )
    archive = archive_path.read_bytes()
    if sha256(archive).hexdigest() != checksum:
        raise ValueError(f"扫描素材校验失败：{source}")
    with ZipFile(BytesIO(archive)) as original:
        lines = original.read("meshes/model.obj").decode().splitlines()
        image = Image.open(
            BytesIO(original.read("materials/textures/texture.png"))
        ).convert("RGB")
    indices = [i for i, line in enumerate(lines) if line.startswith("v ")]
    vertices = np.array([list(map(float, lines[i].split()[1:4])) for i in indices])
    low, high = vertices.min(axis=0), vertices.max(axis=0)
    span = high - low
    scale = np.array(size) / span if isinstance(size, tuple) else size / span.max()
    vertices = (vertices - np.array([*(low[:2] + high[:2]) / 2, low[2]])) * scale
    for index, vertex in zip(indices, vertices):
        lines[index] = "v " + " ".join(f"{coordinate:.7f}" for coordinate in vertex)
    mesh = CACHE / f"{slug}.obj"
    mesh.write_text(
        "\n".join(line for line in lines if not line.startswith(("mtllib ", "usemtl ")))
        + "\n"
    )
    texture = CACHE / f"{slug}.png"
    image.thumbnail((512, 512), Image.Resampling.LANCZOS)
    image.save(texture)
    return mesh, texture, span * scale


def paper_texture():
    width, height = PAPER_RESOLUTION
    image = Image.new("RGB", PAPER_RESOLUTION, "#fdfdfd")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("DejaVuSans-Bold.ttf", 38)
    number = ImageFont.truetype("DejaVuSans-Bold.ttf", 58)
    areas = (
        ("area1", "1", (33, 47, 239, 410), "#007b54", "#abeacf"),
        ("area2", "2", (289, 133, 505, 328), "#b61830", "#ffc2c5"),
    )
    position3 = (662, 224)
    draw.ellipse((570, 132, 754, 316), fill="#b9dbff", outline="#0055ad", width=10)
    x, y = position3
    draw.line((x - 53, y, x + 53, y), fill="#0055ad", width=20)
    draw.line((x, y - 53, x, y + 53), fill="#0055ad", width=20)
    draw.text((x, 123), "3", anchor="mb", font=font, fill="#0055ad")

    def world(u, v):
        return (
            PAPER_CENTER[0] + (height / 2 - v) * PAPER_SCALE,
            PAPER_CENTER[1] - (u - width / 2) * PAPER_SCALE,
        )

    zones = {
        "position3": {
            "label": "Blue cross marked 3 (Position 3)",
            "center": world(*position3),
            "radius": 0.025,
            "markerRadius": 92 * PAPER_SCALE,
        },
        "basket": {
            "label": "Teal basket",
            "center": BASKET_CENTER,
            "radius": BASKET_RADIUS - 0.005,
            "outerRadius": BASKET_OUTER_RADIUS,
            "height": BASKET_HEIGHT,
        },
    }
    for key, digit, (left, top, right, bottom), color, fill in areas:
        draw.rectangle((left, top, right, bottom), fill=fill, outline=color, width=10)
        draw.text(
            ((left + right) / 2, (top + bottom) / 2),
            digit,
            anchor="mm",
            font=number,
            fill=color,
        )
        zones[key] = {
            "label": f"{'Green' if key == 'area1' else 'Red'} rectangle marked {digit} (Area {digit})",
            "center": world((left + right) / 2, (top + bottom) / 2),
            "half": [
                (bottom - top) * PAPER_SCALE / 2,
                (right - left) * PAPER_SCALE / 2,
            ],
        }

    path = CACHE / "task-paper.png"
    image.save(path)
    return path, zones


def complete_assets():
    xml_assets, bodies = [], []
    objects = []
    for slug, label, title, digest, size, position, yaw in SCANS:
        mesh, texture, span = scan(slug, title, digest, size)
        xml_assets.extend(
            [
                f'<mesh name="{slug}" file="{mesh}" maxhullvert="32"/>',
                f'<texture name="{slug}" type="2d" file="{texture}"/>',
                f'<material name="{slug}" texture="{slug}" rgba="1 1 1 1" metallic="0" roughness=".85"/>',
            ]
        )
        x, y = position
        bodies.append(f'''<body name="{slug}" pos="{x} {y} {SURFACE + 0.001}" euler="0 0 {yaw}"><freejoint/>
          <geom name="{slug}_render" type="mesh" mesh="{slug}" material="{slug}" mass="0" contype="0" conaffinity="0"/>
          <geom name="{slug}_collider" type="mesh" mesh="{slug}" group="3" mass="0.035" rgba="0 0 0 0" contype="256" conaffinity="511" condim="4" friction="1.5 .01 .001" solref=".006 1"/>
        </body>''')
        objects.append({"name": slug, "span": span.tolist(), "label": label})
    paper, zones = paper_texture()
    xml_assets.extend(
        [
            f'<texture name="paper_texture" type="2d" file="{paper}"/>',
            '<material name="paper" texture="paper_texture" rgba="1 1 1 1" metallic="0" roughness=".95"/>',
        ]
    )
    x, y = PAPER_CENTER
    w, h = PAPER_SIZE
    bodies.append(
        f'<geom name="task_paper" type="box" pos="{x} {y} {SURFACE + 0.0002}" euler="0 0 {-np.pi / 2}" size="{w / 2} {h / 2} .00030" material="paper" contype="0" conaffinity="0"/>'
    )
    diameter = 2 * BASKET_OUTER_RADIUS
    mesh, texture, _ = scan("basket", *BASKET, (diameter, diameter, BASKET_HEIGHT))
    xml_assets.extend(
        [
            f'<mesh name="basket" file="{mesh}"/>',
            f'<texture name="basket" type="2d" file="{texture}"/>',
            '<material name="basket" texture="basket" rgba="1 1 1 1" metallic="0" roughness=".82"/>',
        ]
    )
    x, y = BASKET_CENTER
    colliders = [
        '<geom name="basket_floor" type="cylinder" size=".060 .003" pos="0 0 .003" mass=".044" group="3" rgba="0 0 0 0" contype="256" conaffinity="511"/>'
    ]
    for i in range(16):
        theta = 2 * np.pi * i / 16
        pos = f"{BASKET_RADIUS * np.cos(theta)} {BASKET_RADIUS * np.sin(theta)} .023"
        colliders.append(
            f'<geom name="basket_wall_{i}" type="box" pos="{pos}" euler="0 0 {theta}" size=".003 .012 .024" mass=".001" group="3" rgba="0 0 0 0" contype="256" conaffinity="511"/>'
        )
    bodies.append(f'''<body name="basket" pos="{x} {y} {SURFACE + 0.001}"><freejoint/>
      <geom name="basket_render" type="mesh" mesh="basket" material="basket" mass="0" contype="0" conaffinity="0"/>
      {"".join(colliders)}
    </body>''')
    half = CUBE_EDGE / 2
    for slug, label, (x, y), rgba in CUBES:
        xml_assets.append(
            f'<material name="{slug}" rgba="{rgba}" metallic="0" roughness=".88"/>'
        )
        bodies.append(f'''<body name="{slug}" pos="{x} {y} {SURFACE + 0.001}"><freejoint/>
          <geom name="{slug}_box" type="box" size="{half} {half} {half}" pos="0 0 {half}" material="{slug}" mass=".025" contype="256" conaffinity="511" condim="4" friction="1.5 .01 .001" solref=".006 1"/>
        </body>''')
        objects.append({"name": slug, "span": [CUBE_EDGE] * 3, "label": label})
    return (
        "".join(xml_assets),
        "".join(bodies),
        {"objects": objects, "zones": zones, "surface": SURFACE},
    )
