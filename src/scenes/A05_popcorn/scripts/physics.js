import initJolt from 'jolt-physics/wasm';
import { Matrix4, Quaternion, Vector3 } from 'three';
const inverse = new Matrix4(),
  unit = new Vector3(1, 1, 1),
  p = new Vector3(),
  q = new Quaternion();
const identity = [1, 0, 0, 0];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

let J;
async function initializeGrains(bytes) {
  if (J) return;
  const module = await WebAssembly.compile(bytes);
  J = await initJolt({
    instantiateWasm(imports, receive) {
      const instance = new WebAssembly.Instance(module, imports);
      receive(instance, module);
      return instance.exports;
    },
  });
}
class JoltWorld {
  constructor(dt) {
    this.dt = dt;
    const settings = new J.JoltSettings();
    settings.mMaxWorkerThreads = 0;
    settings.mMaxBodies = 2048;
    const filter = new J.ObjectLayerPairFilterTable(2);
    filter.EnableCollision(0, 1);
    filter.EnableCollision(1, 1);
    const bp = new J.BroadPhaseLayerInterfaceTable(2, 2);
    bp.MapObjectToBroadPhaseLayer(0, new J.BroadPhaseLayer(0));
    bp.MapObjectToBroadPhaseLayer(1, new J.BroadPhaseLayer(1));
    settings.mObjectLayerPairFilter = filter;
    settings.mBroadPhaseLayerInterface = bp;
    settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(bp, 2, filter, 2);
    this.jolt = new J.JoltInterface(settings);
    J.destroy(settings);
    this.system = this.jolt.GetPhysicsSystem();
    this.api = this.system.GetBodyInterface();
    this.position = new J.RVec3();
    this.quaternion = new J.Quat();
    this.zero = new J.Vec3(0, 0, 0);
    this.point = new Float64Array(3);
    const gravity = new J.Vec3(0, 0, -9.81);
    this.system.SetGravity(gravity);
    J.destroy(gravity);
    const physics = this.system.GetPhysicsSettings();
    physics.mPenetrationSlop = 0.0001;
    physics.mSpeculativeContactDistance = 0.001;
    this.system.SetPhysicsSettings(physics);
  }
  add(parts, pos, q, type, mass = 0.0003) {
    const compound = new J.StaticCompoundShapeSettings();
    for (const part of parts) {
      let shape;
      if (part.type === 2) shape = new J.SphereShapeSettings(part.size[0]);
      else if (part.type === 6) {
        const half = new J.Vec3(...part.size);
        shape = new J.BoxShapeSettings(half, 0);
        J.destroy(half);
      } else {
        shape = new J.ConvexHullShapeSettings();
        shape.mMaxConvexRadius = 0;
        shape.mHullTolerance = 0.001;
        for (const v of part.vertices) {
          const p = new J.Vec3(...v);
          shape.mPoints.push_back(p);
          J.destroy(p);
        }
      }
      const p = new J.Vec3(...part.pos),
        r = new J.Quat(part.quat[1], part.quat[2], part.quat[3], part.quat[0]);
      compound.AddShape(p, r, shape, 0);
      J.destroy(p);
      J.destroy(r);
    }
    const result = compound.Create();
    if (result.HasError()) throw new Error('Jolt shape creation: ' + result.GetError().c_str());
    const p = new J.RVec3(...pos),
      r = new J.Quat(q[1], q[2], q[3], q[0]);
    const motion =
      type === 'fixed'
        ? J.EMotionType_Static
        : type === 'kinematic'
          ? J.EMotionType_Kinematic
          : J.EMotionType_Dynamic;
    const settings = new J.BodyCreationSettings(result.Get(), p, r, motion, type === 'fixed' ? 0 : 1);
    settings.mFriction = 0.55;
    settings.mRestitution = 0;
    settings.mLinearDamping = 0;
    settings.mAngularDamping = 0;
    if (type === 'grain' || type === 'dynamic') {
      settings.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      settings.mMassPropertiesOverride.mMass = mass;
    }
    if (type === 'grain') {
      settings.mAllowedDOFs =
        J.EAllowedDOFs_TranslationX | J.EAllowedDOFs_TranslationY | J.EAllowedDOFs_TranslationZ;
      settings.mMotionQuality = J.EMotionQuality_LinearCast;
    }
    const body = this.api.CreateBody(settings);
    this.api.AddBody(body.GetID(), J.EActivation_Activate);
    J.destroy(settings);
    J.destroy(p);
    J.destroy(r);
    J.destroy(result);
    J.destroy(compound);
    return body;
  }
  move(body, data, index) {
    this.position.Set(data.xpos[index * 3], data.xpos[index * 3 + 1], data.xpos[index * 3 + 2]);
    this.quaternion.Set(
      data.xquat[index * 4 + 1],
      data.xquat[index * 4 + 2],
      data.xquat[index * 4 + 3],
      data.xquat[index * 4],
    );
    this.api.MoveKinematic(body.GetID(), this.position, this.quaternion, this.dt);
  }
  teleport(body, pos, q) {
    this.position.Set(...pos);
    this.quaternion.Set(q[1], q[2], q[3], q[0]);
    this.api.SetPositionAndRotation(body.GetID(), this.position, this.quaternion, J.EActivation_Activate);
    this.api.SetLinearVelocity(body.GetID(), this.zero);
  }
  step() {
    this.jolt.Step(this.dt, 1);
  }
  pos(body) {
    const p = body.GetPosition();
    this.point[0] = p.GetX();
    this.point[1] = p.GetY();
    this.point[2] = p.GetZ();
    J.destroy(p);
    return this.point;
  }
  close() {
    for (const value of [this.position, this.quaternion, this.zero, this.jolt]) J.destroy(value);
  }
}

