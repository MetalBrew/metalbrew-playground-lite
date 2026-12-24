export function registerCad(py, convert, generation) {
  function request(input) {
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => {
        port1.close();
        if (data.error) reject(Error(data.error));
        else resolve(data.result);
      };
      const transfer = [input.frame, input.vertices, input.triangles].filter(Boolean).map((a) => a.buffer);
      self.postMessage({ type: 'vision', id: generation?.(), input, port: port2 }, [port2, ...transfer]);
    });
  }
  async function catalog(id) {
    return JSON.stringify(await request({ op: id ? 'describe' : 'list', id }));
  }
  function compute(op, id, frame, width, height, params, vertices, triangles) {
    return request({
      op,
      id,
      frame: frame?.toJs(),
      width,
      height,
      params: params.toJs(),
      vertices: vertices?.toJs(),
      triangles: triangles?.toJs(),
    });
  }
  async function geometry(path) {
    if (!convert) throw Error('Workspace models require Notebook or regular chat');
    const file = py.FS.lookupPath(path, { follow: true }).path;
    if (!file.startsWith('/workspace/')) throw Error('Expected workspace geometry');
    const { parseOBJ } = await import('../workspace/obj.js');
    const text = await convert(file.slice('/workspace/'.length), py.FS.readFile(file));
    const { vertices, triangles } = parseOBJ(text);
    return JSON.stringify({ vertices, triangles });
  }
  py.registerJsModule('rua_cad', { catalog, compute, geometry });
}
