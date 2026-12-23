import numpy as np
import warp as wp
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

wp.config.log_level = wp.LOG_WARNING
wp.init()


@wp.kernel
def interpolate(
    start: wp.array[wp.transform],
    end: wp.array[wp.transform],
    center: wp.array[wp.vec3],
    half: wp.array[wp.vec3],
    poses: wp.array[wp.transform],
    bounds: wp.array[wp.vec3],
    bc: wp.array[wp.vec3],
    linear: wp.array[wp.vec3],
    angular: wp.array[wp.vec3],
    fraction: float,
    dt: float,
):
    j = wp.tid()
    a = start[j]
    b = end[j]
    pa = wp.transform_get_translation(a)
    pb = wp.transform_get_translation(b)
    qa = wp.transform_get_rotation(a)
    qb = wp.transform_get_rotation(b)
    if wp.dot(qa, qb) < 0.0:
        qb = -qb
    q = wp.quat_slerp(qa, qb, fraction)
    p = pa + (pb - pa) * fraction
    poses[j] = wp.transform(p, q)
    linear[j] = (pb - pa) / dt
    dq = qb * wp.quat_inverse(qa)
    xyz = wp.vec3(dq[0], dq[1], dq[2])
    s = wp.length(xyz)
    omega = wp.vec3(0.0)
    if s > 1.0e-8:
        omega = xyz * (2.0 * wp.atan2(s, dq[3]) / (s * dt))
    angular[j] = omega
    rot = wp.quat_to_matrix(q)
    bc[j] = p + rot * center[j]
    h = half[j]
    bounds[j] = wp.vec3(
        wp.abs(rot[0, 0]) * h[0] + wp.abs(rot[0, 1]) * h[1] + wp.abs(rot[0, 2]) * h[2],
        wp.abs(rot[1, 0]) * h[0] + wp.abs(rot[1, 1]) * h[1] + wp.abs(rot[1, 2]) * h[2],
        wp.abs(rot[2, 0]) * h[0] + wp.abs(rot[2, 1]) * h[1] + wp.abs(rot[2, 2]) * h[2],
    )


@wp.kernel
def candidates(
    x: wp.array[wp.vec3],
    v: wp.array[wp.vec3],
    r: wp.array[float],
    poses: wp.array[wp.transform],
    bounds: wp.array[wp.vec3],
    bc: wp.array[wp.vec3],
    center: wp.array[wp.vec3],
    half: wp.array[wp.vec3],
    start: wp.array[wp.transform],
    types: wp.array[int],
    pairs: wp.array2d[int],
    pair_count: wp.array[int],
    geoms: wp.array2d[int],
    geom_count: wp.array[int],
    dt: float,
):
    i = wp.tid()
    p = x[i]
    reach = r[i] + 0.01 + wp.length(v[i]) * dt
    count = wp.int32(0)
    for j in range(x.shape[0]):
        if i != j and wp.length(p - x[j]) < reach + r[j] + wp.length(v[j]) * dt:
            pairs[i, count] = j
            count += 1
    pair_count[i] = count
    count = wp.int32(0)
    for j in range(types.shape[0]):
        old = start[j]
        oldc = wp.transform_point(old, center[j])
        movement = wp.length(oldc - bc[j])
        qa = wp.transform_get_rotation(old)
        qb = wp.transform_get_rotation(poses[j])
        rotation = 2.0 * wp.acos(wp.min(1.0, wp.abs(wp.dot(qa, qb))))
        margin = reach + movement + rotation * wp.length(half[j])
        extent = bounds[j] + wp.vec3(margin)
        delta = wp.abs(p - bc[j])
        if types[j] == 0 or (
            delta[0] < extent[0] and delta[1] < extent[1] and delta[2] < extent[2]
        ):
            geoms[i, count] = j
            count += 1
    geom_count[i] = count


@wp.func
def force_at(
    overlap: float, relative: wp.vec3, normal: wp.vec3, k: float, mass: float, mu: float
):
    vn = wp.dot(relative, normal)
    fn = wp.max(0.0, k * overlap - 4.0 * wp.sqrt(k * mass) * vn)
    vt = relative - normal * vn
    speed = wp.length(vt)
    ft = wp.vec3(0.0)
    if speed > 1.0e-9:
        ft = -vt * wp.min(wp.sqrt(k * mass), mu * fn / speed)
    return normal * fn + ft


