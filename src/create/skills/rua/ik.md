- 按每段动作的目标选择控制方式，可随时切换。
  - 已知末端目标位姿时，直接用 {solver} 的 robot.goto 或 robot.arc。求解器联合调整腰和双臂，单目标保持对侧腕位姿，头部独立。
  - 需要控制腰向、肘位、空闲臂或运动节奏时，用 robot.write、robot.write_chain 或 robot.keyframes 直接调整关节角。
  - 需要大幅换姿再精确定位时，先用关节角把身体和手臂移到合适的预备姿态，再用 robot.state() 读取实测 TCP，按剩余偏差用短段 robot.goto 或 robot.arc 精修末端位姿。
  长距离或接近限位时用 robot.measure_pose(r.joints) 和 r.posture 比较预演姿态。受限时可换途经点、改关节姿态或双臂一起规划。
- robot.goto(xyz,speed=.15) 保持朝向，by=delta 叠加偏移，省略 xyz 时相对当前 TCP。用 quaternion=wxyz 或 yaw、pitch、roll 指定朝向（度，按 Z-Y-X 顺序旋转，零姿态下正偏航向左、正俯仰向下）。
  goto 和 arc 共用两档。空手一般用默认 profile="normal"，持物、试提或易晃动时可用 profile="gentle" 减小末端起停和转向加速度。两档共用 speed 巡航上限（米/秒）。需要低速接触时单独调低 speed。
  robot.arc(center,angle,axis='z') 绕基座系指定轴同步旋转 TCP 位置和朝向，角度范围 ±180°。夹爪侧用 grip= 同步调节开度。
  robot.goto(left=xyz,right=xyz) 每侧可传 xyz 或 xyz+wxyz，返回 .tcps。
  根据目标几何和可用空间选择候选朝向。r=robot.goto(xyz,side=side,yaw=yaws,pitch=pitches,roll=roll,dry_run=True) 可传角度列表进行搜索。
  预演先看 r.ok，失败读 r.why，成功比较 r.duration（预计运动秒数）和 r.posture。r.timing 给出关节限速段数 joint_limited、总段数 segments 及最大单步转角 peak_step_rad 对应的 peak_joint。局部大转角可尝试换姿或关节预定位。列表预演按 yaw 外层、pitch 内层搜索，找到首个可行解即返回 r.yaw、r.pitch。r.rejected 记录已拒绝的组合及原因。执行时传选定的单个角度，拒绝会在运动前抛 ValueError。路径冲突时可比较不同途经点、对侧臂姿态或升降高度。
  预演与执行共用 opts=dict(side=side,profile="gentle")。先用 p=robot.goto(xyz,**opts,dry_run=True) 检查。普通移动直接 robot.goto(xyz,**opts)。需要按反馈中断时，用 robot.launch("goto",xyz,stop_if=stop,**opts) 同时开始监测，稍后 r=robot.join()。r.motion 为 "completed" 时从 r.result 字典读取回执。
  执行 .ok 表示命令完成，.ik_error 是估计值。检查 goto 和 arc 返回的 .get("warning")。position_error 提示末端偏差较大。根据实测 .at、.error_m、.err_deg 和当前操作容差决定是否重新观测和修正。
