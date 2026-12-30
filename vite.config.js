import { sandboxBundles } from './resources/edgeone/sandbox.mjs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, readFileSync, copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { pipeline } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, normalizePath } from 'vite';
import * as customIcons from './src/ui/custom-icons.js';
import { renderGlyph } from './src/ui/icon-park.js';
import { normalizeBuildCommit, sourceBuildCommit } from './resources/edgeone/build-commit.mjs';
import { apiDevelopment } from './resources/edgeone/dev.mjs';
import { bridgeFiles, bridgeType } from './resources/edgeone/bridge-files.mjs';
import { prepareCompression, removeRawCopies } from './resources/models/compression.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const resourceDirectories = ['models', 'physics', 'xr', 'notebook', 'python', 'brand', 'vision'];
const runtimes = {
  occt: 'occt-import-js/dist/occt-import-js.wasm',
  walzer: 'walzerjs/public/engine/music-engine.wasm',
  mujoco: '@mujoco/mujoco/mujoco.wasm',
  ort: 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
  'ort-module': 'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
  'ort-webgpu': 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
  'ort-webgpu-module': 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs',
  jolt: 'jolt-physics/dist/jolt-physics.wasm.wasm',
  'mediapipe-vision': '@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm',
};
const ortModules = new Set(['ort-module', 'ort-webgpu-module']);

function buildDetails() {
  const commit =
    normalizeBuildCommit(process.env.PLAYGROUND_BUILD_COMMIT) ??
    normalizeBuildCommit(process.env.GITHUB_SHA) ??
    sourceBuildCommit(root);
  const sdk = JSON.parse(readFileSync(join(root, 'src/sdk/build.json'), 'utf8'));
  return { time: new Date().toISOString(), commit, sdk };
}

function cacheResources(server) {
  server.middlewares.use((request, response, next) => {
    const url = new URL(request.url, 'http://localhost');
    if (
      /^[a-f0-9]{16}$/.test(url.searchParams.get('asset') || '') &&
      /\.(mbxr|apk|wasm|mjs|whl|zip|glb|gltf|bin|mp4|wav|webm|webp|png|jpg|mjb|json|onnx|task|gz)$/.test(
        url.pathname,
      )
    ) {
      response.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
    }
    next();
  });
}

function iconPark() {
  const require = createRequire(import.meta.url);
  const library = require('@icon-park/svg');
  const names = readdirSync(join(root, 'node_modules/@icon-park/svg/es/icons'))
    .filter((file) => file.endsWith('.js'))
    .map((file) => file.slice(0, -3))
    .filter((name) => typeof library[name] === 'function');
  const metadata = new Map(
    require('@icon-park/svg/icons.json').map((item) => [item.name.replaceAll('-', ''), item]),
  );
  const files = new Map();
  const index = [];
  function add(name, symbol, keywords) {
    if (files.has(name + '.svg')) throw Error('Duplicate icon ' + name);
    files.set(name + '.svg', () => renderGlyph(symbol, 48));
    index.push(name + ' ' + keywords.replace(/\s+/g, ' ').trim());
  }
  for (const name of names) {
    const { title, category, tag } = metadata.get(name.toLowerCase());
    add(name, library[name], [title, category, ...tag].join(' '));
  }
  for (const [name, symbol] of Object.entries(customIcons)) add(name, symbol, symbol.keywords);
  const customDir = join(root, 'src/ui/icons');
  for (const file of readdirSync(customDir).filter((file) => file.endsWith('.svg'))) {
    add(file.slice(0, -4), () => readFileSync(join(customDir, file), 'utf8'), '浏览器 browser');
  }
  files.set('index.txt', () => index.join('\n'));
  files.set('LICENSE.txt', () => readFileSync(join(root, 'node_modules/@icon-park/svg/LICENSE'), 'utf8'));
  return {
    name: 'icon-park',
    configureServer(server) {
      server.middlewares.use('/icons', (req, res, next) => {
        const file = new URL(req.url, 'http://localhost').pathname.slice(1);
        if (!files.has(file)) return next();
        res.setHeader('Content-Type', file.endsWith('.svg') ? 'image/svg+xml' : 'text/plain;charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.end(files.get(file)());
      });
    },
    generateBundle() {
      for (const [file, render] of files)
        this.emitFile({ type: 'asset', fileName: 'icons/' + file, source: render() });
    },
  };
}

function sceneFiles() {
  const files = new Map();
  for (const id of readdirSync(join(root, 'src/scenes'))) {
    for (const [dir, prefix] of [
      ['runtime', ''],
      ['teleop', 'teleop/'],
      ['build/assets', 'assets/'],
    ]) {
      const folder = join(root, 'src/scenes', id, dir);
      if (!existsSync(folder)) continue;
      for (const path of readdirSync(folder, { recursive: true, withFileTypes: true })) {
        if (!path.isFile() || path.name.endsWith('.tiny.webp')) continue;
        const file = join(path.parentPath, path.name);
        const key = normalizePath(file.slice(folder.length + 1));
        if (dir === 'build/assets' && !/^[^/]+\.(obj|step|stp|igs|iges|brep|lite\.obj\.gz)$/i.test(key))
          continue;
        files.set('scenes/' + id + '/' + prefix + key, file);
      }
    }
  }
  return files;
}

function sceneDistribution(files) {
  return {
    name: 'scene-distribution',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get(req.url.split('?')[0].slice(1));
        if (file)
          req.url =
            '/' +
            normalizePath(file.slice(root.length + 1)) +
            (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
        next();
      });
    },
  };
}

