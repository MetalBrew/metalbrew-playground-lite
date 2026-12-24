import { coverPath } from '../../../resources/workshop/archive.mjs';
import { projectFor } from '../../workspace/bundle.js';
import config from './playground.json';
import guide from './README.md?raw';
import objects from './models/objects.xml?raw';
import mesh from './models/benchy.obj?raw';
import previewURL from './ui/preview.webp';
import home from './models/home.json';

export async function createBlankFiles(title) {
  const [template, preview] = await Promise.all([
    projectFor({ id: 'blank', config }),
    fetch(previewURL).then((response) => {
      if (!response.ok) throw Error(response.statusText);
      return response.arrayBuffer();
    }),
  ]);
  const files = new Map(template.files);
  const robot = JSON.parse(files.get('scene/models/robot.json'));
  const { pose, lift, camera } = home;
  robot.lift.home = lift;
  robot.home = robot.joints.map((name, i) => pose[name] ?? robot.home[i]);
  files.set('scene/models/robot.json', JSON.stringify(robot, null, 2));
  const view = JSON.parse(files.get('scene/models/camera.json'));
  view.camera = camera;
  files.set('scene/models/camera.json', JSON.stringify(view, null, 2));
  files.set(coverPath, new Uint8Array(preview));
  files.set('README.md', guide);
  files.set(config.objects, objects);
  files.set('scene/models/benchy.obj', mesh);
  if (title)
    files.set('playground.json', JSON.stringify({ ...config, title: { zh: title, en: title } }, null, 2));
  return files;
}