@wp.kernel
def integrate(
    x: wp.array[wp.vec3],
    v: wp.array[wp.vec3],
    w: wp.array[wp.vec3],
    r: wp.array[float],
    types: wp.array[int],
    poses: wp.array[wp.transform],
    bounds: wp.array[wp.vec3],
    bc: wp.array[wp.vec3],
    linear: wp.array[wp.vec3],
    angular: wp.array[wp.vec3],
    size: wp.array[wp.vec3],
    meshes: wp.array[wp.uint64],
    mu: wp.array[float],
    stiffness: wp.array[float],
    pairs: wp.array2d[int],
    pair_count: wp.array[int],
    geoms: wp.array2d[int],
    geom_count: wp.array[int],
    outx: wp.array[wp.vec3],
    outv: wp.array[wp.vec3],
    outw: wp.array[wp.vec3],
    dt: float,
):
    i = wp.tid()
    p = x[i]
    vi = v[i]
    wi = w[i]
    ri = r[i]
    mass = 0.0003
    force = wp.vec3(0.0, 0.0, -9.81) * mass
    torque = wp.vec3(0.0)
    for neighbor in range(pair_count[i]):
        j = pairs[i, neighbor]
        if i != j:
            delta = p - x[j]
            dist = wp.length(delta)
            overlap = ri + r[j] - dist
            if overlap > 0.0 and dist > 1.0e-8:
                n = delta / dist
                arm = -n * ri
                relative = vi - v[j] + wp.cross(wi, arm) - wp.cross(w[j], n * r[j])
                f = force_at(overlap, relative, n, 30.0, mass * 0.5, 0.35)
                force += f
                torque += wp.cross(arm, f)
                relative_rotation = wi - w[j]
                spin = wp.length(relative_rotation)
                if spin > 1.0e-8:
                    torque -= relative_rotation * wp.min(
                        0.00001, 0.15 * ri * wp.max(0.0, wp.dot(f, n)) / spin
                    )
    for candidate in range(geom_count[i]):
        j = geoms[i, candidate]
        bound = bounds[j] + wp.vec3(ri)
        delta = wp.abs(p - bc[j])
        if types[j] == 0 or (
            delta[0] < bound[0] and delta[1] < bound[1] and delta[2] < bound[2]
        ):
            transform = poses[j]
            local = wp.transform_point(wp.transform_inverse(transform), p)
            sz = size[j]
            n = wp.vec3(0.0)
            overlap = wp.float32(-1.0)
            if types[j] == 0:
                overlap = ri - local[2]
                n = wp.vec3(0.0, 0.0, 1.0)
            elif types[j] == 2:
                dist = wp.length(local)
                if dist > 1.0e-8:
                    overlap = ri + sz[0] - dist
                    n = local / dist
            elif types[j] == 3:
                c = wp.vec3(0.0, 0.0, wp.clamp(local[2], -sz[1], sz[1]))
                d = local - c
                dist = wp.length(d)
                if dist > 1.0e-8:
                    overlap = ri + sz[0] - dist
                    n = d / dist
            elif types[j] == 6:
                c = wp.vec3(
                    wp.clamp(local[0], -sz[0], sz[0]),
                    wp.clamp(local[1], -sz[1], sz[1]),
                    wp.clamp(local[2], -sz[2], sz[2]),
                )
                d = local - c
                dist = wp.length(d)
                if dist > 1.0e-8:
                    overlap = ri - dist
                    n = d / dist
                else:
                    margins = sz - wp.abs(local)
                    axis = wp.int32(0)
                    if margins[1] < margins[axis]:
                        axis = 1
                    if margins[2] < margins[axis]:
                        axis = 2
                    n[axis] = wp.where(local[axis] >= 0.0, 1.0, -1.0)
                    overlap = ri + margins[axis]
            elif types[j] == 7:
                query = wp.mesh_query_point_sign_normal(meshes[j], local, 2.0)
                if query.result:
                    c = wp.mesh_eval_position(meshes[j], query.face, query.u, query.v)
                    d = local - c
                    dist = wp.length(d)
                    if dist > 1.0e-8:
                        overlap = ri - query.sign * dist
                        n = query.sign * d / dist
            if overlap > 0.0:
                n = wp.transform_vector(transform, n)
                arm = -n * ri
                point = p + arm
                surface = linear[j] + wp.cross(
                    angular[j], point - wp.transform_get_translation(transform)
                )
                relative = vi + wp.cross(wi, arm) - surface
                f = force_at(overlap, relative, n, stiffness[j], mass, mu[j])
                force += f
                torque += wp.cross(arm, f)
                speed = wp.length(wi)
                if speed > 1.0e-8:
                    torque -= wi * wp.min(
                        0.00001, 0.2 * ri * wp.max(0.0, wp.dot(f, n)) / speed
                    )
    nextv = vi + force * (dt / mass)
    outv[i] = nextv
    outx[i] = p + nextv * dt
    outw[i] = wi + torque * (dt / (0.4 * mass * ri * ri))


