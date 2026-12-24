import occt from 'occt-import-js';
import { triangleOBJ } from './obj.js';

let reader;
async function cadOBJ(bytes, format, compiled) {
  if (!reader) {
    reader = await occt({
      instantiateWasm(imports, receive) {
        const instance = new WebAssembly.Instance(compiled, imports);
        receive(instance, compiled);
        return instance.exports;
      },
    });
  }
  const result = reader[format](bytes, { linearUnit: 'millimeter' });
  if (!result.success) throw Error('CAD import failed');
  return triangleOBJ(
    result.meshes.map((mesh) => ({
      positions: mesh.attributes.position.array,
      indices: mesh.index.array,
    })),
    0.001,
  );
}

self.onmessage = async ({ data: { bytes, format, compiled } }) => {
  try {
    self.postMessage(await cadOBJ(bytes, format, compiled));
  } catch (error) {
    self.postMessage({
      error: String(error.message ?? error),
      fatal: !reader || error instanceof WebAssembly.RuntimeError,
    });
  }
};
