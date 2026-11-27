import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { apiDevelopment } from './resources/edgeone/dev.mjs';
import { ideasDevelopment } from './resources/ideas/dev.mjs';
import { prepareCompression, removeRawCopies } from './resources/compression.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const runtimes = {
  mujoco: '@mujoco/mujoco/mujoco.wasm',
  ort: 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
  'ort-module': 'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
  'ort-webgpu': 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
  'ort-webgpu-module': 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs',
  jolt: 'jolt-physics/dist/jolt-physics.wasm.wasm',
};
const ortModules = new Set(['ort-module', 'ort-webgpu-module']);
const handposeWeights = ['weights_f16_full.json', 'weights_f16_full.bin', 'palm_detection_weights.json', 'palm_detection_weights.bin'];
const handposeWeightPath = 'assets/micro-handpose-0.3.0/';

function handposeResources() {
  const read = (name) => readFileSync(join(root, 'node_modules/@svenflow/micro-handpose/weights', name));
  return {
    name: 'handpose-resources',
    resolveId(id) { if (id === 'virtual:handpose-weights') return '\0virtual:handpose-weights'; },
    load(id) {
      if (id === '\0virtual:handpose-weights') return `export default import.meta.env.BASE_URL + ${JSON.stringify(handposeWeightPath)};`;
    },
    configureServer(server) {
      server.middlewares.use(`/${handposeWeightPath.slice(0, -1)}`, (request, response, next) => {
        const name = new URL(request.url, 'http://localhost').pathname.slice(1);
        if (!handposeWeights.includes(name)) return next();
        const bytes = read(name);
        response.setHeader('Content-Type', name.endsWith('.json') ? 'application/json' : 'application/octet-stream');
        response.setHeader('Content-Length', bytes.length);
        response.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
        response.end(request.method === 'HEAD' ? undefined : bytes);
      });
    },
    generateBundle() {
      for (const name of handposeWeights) this.emitFile({ type: 'asset', fileName: handposeWeightPath + name, source: read(name) });
    },
  };
}

function cacheResources(server) {
  server.middlewares.use((request, response, next) => {
    const url = new URL(request.url, 'http://localhost');
    if (/^[a-f0-9]{16}$/.test(url.searchParams.get('asset') || '') && /\.(apk|wasm|mjs|whl|zip|glb|gltf|bin|mp4|webm|webp|png|jpg|mjb|json|onnx|gz)$/.test(url.pathname)) {
      response.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
    }
    next();
  });
}

function resourceManifest() {
  let serving = false, compressed;
  return {
    name: 'scene-resource-manifest',
    configResolved(config) { serving = config.command === 'serve'; compressed = prepareCompression(root, runtimes); },
    writeBundle({ dir }) { removeRawCopies(root, dir, compressed); },
    configurePreviewServer: cacheResources,
    configureServer(server) {
      cacheResources(server);
      server.middlewares.use((request, response, next) => {
        const key = /^\/__scene_resources__\/([^?]+)(?:\?|$)/.exec(request.url)?.[1];
        if (!ortModules.has(key)) return next();
        const bytes = readFileSync(join(root, 'node_modules', runtimes[key]));
        response.setHeader('Content-Type', 'text/javascript');
        response.setHeader('Content-Length', bytes.length);
        response.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
        response.end(request.method === 'HEAD' ? undefined : bytes);
      });
    },
    resolveId(id) { if (id === 'virtual:scene-resources') return '\0scene-resources'; },
    load(id) {
      if (id !== '\0scene-resources') return;
      if (serving) compressed = prepareCompression(root, runtimes);
      const imports = [], entries = [], scenes = {};
      const add = (key, path, url) => {
        this.addWatchFile(path);
        const bytes = readFileSync(path);
        const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
        const packed = compressed.get(path);
        const transport = packed ? `,encoding:'gzip',decodedSize:${packed.decodedSize},transportURL:versioned(import.meta.env.BASE_URL+${JSON.stringify(packed.key)},${JSON.stringify(version)})` : '';
        const tiny = /\/(?:gallery(?:-light)?|highlight)\.webp$/.test(key) && path.replace(/\.webp$/, '.tiny.webp');
        let placeholder = '';
        if (tiny && existsSync(tiny)) {
          this.addWatchFile(tiny);
          const bytes = readFileSync(tiny);
          placeholder = `,placeholder:'data:image/webp;base64,${bytes.toString('base64')}'`;
        }
        entries.push(`${JSON.stringify(key)}:{size:${packed?.size ?? bytes.length},url:versioned(${url},${JSON.stringify(version)})${transport}${placeholder}}`);
      };
      for (const directory of ['scenes', 'models', 'physics', 'xr', 'notebook', 'python']) {
        for (const name of readdirSync(join(root, 'public', directory), { recursive: true })) {
          if (name.endsWith('.tiny.webp')) continue;
          if (!/\.(apk|glb|gltf|bin|mp4|webm|webp|png|jpg|mjb|json|onnx|wasm|mjs|zip|whl)$/.test(name)) continue;
          if (directory === 'physics' && name === 'metadata.json') continue;
          const key = `${directory}/${name}`;
          add(key, join(root, 'public', key), `import.meta.env.BASE_URL+${JSON.stringify(key)}`);
          if (directory === 'scenes' && name.endsWith('/scene.json')) scenes[name.split('/')[0]] = JSON.parse(readFileSync(join(root, 'public', key), 'utf8'));
        }
      }
      Object.entries(runtimes).forEach(([key, path], i) => {
        const source = path === runtimes.jolt ? 'jolt-physics/jolt-physics.wasm.wasm' : path.replace('onnxruntime-web/dist/', 'onnxruntime-web/');
        if (path.endsWith('.wasm')) add(key, join(root, 'node_modules', path), `import.meta.env.BASE_URL+${JSON.stringify(`__scene_resources__/${key}.wasm`)}`);
        else if (serving && ortModules.has(key)) add(key, join(root, 'node_modules', path), JSON.stringify(`/__scene_resources__/${key}`));
        else {
          imports.push(`import asset${i} from ${JSON.stringify(`${source}?url`)};`);
          add(key, join(root, 'node_modules', path), `asset${i}`);
        }
      });
      return `${imports.join('\n')}\nconst versioned=(path,version)=>{const url=new URL(path,self.location.origin);url.searchParams.set('asset',version);return url.href};\nexport const scenes=${JSON.stringify(scenes)};\nexport default {${entries.join(',')}};`;
    },
  };
}

