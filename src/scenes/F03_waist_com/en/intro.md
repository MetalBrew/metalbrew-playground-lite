# Waist Center of Mass

Small errors in upper body mass distribution affect static waist torque. Focus on **the local x and y coordinates of the center of mass of `waist_pitch_link`** to see their effect on gravity compensation.

## Vary the pose and observe gravity torque

Hold mass and local z fixed. Generate static measurements over small waist roll and pitch ranges. Add unknown offsets, torque bias and noise to the measurement model. Query nominal gravity torque with `robot.model.copy()`.

Independent MuJoCo models provide poses and torques while the displayed robot stays unchanged. The same estimation and validation steps can use real static feedback later.

## Check identifiability even for two parameters

Compute sensitivities by central differences at ±1 mm, remove constant joint biases, normalize columns and solve with SVD. The singular value plot shows how well the data constrain each direction. Insufficient pose variation can make two unknowns difficult to distinguish.

Compare estimated offsets, uncertainty, effective rank and errors on held-out poses. A decrease in error is useful evidence alongside parameter bounds and identifiability.

Change sample count and waist pose coverage. Check stability and held-out improvement. Results leave MJCF and URDF unchanged. A local center-of-mass estimate alone cannot assess whole-body balance.