class GranularParticles:
    def __init__(self, m, d, bodyids, dt=0.002, device=None):
        self.m = m
        self.d = d
        self.ids = np.asarray(bodyids)
        joints = m.body_jntadr[self.ids, None] + np.arange(3)
        self.q = m.jnt_qposadr[joints]
        self.dofs = m.jnt_dofadr[joints]
        self.dt = dt
        self.substeps = int(np.ceil(dt / 0.000125))
        self.device = wp.get_device(device) if device else wp.get_preferred_device()
        self.mesh_objects = []
        gids = np.flatnonzero((m.geom_contype != 0) & ~np.isin(m.geom_bodyid, self.ids))
        self.gids = gids
        names = [m.geom(int(i)).name for i in gids]
        types = m.geom_type[gids].copy()
        meshids = np.zeros(len(gids), dtype=np.uint64)
        memo = {}
        for j, gid in enumerate(gids):
            if types[j] == 7:
                mid = m.geom_dataid[gid]
                if mid not in memo:
                    points = m.mesh_vert[
                        m.mesh_vertadr[mid] : m.mesh_vertadr[mid] + m.mesh_vertnum[mid]
                    ].astype(np.float32)
                    hull = ConvexHull(points)
                    faces = hull.simplices.copy()
                    out = np.cross(
                        points[faces[:, 1]] - points[faces[:, 0]],
                        points[faces[:, 2]] - points[faces[:, 0]],
                    )
                    flip = np.sum(out * hull.equations[:, :3], axis=1) < 0
                    faces[flip] = faces[flip][:, [0, 2, 1]]
                    mesh = wp.Mesh(
                        wp.array(points, dtype=wp.vec3, device=self.device),
                        wp.array(
                            faces.ravel().astype(np.int32),
                            dtype=int,
                            device=self.device,
                        ),
                    )
                    memo[mid] = mesh
                    self.mesh_objects.append(mesh)
                meshids[j] = memo[mid].id
        self.types = wp.array(types.astype(np.int32), dtype=int, device=self.device)
        self.meshes = wp.array(meshids, dtype=wp.uint64, device=self.device)
        self.size = wp.array(
            m.geom_size[gids].astype(np.float32), dtype=wp.vec3, device=self.device
        )
        self.center = wp.array(
            m.geom_aabb[gids, :3].astype(np.float32), dtype=wp.vec3, device=self.device
        )
        self.half = wp.array(
            m.geom_aabb[gids, 3:].astype(np.float32), dtype=wp.vec3, device=self.device
        )
        friction = np.array(
            [0.6 if "scoop" in n or "carton" in n else 0.15 for n in names],
            dtype=np.float32,
        )
        self.mu = wp.array(friction, dtype=float, device=self.device)
        stiff = np.array(
            [
                1000.0
                if m.geom_type[gid] == 0
                or name.endswith("tabletop")
                or (
                    m.geom_type[gid] == 6
                    and m.geom_size[gid, 0] > 0.17
                    and m.geom_size[gid, 1] > 0.17
                    and m.geom_size[gid, 2] < 0.01
                )
                else 120.0
                for gid, name in zip(gids, names)
            ],
            dtype=np.float32,
        )
        self.stiffness = wp.array(stiff, dtype=float, device=self.device)
        self.x = wp.array(
            d.xpos[self.ids].astype(np.float32), dtype=wp.vec3, device=self.device
        )
        self.v = wp.zeros(len(self.ids), dtype=wp.vec3, device=self.device)
        self.w = wp.zeros_like(self.v)
        self.bx = wp.empty_like(self.x)
        self.bv = wp.empty_like(self.v)
        self.bw = wp.empty_like(self.w)
        r = [
            m.geom_size[
                np.flatnonzero((m.geom_bodyid == bid) & (m.geom_contype != 0))[0], 0
            ]
            for bid in self.ids
        ]
        self.r = wp.array(
            np.array(r, dtype=np.float32), dtype=float, device=self.device
        )
        self.pairs = wp.empty(
            (len(self.ids), len(self.ids)), dtype=int, device=self.device
        )
        self.pair_count = wp.empty(len(self.ids), dtype=int, device=self.device)
        self.geoms = wp.empty((len(self.ids), len(gids)), dtype=int, device=self.device)
        self.geom_count = wp.empty(len(self.ids), dtype=int, device=self.device)
        self.start = wp.empty(len(gids), dtype=wp.transform, device=self.device)
        self.end = wp.empty_like(self.start)
        self.poses = wp.empty_like(self.start)
        self.bounds = wp.empty(len(gids), dtype=wp.vec3, device=self.device)
        self.bc = wp.empty_like(self.bounds)
        self.linear = wp.empty_like(self.bounds)
        self.angular = wp.empty_like(self.bounds)
        self.last, self.current = np.zeros((2, len(gids), 7), dtype=np.float32)
        self.geometry(self.last)
        self.start.assign(self.last)
        self.end.assign(self.last)
        wp.load_module(module=__name__, device=self.device)
        self.graph = None
        if self.device.is_cuda:
            with wp.ScopedCapture(device=self.device) as capture:
                self.run()
            self.graph = capture.graph

    def geometry(self, output):
        output[:, :3] = self.d.geom_xpos[self.gids]
        output[:, 3:] = Rotation.from_matrix(
            self.d.geom_xmat[self.gids].reshape(-1, 3, 3)
        ).as_quat()

    def run(self):
        n = len(self.ids)
        step = self.dt / self.substeps
        wp.launch(
            interpolate,
            len(self.gids),
            [
                self.start,
                self.end,
                self.center,
                self.half,
                self.poses,
                self.bounds,
                self.bc,
                self.linear,
                self.angular,
                1.0,
                self.dt,
            ],
            device=self.device,
        )
        wp.launch(
            candidates,
            n,
            [
                self.x,
                self.v,
                self.r,
                self.poses,
                self.bounds,
                self.bc,
                self.center,
                self.half,
                self.start,
                self.types,
                self.pairs,
                self.pair_count,
                self.geoms,
                self.geom_count,
                self.dt,
            ],
            device=self.device,
        )
        for sub in range(self.substeps):
            wp.launch(
                interpolate,
                len(self.gids),
                [
                    self.start,
                    self.end,
                    self.center,
                    self.half,
                    self.poses,
                    self.bounds,
                    self.bc,
                    self.linear,
                    self.angular,
                    (sub + 1) / self.substeps,
                    self.dt,
                ],
                device=self.device,
            )
            source = (
                (self.x, self.v, self.w)
                if sub % 2 == 0
                else (self.bx, self.bv, self.bw)
            )
            target = (
                (self.bx, self.bv, self.bw)
                if sub % 2 == 0
                else (self.x, self.v, self.w)
            )
            wp.launch(
                integrate,
                n,
                [
                    *source,
                    self.r,
                    self.types,
                    self.poses,
                    self.bounds,
                    self.bc,
                    self.linear,
                    self.angular,
                    self.size,
                    self.meshes,
                    self.mu,
                    self.stiffness,
                    self.pairs,
                    self.pair_count,
                    self.geoms,
                    self.geom_count,
                    *target,
                    step,
                ],
                device=self.device,
            )
        if self.substeps % 2:
            wp.copy(self.x, self.bx)
            wp.copy(self.v, self.bv)
            wp.copy(self.w, self.bw)

    def step(self):
        self.geometry(self.current)
        self.start.assign(self.last)
        self.end.assign(self.current)
        self.last, self.current = self.current, self.last
        if self.graph:
            wp.capture_launch(self.graph)
        else:
            self.run()
        return self.x.numpy(), self.v.numpy()

    def reset(self, bodies=None):
        self.x.assign(
            (self.m.body_pos[self.ids] + self.d.qpos[self.q]).astype(np.float32)
        )
        self.v.assign(self.d.qvel[self.dofs].astype(np.float32))
        if bodies is None:
            self.w.zero_()
            self.geometry(self.last)
        else:
            bodies = np.atleast_1d(bodies)
            angular = self.w.numpy()
            angular[np.isin(self.ids, bodies)] = 0
            self.w.assign(angular)
            selected = np.isin(self.m.geom_bodyid[self.gids], bodies)
            self.geometry(self.current)
            self.last[selected] = self.current[selected]
