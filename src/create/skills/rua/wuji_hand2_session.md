- observe() 在 hands[side] 保留完整测量，摘要按指序给出各指峰值和拇指间距。
  robot.launch("hands",right=p,duration=.4) 异步执行。用 robot.watch_hand(side,fingers=["thumb","index","middle"],window_s=.8,drop_m=.003,error_rad=.12) 监测持握。
  m["sensors"]["hand."+side] 含 gaps_m、error_rad、effort、contact_candidates 和警告。contact_candidate、contact_lost、closing_trend、possible_slip、feedback_missing 仅供判断，结合反馈决定如何干预。传 enabled=False 关闭监测。
- 标定空手基线时，先订阅再以计划抓取的完整手型空合。确认最新读数 baseline_ready 且手已停稳后，用相同参数再次调用 robot.watch_hand 并加 empty=True，记录该侧空手基线。重新张开、接近，再用相同目标闭合。仅 calibrated=True 时读取 excess_rad（逐关节扣除空载偏差后的各指峰值）和 extra_gap_m（相对空合多出的指距）。结合拇指和对指的持续偏差及试提画面判断持握状态。更换目标后重新标定或不带 empty 重新订阅。
- 根据目标几何选择初始手型，结合实测指距、关节偏差和物体相对手的运动调整手型与接触位置。
