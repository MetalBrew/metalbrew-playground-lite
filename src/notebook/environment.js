import { msg } from '../locales/index.js';
import { manifest } from '../scenes/downloads.js';
import { ikResources, scenePhysicsGroups } from '../scenes/resources.js';
import project from '../../package.json';

const pythonRoot = `python/${project.dependencies.pyodide}/`;

// Only the requested wheels need a head start. Pyodide resolves transitive
// dependencies from the bundled lock file when it actually loads a package.
export function pythonResources({ packages }) {
  const wheels = new Set(packages.map((name) => name.replaceAll('-', '_')));
  return Object.keys(manifest).filter(
    (key) =>
      key.startsWith(pythonRoot) &&
      (!key.endsWith('.whl') || wheels.has(key.slice(pythonRoot.length).split('-', 1)[0])),
  );
}

export function pythonStatus({ phase, name, external }) {
  if (phase === 'download') return msg.notebook.downloadingPython;
  if (phase === 'start') return msg.notebook.startingPython;
  if (!name) return msg.notebook.runningPython;
  if (external) return msg.notebook.installing(name);
  return msg.notebook.loadingPackage(name === 'numpy' ? 'NumPy' : name);
}

export function simulationResources(environment) {
  const simulation = ['mujoco'];
  if (!environment.workspace) simulation.push(environment.model, environment.metadata);
  if (environment.mode === 'workcell') {
    if (environment.engines?.includes('Jolt')) simulation.push('jolt');
    if (!environment.workspace)
      simulation.push(...scenePhysicsGroups(environment.scene).flatMap((group) => group.resources));
  }
  return {
    simulation,
    ...(environment.mode === 'workcell' && environment.teleop ? { ik: ikResources } : {}),
  };
}

export function environmentVersions(environment) {
  if (!environment) return [];
  const result = [
    ['Python', environment.python, 'https://www.python.org/'],
    ['Pyodide', environment.pyodide, 'https://pyodide.org/'],
  ];
  const sites = {
    pygments: ['Pygments'],
    'prompt-toolkit': ['prompt_toolkit'],
    ipython: ['IPython', 'https://ipython.org/'],
    ipywidgets: ['ipywidgets', 'https://ipywidgets.readthedocs.io/'],
    numpy: ['NumPy', 'https://numpy.org/'],
    scipy: ['SciPy', 'https://scipy.org/'],
    matplotlib: ['Matplotlib', 'https://matplotlib.org/'],
    pillow: ['Pillow', 'https://python-pillow.org/'],
    'opencv-python': ['OpenCV', 'https://opencv.org/'],
  };
  for (const [name, version] of environment.packages) {
    const [title, url] = sites[name] ?? [name];
    result.push([title, version || '—', url]);
  }
  return result;
}
