import json
from pathlib import Path
from subprocess import check_output
from sys import argv

import numpy as np
from PIL import Image
from scipy.ndimage import binary_propagation

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ASSETS = HERE / "assets"
OUTPUT = ROOT / "public" / "scenes" / "A10_supermarket"
TEXTURE_SIZE = 1024
LABEL_BAND = (0.025, 0.06, 0.975, 0.94)
LABEL_OFFSET = 0.00025


def codes(catalog):
    return [
        f"{tag}{i + 1:02d}"
        for tag, item in enumerate(catalog.values(), start=1)
        for i in range(len(item["slots"]))
    ]


def scan_mesh(path, scale):
    lines = path.read_text().splitlines()
    vertices = np.array(
        [line.split()[1:4] for line in lines if line.startswith("v ")], float
    )
    uv = np.array(
        [line.split()[1:3] for line in lines if line.startswith("vt ")], float
    )
    facets = (
        np.array(
            [
                [token.split("/")[:2] for token in line.split()[1:]]
                for line in lines
                if line.startswith("f ")
            ],
            int,
        )
        - 1
    )
    low, high = vertices.min(axis=0), vertices.max(axis=0)
    vertices = (vertices - (*((low[:2] + high[:2]) / 2), low[2])) * scale
    return lines, vertices, uv, facets


def clip_label(polygon):
    for axis, edge in ((0, 0), (0, 1), (1, 0), (1, 1)):
        if not len(polygon):
            break
        clipped = []
        start = polygon[-1]
        for end in polygon:
            start_inside = (start[axis] >= edge) if edge == 0 else (start[axis] <= edge)
            end_inside = (end[axis] >= edge) if edge == 0 else (end[axis] <= edge)
            if start_inside != end_inside:
                t = (edge - start[axis]) / (end[axis] - start[axis])
                clipped.append(start + t * (end - start))
            if end_inside:
                clipped.append(end)
            start = end
        polygon = clipped
    return polygon


def label_map(vertices, uv, facets, label):
    origin, right, down = np.asarray(label)
    uv = uv.copy()
    uv[:, 1] = 1 - uv[:, 1]
    coords = (uv - origin) @ np.linalg.inv(np.stack((right - origin, down - origin)))
    position_ids, texture_ids = facets.transpose(2, 0, 1)
    positions = vertices[position_ids]
    normals = np.cross(
        positions[:, 1] - positions[:, 0], positions[:, 2] - positions[:, 0]
    )
    vertex_normals = np.zeros_like(vertices)
    np.add.at(vertex_normals, position_ids.ravel(), np.repeat(normals, 3, axis=0))
    lengths = np.linalg.norm(vertex_normals, axis=1, keepdims=True)
    raised = vertices + LABEL_OFFSET * vertex_normals / np.maximum(lengths, 1e-12)

    region = coords[texture_ids]
    use = (region.max(axis=1) >= 0).all(axis=1) & (region.min(axis=1) <= 1).all(axis=1)
    profile = np.full((TEXTURE_SIZE, TEXTURE_SIZE, 2), -1.0, dtype=np.float32)
    patch_vertices, patch_faces = [], []
    for triangle, local, position in zip(
        uv[texture_ids[use]] * TEXTURE_SIZE,
        region[use],
        raised[position_ids[use]],
        strict=True,
    ):
        polygon = clip_label(np.column_stack((local, position)))
        if len(polygon) < 3:
            continue
        start = len(patch_vertices) + 1
        patch_vertices.extend(point[2:] for point in polygon)
        patch_faces.extend(
            (start, start + i, start + i + 1) for i in range(1, len(polygon) - 1)
        )
        lo = np.maximum(0, np.floor(triangle.min(axis=0)).astype(int))
        hi = np.minimum(TEXTURE_SIZE - 1, np.ceil(triangle.max(axis=0)).astype(int))
        if np.any(lo > hi):
            continue
        basis = (triangle[1:] - triangle[0]).T
        if abs(np.linalg.det(basis)) < 1e-10:
            continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        bary = (np.stack((x + 0.5, y + 0.5), axis=-1) - triangle[0]) @ np.linalg.inv(
            basis
        ).T
        sample = local[0] + bary @ (local[1:] - local[0])
        visible = (
            (bary >= -0.045).all(axis=-1)
            & (bary.sum(axis=-1) <= 1.045)
            & (sample >= 0).all(axis=-1)
            & (sample <= 1).all(axis=-1)
        )
        profile[y[visible], x[visible]] = sample[visible]
    if np.count_nonzero(profile[..., 0] >= 0) < 200:
        raise ValueError(f"Barcode label lands outside the scanned surface: {label}")
    return profile, patch_vertices, patch_faces


