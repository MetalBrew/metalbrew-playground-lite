- 调爪后开度可能继续收敛。自动监测在开度稳定后建立基准。m=robot.monitor(history=True)，g=m["sensors"].get("grip."+side) 可查 phase、target、width_m、effort 和 baseline_m（米）。settling 表示仍在收敛，settled 仅表示开度稳定。结合目标与实测差值、负载变化和物体跟随情况判断接触。
  m["events"] 中 closing_trend 表示持续收窄，closed 表示接近闭合。动作回执 possible_slip 提示疑似失持。用 robot.watch_grip(side,window_s=1.,drop_m=.002,closed_m=.002) 自定义监测，传 enabled=False 取消。异步调爪可用 robot.launch("gripper",opening,side=side)。
- 搬运中若预期夹爪保持一定开度，可定义 def stop(m): return m["sensors"].get("grip."+side,{}).get("warning")=="closed" 并用 robot.join(stop_if=stop)。该条件也能发现推理期间已闭合的夹爪。结合预期开度选条件，收窄也可能是主动调姿。
