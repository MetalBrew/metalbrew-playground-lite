import { notebookEnvironment, dualArmEnvironment, semiEnvironment, liftEnvironment, applicationEnvironment, pythonEnvironment } from '../notebook/environment.js';

const scientific = ['numpy', 'scipy', 'matplotlib'];
const plotting = ['numpy', 'matplotlib'];
const position = { ...applicationEnvironment('shared_position', plotting), poseIK: false };
export const scenarios = [
  { id: 'A01_basic', title: '基本双手桌面操作', summary: '随便玩一下桌面上的物品。', galleryCamera: 'worktable' },
  { id: 'A02_visual_servo', title: '自动视觉伺服', summary: '让机器人根据相机图像调整末端位姿。', galleryCamera: 'worktable', teleop: false, preview: 'A02_visual_servo', notebook: applicationEnvironment('A02_visual_servo', ['numpy', 'pillow']) },
  { id: 'A03_parcel', title: '快递分拣', summary: '经典机器人项目之快递翻面', limitedTorqueServo: true },
  { id: 'A04_parcel_ramps', title: '斜坡快递分拣', summary: '把左坡送来的纸箱和软包移到右坡，让它们滑进购物筐。', galleryCamera: 'wideWorkstation', minViewAspect: 1.45, limitedTorqueServo: true },
  { id: 'A05_popcorn', title: '爆米花铲取', summary: '走过路过不要错过，爆米花10块钱一斤', galleryCamera: 'worktableOblique', engines: ['MuJoCo', 'Jolt'] },
  { id: 'A06_engraving', title: '曲面文字雕刻', summary: '今天 COSPLAY 铣床', highlight: 4, galleryCamera: 'worktable', teleop: false, preview: 'A06_engraving', notebook: applicationEnvironment('A06_engraving', plotting) },
  { id: 'A07_tangram', title: '五形拼板', summary: '抓取并摆放五块拼板，让它们各就各位。', galleryCamera: 'worktable' },
  { id: 'A08_shipping_label', title: '制作快递标签', summary: '用双手处理面单、贴标并扫码。', highlight: 3, galleryCamera: 'worktable' },
  { id: 'A09_plug_insertion', title: '插座插接', summary: '对准插座，把插头插到位。', galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A10_thermos_filling', title: '保温瓶灌装', summary: '把水灌入保温瓶，再接通加热。', highlight: 1, galleryCamera: 'worktableSide', limitedTorqueServo: true },
  { id: 'A11_supermarket', title: '超市订单配货', summary: '照单找货、扫码出库，把商品放进购物篮。', galleryCamera: 'worktable', limitedTorqueServo: true },
  { id: 'A12_coffee', title: '自助咖啡机', summary: '取杯、选择饮品，把做好的咖啡稳稳送到托盘。', galleryCamera: 'worktableOperator', limitedTorqueServo: true },
  { id: 'A13_printing', title: '3D 打印上下料', summary: '掀起磁吸打印板，更换 AMS 料卷，关闭门盖。', galleryCamera: 'worktableFront', limitedTorqueServo: true },
].map((entry) => entry.teleop === false ? entry : {
  ...entry, endEffectors: { gripper: entry.id, hand: `${entry.id}_hand` },
});
export const catalog = [
  { letter: 'A', title: '应用场景', summary: '应用场景展示了机器人能做什么，部分例程允许你使用各种趁手的方式遥操。或许能带给你一些灵感。', items: scenarios },
  { letter: 'B', title: '基本仿真', summary: '从读取关节状态开始，用 Python 逐步探索机器人控制。', galleryCamera: 'simulation', items: [
    { id: 'B01_joint_position_read', title: '读取关节位置', summary: '用 SDK 读取机器人各关节的位置。', preview: 'shared_dual_arm', notebook: dualArmEnvironment },
    { id: 'B02_joint_position_control', title: '关节位置控制', summary: '为关节设定目标位置，观察跟踪过程。', preview: 'shared_dual_arm', notebook: dualArmEnvironment },
    { id: 'B03_joint_velocity_control', title: '关节速度控制', summary: '设定关节速度并比较响应。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B04_joint_torque_control', title: '关节力矩控制', summary: '施加关节力矩，观察机器人的动力学响应。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B05_joint_feedback', title: '位置、速度与力矩观测', summary: '同时读取并对照位置、速度和力矩。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B06_qp_trajectory', title: 'QP 末端轨迹控制', summary: '用二次规划让末端跟踪目标轨迹。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B07_gravity_compensation', title: '重力补偿', summary: '计算并补偿重力产生的关节力矩。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B08_joint_impedance', title: '关节阻抗', summary: '调节关节刚度和阻尼，观察受力后的响应。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B09_joint_admittance', title: '关节导纳', summary: '根据测得的外力调整关节运动。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B10_cartesian_impedance', title: '笛卡尔阻抗', summary: '在末端坐标系中调整刚度与阻尼。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
    { id: 'B11_cartesian_admittance', title: '笛卡尔导纳', summary: '把末端受力转换为可测量的运动。', preview: 'shared_dual_arm', notebook: notebookEnvironment },
  ] },
  { letter: 'C', title: 'Sim2Real', summary: '在仿真中用相机和公共 SDK 编写可迁移到真机的任务。', items: [
    { id: 'C01_real_read', title: '真机读取', summary: '读取机器人反馈、末端状态及相机画面。', galleryCamera: 'worktable', preview: 'C01_real_read', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('C01_real_read', ['numpy', 'pillow']), poseIK: false } },
    { id: 'C02_infi_tangram', title: '无限五形拼板', summary: '用头部双目识别拼板和凹槽，循环取出并归位。', galleryCamera: 'worktable', preview: 'C02_infi_tangram', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('C02_infi_tangram', ['numpy', 'pillow', 'opencv-python']), poseIK: false } },
    { id: 'C03_wuji_hand', title: 'Wuji Hand 2 控制', summary: '读取灵巧手反馈，发送关节角或调用抓取动作。', galleryCamera: 'worktable', preview: 'A01_basic_hand', teleop: false, sim2real: true, notebook: { ...applicationEnvironment('A01_basic_hand'), poseIK: false } },
  ] },
  { letter: 'D', title: '创意工坊', summary: '用代码、自然语言或视频给机器人设计动作。', items: [
    { id: 'D01_motion_generation', title: '动作生成', summary: '用自然语言或 Python 编写动作，在仿真里播放和验证。', highlight: 5, galleryCamera: 'articulated', teleop: false, sim2real: true, preview: 'D01_motion_generation', studio: { ...applicationEnvironment('D01_motion_generation', ['numpy']), poseIK: false } },
    { id: 'D02_roboapi', title: 'RoboAPI', summary: '用自然语言下达任务，观察机器人操作桌面物体。', galleryCamera: 'worktable', teleop: false, automation: true, limitedTorqueServo: true },
    { id: 'D03_video_imitation', title: '视频模仿', summary: '让机器人模仿视频中的上半身和手部动作。', highlight: 2, teleop: false, sim2real: true, preview: 'D01_motion_generation', videoImitation: true, poseModels: [
      ['YOLOX-Nano', '人物检测 · 0.1.1rc0'],
      ['RTMPose-t', '2D 姿态 · 6020f8a6'],
      ['MotionAGFormer-S', '3D 姿态 · 81 帧版'],
      ['micro-handpose', '双手关键点 · 0.3.0'],
    ] },
    { id: 'D04_high_five', title: '双机器人交替击掌', summary: '两台机器人轮流用左、右掌相击，短暂顶住对方，再松开换手。', minViewAspect: 1.2, mobileMinViewAspect: 1.2, teleop: false, preview: 'D04_high_five', simulationDemo: true,
      runtime: { label: '关节阻抗控制', physics: true },
      features: [
        { kind: 'simulation', label: 'MuJoCo 仿真', description: '在同一物理场景中逐步求解两台机器人的碰撞与接触力。', supported: true },
        { kind: 'torque', label: '阻抗控制', description: '接触时，手臂在驱动力矩和接触力之间取得平衡，手指关节也会受力偏转。', supported: true },
      ],
    },
  ] },
  { letter: 'E', title: '运动性能分析', summary: '测量机器人的运动范围、响应与末端精度。', items: [
    { id: 'E01_vibration', title: '定频振动分析', summary: '施加固定频率的激励并观察机器人振动。', preview: 'shared_dual_arm', notebook: { ...dualArmEnvironment, packages: plotting } },
    { id: 'E02_ik_analysis', title: '神经逆运动学频率与误差分析', summary: '测量神经逆运动学的求解频率与误差。', preview: 'shared_position', notebook: { ...semiEnvironment, packages: scientific } },
    { id: 'E03_workspace', title: '三维工作空间估算', summary: '采样空间位姿，估计机械臂的可达范围。', preview: 'shared_position', notebook: { ...position, packages: scientific } },
    { id: 'E04_joint_range', title: '关节范围与可操作性分析', summary: '分析各关节的活动范围与操作空间。', preview: 'shared_lift', notebook: { ...liftEnvironment, packages: plotting } },
    { id: 'E05_ruler', title: '末端位移与精度验证', summary: '用标尺验证末端的实际位移和精度。', galleryCamera: 'worktable', preview: 'E05_ruler', notebook: applicationEnvironment('E05_ruler') },
  ] },
  { letter: 'F', title: '系统辨识', summary: '用实验数据估计机器人的摩擦与质量参数。', items: [
    { id: 'F01_friction', title: '电机摩擦辨识', summary: '用电机试验数据比较几种摩擦模型。', notebook: pythonEnvironment },
    ...[['F02_arm_com', '双臂连杆质心辨识', '根据关节力矩估计双臂连杆的质心。'], ['F03_waist_com', '腰部质心辨识', '通过重力实验估计腰部质心。']].map(([id, title, summary]) => ({ id, title, summary, preview: 'shared_position', notebook: position })),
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
