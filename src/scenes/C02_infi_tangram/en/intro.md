# Continuous Five-Piece Puzzle

Start with all five pieces seated. Stereo head cameras locate each piece for removal and return. AprilTags on the knobs mark grasp points. Corner tags and known slot geometry determine placement and orientation. Each tag measures 24 mm across the black square and 30 mm including the white border. The initial seated positions calibrate tag offsets. After each placement, the gripper moves away for a fresh image. The robot checks position and, on return, height and orientation.

The SDK handles images, IK and gripper control. The planner compares equivalent grasps 180° apart and follows continuous paths through waypoints. Scene modules compute tag poses, pick and place targets and trajectories.

For a physical robot, install `layout.py`, `vision.py` and `motion.py` under `metalbrew_playground/scenes/C02_infi_tangram/` in its Python environment. Update camera calibration, table height and gripper offsets before changing backends. Use the SDK robot frame for camera extrinsics and table height. Check calibration at the observation pose and verify wrist accuracy against slot clearance before running.
