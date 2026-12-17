import { locale, msg } from '../locales/index.js';
import { notebookEnvironment, applicationEnvironment } from '../notebook/environment.js';

const plotting = ['numpy', 'matplotlib'];
const workcell = (id, key, detector = false) => ({
  id, get title() { return msg.catalog[key]; }, get summary() { return msg.catalog[key + 'Hint']; },
  galleryCamera: 'worktableOblique', preview: id, teleop: false, sim2real: id.startsWith('C'),
  notebook: { ...applicationEnvironment(id, ['numpy', 'pillow', 'opencv-python']), poseIK: false, workcell: true, detector },
});
export const scenarios = [
  { id: 'A01_basic', get title() { return msg.catalog.tabletop; }, get summary() { return msg.catalog.tabletopHint; }, galleryCamera: 'worktable' },
  { id: 'A02_visual_servo', get title() { return msg.catalog.servo; }, get summary() { return msg.catalog.servoHint; }, galleryCamera: 'worktable', teleop: false, preview: 'A02_visual_servo', notebook: applicationEnvironment('A02_visual_servo', ['numpy', 'pillow']) },
  { id: 'A03_parcel', get title() { return msg.parcels.title; }, get summary() { return msg.catalog.parcelsHint; }, limitedTorqueServo: true },
  { id: 'A04_parcel_ramps', get title() { return msg.ramps.title; }, get summary() { return msg.catalog.rampsHint; }, galleryCamera: 'wideWorkstation', minViewAspect: 1.45, limitedTorqueServo: true },
  { id: 'A05_popcorn', get title() { return msg.popcorn.title; }, get summary() { return msg.catalog.popcornHint; }, galleryCamera: 'worktableOblique', engines: ['MuJoCo', 'Jolt'] },
  { id: 'A06_engraving', get title() { return msg.engraving.title; }, get summary() { return msg.catalog.engravingHint; }, highlight: 4, galleryCamera: 'worktable', teleop: false, preview: 'A06_engraving', notebook: applicationEnvironment('A06_engraving', plotting) },
  { id: 'A07_tangram', get title() { return msg.puzzle.title; }, get summary() { return msg.catalog.puzzleHint; }, galleryCamera: 'worktable' },
  { id: 'A08_shipping_label', get title() { return msg.labels.title; }, get summary() { return msg.catalog.labelsHint; }, highlight: 3, galleryCamera: 'worktable' },
  { id: 'A09_plug_insertion', get title() { return msg.plugs.title; }, get summary() { return msg.catalog.plugsHint; }, galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A10_thermos_filling', get title() { return msg.thermos.title; }, get summary() { return msg.catalog.thermosHint; }, highlight: 1, galleryCamera: 'worktableSide', limitedTorqueServo: true },
  { id: 'A11_supermarket', get title() { return msg.market.title; }, get summary() { return msg.catalog.marketHint; }, galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A12_coffee', get title() { return msg.coffee.title; }, get summary() { return msg.catalog.coffeeHint; }, galleryCamera: 'worktableOperator', limitedTorqueServo: true },
  { id: 'A13_printing', get title() { return msg.printer.title; }, get summary() { return msg.catalog.printerHint; }, galleryCamera: 'worktableFront', limitedTorqueServo: true },
  workcell('A14_rj45', 'rj45'),
  { id: 'A15_tape_lift', get title() { return msg.catalog.tapeLift; }, get summary() { return msg.catalog.tapeLiftHint; }, galleryCamera: 'worktableOblique', teleop: false, preview: 'A15_tape_lift', notebook: { ...applicationEnvironment('A15_tape_lift'), poseIK: false } },
].map((entry) => entry.teleop === false ? entry : Object.assign(entry, {
  endEffectors: { gripper: entry.id, hand: `${entry.id}/hand` },
}));
export const catalog = [
  { letter: 'A', get title() { return msg.catalog.applications; }, get summary() { return msg.catalog.applicationsHint; }, items: scenarios },
  { letter: 'B', get title() { return msg.catalog.basics; }, get summary() { return msg.catalog.basicsHint; }, galleryCamera: 'simulation', items: [
    { id: 'B01_joint_position_read', get title() { return msg.catalog.read; }, get summary() { return msg.catalog.readHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B02_joint_position_control', get title() { return msg.catalog.position; }, get summary() { return msg.catalog.positionHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B03_joint_velocity_control', get title() { return msg.catalog.velocity; }, get summary() { return msg.catalog.velocityHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B04_joint_torque_control', get title() { return msg.catalog.torque; }, get summary() { return msg.catalog.torqueHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B05_joint_feedback', get title() { return msg.catalog.feedback; }, get summary() { return msg.catalog.feedbackHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B06_qp_trajectory', get title() { return msg.catalog.trajectory; }, get summary() { return msg.catalog.trajectoryHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B07_gravity_compensation', get title() { return msg.catalog.gravity; }, get summary() { return msg.catalog.gravityHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B08_joint_impedance', get title() { return msg.catalog.impedance; }, get summary() { return msg.catalog.impedanceHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B09_joint_admittance', get title() { return msg.catalog.admittance; }, get summary() { return msg.catalog.admittanceHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B10_cartesian_impedance', get title() { return msg.catalog.cartesianImpedance; }, get summary() { return msg.catalog.cartesianImpedanceHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
    { id: 'B11_cartesian_admittance', get title() { return msg.catalog.cartesianAdmittance; }, get summary() { return msg.catalog.cartesianAdmittanceHint; }, preview: 'shared/semi-lv1', notebook: notebookEnvironment },
  ] },
  { letter: 'C', title: 'Sim2Real', get summary() { return msg.catalog.sim2realHint; }, items: [
    { id: 'C01_real_read', get title() { return msg.catalog.realRead; }, get summary() { return msg.catalog.realReadHint; }, galleryCamera: 'worktable', preview: 'C01_real_read', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('C01_real_read', ['numpy', 'pillow']), poseIK: false } },
    workcell('C02_dual_puzzle', 'dualPuzzle'),
    { id: 'C03_wuji_hand', get title() { return msg.catalog.hand; }, get summary() { return msg.catalog.handHint; }, galleryCamera: 'worktable', preview: 'A01_basic/hand', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('A01_basic/hand'), poseIK: false } },
    workcell('C04_dual_coffee', 'dualCoffee'),
    workcell('C05_relay_sort', 'relaySort', true),
    workcell('C06_return_sort', 'returnSort', true),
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
    { id: 'E01_rgbd_sensor', get title() { return msg.catalog.rgbd; }, get summary() { return msg.catalog.rgbdHint; }, galleryCamera: 'simulation', preview: 'shared/semi-lv1', notebook: { ...notebookEnvironment, packages: ['numpy', 'pillow'] } },
    { id: 'E02_palm_sensor', get title() { return msg.catalog.highFive; }, get summary() { return msg.catalog.highFiveHint; }, minViewAspect: 1.2, mobileMinViewAspect: 1.2, teleop: false, preview: 'E02_palm_sensor', simulationDemo: true,
      runtime: { get label() { return msg.highFive.impedanceControl; }, physics: true },
      features: [
        { kind: 'simulation', get label() { return msg.features.simulation; }, get description() { return msg.features.physicsHint; }, supported: true },
        { kind: 'torque', get label() { return msg.highFive.impedanceControl; }, get description() { return msg.highFive.impedanceHint; }, supported: true },
      ],
    },
    workcell('E03_capstan', 'capstan'),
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
