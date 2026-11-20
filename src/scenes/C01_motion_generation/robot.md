# Semi-LV1：结构、关节与驱动

这是固定在支座上的双臂上半身机器人。基座位于地面以上 0.72 m，没有腿与浮动根关节。世界坐标 +X 向前、+Y 向机器人左侧、+Z 向上。Three.js 的显示坐标已由环境转换，Python 不需要交换坐标轴。

## 结构链

基座 → 腰 yaw → 腰 roll → 腰 pitch → 躯干。躯干分为三条支链：

- 右臂：shoulder_pitch → shoulder_roll → shoulder_yaw → elbow → wrist_roll → wrist_yaw → wrist_pitch。
- 左臂：与右臂同名结构，使用 left_ 前缀。
- 头：head_yaw → head_pitch。

19 个关节都是单轴旋转关节，角度单位 rad。robot.json 的 joint_names 是唯一列顺序；groups 将分组映射到该顺序。kinematics 提供父子刚体、关节局部轴、零位世界轴和固定变换。转轴遵循右手定则；运动后局部轴随父刚体转动，不能把零位世界轴用于所有姿态。

## 零位与方向

零位为全部 0 rad，上臂向下、前臂向前，不等于双臂完全伸直。

| 关节 | 从零位附近改变时的主要效果 |
| --- | --- |
| 两侧 shoulder_pitch | 负值抬臂向前上方；正值向后下方 |
| right_shoulder_roll | 负值向右外展；正值向躯干内收 |
| left_shoulder_roll | 正值向左外展；负值向躯干内收 |
| 两侧 shoulder_yaw | 围绕上臂轴旋转，效果随肩姿态改变 |
| 两侧 elbow | **负值将前臂向上屈曲；正值向下摆** |
| wrist_roll / yaw / pitch | 调整腕部朝向；不能代替整个手臂抬起 |
| waist_yaw / head_yaw | 正值向机器人左侧转，负值向右 |
| waist_roll | 正值向机器人右侧倾，负值向左 |
| waist_pitch / head_pitch | 正值前倾/低头，负值后仰/抬头 |

腕部 roll/yaw/pitch 的名称不表示固定世界坐标旋转。做挥手时先摆好肩肘姿态，再对 wrist_yaw 作小幅往复。所有列都必须在 robot.json 的 lower/upper 范围内。

## 标准实现

/examples/demo-greeting.py 是完整问候范例：从 home 用 keyframes 平滑抬臂，在停留段叠加有包络的腕部波形，再返回 home。可靠的右臂问候姿态是 shoulder_pitch=-0.85、shoulder_roll=-0.32、elbow=-0.86；不要误写成 elbow=+1.5。

/examples/demo-breathing.py 展示低幅周期曲线、起止包络、腰与头的协调。两者都是实际通过本环境数值和仿真验证的完整源码。不要照搬范例的额外运动到每一种需求。

必须按名称定位，例如：

```python
home = np.array(robot["home"], dtype=float)
pose = home.copy()
pose[robot["joint_names"].index("right_elbow_joint")] = -0.7
q = keyframes([0, 2, 4], [home, pose, home], fps)
```

## 执行关系

LLM 生成 Python 算法；Python 计算每帧的 19 个参考角度；可信编译器打包 NPZ。播放器按时间插值读取参考角度，通过相同 joint_names 映射到模型关节，经位置限速、碰撞约束 QP，再更新位置等式约束，由 MuJoCo 逐步求解。渲染读取实际仿真刚体姿态。

脚本不发送电机指令，不写 PWM、力矩、CAN ID 或渲染骨骼，也不直接改 qpos。位置控制虽有避碰保护，原始轨迹仍必须通过参考姿态碰撞检查；保护系统裁剪后的动作不等于作者的轨迹有效。
