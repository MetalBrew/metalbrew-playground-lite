from functools import cache
from itertools import product

import numpy as np
from scipy.spatial import ConvexHull


@cache
def beveled_mesh(size, radius):
    half = np.array(size) / 2
    nodes = []
    for axis in range(3):
        bevel = np.full(3, radius)
        bevel[axis] = 0
        nodes.extend((half - bevel) * sign for sign in product((-1, 1), repeat=3))
    vertices = np.array(nodes)
    hull = ConvexHull(vertices)
    faces = hull.simplices.copy()
    triangles = vertices[faces]
    facing = np.cross(
        triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    )
    reverse = np.einsum("ij,ij->i", facing, hull.equations[:, :3]) < 0
    faces[reverse] = faces[reverse][:, (0, 2, 1)]
    normals = hull.equations[:, :3]
    return {
        "uservert": vertices.ravel(),
        "userface": faces.ravel(),
        "usernormal": normals.ravel(),
        "userfacenormal": np.repeat(np.arange(len(faces)), 3),
    }
