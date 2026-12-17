import { locale, msg } from '../locales/index.js';
import { notebookEnvironment, applicationEnvironment } from '../notebook/environment.js';

const table = { ...applicationEnvironment('C01_tag_pick', ['numpy', 'pillow', 'opencv-python']), poseIK: false, workcell: true };
const hand = { ...applicationEnvironment('A01_basic/hand'), poseIK: false };
const lesson = (id, notebook = notebookEnvironment) => ({
  id, teleop: false, sim2real: true, notebook,
  get title() { return msg.catalog[id]; },
  get summary() { return msg.catalog[id + 'Hint']; },
  preview: notebook.scene ?? 'shared/lift',
  galleryCamera: notebook.scene ? 'worktableOblique' : 'simulation',
});
export const scenarios = [
  { id: 'A01_basic', get title() { return msg.catalog.tabletop; }, get summary() { return msg.catalog.tabletopHint; }, galleryCamera: 'worktable' },
  { id: 'A03_parcel', get title() { return msg.parcels.title; }, get summary() { return msg.catalog.parcelsHint; }, limitedTorqueServo: true },
  { id: 'A04_parcel_ramps', get title() { return msg.ramps.title; }, get summary() { return msg.catalog.rampsHint; }, galleryCamera: 'wideWorkstation', minViewAspect: 1.45, limitedTorqueServo: true },
  { id: 'A05_popcorn', get title() { return msg.popcorn.title; }, get summary() { return msg.catalog.popcornHint; }, galleryCamera: 'worktableOblique', engines: ['MuJoCo', 'Jolt'] },
  { id: 'A07_tangram', get title() { return msg.puzzle.title; }, get summary() { return msg.catalog.puzzleHint; }, galleryCamera: 'worktable' },
  { id: 'A08_shipping_label', get title() { return msg.labels.title; }, get summary() { return msg.catalog.labelsHint; }, highlight: 3, galleryCamera: 'worktable' },
  { id: 'A09_plug_insertion', get title() { return msg.plugs.title; }, get summary() { return msg.catalog.plugsHint; }, galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A10_thermos_filling', get title() { return msg.thermos.title; }, get summary() { return msg.catalog.thermosHint; }, highlight: 1, galleryCamera: 'worktableSide', limitedTorqueServo: true },
  { id: 'A11_supermarket', get title() { return msg.market.title; }, get summary() { return msg.catalog.marketHint; }, galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A12_coffee', get title() { return msg.coffee.title; }, get summary() { return msg.catalog.coffeeHint; }, galleryCamera: 'worktableOperator', limitedTorqueServo: true },
  { id: 'A13_printing', get title() { return msg.printer.title; }, get summary() { return msg.catalog.printerHint; }, galleryCamera: 'worktableFront', limitedTorqueServo: true },
].map((entry) => Object.assign(entry, {
  endEffectors: { gripper: entry.id, hand: `${entry.id}/hand` },
}));
export const catalog = [
  { letter: 'A', get title() { return msg.catalog.applications; }, get summary() { return msg.catalog.applicationsHint; }, items: scenarios },
  { letter: 'B', get title() { return msg.catalog.basics; }, get summary() { return msg.catalog.basicsHint; }, galleryCamera: 'simulation', items: [
    lesson('B01_feedback'),
    lesson('B02_joints'),
    lesson('B03_loop'),
    lesson('B04_dynamics'),
    lesson('B05_lift'),
    lesson('B06_pose'),
    lesson('B07_motion'),
    lesson('B08_hand', hand),
    lesson('B09_camera', table),
    lesson('B10_tags', table),
  ] },
  { letter: 'C', get title() { return msg.catalog.automation; }, get summary() { return msg.catalog.automationHint; }, items: [
    Object.assign(lesson('C01_tag_pick', table), { highlight: 4 }),
  ] },
  { letter: 'D', get title() { return msg.catalog.creative; }, get summary() { return msg.catalog.creativeHint; }, items: [
    { id: 'D01_motion_generation', get title() { return msg.catalog.studio; }, get summary() { return msg.catalog.studioHint; }, highlight: 5, galleryCamera: 'articulated', minViewAspect: 1.03, mobileMinViewAspect: 1.28, teleop: false, sim2real: true, preview: 'D01_motion_generation',
      studio: { ...applicationEnvironment('D01_motion_generation', ['numpy']), poseIK: false },
      loadStudio: () => import('./D01_motion_generation/studio/index.js'),
    },
    { id: 'D02_roboapi', title: 'RoboAPI', get summary() { return msg.catalog.roboapiHint; }, galleryCamera: 'worktable', teleop: false, automation: true, limitedTorqueServo: true },
    { id: 'D03_video_imitation', get title() { return msg.catalog.video; }, get summary() { return msg.catalog.videoHint; }, highlight: 2, teleop: false, sim2real: true, preview: 'D01_motion_generation', videoImitation: true, poseModels: [
      ['YOLOX-Nano', msg.catalog.detection],
      ['RTMPose-t', msg.catalog.pose2d],
      ['MotionAGFormer-S', msg.catalog.pose3d],
      ['micro-handpose', msg.catalog.landmarks],
    ] },
  ] },
  { letter: 'E', get title() { return msg.catalog.sensors; }, get summary() { return msg.catalog.sensorsHint; }, items: [
    { id: 'E02_palm_sensor', get title() { return msg.catalog.highFive; }, get summary() { return msg.catalog.highFiveHint; }, minViewAspect: 1.2, mobileMinViewAspect: 1.2, teleop: false, preview: 'E02_palm_sensor', simulationDemo: true,
      runtime: { get label() { return msg.highFive.impedanceControl; }, physics: true },
      features: [
        { kind: 'simulation', get label() { return msg.features.simulation; }, get description() { return msg.features.physicsHint; }, supported: true },
        { kind: 'torque', get label() { return msg.highFive.impedanceControl; }, get description() { return msg.highFive.impedanceHint; }, supported: true },
      ],
    },
  ] },
];
const pages = import.meta.glob('./*/index.js');
const documents = import.meta.glob(['./*/*/notebook.ipynb', './*/*/intro.md'], { query: '?raw', import: 'default' });
const python = import.meta.glob('./*/*.py', { query: '?raw', import: 'default' });
const entries = catalog.flatMap(({ items }) => items.map((entry, index) => {
  entry.number = String(index + 1).padStart(2, '0');
  return entry;
}));
export const highlightedScenes = entries.filter(({ highlight }) => highlight).sort((a, b) => a.highlight - b.highlight);
export const galleryModel = (entry) => entry.preview || entry.endEffectors?.gripper || entry.id;
export const sceneEntry = (name) => entries.find((item) => item.id === name);
export const sceneCategory = (name) => catalog.findIndex((group) => group.items.some((item) => item.id === name));
export async function loadScene(name) {
  if (!sceneEntry(name).notebook) return pages[`./${name}/index.js`]();
  const root = `./${name}/`;
  const modules = Object.entries(python).filter(([path]) => path.startsWith(root));
  const [intro, source, ...files] = await Promise.all([
    documents[`${root}${locale}/intro.md`](),
    documents[`${root}${locale}/notebook.ipynb`](),
    ...modules.map(([, load]) => load()),
  ]);
  const pythonModules = Object.fromEntries(modules.map(([path], i) => [
    `metalbrew_playground.scenes.${name}.${path.slice(root.length, -3)}`, files[i],
  ]));
  return { intro, notebook: JSON.parse(source), pythonModules };
}
