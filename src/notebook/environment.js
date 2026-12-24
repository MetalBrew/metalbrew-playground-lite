import { msg } from '../locales/index.js';
import { manifest } from '../scenes/downloads.js';
import { ikResources, keyikWeights, scenePhysicsGroups, resourceIdentity } from '../scenes/resources.js';
import lock from 'pyodide/pyodide-lock.json';
import notebookPackages from '../../resources/notebook/notebook-python.json';
import project from '../../package.json';

const packages = { ...lock.packages, ...notebookPackages };

const python = Object.keys(manifest).filter((key) =>
  key.startsWith(`python/${project.dependencies.pyodide}/`),
);
const pythonCore = python.filter((key) => !key.endsWith('.whl'));
const packageFiles = new Map(python.map((key) => [key.split('/').at(-1), key]));

export const notebookRuntimeEnvironment = (environment) => ({
  ...environment,
  packages: [...new Set(['pyodide-kernel', 'ipywidgets', ...environment.packages])],
});

export function packageClosure(names) {
  const result = new Set();
  function add(name) {
    if (result.has(name)) return;
    const item = packages[name.replaceAll('_', '-')];
    if (!item) throw new Error(msg.notebook.packageMissing(name));
    item.depends.forEach(add);
    result.add(name);
  }
  names.forEach(add);
  return [...result];
}
export function notebookResources(environment) {
  const assigned = new Set();
  const groups = Object.fromEntries(
    environment.packages.map((name) => [
      name,
      packageClosure([name])
        .filter((dependency) => {
          if (assigned.has(dependency)) return false;
          assigned.add(dependency);
          return true;
        })
        .map((dependency) => {
          const key = packageFiles.get(packages[dependency.replaceAll('_', '-')].file_name);
          if (!key) throw new Error(msg.notebook.dependenciesMissing);
          return key;
        }),
    ]),
  );
  const simulation = ['mujoco'];
  if (!environment.workspace) simulation.push(environment.model, environment.metadata);
  if (environment.mode === 'workcell') {
    simulation.push('physics/daqp.mjs', 'physics/daqp.wasm');
    if (environment.engines?.includes('Jolt')) simulation.push('jolt');
    if (!environment.workspace)
      simulation.push(...scenePhysicsGroups(environment.scene).flatMap((group) => group.resources));
  }
  return {
    ...(environment.mode === 'python' ? {} : { simulation }),
    ...(environment.mode === 'workcell' && environment.poseIK !== false
      ? { ik: [...ikResources, ...(environment.teleop ? [keyikWeights, 'ort'] : [])] }
      : {}),
    python: pythonCore,
    ...groups,
  };
}
export function environmentIdentity({ physics, ...environment }) {
  return JSON.stringify([
    environment,
    resourceIdentity(Object.values(notebookResources(environment)).flat()),
  ]);
}

export const resourceLabels = {
  simulation: msg.loading.simulation,
  ik: msg.notebook.fitting,
  python: msg.notebook.pyodide,
  'pyodide-kernel': msg.notebook.kernel,
  ipywidgets: msg.notebook.widgets,
  numpy: msg.notebook.numpy,
  scipy: msg.notebook.scipy,
  matplotlib: msg.notebook.matplotlib,
  pillow: msg.notebook.pillow,
  'opencv-python': msg.notebook.opencv,
};

export function environmentVersions(environment) {
  if (!environment) return [];
  const result = [
    ['Python', lock.info.python, 'https://www.python.org/'],
    ['Pyodide', project.dependencies.pyodide, 'https://pyodide.org/'],
  ];
  const sites = {
    ipython: ['IPython', 'https://ipython.org/'],
    ipywidgets: ['ipywidgets', 'https://ipywidgets.readthedocs.io/'],
    numpy: ['NumPy', 'https://numpy.org/'],
    scipy: ['SciPy', 'https://scipy.org/'],
    matplotlib: ['Matplotlib', 'https://matplotlib.org/'],
    pillow: ['Pillow', 'https://python-pillow.org/'],
    'opencv-python': ['OpenCV', 'https://opencv.org/'],
  };
  for (const name of packageClosure(environment.packages))
    if (sites[name])
      result.push([sites[name][0], packages[name.replaceAll('_', '-')].version, sites[name][1]]);
  return result;
}
