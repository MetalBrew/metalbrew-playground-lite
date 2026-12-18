import { z } from 'zod';
import { unzipSync } from 'fflate';
import { setThemeMode } from '../ui/theme.js';
import { setPerformanceMode, performanceMode } from '../ui/performance-mode.js';
import { locale, switchLanguage } from '../locales/index.js';
import { openSettings } from '../ui/settings.js';
import { editCell } from './cells.js';
import { absolute, cwd, reference, scenes, target, tree, resolveProject } from './tree.js';
import { directory } from './storage.js';
import { runtime, openScene } from './host.js';
import { isNotebook, parseDocument, normalizePath, downloadWorkspace, equal } from './workspace.js';
import { fileContent } from './filesystem.js';
import { shell } from './shell.js';
import { scene } from './scene.js';
import { observe, viewImage } from './observation.js';
import { experiment, replay } from './experiments.js';
import { skills } from './skills.js';
import { loadSpeechKey } from '../authoring/api-config.js';
import symbols from './reference/symbols.json';

const path = z.string().min(1), source = z.string(), index = z.number().int().nonnegative();
const point = z.array(z.number()).length(3);
const camera = { position: point.optional(), target: point.optional(), fov: z.number().min(8).max(140).optional() };
const access = { runtime: path.optional().describe('Explicit active Create ID for execution when different from the chat directory') };
const element = selector => document.querySelector('.cr-topbar ' + selector);
const settings = () => ({
  theme: document.documentElement.dataset.themeMode, language: locale, performance: performanceMode,
  drag: element('[data-input=external_force]')?.checked, strength: element('[data-force]')?.valueAsNumber,
  horizon: element('[name=wrist-camera-level]')?.checked,
  feeds: [...document.querySelectorAll('.cr-topbar [data-wrist-camera-side]')].map(node => node.getAttribute('aria-pressed') === 'true'),
});

function configure(input) {
  if (input.theme) setThemeMode(input.theme);
  if (input.language && input.language !== locale) switchLanguage();
  if (input.performance != null) setPerformanceMode(input.performance);
  const update = (node, property, value, event) => {
    if (value == null) return;
    if (!node || node.disabled) throw Error('Control unavailable');
    node[property] = value;
    node.dispatchEvent(new Event(event, { bubbles: true }));
  };
  update(element('[data-input=external_force]'), 'checked', input.drag, 'input');
  update(element('[data-force]'), 'valueAsNumber', input.strength, 'input');
  update(element('[name=wrist-camera-level]'), 'checked', input.horizon, 'change');
  if (input.camera != null) {
    const button = element('[data-wrist-camera-side="' + input.camera + '"]');
    if (!button || button.disabled) throw Error('Camera unavailable');
    if (button.getAttribute('aria-pressed') !== String(input.visible ?? true)) button.click();
  }
  if (input.panel === 'connection') {
    const entry = document.querySelector('.sim2real-entry');
    if (!entry) throw Error('Connection UI unavailable');
    if (entry.getAttribute('aria-expanded') !== 'true') entry.click();
  } else if (input.panel) openSettings(input.panel);
  return settings();
}

export function skillText(id, ctx) {
  const text = skills.find(skill => skill.id === id)?.text;
  if (id !== 'motion' || !ctx.motion) return text;
  const robot = ctx.motion.robot();
  const joints = robot?.joint_names.map((name, i) => [name, robot.lower[i], robot.home[i], robot.upper[i]]);
  const speech = loadSpeechKey() ? 'minimax' : 'speech';
  return [text, joints ? '当前关节表，依次为完整名称、下限、home、上限（rad）\n' + JSON.stringify(joints) : '机器人加载完成后读取 robot.json 核对关节范围。',
    reference.get('/examples/D01_motion_generation/studio/' + speech + '-guide.md')].join('\n');
}

