import { msg } from '../language.js';
import { notebookEnvironment, dualArmEnvironment, semiEnvironment, liftEnvironment, applicationEnvironment, pythonEnvironment } from '../notebook/environment.js';

const scientific = ['numpy', 'scipy', 'matplotlib'];
const plotting = ['numpy', 'matplotlib'];
const position = { ...applicationEnvironment('shared_position', plotting), poseIK: false };
export const scenarios = [
  { id: 'A01_basic', title: msg.catalog.tabletop, summary: msg.catalog.tabletopHint, galleryCamera: 'worktable' },
  { id: 'A02_visual_servo', title: msg.catalog.servo, summary: msg.catalog.servoHint, galleryCamera: 'worktable', teleop: false, preview: 'A02_visual_servo', notebook: applicationEnvironment('A02_visual_servo', ['numpy', 'pillow']) },
  { id: 'A03_parcel', title: msg.parcels.title, summary: msg.catalog.parcelsHint, limitedTorqueServo: true },
  { id: 'A04_parcel_ramps', title: msg.ramps.title, summary: msg.catalog.rampsHint, galleryCamera: 'wideWorkstation', minViewAspect: 1.45, limitedTorqueServo: true },
  { id: 'A05_popcorn', title: msg.popcorn.title, summary: msg.catalog.popcornHint, galleryCamera: 'worktableOblique', engines: ['MuJoCo', 'Jolt'] },
  { id: 'A06_engraving', title: msg.engraving.title, summary: msg.catalog.engravingHint, highlight: 4, galleryCamera: 'worktable', teleop: false, preview: 'A06_engraving', notebook: applicationEnvironment('A06_engraving', plotting) },
  { id: 'A07_tangram', title: msg.puzzle.title, summary: msg.catalog.puzzleHint, galleryCamera: 'worktable' },
  { id: 'A08_shipping_label', title: msg.labels.title, summary: msg.catalog.labelsHint, highlight: 3, galleryCamera: 'worktable' },
  { id: 'A09_plug_insertion', title: msg.plugs.title, summary: msg.catalog.plugsHint, galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A10_thermos_filling', title: msg.thermos.title, summary: msg.catalog.thermosHint, highlight: 1, galleryCamera: 'worktableSide', limitedTorqueServo: true },
  { id: 'A11_supermarket', title: msg.market.title, summary: msg.catalog.marketHint, galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A12_coffee', title: msg.coffee.title, summary: msg.catalog.coffeeHint, galleryCamera: 'worktableOperator', limitedTorqueServo: true },
  { id: 'A13_printing', title: msg.printer.title, summary: msg.catalog.printerHint, galleryCamera: 'worktableFront', limitedTorqueServo: true },
].map((entry) => entry.teleop === false ? entry : {
  ...entry, endEffectors: { gripper: entry.id, hand: `${entry.id}_hand` },
});
export const catalog = [
  { letter: 'A', title: msg.catalog.applications, summary: msg.catalog.applicationsHint, items: scenarios },
  { letter: 'B', title: msg.catalog.basics, summary: msg.catalog.basicsHint, galleryCamera: 'simulation', items: [
    { id: 'B01_joint_position_read', title: msg.catalog.read, summary: msg.catalog.readHint, preview: 'shared_dual_arm', notebook: dualArmEnvironment },
    { id: 'B02_joint_position_control', title: msg.catalog.position, summary: msg.catalog.positionHint, preview: 'shared_dual_arm', notebook: dualArmEnvironment },
    { id: 'B03_joint_velocity_control', title: msg.catalog.velocity, summary: msg.catalog.velocityHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B04_joint_torque_control', title: msg.catalog.torque, summary: msg.catalog.torqueHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B05_joint_feedback', title: msg.catalog.feedback, summary: msg.catalog.feedbackHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B06_qp_trajectory', title: msg.catalog.trajectory, summary: msg.catalog.trajectoryHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B07_gravity_compensation', title: msg.catalog.gravity, summary: msg.catalog.gravityHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B08_joint_impedance', title: msg.catalog.impedance, summary: msg.catalog.impedanceHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B09_joint_admittance', title: msg.catalog.admittance, summary: msg.catalog.admittanceHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B10_cartesian_impedance', title: msg.catalog.cartesianImpedance, summary: msg.catalog.cartesianImpedanceHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B11_cartesian_admittance', title: msg.catalog.cartesianAdmittance, summary: msg.catalog.cartesianAdmittanceHint, preview: 'shared_dual_arm', notebook: notebookEnvironment },
  ] },
  { letter: 'C', title: 'Sim2Real', summary: msg.catalog.sim2realHint, items: [
    { id: 'C01_real_read', title: msg.catalog.realRead, summary: msg.catalog.realReadHint, galleryCamera: 'worktable', preview: 'C01_real_read', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('C01_real_read', ['numpy', 'pillow']), poseIK: false } },
    { id: 'C02_infi_tangram', title: msg.catalog.puzzleLoop, summary: msg.catalog.puzzleLoopHint, galleryCamera: 'worktable', preview: 'C02_infi_tangram', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('C02_infi_tangram', ['numpy', 'pillow', 'opencv-python']), poseIK: false } },
    { id: 'C03_wuji_hand', title: msg.catalog.hand, summary: msg.catalog.handHint, galleryCamera: 'worktable', preview: 'A01_basic_hand', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('A01_basic_hand'), poseIK: false } },
  ] },
  { letter: 'D', title: msg.catalog.creative, summary: msg.catalog.creativeHint, items: [
    { id: 'D01_motion_generation', title: msg.catalog.studio, summary: msg.catalog.studioHint, highlight: 5, galleryCamera: 'articulated', teleop: false, sim2real: true, preview: 'D01_motion_generation', studio: { ...applicationEnvironment('D01_motion_generation', ['numpy']), poseIK: false } },
    { id: 'D02_roboapi', title: 'RoboAPI', summary: msg.catalog.roboapiHint, galleryCamera: 'worktable', teleop: false, automation: true, limitedTorqueServo: true },
    { id: 'D03_video_imitation', title: msg.catalog.video, summary: msg.catalog.videoHint, highlight: 2, teleop: false, sim2real: true, preview: 'D01_motion_generation', videoImitation: true, poseModels: [
      ['YOLOX-Nano', msg.catalog.detection],
      ['RTMPose-t', msg.catalog.pose2d],
      ['MotionAGFormer-S', msg.catalog.pose3d],
      ['micro-handpose', msg.catalog.landmarks],
    ] },
    { id: 'D04_high_five', title: msg.catalog.highFive, summary: msg.catalog.highFiveHint, minViewAspect: 1.2, mobileMinViewAspect: 1.2, teleop: false, preview: 'D04_high_five', simulationDemo: true,
      runtime: { label: msg.catalog.jointImpedance, physics: true },
      features: [
        { kind: 'simulation', label: msg.features.simulation, description: msg.catalog.simulation, supported: true },
        { kind: 'torque', label: msg.catalog.impedanceControl, description: msg.catalog.contactHint, supported: true },
      ],
    },
  ] },
  { letter: 'E', title: msg.catalog.performance, summary: msg.catalog.performanceHint, items: [
    { id: 'E01_vibration', title: msg.catalog.vibration, summary: msg.catalog.vibrationHint, preview: 'shared_dual_arm', notebook: { ...dualArmEnvironment, packages: plotting } },
    { id: 'E02_ik_analysis', title: msg.catalog.ik, summary: msg.catalog.ikHint, preview: 'shared_position', notebook: { ...semiEnvironment, packages: scientific } },
    { id: 'E03_workspace', title: msg.catalog.workspace, summary: msg.catalog.workspaceHint, preview: 'shared_position', notebook: { ...position, packages: scientific } },
    { id: 'E04_joint_range', title: msg.catalog.range, summary: msg.catalog.rangeHint, preview: 'shared_lift', notebook: { ...liftEnvironment, packages: plotting } },
    { id: 'E05_ruler', title: msg.catalog.accuracy, summary: msg.catalog.accuracyHint, galleryCamera: 'worktable', preview: 'E05_ruler', notebook: applicationEnvironment('E05_ruler') },
  ] },
  { letter: 'F', title: msg.catalog.identification, summary: msg.catalog.identificationHint, items: [
    { id: 'F01_friction', title: msg.catalog.friction, summary: msg.catalog.frictionHint, notebook: pythonEnvironment },
    ...[['F02_arm_com', msg.catalog.arms, msg.catalog.armsHint], ['F03_waist_com', msg.catalog.waist, msg.catalog.waistHint]].map(([id, title, summary]) => ({ id, title, summary, preview: 'shared_position', notebook: position })),
  ] },
];
const pages = import.meta.glob('./*/index.js');
const entries = catalog.flatMap(({ items }) => items);
export const highlightedScenes = entries.filter(({ highlight }) => highlight).sort((a, b) => a.highlight - b.highlight);
export const sceneNumber = (entry) => entry.id.slice(1, 3);
export const galleryModel = (entry) => entry.preview || entry.endEffectors?.gripper || entry.id;
const previousSceneIds = new Map([
  ['C01_infi_tangram', 'C02_infi_tangram'],
  ['A13_parcel_ramps', 'A04_parcel_ramps'],
  ['A04_popcorn', 'A05_popcorn'],
  ['A05_engraving', 'A06_engraving'],
  ['A06_tangram', 'A07_tangram'],
  ['A07_shipping_label', 'A08_shipping_label'],
  ['A08_plug_insertion', 'A09_plug_insertion'],
  ['A09_thermos_filling', 'A10_thermos_filling'],
  ['A10_supermarket', 'A11_supermarket'],
  ['A11_coffee', 'A12_coffee'],
  ['A12_printing', 'A13_printing'],
]);
export const sceneAlias = (name) => previousSceneIds.get(name) ?? name;
export const sceneEntry = (name) => entries.find((item) => item.id === sceneAlias(name));
export const sceneCategory = (name) => catalog.findIndex((group) => group.items.some((item) => item.id === name));
export const loadScene = (name) => pages[`./${name}/index.js`]();
