import argparse
import json
from pathlib import Path
from time import perf_counter

import numpy as np

from playground_lite.scenarios.application_scenarios.tangram.layout import (
    CLEARANCE,
    TABLE_TOP,
    WORKSPACE_BOUNDS,
    LayoutSampler,
    bounds,
    rotation,
    separate,
)


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="仅检查七巧板几何布局，不加载机器人或 IK"
    )
    parser.add_argument("--count", type=int, default=100)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args(argv)
    if args.count <= 0:
        parser.error("count 必须为正数")
    manifest = json.loads(
        (Path(__file__).resolve().parents[1] / "assets/manifest.json").read_text()
    )
    names = tuple(name for name in manifest["objects"] if name != "base_tray")
    half = np.asarray(manifest["board_size_m"]) / 2
    board_vertices = np.array(
        [
            (x, y, z)
            for x in (-half[0], half[0])
            for y in (-half[1], half[1])
            for z in (0, 2 * half[2])
        ]
    )
    maximum = 0.0
    for mode in ("upright", "inverted", "mixed"):
        sampler = LayoutSampler(manifest, names, args.seed, orientation=mode)
        duplicate = LayoutSampler(manifest, names, args.seed, orientation=mode)
        for index in range(args.count):
            started = perf_counter()
            layout = sampler.sample()
            maximum = max(maximum, perf_counter() - started)
            same = duplicate.sample()
            assert np.array_equal(layout.board, same.board)
            assert np.array_equal(layout.pieces, same.pieces)
            assert layout.index == index
            occupied = [bounds(board_vertices, layout.board)]
            for vertices, pose in zip(sampler.vertices, layout.pieces):
                extent = bounds(vertices, pose)
                assert all(
                    separate(extent, other, CLEARANCE - 1e-12) for other in occupied
                )
                assert abs(extent[0, 2] - TABLE_TOP - 0.0017) < 1e-10
                assert np.isclose(np.linalg.norm(pose[3:]), 1)
                if mode != "mixed":
                    assert (rotation(pose[3:])[2, 2] > 0) == (mode == "upright")
                occupied.append(extent)
            for extent in occupied:
                assert np.all(extent[0, :2] >= WORKSPACE_BOUNDS[0])
                assert np.all(extent[1, :2] <= WORKSPACE_BOUNDS[1])
        assembled = LayoutSampler(manifest, names, args.seed, assembled=True)
        layout = assembled.sample()
        assert np.allclose(
            layout.pieces[:, :3],
            assembled.targets @ rotation(layout.board[3:]).T + layout.board[:3],
        )
        assert np.allclose(layout.pieces[:, 3:], layout.board[3:])
    assert maximum < 1, maximum
    print(
        json.dumps(
            {"layouts": args.count * 3, "maximum_seconds": maximum, "seed": args.seed}
        )
    )


if __name__ == "__main__":
    main()