export async function createTools(action, signal) {
  const ctx = runtime();
  let project = await resolveProject(directory());
  const seen = new Map([...project.files].map(([path, data]) => [absolute(path), data]));
  function guard() {
    signal.throwIfAborted();
    if (ctx !== runtime()) throw Error('Scene changed');
  }
  function active(input) {
    guard();
    if ((input.runtime ?? directory()) !== ctx.project.id) throw Error('Chat directory differs from live scene. To use the live runtime explicitly pass runtime=' + ctx.project.id);
    if (ctx.status().busy || !ctx.status().ready) throw Error('Runtime busy');
    return ctx;
  }
  async function file(path) {
    const ref = await target(path);
    guard();
    if (ref.project.id === project.id) project = ref.project;
    return ref;
  }
  async function read(path) {
    const key = absolute(path);
    if (reference.has(key)) return reference.get(key);
    const ref = await file(path);
    const value = ref.project.files.get(ref.path);
    if (value == null) throw Error('File missing: ' + key);
    seen.set(key, value);
    return value;
  }
  async function text(path) {
    const data = await read(path);
    if (typeof data !== 'string') throw Error('Binary file: ' + path);
    return data;
  }
  async function editable(path) {
    const ref = await file(path);
    if (!equal(seen.get(ref.key), ref.project.files.get(ref.path))) throw Error('Read latest file before editing: ' + path);
    return ref;
  }
  function write(ref, value) {
    guard();
    ref.project.write(ref.path, value, 'agent');
    seen.set(ref.key, value);
    return ref.key;
  }
  async function run(input, code, label = 'Agent') { return active(input).runCode(code, label, 'agent'); }
  const tools = [
    action('list_scenes', 'List Create runtimes and current directory.', {}, () => ({
      cwd: cwd(), active: ctx.project.id, scenes: scenes.map(({ id, title, summary, notebook }) => ({ id, title, summary, robot: notebook?.robot, motion: !notebook })),
    })),
    action('open_scene', 'Switch Create scene only on user request. This stops this turn. Chat directory stays bound.', { id: path }, ({ id }) => openScene(id, signal)),
    action('inspect_environment', 'Inspect current runtime, device, editor, simulation, settings and recent output.', {}, () => ({
      ...ctx.status(), cwd: cwd(), active: ctx.project.id, settings: settings(), editor: ctx.editor.context(),
      log: ctx.execution.log.slice(-8).map(x => x.text).join('').slice(-5000),
    })),
    action('playground', 'Adjust Playground or show settings / connection guide. Cameras 0 left, 1 right, 2 head.', {
      theme: z.enum(['auto','light','dark']).optional(), language: z.enum(['zh','en']).optional(), performance: z.boolean().optional(),
      drag: z.boolean().optional(), strength: z.number().optional(), horizon: z.boolean().optional(),
      camera: index.max(2).optional(), visible: z.boolean().optional(), panel: z.enum(['general','models','connection']).optional(),
    }, configure),
    action('skill', 'Load a built-in skill by ID or list available skills.', { id: path.optional() }, ({ id }) =>
      id ? skillText(id, ctx) ?? 'Unknown skill' : skills.map(s => [s.id, s.en])),
    action('list_files', 'List files recursively, default chat directory. Pass / for all mounts.', { path: path.optional(), offset: index.optional() }, async ({ path, offset = 0 }) => {
      const prefix = path === '/' ? '/' : (path ? absolute(path.replace(/\/$/, '')) : cwd()) + '/';
      const rows = [...await tree()].filter(([key]) => key.startsWith(prefix)).sort(([a],[b]) => a.localeCompare(b));
      return { total: rows.length, files: rows.slice(offset, offset + 160).map(([path, data]) => ({ path, size: data?.length ?? null })) };
    }),
    action('read_file', 'Read UTF-8 text by character offset.', { path, offset: index.optional() }, async ({ path, offset = 0 }) => {
      const data = await read(path);
      if (typeof data === 'string') return data.slice(offset, offset + 16000);
      if (/\.(png|jpe?g|webp|gif)$/i.test(path)) return viewImage(data);
      throw Error('Binary file: ' + path);
    }),
    action('search', 'Search literal text across all projects, SDK, skills, docs and examples. Optional path prefix.', { query: path, path: path.optional() }, async input => {
      const hits = [], prefix = input.path ? absolute(input.path.replace(/\/$/, '')) : '/';
      for (const [file, data] of await tree()) if (file.startsWith(prefix) && typeof data === 'string') {
        const lines = data.split('\n');
        for (const [i, line] of lines.entries()) if (line.toLowerCase().includes(input.query.toLowerCase())) {
          hits.push({ path: file, line: i + 1, text: line.slice(0, 220) });
          if (hits.length >= 50) return hits;
        }
      }
      return hits;
    }),
    action('read_sdk', 'Read guide or look up a symbol, signature and implementation location. Use read_file for full source.', { symbol: path.optional(), offset: index.optional() }, ({ symbol, offset = 0 }) =>
      symbol ? symbols.filter(row => row[2].toLowerCase().includes(symbol.toLowerCase())).slice(0, 40).map(([f, line, signature, doc]) => ({ path: '/sdk/' + f, line, signature, doc })) :
        reference.get('/docs/notebook-api.md').slice(offset, offset + 14000)),
    action('write_file', 'Create or replace UTF-8 text. For MJCF, write project XML then use scene.', { path, source }, async input => write(await editable(input.path), input.source)),
    action('patch_file', 'Replace one unique exact passage.', { path, before: path, after: source }, async input => {
      const ref = await editable(input.path), old = ref.project.files.get(ref.path);
      if (typeof old !== 'string' || old.split(input.before).length !== 2) throw Error('Expected one exact match');
      return write(ref, old.replace(input.before, () => input.after));
    }),
    action('move_file', 'Move within a project or delete by omitting destination.', { path, destination: path.optional() }, async input => {
      const ref = await editable(input.path), dest = input.destination && await file(input.destination);
      if (dest && ref.project.id !== dest.project.id) throw Error('Use shell mv across projects');
      ref.project.move(ref.path, dest?.path, 'agent');
      seen.delete(ref.key);
      if (dest) seen.set(dest.key, ref.project.files.get(dest.path));
      return true;
    }),
    action('read_notebook', 'Read any notebook by path.', { path: path.optional() }, async input =>
      parseDocument(await text(input.path ?? project.book)).cells.map(({ id, cell_type, source }) => ({ id, cell_type, source }))),
    action('edit_cell', 'Insert, edit, move or delete by ID in any notebook. Zero-based index.', {
      path: path.optional(), action: z.enum(['insert','edit','move','delete']), id: path.optional(), index: index.optional(),
      type: z.enum(['code','markdown']).optional(), source: source.optional(),
    }, async input => {
      const ref = await editable(input.path ?? project.book);
      if (input.action === 'edit' && input.source == null || input.action === 'move' && input.index == null) throw Error('Missing source or index');
      const id = editCell(ref.project, { type: 'code', ...input, path: ref.path }, 'agent');
      seen.set(ref.key, ref.project.files.get(ref.path));
      return id;
    }),
    action('shell', 'Browser Bash with Unix commands, rg, pipes, redirection and live python -c or python file. No network or host files.', { command: path }, async input => {
      const result = await shell(input.command, signal);
      project = await resolveProject(directory());
      guard();
      return result;
    }),
    action('run_python', 'Run Python in live IPython, including assertions and plots.', { source, ...access }, input => run(input, input.source)),
    action('run_file', 'Execute a Python file in the active runtime.', { path, ...access }, async input => run(input, await text(input.path), input.path)),
    action('show_run_card', 'Insert a clickable chat card for a saved .py or .ipynb workflow in the active project. Does not execute it. Prefer a short action title.', {
      path, title: path.trim().min(1).max(60).optional(),
    }, async input => {
      const ref = await file(input.path);
      if (ref.project !== ctx.project) throw Error('Use the active project path: /workspace/' + ctx.project.id + '/');
      const source = ref.project.files.get(ref.path);
      if (typeof source !== 'string' || !(isNotebook(ref.path) || ref.path.endsWith('.py'))) throw Error('Expected an existing Python script or notebook');
      if (isNotebook(ref.path) ? !parseDocument(source).cells.some(cell => cell.cell_type === 'code' && cell.source.trim()) : !source.trim()) {
        throw Error('Entry file has no code');
      }
      return { card: { scene: ref.project.id, path: ref.path, name: input.title || ref.path.split('/').pop() } };
    }),
    action('run_notebook', 'Run a notebook or one cell by stable ID in the active project.', { path: path.optional(), id: path.optional(), ...access }, async input => {
      const ref = await file(input.path ?? project.book);
      if (ref.project.id !== ctx.project.id) throw Error('Open the notebook project before running it');
      const book = parseDocument(await text(ref.key));
      if (input.id && !book.cells.some(c => c.id === input.id && c.cell_type === 'code')) throw Error('Unknown code cell');
      active(input).project.selectBook(ref.path);
      return input.id ? ctx.runCell(input.id, 'agent') : ctx.runAll('agent');
    }),
    action('check_python', 'Check Python syntax and top-level import availability without running the script.', { path, ...access }, async input =>
      run(input, 'import ast, importlib.util\n_tree = ast.parse(' + JSON.stringify(await text(input.path)) + ')\n_mods = {m.name.split(".")[0] for n in ast.walk(_tree) if isinstance(n, ast.Import) for m in n.names} | {n.module.split(".")[0] for n in ast.walk(_tree) if isinstance(n, ast.ImportFrom) and n.module and not n.level}\nprint("Missing imports:", sorted(m for m in _mods if not importlib.util.find_spec(m)))')),
    action('archive', 'Download bound project ZIP or import a ZIP under a new folder without overwrites.', { path: path.optional(), folder: path.optional() }, async input => {
      if (!input.path) {
        await downloadWorkspace(project, project === ctx.project ? ctx.exportNotebook : () => undefined);
        return 'Download requested';
      }
      const entries = unzipSync(await read(input.path));
      const changes = new Map();
      for (const [file, bytes] of Object.entries(entries)) if (!file.endsWith('/')) {
        const name = normalizePath((input.folder ?? 'imported') + '/' + file);
        if (project.occupied(name)) throw Error('Already exists: ' + name);
        changes.set(name, fileContent(bytes));
      }
      guard();
      project.apply(changes, 'agent');
      return [...changes.keys()];
    }),
    action('view_image', 'Inspect an image from disk, including a saved frame.', { path }, async input => viewImage(await read(input.path))),
    action('observe', 'Capture a private virtual camera, Z up, metres. Or choose a named SIM camera. Optional depth view, RGB centroid, pixel to world and PNG path. Leave label unset for clean images. Only label an explicit pixel or matched RGB centroid when asked to mark it.', {
      ...access, ...camera, camera: path.optional(), pixel: z.array(index).length(2).optional(), depth: z.boolean().optional(),
      rgb: z.array(index.max(255)).length(3).optional(), tolerance: z.number().positive().optional(), label: path.optional(), save: path.optional(),
    }, input => observe(active(input), input, signal)),
    action('detect_tags', 'Local AprilTag 36h11 localization with the calibrated SIM head camera. Size in metres.', { size: z.number().positive().optional(), ...access }, input =>
      run(input, 'from metalbrew_sdk.robot import Robot\nassert __SIM__\nprint({i: p.position.tolist() for i, p in Robot().head.tags(size=' + (input.size ?? .024) + ').items()})')),
    action('scene', 'Preview, apply or revert project MJCF in SIM. Use scene skill and /assets body fragments. Path is active-project relative.', {
      action: z.enum(['preview','apply','revert']), path: path.optional(), ...camera, ...access,
    }, input => scene(active(input), input, signal)),
    action('simulation', 'SIM state, contacts, joints, reset, save/restore by key, forward qpos or accelerated steps with optional world force on body ID.', {
      ...access, action: z.enum(['inspect','reset','save','restore','forward','step']), qpos: z.array(z.number()).optional(),
      key: path.optional(), steps: index.min(1).max(10000).optional(), stride: index.min(1).optional(), force: point.optional(), body: index.optional(),
    }, async input => {
      const result = await active(input).lab(input);
      const trajectory = result.trajectory;
      if (trajectory.length) {
        guard();
        ctx.project.write('runs/trajectory.json', JSON.stringify(trajectory), 'agent');
        result.trajectory = { path: 'runs/trajectory.json', samples: trajectory.length };
      }
      return result;
    }),
    action('experiment', 'Reset and run Python repeatedly in accelerated SIM. Script reads dict trial. Score final body distance to target (world metres), store results and replays.', {
      ...access, path, body: path, target: point, tolerance: z.number().positive(), output: path.optional(), timeout: index.min(1).max(300).optional(),
      trials: z.array(z.object({ seed: index.max(4294967295).optional(), params: z.record(z.string(), z.number()).optional(), qpos: z.array(z.number()).optional() })).min(1).max(50),
    }, (input, progress) => experiment(active(input), input, signal, progress)),
    action('replay', 'Play recorded SIM poses and restore previous state.', { path, ...access }, input => replay(active(input), input.path, signal)),
  ];
  const available = Object.fromEntries(tools);
  if (ctx.motion) {
    for (const name of ['run_notebook','show_run_card','detect_tags','scene','simulation','experiment','replay']) delete available[name];
    const { motionTools } = await import('../scenes/D01_motion_generation/studio/tools.js');
    Object.assign(available, motionTools({ action, active, access, signal, read, text, editable, write, ctx }));
  }
  return available;
}
