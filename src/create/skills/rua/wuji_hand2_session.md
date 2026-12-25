- observe() keeps full measurements in hands[side]. Summaries give per-finger peaks and thumb gaps in finger order.
  robot.launch("hands",right=p,duration=.4) runs asynchronously. robot.watch_hand(side,fingers=["thumb","index","middle"],window_s=.8,drop_m=.003,error_rad=.12) watches a hold.
  Read m["sensors"]["hand."+side] for gaps_m, error_rad, effort, contact_candidates and warnings. contact_candidate, contact_lost, closing_trend, possible_slip and feedback_missing are clues only. Decide how to intervene. Disable with enabled=False.
