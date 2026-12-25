- robot.launch("gripper",opening,side=side) runs asynchronously. After grasping use robot.watch_grip(side,window_s=1.,drop_m=.002,closed_m=.002).
  Read m["sensors"]["grip."+side] for opening, effort and closed/closing_trend warnings. Disable with enabled=False before intentional closure.
  Use robot.join(stop_if=...) on a launched lift to catch empty grasps or slipping locally. Derive thresholds from this tool and object.
