- robot.goto(xyz,speed=.15) 保持朝向，by=delta 叠加偏移，省略 xyz 时相对当前 TCP。用 quaternion=wxyz 或 yaw、pitch、roll 指定朝向（度，按 Z-Y-X 顺序旋转，零姿态下正偏航向左、正俯仰向下）。
  robot.arc(center,angle,axis='z') 绕基座系指定轴同步旋转 TCP 位置和朝向，角度范围 ±180°。夹爪侧用 grip= 同步调节开度。
  robot.goto(left=xyz,right=xyz) 每侧可传 xyz 或 xyz+wxyz，返回 .tcps。
  dry_run=True 只规划，此时 goto 可传 yaw 和 pitch 列表，返回首组可行的 .yaw 和 .pitch（外层遍历 yaw）。执行时角度只传标量，拒绝的动作在运动前抛出 ValueError。
  .ok 表示命令完成，.ik_error 和 .duration 为估计值，实测 .at、.tcp、.error_m、.err_deg 可能滞后。
