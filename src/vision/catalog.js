import { modelEnabled } from '../workspace/rua-capabilities.js';
import { normalizePath } from '../workspace/store.js';
import { geometrySource, isGeometry } from '../workspace/geometry.js';
import { localOBJ } from '../workspace/export-obj.js';

export function declarations(models = {}) {
  if (!models || typeof models !== 'object' || Array.isArray(models)) throw Error('Expected models by ID');
  const list = new Map();
  for (const [id, spec] of Object.entries(models)) {
    if (!/^[\w-]{1,80}$/.test(id) || !spec || typeof spec !== 'object')
      throw Error('Invalid model ID or definition');
    const {
      source,
      body,
      node,
      scale = 1,
      origin = [0, 0, 0],
      quaternion = [1, 0, 0, 0],
      symmetry,
      faces,
      description = '',
      largest = false,
    } = spec;
    const vector = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
    if (
      [body, node, source].filter((v) => v != null).length !== 1 ||
      (node != null && (typeof node !== 'string' || !node)) ||
      (body != null && (typeof body !== 'string' || !body)) ||
      (source != null && (typeof source !== 'string' || !isGeometry(normalizePath(source)))) ||
      typeof description !== 'string' ||
      typeof largest !== 'boolean' ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !vector(origin, 3) ||
      !vector(quaternion, 4) ||
      !Math.hypot(...quaternion) ||
      (symmetry != null && !['x', 'y', 'z'].includes(symmetry)) ||
      (faces != null && (!Number.isInteger(faces) || faces < 4 || faces > 500000))
    )
      throw Error('Invalid model definition: ' + id);
    list.set(id, { source, body, node, scale, origin, quaternion, symmetry, faces, description, largest });
  }
  return list;
}

export function createVision(project, visual) {
  let worker,
    closed = false,
    serial = 0,
    manifest,
    models;
  const prepared = new Map(),
    pending = new Map();
  function stop(error) {
    worker?.terminate();
    worker = null;
    prepared.clear();
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  }
  function send(input, transfers = []) {
    if (closed) throw Error('Vision session ended');
    if (!worker) {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onerror = (e) => stop(Error(e.message || 'Vision worker failed'));
      worker.onmessage = ({ data: { key, result, error } }) => {
        const job = pending.get(key);
        pending.delete(key);
        if (error) job?.reject(Error(error));
        else job?.resolve(result);
      };
    }
    const key = ++serial;
    return new Promise((resolve, reject) => {
      worker.postMessage({ ...input, key }, transfers);
      pending.set(key, { resolve, reject });
    });
  }

  function catalog() {
    const config = project.files.get('playground.json');
    if (!models || config !== manifest) {
      const next = declarations(JSON.parse(config).models);
      // Capability edits and description changes leave prepared geometry intact.
      const geometry = ({ description, ...spec }) => JSON.stringify(spec);
      for (const [id, spec] of next) {
        const prior = models?.get(id);
        if (prior && geometry(prior) === geometry(spec)) {
          prior.description = spec.description;
          next.set(id, prior);
        }
      }
      if (models && [...prepared.keys()].some((id) => next.get(id) !== models.get(id))) {
        prepared.clear();
        if (worker) worker.postMessage({ op: 'clear' });
      }
      models = next;
      manifest = config;
    }
    return models;
  }
  function sourceOf(spec) {
    return spec.source ? project.files.get(spec.source) : visual(spec);
  }
  function resolve(id) {
    const spec = catalog().get(id);
    if (!spec) throw Error('Unknown model ID');
    const source = sourceOf(spec);
    if (!source) throw Error('Model unavailable');
    const prior = prepared.get(id);
    if (prior?.source === source) return prior;
    const promise = (async () => {
      const { text } = spec.source
        ? await geometrySource(project, spec.source)
        : localOBJ(source, !!spec.node);
      if (catalog().get(id) !== spec || source !== sourceOf(spec)) throw Error('Model changed');
      return send({ op: 'prepare', id, text, spec });
    })();
    const item = { source, promise };
    prepared.set(id, item);
    promise.catch(() => {
      if (prepared.get(id) === item) prepared.delete(id);
    });
    return item;
  }
  async function handle({ op, id, frame, width, height, params, vertices, triangles }) {
    if (op === 'list')
      return Array.from(catalog(), ([id, { description, symmetry }]) => ({ id, description, symmetry }));
    if (!['describe', 'fit', 'estimate', 'outline', 'segment'].includes(op))
      throw Error('Unknown vision operation');
    const declared = op !== 'segment' && (!vertices || op === 'describe');
    const item = declared && resolve(id);
    const info = item && (await item.promise);
    const result =
      op === 'describe'
        ? info
        : await send(
            { op, id, frame, width, height, params, vertices, triangles },
            [frame, vertices, triangles].filter(Boolean).map((a) => a.buffer),
          );
    if (declared) {
      const spec = catalog().get(id);
      if (!spec || prepared.get(id) !== item || item.source !== sourceOf(spec)) throw Error('Model changed');
    }
    return op === 'describe' ? { ...result, description: catalog().get(id).description } : result;
  }
  return {
    async preview(id) {
      const item = resolve(id);
      await item.promise;
      if (prepared.get(id) !== item) throw Error('Model changed');
      return send({ op: 'preview', id });
    },
    async request({ port, input }, isolated = false, options) {
      try {
        const cad = input.op !== 'segment';
        if (cad && !modelEnabled(options, input.op === 'list' ? null : input.id))
          throw Error('CAD model unavailable');
        let result = await handle(input);
        if (input.op === 'list' && options?.descriptions)
          result = result
            .filter(({ id }) => Object.hasOwn(options.descriptions, id))
            .map((model) => ({ ...model, description: options.descriptions[model.id] }));
        if (input.op === 'describe' && options?.descriptions)
          result = { ...result, description: options.descriptions[input.id] };
        port.postMessage({ result }, result instanceof Uint8Array ? [result.buffer] : []);
      } catch (error) {
        const reason =
          isolated && input.op !== 'segment'
            ? 'Check model ID, geometry and camera parameters'
            : error.message;
        port.postMessage({ error: reason });
      } finally {
        port.close();
      }
    },
    reset() {
      stop(Error('Vision session reset'));
    },
    dispose() {
      closed = true;
      stop(Error('Vision session ended'));
    },
  };
}
