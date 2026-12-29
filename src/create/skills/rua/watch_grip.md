- 动作回执中的 possible_slip 提示疑似失持。闭爪指令结束时实测开度大于 2 毫米且大于目标开度，自动监测该侧夹爪。m=robot.monitor() 可读 m["sensors"].get("grip."+side) 的 width_m、effort、warning 和 m["events"]。closed 或 closing_trend 可能是空抓或滑脱。未收到样本时用 robot.state() 复核。
  用 robot.watch_grip(side,window_s=1.,drop_m=.002,closed_m=.002) 自定义监测，手动监测在主动调爪前用 enabled=False 取消。robot.launch("gripper",opening,side=side) 可异步调爪。异步试提用 robot.join(stop_if=...) 在本地判断。