function resetGrains(runtime) {
  dispose(runtime);
  const world = (runtime.grains = new JoltWorld(runtime.meta.dt));
  const box = (size) => ({ type: 6, pos: [0, 0, 0], quat: identity, size });
  world.add([box([2, 2, 0.025])], [0, 0, -0.025], identity, 'fixed');
  const { tabletop } = runtime.grainGeometry;
  world.add([box(tabletop.size)], tabletop.pos, identity, 'fixed');
  world.moving = new Map();
  for (const [label, item] of Object.entries(runtime.grainGeometry.bodies)) {
    const ids =
      label === 'held/scoop' && runtime.meta.scoops
        ? runtime.meta.scoops
        : [runtime.meta.external_bodies[label]];
    for (const body of ids) {
      if (body == null && label !== 'objects/machine') continue;
      const pos = body == null ? item.pos : Array.from(runtime.data.xpos.subarray(body * 3, body * 3 + 3));
      const quat = body == null ? item.quat : Array.from(runtime.data.xquat.subarray(body * 4, body * 4 + 4));
      const fixed = label === 'objects/machine';
      const object = world.add(item.parts, pos, quat, fixed ? 'fixed' : 'kinematic', item.mass);
      if (!fixed) world.moving.set(body, object);
    }
  }
  world.grains = runtime.grainGeometry.grains.map((g) =>
    world.add(
      [{ type: 2, pos: [0, 0, 0], quat: identity, size: [g.radius, 0, 0] }],
      g.pos,
      identity,
      'grain',
      g.mass,
    ),
  );
  runtime.recycleCount = 0;
  runtime.nextRecycle = runtime.data.time;
}

function synchronizeGrains(runtime) {
  const { data, grains } = runtime;
  for (const [id, object] of grains.moving) grains.move(object, data, id);
  grains.step();
}

export const preload = (downloads) => initializeGrains(downloads.files.get('jolt')?.bytes);
export async function initialize(runtime, downloads) {
  await preload(downloads);
  runtime.grainGeometry = runtime.resources.grains;
}
export function dispose(runtime) {
  const grains = runtime.grains;
  runtime.grains = null;
  grains?.close();
}
export const resetAfter = resetGrains;
export const step = synchronizeGrains;
export function snapshot(runtime, poses) {
  const { data, meta } = runtime;
  let filled = 0;
  if (runtime.grains) {
    const carton = runtime.meta.external_bodies['objects/carton'];
    inverse
      .compose(
        p.fromArray(data.xpos, carton * 3),
        q.set(
          data.xquat[carton * 4 + 1],
          data.xquat[carton * 4 + 2],
          data.xquat[carton * 4 + 3],
          data.xquat[carton * 4],
        ),
        unit,
      )
      .invert();
    runtime.grains.grains.forEach((body, i) => {
      const position = runtime.grains.pos(body);
      poses.set(position, meta.particle_bodies[i] * 7);
      p.fromArray(position).applyMatrix4(inverse);
      const width = 0.034 + clamp(p.z / 0.1765, 0, 1) * 0.019;
      if (Math.abs(p.x) < width && Math.abs(p.y) < width && p.z > 0.005 && p.z < 0.1765) filled++;
      if (position[2] < 0.05 && data.time >= runtime.nextRecycle) {
        const J = runtime.grains;
        const target = runtime.grainGeometry.grains[i].pos;
        J.teleport(body, target, identity);
        runtime.recycleCount++;
        runtime.nextRecycle = data.time + 0.06;
      }
    });
  }
  return { filled, recycled: runtime.recycleCount };
}
export function message(runtime, message) {
  if (message.type === 'grains') resetGrains(runtime);
}

export function transfer(source, target) {
  source.grains.grains.forEach((grain, i) => {
    target.grains.teleport(target.grains.grains[i], source.grains.pos(grain), identity);
  });
  target.recycleCount = source.recycleCount;
  target.nextRecycle = source.nextRecycle;
}

export function bind(meta, { body }, tools, scoped, model) {
  meta.scoops = tools.map((tool) => tool.body('held/scoop')).filter((id) => id >= 0);
  for (const [key, index] of Object.entries(meta.external_bodies)) {
    const id = body[index];
    if (id >= 0) meta.external_bodies[key] = id;
    else delete meta.external_bodies[key];
  }
  meta.renderCount = model.nbody + meta.particle_bodies.length;
  const initial = Array(meta.renderCount * 7).fill(0);
  meta.particle_bodies = meta.particle_bodies.map((index, i) => {
    const next = model.nbody + i;
    meta.visualBodies[index] = next;
    initial[next * 7 + 3] = 1;
    return next;
  });
  meta.render_initial = initial;
}