export default defineConfig(({ command, mode }) => ({
  optimizeDeps: { include: ['onnxruntime-web/wasm', 'onnxruntime-web/webgpu'] },
  resolve: { alias: [{ find: /^three$/, replacement: join(root, 'node_modules/three/src/Three.js') }] },
  plugins: [command === 'serve' && apiDevelopment(loadEnv(mode, root, 'PLAYGROUND_DEMO_')), ideasDevelopment(root), resourceManifest(), mode !== 'recorder' && handposeResources(), {
    name: 'xr-demo-tools',
    resolveId(id) { if (['virtual:xr-demos', 'virtual:playground-observer'].includes(id)) return `\0${id}`; },
    load(id) {
      if (id === '\0virtual:playground-observer') return mode === 'recorder' ? `const listeners=new Set();let tracking=null;export default {pose(value){tracking=value},snapshot(value){for(const listener of listeners)listener(value,tracking)},subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener)}};` : 'export default null;';
      if (id !== '\0virtual:xr-demos') return;
      const entries = {};
      for (const scene of readdirSync(join(root, 'public/scenes'))) {
        const path = join(root, 'public/scenes', scene, 'demo.json');
        if (existsSync(path)) { this.addWatchFile(path); entries[scene] = JSON.parse(readFileSync(path, 'utf8')); }
      }
      return `export default ${JSON.stringify(entries)};`;
    },
    configureServer(server) {
      if (mode !== 'recorder') server.middlewares.use((request, response, next) => {
        if (!/^\/resources\/recorder\//.test(request.url)) return next();
        response.statusCode = 404; response.end();
      });
    },
  }, {
    name: 'phone-entry',
    writeBundle({ dir }) {
      if (mode === 'recorder') return;
      mkdirSync(join(dir, 'phone'), { recursive: true });
      copyFileSync(join(dir, 'index.html'), join(dir, 'phone/index.html'));
    },
  }],
  worker: { plugins: () => [resourceManifest()], rollupOptions: { output: { entryFileNames: (chunk) => chunk.name === 'image-worker' ? 'assets/ideas-image-worker-[hash].js' : 'assets/[name]-[hash].js' } } },
  build: mode === 'recorder' ? { outDir: 'tmp/recorder-dist', rollupOptions: { input: join(root, 'resources/recorder/index.html') } } : { rollupOptions: { input: { main: join(root, 'index.html'), xr: join(root, 'xr.html'), ideas: join(root, 'ideas/index.html'), handpose: join(root, 'handpose/index.html') } } },
  server: {
    watch: { ignored: ['**/tmp/**'] },
    proxy: { '/api/phone': { target: 'http://127.0.0.1:5175', ws: true } },
    fs: { deny: ['.env', '.env.*', '**/*.{crt,cer,pem,key,csr,srl,ext}', '**/tmp/**', '**/.git/**'] },
  },
}));
