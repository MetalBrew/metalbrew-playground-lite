- observe() 在 hands[side] 保留完整测量，摘要按指序给出各指峰值和拇指间距。
  robot.launch("hands",right=p,duration=.4) 异步执行。
- robot.preview_pose(joints,side=side,hand=p,cam=f) 可同时预览候选手形的五个指尖和掌心法向。
- 根据目标几何选择初始手型，结合实测指距、关节偏差和物体相对手的运动调整手型与接触位置。