function resourceManifest(files, worker = false) {
  let serving = false;
  return {
    name: 'scene-resource-manifest',
    configResolved(config) {
      serving = config.command === 'serve';
      if (!serving && !worker) compressed = prepareCompression(root, resourceDirectories, runtimes, files);
    },
    writeBundle({ dir }) {
      if (worker) return;
      for (const [key, file] of files) {
        if (compressed.has(file)) continue;
        const path = join(dir, key);
        mkdirSync(dirname(path), { recursive: true });
        copyFileSync(file, path);
      }
      removeRawCopies(root, dir, compressed);
    },
    configurePreviewServer: cacheResources,
    configureServer(server) {
      cacheResources(server);
      server.middlewares.use((request, response, next) => {
        const match = /^\/__scene_resources__\/([a-z-]+)(\.wasm)?(?:\?|$)/.exec(request.url);
        if (!match || !Object.hasOwn(runtimes, match[1])) return next();
        const [, key, wasm] = match;
        if (Boolean(wasm) !== runtimes[key].endsWith('.wasm')) return next();
        response.setHeader('Content-Type', wasm ? 'application/wasm' : 'text/javascript');
        if (request.method === 'HEAD') return response.end();
        pipeline(createReadStream(join(root, 'node_modules', runtimes[key])), response, (error) => {
          if (error) next(error);
        });
      });
    },
    resolveId(id) {
      if (id === 'virtual:scene-resources') return '\0scene-resources';
    },
    load(id) {
      if (id !== '\0scene-resources') return;
      const imports = [],
        entries = [],
        scenes = {};
      const add = (key, path, url) => {
        this.addWatchFile(path);
        const packed = compressed?.get(path);
        const bytes = packed ? null : readFileSync(path);
        const version = (packed?.version ?? createHash('sha256').update(bytes).digest('hex')).slice(0, 16);
        const transport = packed
          ? `,encoding:'gzip',decodedSize:${packed.decodedSize},transportURL:versioned(import.meta.env.BASE_URL+${JSON.stringify(packed.key)},${JSON.stringify(version)})`
          : '';
        const tiny =
          !worker &&
          /\/(?:gallery(?:-light)?|highlight)\.webp$/.test(key) &&
          path.replace(/\.webp$/, '.tiny.webp');
        let placeholder = '';
        if (tiny && existsSync(tiny)) {
          this.addWatchFile(tiny);
          const bytes = readFileSync(tiny);
          placeholder = `,placeholder:'data:image/webp;base64,${bytes.toString('base64')}'`;
        }
        entries.push(
          `${JSON.stringify(key)}:{size:${packed?.size ?? bytes.length},url:versioned(${url},${JSON.stringify(version)})${transport}${placeholder}}`,
        );
      };
      for (const [key, path] of files) {
        if (worker && (/\/(?:assets|teleop)\//.test(key) || /\.(?:gltf|webp)$/.test(key))) continue;
        add(key, path, `import.meta.env.BASE_URL+${JSON.stringify(key)}`);
        if (key.endsWith('/scene.json')) scenes[key.slice(7, -11)] = JSON.parse(readFileSync(path, 'utf8'));
      }
      for (const directory of resourceDirectories) {
        for (const file of readdirSync(join(root, 'public', directory), { recursive: true })) {
          const name = normalizePath(file);
          if (name.endsWith('.tiny.webp')) continue;
          if (
            !/\.(apk|glb|gltf|bin|mp4|wav|webm|webp|png|jpg|mjb|json|onnx|task|wasm|mjs|zip|whl|txt|svg)$/.test(
              name,
            )
          )
            continue;
          if (directory === 'physics' && name === 'metadata.json') continue;
          const key = `${directory}/${name}`;
          add(key, join(root, 'public', key), `import.meta.env.BASE_URL+${JSON.stringify(key)}`);
        }
      }
      Object.entries(runtimes).forEach(([key, path], i) => {
        const source =
          path === runtimes.jolt
            ? 'jolt-physics/jolt-physics.wasm.wasm'
            : path.replace('onnxruntime-web/dist/', 'onnxruntime-web/');
        if (path.endsWith('.wasm'))
          add(
            key,
            join(root, 'node_modules', path),
            `import.meta.env.BASE_URL+${JSON.stringify(`__scene_resources__/${key}.wasm`)}`,
          );
        else if (serving && ortModules.has(key))
          add(key, join(root, 'node_modules', path), JSON.stringify(`/__scene_resources__/${key}`));
        else {
          imports.push(`import asset${i} from ${JSON.stringify(`${source}?url`)};`);
          add(key, join(root, 'node_modules', path), `asset${i}`);
        }
      });
      return `${imports.join('\n')}\nconst versioned=(path,version)=>{const url=new URL(path,self.location.origin);url.searchParams.set('asset',version);return url.href};\nexport const scenes=${JSON.stringify(scenes)};\nexport default {${entries.join(',')}};`;
    },
  };
}

const bridgeRoot = join(root, 'packages/metalbrew-playground-local-bridge');
function bridgeSource(path, revision = 'master') {
  const source = readFileSync(join(bridgeRoot, bridgeFiles.get(path)));
  if (path !== '/bridge.md') return source;
  const { version } = JSON.parse(readFileSync(join(bridgeRoot, 'package.json'), 'utf8'));
  let guide = source
    .toString()
    .replace('[bridge-version]', version)
    .replaceAll('/master/packages/', '/' + revision + '/packages/');
  for (const [url, file] of bridgeFiles) {
    if (url === path) continue;
    const hash = createHash('sha256').update(readFileSync(join(bridgeRoot, file))).digest('hex');
    guide = guide.replace(`[sha256:${file}]`, hash);
  }
  return guide;
}
const files = sceneFiles();
const build = buildDetails();
let compressed;
export default defineConfig(({ command, mode }) => ({
  define: { __PLAYGROUND_BUILD__: JSON.stringify(build) },
  optimizeDeps: {
    include: [
      'occt-import-js',
      'three/addons/loaders/STLLoader.js',
      'three/addons/loaders/OBJLoader.js',
      'onnxruntime-web/wasm',
      'onnxruntime-web/webgpu',
      '@jupyter-widgets/base',
      '@jupyter-widgets/base-manager',
      '@jupyter-widgets/controls',
      '@lumino/widgets',
    ],
  },
  resolve: {
    alias: [
      { find: /^node:zlib$/, replacement: join(root, 'src/create/zlib.js') },
      { find: /^three$/, replacement: join(root, 'node_modules/three/src/Three.js') },
    ],
  },
  plugins: [
    command === 'serve' &&
      apiDevelopment(loadEnv(mode, root, ['ADMIN_PASSWORD', 'PLAYGROUND_SIM2REAL_DEVICE_KEY'])),
    iconPark(),
    sandboxBundles(root),
    {
      name: 'bridge-guide',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const path = request.url.split('?')[0];
          if (!bridgeFiles.has(path)) return next();
          if (!['GET', 'HEAD'].includes(request.method)) return response.writeHead(405).end();
          response.setHeader('Content-Type', bridgeType(path));
          response.setHeader('X-Content-Type-Options', 'nosniff');
          response.end(bridgeSource(path));
        });
      },
      generateBundle() {
        if (mode === 'recorder') return;
        const revision = build.commit ?? 'master';
        for (const path of bridgeFiles.keys())
          this.emitFile({ type: 'asset', fileName: path.slice(1), source: bridgeSource(path, revision) });
      },
    },
    sceneDistribution(files),
    resourceManifest(files),
    {
      name: 'xr-demo-tools',
      resolveId(id) {
        if (id === 'virtual:playground-observer') return `\0${id}`;
      },
      load(id) {
        if (id === '\0virtual:playground-observer')
          return mode === 'recorder'
            ? `const listeners=new Set();let tracking=null;export default {pose(value){tracking=value},snapshot(value){for(const listener of listeners)listener(value,tracking)},subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener)}};`
            : 'export default null;';
      },
      configureServer(server) {
        if (mode !== 'recorder')
          server.middlewares.use((request, response, next) => {
            if (!/^\/resources\/recorder\//.test(request.url)) return next();
            response.statusCode = 404;
            response.end();
          });
      },
    },
    {
      name: 'runtime-notices',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'licenses/occt/NOTICE.txt',
          source:
            'Open CASCADE Technology via occt-import-js ' +
            JSON.parse(readFileSync(join(root, 'node_modules/occt-import-js/package.json'))).version +
            '\nSource and build instructions: https://github.com/kovacsv/occt-import-js\nSee license.occt.txt and license.occt-import-js.txt.\n',
        });
        for (const file of ['license.occt.txt', 'license.occt-import-js.txt']) {
          this.emitFile({
            type: 'asset',
            fileName: 'licenses/occt/' + file,
            source: readFileSync(join(root, 'node_modules/occt-import-js/dist', file)),
          });
        }
        for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.txt']) {
          this.emitFile({
            type: 'asset',
            fileName: 'licenses/walzer/' + file,
            source: readFileSync(join(root, 'node_modules/walzerjs', file)),
          });
        }
      },
    },
    {
      name: 'phone-entry',
      writeBundle({ dir }) {
        if (mode === 'recorder') return;
        mkdirSync(join(dir, 'phone'), { recursive: true });
        copyFileSync(join(dir, 'index.html'), join(dir, 'phone/index.html'));
      },
    },
  ],
  worker: { plugins: () => [resourceManifest(files, true)] },
  build:
    mode === 'recorder'
      ? { outDir: 'tmp/recorder-dist', rollupOptions: { input: join(root, 'resources/recorder/index.html') } }
      : { rollupOptions: { input: { main: join(root, 'index.html'), xr: join(root, 'xr.html') } } },
  server: {
    watch: { ignored: ['**/tmp/**'] },
    proxy: { '/api/phone': { target: 'http://127.0.0.1:5175', ws: true } },
    fs: { deny: ['.env', '.env.*', '**/*.{crt,cer,pem,key,csr,srl,ext}', '**/tmp/**', '**/.git/**'] },
  },
}));
