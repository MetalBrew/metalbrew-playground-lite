import { build } from 'vite';
import { join } from 'node:path';

const entries = {
  page: 'sandbox/page.js',
  viewport: 'sandbox/viewport.js',
  notebook: 'notebook/worker.js',
  rua: 'create/rua/worker.js',
  motion: 'scenes/D01_motion_generation/studio/compiler-worker.js',
};

// Opaque origins cannot load the host's module graph. Ship self-contained modules
// in both development and production, with public assets provided by the host.
export function sandboxBundles(root) {
  const pending = new Map();
  function bundle(name) {
    if (!pending.has(name)) {
      const result = build({
        root,
        configFile: false,
        publicDir: false,
        logLevel: 'error',
        resolve: { alias: [{ find: /^three$/, replacement: join(root, 'node_modules/three/src/Three.js') }] },
        plugins: [
          {
            name: 'sandbox-resources',
            resolveId(id) {
              if (id === 'virtual:scene-resources') return '\0' + id;
            },
            load(id) {
              if (id === '\0virtual:scene-resources')
                return 'export default self.exampleResources; export const scenes = self.exampleScenes;';
            },
          },
        ],
        // WASM binaries are supplied by Downloads. Relative fallback URLs need
        // a hierarchical base even when the entry module is a blob.
        define: { 'import.meta.url': JSON.stringify('https://sandbox.invalid/runtime.js') },
        build: {
          write: false,
          assetsInlineLimit: (file) => !file.endsWith('.wasm'),
          modulePreload: false,
          rolldownOptions: {
            preserveEntrySignatures: 'strict',
            input: join(root, 'src', entries[name]),
            output: { codeSplitting: false, format: 'es' },
          },
        },
      }).then(({ output }) => output.find((item) => item.isEntry).code);
      pending.set(name, result);
    }
    return pending.get(name);
  }
  return {
    name: 'example-sandboxes',
    configureServer(server) {
      server.watcher.on('change', (path) => {
        if (path.startsWith(join(root, 'src'))) pending.clear();
      });
      server.middlewares.use(async (req, res, next) => {
        const name = /^\/example-runtime\/(\w+)\.js$/.exec(req.url.split('?')[0])?.[1];
        if (!Object.hasOwn(entries, name)) return next();
        try {
          res.setHeader('Content-Type', 'text/javascript');
          res.setHeader('Cache-Control', 'no-store');
          res.end(await bundle(name));
        } catch (error) {
          next(error);
        }
      });
    },
    async generateBundle() {
      for (const name of Object.keys(entries))
        this.emitFile({
          type: 'asset',
          fileName: 'example-runtime/' + name + '.js',
          source: await bundle(name),
        });
    },
  };
}
