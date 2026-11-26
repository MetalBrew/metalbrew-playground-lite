import { notebookEnvironment, dualArmEnvironment, applicationEnvironment, pythonEnvironment } from '../notebook/environment.js';

const scientific = ['numpy', 'scipy', 'matplotlib'];
const plotting = ['numpy', 'matplotlib'];
const position = applicationEnvironment('shared_position', plotting);
export const scenarios = [
  { id: 'A01_basic', title: '基本双手桌面操作', endEffectors: { gripper: 'A01_basic', hand: 'A01_basic_hand' } },
  { id: 'A02_visual_servo', title: '自动视觉伺服', teleop: false, preview: 'A02_visual_servo', notebook: applicationEnvironment('A02_visual_servo', ['numpy', 'pillow']) },
  { id: 'A03_parcel', title: '快递分拣', limitedTorqueServo: true },
  { id: 'A04_popcorn', title: '爆米花铲取', engines: ['MuJoCo', 'Jolt'] },
  { id: 'A05_engraving', title: '曲面文字雕刻', teleop: false, preview: 'A05_engraving', notebook: applicationEnvironment('A05_engraving', plotting) },
  { id: 'A06_tangram', title: '五形拼板' },
  { id: 'A07_shipping_label', title: '制作快递标签' },
  { id: 'A08_plug_insertion', title: '插座插接', limitedTorqueServo: true },
  { id: 'A09_thermos_filling', title: '保温瓶灌装', limitedTorqueServo: true },
];
export const catalog = [
  { letter: 'A', title: '应用场景', items: scenarios },
  { letter: 'B', title: '基本仿真', items: [
    { id: 'B01_joint_position_read', title: '读取关节位置', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B02_joint_position_control', title: '关节位置控制', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B03_joint_velocity_control', title: '关节速度控制', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B04_joint_torque_control', title: '关节力矩控制', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B05_joint_feedback', title: '位置、速度与力矩观测', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B06_qp_trajectory', title: 'QP 末端轨迹控制', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B07_gravity_compensation', title: '重力补偿', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B08_joint_impedance', title: '关节阻抗', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B09_joint_admittance', title: '关节导纳', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B10_cartesian_impedance', title: '笛卡尔阻抗', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B11_cartesian_admittance', title: '笛卡尔导纳', preview: 'shared_dual_arm', notebook: notebookEnvironment },
  ] },
  { letter: 'C', title: '创意工坊', items: [
    { id: 'C01_motion_generation', title: '动作生成', teleop: false, preview: 'C01_motion_generation', studio: { ...applicationEnvironment('C01_motion_generation', ['numpy']), poseIK: false } },
    { id: 'C02_roboapi', title: 'RoboAPI', teleop: false, automation: true, limitedTorqueServo: true },
    { id: 'C03_video_imitation', title: '视频模仿', teleop: false, preview: 'C01_motion_generation', videoImitation: true, poseModels: [
      ['YOLOX-Nano', '人物检测 · 0.1.1rc0'],
      ['RTMPose-t', '2D 姿态 · 6020f8a6'],
      ['MotionAGFormer-S', '3D 姿态 · 81 帧版'],
    ] },
  ] },
  { letter: 'D', title: '运动性能分析', items: [
    { id: 'D01_vibration', title: '定频振动分析', preview: 'shared_dual_arm', notebook: { ...dualArmEnvironment, packages: plotting } },
    ...[['D02_ik_analysis', '神经逆运动学频率与误差分析'], ['D03_workspace', '三维工作空间估算'], ['D04_joint_range', '关节范围与可操作性分析']].map(([id, title]) => ({ id, title, preview: 'shared_position', notebook: id === 'D03_workspace' ? { ...position, packages: scientific } : position })),
    { id: 'D05_ruler', title: '末端位移与精度验证', preview: 'D05_ruler', notebook: applicationEnvironment('D05_ruler') },
  ] },
  { letter: 'E', title: '系统辨识', items: [
    { id: 'E01_friction', title: '电机摩擦辨识', notebook: pythonEnvironment },
    ...[['E02_arm_com', '双臂连杆质心辨识'], ['E03_waist_com', '腰部质心辨识']].map(([id, title]) => ({ id, title, preview: 'shared_position', notebook: position })),
  ] },
];
const pages = import.meta.glob('./*/index.js');
export const sceneEntry = (name) => catalog.flatMap((group) => group.items).find((item) => item.id === name);
export const sceneCategory = (name) => catalog.findIndex((group) => group.items.some((item) => item.id === name));
export const loadScene = (name) => pages[`./${name}/index.js`]();
