- 重要夹取在闭爪前 robot.record('left') 录执行侧腕相机和同侧夹爪（右手换 right）。也可 robot.record('head',side='left') 或用空闲腕。试提或转移后在同一单元 robot.stop_recording() 冻结最近 10 秒，避免推理期间覆盖。仅一路，目标 30 Hz，60 秒自动停，新录制替换上次。
  r=robot.review(-2,0,origin='end',action=-1,interval=.2,count=12,width=256) 显示末次动作结束前两秒拼图和曲线。起止偏移用秒，origin 可选 start、end（按 robot.recording()['actions'] 索引，跳过预演）、latest（默认）、observe、previous（最近或上一次 observe）。最多 12 帧，间隔至少 1/30 秒，宽 96–320。按帧上实际时间比较物体相对指尖的位移与 r.curve 中 tcp_m、width_m、effort。无图、掉帧或被遮挡时换视角验证。
- 夹取前想好试提、转移、落座和撤手路径。尽量在同一 Python 单元内按反馈连续执行，避免悬空等待推理。每段检查实测开度和负载。异常时停止后续步骤并重新定位，返回具体阶段和读数，勿静默返回。
- 闭爪指令结束时实测开度大于 2 毫米且大于目标开度，自动监测该侧夹爪。m=robot.monitor() 可读 m["sensors"].get("grip."+side) 的 width_m、effort、warning 和 m["events"]。closed 或 closing_trend 可能是空抓或滑脱。未收到样本时用 robot.state() 复核。
  用 robot.watch_grip(side,window_s=1.,drop_m=.002,closed_m=.002) 自定义监测，手动监测在主动调爪前用 enabled=False 取消。robot.launch("gripper",opening,side=side) 可异步调爪。异步试提用 robot.join(stop_if=...) 在本地判断。
