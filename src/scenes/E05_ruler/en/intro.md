# End-Effector Displacement and Accuracy

When moving a gripper forward 20 mm, which frame defines forward? Convert a local displacement to world coordinates, execute it and measure actual tool travel.

## From tool coordinates to robot motion

Read the position and orientation of `grasp_tcp`. Rotate the local displacement into world coordinates and keep the original orientation. The default move is 20 mm in tool coordinates. World direction depends on the selected axis and current tool orientation.

`sim.move()` uses DAQP precision mode and the application scene’s position controller, speed limits and collision handling.

## Check displacement with feedback

Compare with the tabletop ruler. The numerical result uses the final MuJoCo TCP pose. Transform the measured displacement back to the initial tool frame and report all three components and target position error.

Try small moves on different axes. Each target starts at the current pose. Reset to restore the initial pose. Inspect the error message and pose if reach or collision constraints prevent a move.

This validates frame conversion and closed-loop execution in the browser model. It excludes physical assembly errors, compliance, calibration offsets and external measurement errors.
