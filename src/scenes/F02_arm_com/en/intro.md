# Arm Link Centers of Mass

Even at rest the joints counter gravity. Errors in mass distribution affect gravity compensation. Estimate center-of-mass offsets from static torques and ask **which parameters can these measurements distinguish?**

## Build a verifiable experiment

Use `robot.model.copy()` for independent MuJoCo gravity queries. Add small center-of-mass offsets, torque biases and noise to a measurement model. The fit only sees poses and torques. Keep the ground truth for evaluation.

Hold masses fixed and estimate local link centers of mass on both arms. Neither the displayed robot nor the scene model changes.

## From sensitivity to identifiable parameters

Perturb each coordinate by ±1 mm. Central differences give gravity torque sensitivity. Remove constant joint biases, normalize columns and use SVD to retain parameter directions supported by the data.

Neighboring links can produce similar gravity effects. Different parameter combinations can yield nearly identical torques. **A small residual alone cannot establish individual link accuracy.** Compare effective rank, singular values, uncertainty and identifiability flags.

## Check unseen poses

Hold out the final 25% of poses to compare torque errors before and after correction. Vary sample count, coverage and noise to evaluate stability. MJCF and URDF stay unchanged. For physical data, substitute filtered joint feedback from stationary poses.
