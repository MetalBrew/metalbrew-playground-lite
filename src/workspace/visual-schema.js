import { z } from 'zod/mini';

const xyz = z.array(z.number()).check(z.length(3));
const id = z.string().check(z.minLength(1));
export const meshData = z.object({
  vertices: z.array(xyz).check(z.minLength(3)),
  triangles: z.array(z.array(z.int().check(z.nonnegative())).check(z.length(3))).check(z.minLength(1)),
});
const camera = z.strictObject({
  id,
  position: xyz,
  target: xyz,
  fov: z.optional(z.number().check(z.gte(8), z.lte(140))),
  resolution: z.optional(z.array(z.int().check(z.positive(), z.lte(4096))).check(z.length(2))),
  ev: z.optional(z.number()),
});
const node = z.strictObject({
  id,
  parent: z.optional(id),
  body: z.optional(id),
  replace: z.optional(z.boolean()),
  position: z.optional(xyz),
  rotation: z.optional(xyz),
  scale: z.optional(xyz),
  type: z.enum(['group', 'box', 'plane', 'sphere', 'cylinder', 'mesh', 'glb', 'light']),
  size: z.optional(z.array(z.number().check(z.positive()))),
  color: z.optional(z.string()),
  intensity: z.optional(z.number().check(z.nonnegative())),
  metalness: z.optional(z.number().check(z.gte(0), z.lte(1))),
  roughness: z.optional(z.number().check(z.gte(0), z.lte(1))),
  ...z.partial(meshData).shape,
  file: z.optional(id),
  texture: z.optional(id),
});
export const schema = z.strictObject({ nodes: z.array(node), cameras: z._default(z.array(camera), []) });
