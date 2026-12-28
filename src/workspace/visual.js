import { geometrySource, isGeometry } from './geometry.js';
import { normalizePath } from './store.js';
import { trackFiles, inputsMatch } from './reload.js';
import { schema } from './visual-schema.js';
import { buildLayer } from '../rendering/layer.js';

export async function visualLayer(workspace, path, bodies) {
  const { files: source, inputs } = trackFiles(new Map(workspace.files));
  const project = { files: source, base: workspace.base };
  const spec = schema.parse(JSON.parse(project.files.get(normalizePath(path))));
  const files = new Map();
  await Promise.all(
    spec.nodes.map(async (item) => {
      if (item.texture) {
        const name = normalizePath(item.texture);
        files.set(name, project.files.get(name));
      }
      if (!item.file) return;
      const name = normalizePath(item.file);
      if (item.type === 'mesh' && isGeometry(name) && !/\.obj$/i.test(name)) {
        item.file = name + '.obj';
        files.set(item.file, (await geometrySource(project, name)).text);
      } else files.set(name, project.files.get(name));
    }),
  );
  const layer = await buildLayer({ spec, files, bodies });
  layer.matches = (file) => file === path && inputsMatch(inputs, workspace.files);
  return layer;
}
