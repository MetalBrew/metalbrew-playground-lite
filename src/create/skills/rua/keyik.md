- KeyIK 联合调整腰和双臂，单目标还要保持对侧腕，头部独立。仍可直接写关节角。先用 write 或 keyframes 把腰、肘、腕和空闲臂平滑移到合适的预备姿态，重新读实测状态，再用短段 goto 或 arc 精修末端。每次只执行已检查的段落。
  长距离或接近限位时先检查 robot.measure_pose(r.joints) 和 r.posture。卡住时先退到有净空的途经点，改关节姿态或双臂一起规划，避免在同一姿态反复微调角度。回中前检查两臂扫过的整片空间，尤其是刚摆好的物体。
- robot.goto(xyz,speed=.15) 保持朝向，by=delta 叠加偏移，省略 xyz 时相对当前 TCP。用 quaternion=wxyz 或 yaw、pitch、roll 指定朝向（度，按 Z-Y-X 顺序旋转，零姿态下正偏航向左、正俯仰向下）。
  robot.arc(center,angle,axis='z') 绕基座系指定轴同步旋转 TCP 位置和朝向，角度范围 ±180°。夹爪侧用 grip= 同步调节开度。
  robot.goto(left=xyz,right=xyz) 每侧可传 xyz 或 xyz+wxyz，返回 .tcps。
  单臂运动保持对侧腕位姿。接近狭窄区域或长距离转移前先预演，姿态可调时一次搜索多组，例如 r=robot.goto(xyz,side=side,yaw=[0,15,-15],pitch=[90,105],roll=0,dry_run=True)。只选符合抓取几何的角度。
  预演先看 r.ok，失败读 r.why，成功可读 r.duration。仅列表预演按 yaw 外层、pitch 内层搜索，返回 r.rejected 和成功时的 r.yaw、r.pitch。执行时传选定的单个角度，拒绝会在运动前抛 ValueError。自碰撞时换途经点、对侧臂姿态或升降高度。
  执行 .ok 表示命令完成，.ik_error 是估计值。检查 goto 和 arc 返回的 .get("warning")。possible_slip 提示疑似失持，position_error 提示末端偏差较大。逐段检查实测 .at、.error_m、.err_deg，缺测或误差超出当前操作容差时先重新观测，勿直接闭爪或沿原路径继续。
