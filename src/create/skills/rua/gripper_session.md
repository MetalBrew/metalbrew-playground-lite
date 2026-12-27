- robot.launch("gripper",opening,side=side) 异步控制夹爪。抓取后用 robot.watch_grip(side,window_s=1.,drop_m=.002,closed_m=.002) 监测。
  m["sensors"]["grip."+side] 含开度、负载和 closed、closing_trend 警告。主动闭合前用 enabled=False 关闭监测。
  异步提起时用 robot.join(stop_if=...) 在本地识别空抓或打滑，按工具和物体确定阈值。
