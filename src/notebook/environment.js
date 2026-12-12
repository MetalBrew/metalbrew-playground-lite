import { msg } from '../language.js';
import { manifest, resourceIdentity } from '../runtime.js';
import lock from 'pyodide/pyodide-lock.json';
import notebookPackages from '../../resources/notebook-python.json';
import project from '../../package.json';

export const notebookEnvironment = { mode: 'dynamics', robot: 'dual_arm_lv1', model: 'notebook/physics.mjb', metadata: 'notebook/physics.json', packages: ['numpy'] };
export const dualArmEnvironment = { ...notebookEnvironment, model: 'notebook/dual-arm-lv1.mjb', metadata: 'notebook/dual-arm-lv1.json' };
export const semiEnvironment = { ...notebookEnvironment, robot: 'semi_lv1', model: 'notebook/semi-lv1.mjb', metadata: 'notebook/semi-lv1.json' };
export const liftEnvironment = { ...notebookEnvironment, robot: 'semi_lv1_lift', model: 'notebook/semi-lv1-lift.mjb', metadata: 'notebook/semi-lv1-lift.json' };
export const applicationEnvironment = (scene, packages = ['numpy']) => ({ mode: 'kinematic', robot: 'semi_lv1', scene, model: `scenes/${scene}/physics.mjb`, metadata: `scenes/${scene}/physics.json`, packages });
export const pythonEnvironment = { mode: 'python', packages: ['numpy', 'scipy', 'matplotlib'] };
const packages = { ...lock.packages, ...notebookPackages };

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
    item.depends.forEach(add); result.add(name);
  }
  names.forEach(add); return [...result];
}
export function notebookResources(environment) {
  const python = Object.keys(manifest).filter((key) => key.startsWith(`python/${project.dependencies.pyodide}/`));
  const assigned = new Set();
  const groups = Object.fromEntries(environment.packages.map((name) => [name, packageClosure([name]).filter((dependency) => { if (assigned.has(dependency)) return false; assigned.add(dependency); return true; }).map((dependency) => {
    const key = python.find((key) => key.endsWith(`/${packages[dependency.replaceAll('_', '-')].file_name}`));
    if (!key) throw new Error(msg.notebook.dependenciesMissing);
    return key;
  })]));
  return {
    ...(environment.mode === 'python' ? {} : { simulation: ['mujoco', environment.model, environment.metadata, 'physics/daqp.mjs', 'physics/daqp.wasm'] }),
    ...(environment.mode === 'kinematic' && environment.poseIK !== false ? { ik: ['physics/locus.mjb', 'physics/locus.json'] } : {}),
    python: python.filter((key) => !key.endsWith('.whl')),
    ...groups,
  };
}
export const environmentIdentity = (environment) => JSON.stringify([environment, resourceIdentity(Object.values(notebookResources(environment)).flat())]);

export const resourceLabels = { simulation: msg.loading.simulation, ik: msg.notebook.fitting, python: msg.notebook.pyodide, 'pyodide-kernel': msg.notebook.kernel, ipywidgets: msg.notebook.widgets, numpy: msg.notebook.numpy, scipy: msg.notebook.scipy, matplotlib: msg.notebook.matplotlib, pillow: msg.notebook.pillow, 'opencv-python': msg.notebook.opencv };

export function environmentVersions(environment) {
  if (!environment) return [];
  const result = [['Python', lock.info.python, 'https://www.python.org/'], ['Pyodide', project.dependencies.pyodide, 'https://pyodide.org/']];
  const sites = { ipython: ['IPython', 'https://ipython.org/'], ipywidgets: ['ipywidgets', 'https://ipywidgets.readthedocs.io/'], numpy: ['NumPy', 'https://numpy.org/'], scipy: ['SciPy', 'https://scipy.org/'], matplotlib: ['Matplotlib', 'https://matplotlib.org/'], pillow: ['Pillow', 'https://python-pillow.org/'], 'opencv-python': ['OpenCV', 'https://opencv.org/'] };
  for (const name of packageClosure(environment.packages)) if (sites[name]) result.push([sites[name][0], packages[name.replaceAll('_', '-')].version, sites[name][1]]);
  return result;
}