def texture(source, profile, barcode, target):
    with Image.open(source) as image:
        pixels = np.array(
            image.convert("RGB").resize(
                (TEXTURE_SIZE, TEXTURE_SIZE), Image.Resampling.LANCZOS
            )
        )
    visible = profile[..., 0] >= 0
    u, v = profile[visible].T
    bars, modules = barcode
    u0, v0, u1, v1 = LABEL_BAND
    ink = np.repeat(np.arange(len(bars)) % 2 == 1, bars)
    black = (v >= v0) & (v <= v1) & (u >= u0) & (u < u1)
    black[black] = ink[
        np.minimum(modules - 1, ((u[black] - u0) * modules / (u1 - u0)).astype(int))
    ]
    pixels[visible] = np.where(black[:, None], (18, 23, 21), (250, 248, 239))
    Image.fromarray(pixels).save(target, quality=90, method=6)


def thumbnail(source, target):
    with Image.open(source) as image:
        data = np.array(image.convert("RGB"))
    white = (data.min(axis=-1) > 228) & (np.ptp(data, axis=-1) < 22)
    seeds = np.zeros(white.shape, dtype=bool)
    seeds[[0, -1], :] = white[[0, -1], :]
    seeds[:, [0, -1]] = white[:, [0, -1]]
    background = binary_propagation(seeds, mask=white)
    image = Image.fromarray(
        np.dstack((data, np.where(background, 0, 255).astype(np.uint8)))
    )
    image = image.crop(image.getbbox())
    image.thumbnail((128, 128), Image.Resampling.LANCZOS)
    image.save(target, "WEBP", quality=88, method=6)


def main():
    source = Path(argv[1])
    catalog = json.loads((HERE / "catalog.json").read_text())
    inventory = codes(catalog)
    barcodes = json.loads(
        check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                "import {code128} from './src/barcode/code128.js'; console.log(JSON.stringify(JSON.parse(process.argv[1]).map(code => { const {bars,modules} = code128(code,[0,0,1,1]); return [bars,modules]; })));",
                json.dumps(inventory),
            ],
            cwd=ROOT,
        )
    )
    asset_info = {"products": {}}
    for key, item in catalog.items():
        folder = source / key
        lines, vertices, uv, faces = scan_mesh(
            folder / "meshes" / "model.obj", item["scale"]
        )
        geometry = (f"v {x:.7f} {y:.7f} {z:.7f}" for x, y, z in vertices)
        updated = (next(geometry) if line.startswith("v ") else line for line in lines)
        (ASSETS / f"{key}.obj").write_text(
            "\n".join(
                line.rstrip()
                for line in updated
                if not line.startswith(("mtllib", "usemtl"))
            )
            + "\n"
        )
        profile, patch_vertices, patch_faces = label_map(
            vertices, uv, faces, item["label"]
        )
        patch = [
            *(f"v {x:.7f} {y:.7f} {z:.7f}" for x, y, z in patch_vertices),
            *(f"f {a} {b} {c}" for a, b, c in patch_faces),
        ]
        (ASSETS / f"{key}-label.obj").write_text("\n".join(patch) + "\n")
        serials = inventory[: len(item["slots"])]
        for serial in serials:
            texture(
                folder / "materials" / "textures" / "texture.png",
                profile,
                barcodes.pop(0),
                ASSETS / f"{key}-{serial}.webp",
            )
        del inventory[: len(serials)]
        asset_info["products"][key] = {
            "size": np.ptp(vertices, axis=0).round(7).tolist(),
            "serials": serials,
        }
        thumbnail(folder / "thumbnails" / "0.jpg", OUTPUT / f"{key}.webp")
    (ASSETS / "models.json").write_text(
        json.dumps(asset_info, separators=(",", ":")) + "\n"
    )


if __name__ == "__main__":
    main()
