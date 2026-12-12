# Joint Range and Manipulability

Near a singularity, even a small end-effector motion may require high joint speeds. Look for **a broad working range with margin from singularities**.

## Motion margin from the Jacobian

The SDK Jacobian maps joint velocities to translational and rotational velocities. Scan three shoulder angles and wrist roll across three elbow angles on both arms. Record the worst minimum singular value for each combination. As it approaches zero, motion in at least one direction becomes difficult.

Translation and rotation have different units. Scale the rotational part with a characteristic length of 0.25 m. Changing this length shifts the balance between position and orientation flexibility.

## Find a usable range

Score intervals centered at zero using both volume and worst-case manipulability. This favors regions that remain useful around the center. The scatter plot projects selected dimensions and colors points by the worst score across the full pose combination.

Independent MuJoCo queries leave the robot and its joint limits unchanged.

The browser uses a coarse grid and bounded search. Reduce `spacing` for a finer comparison at higher cost. Finite samples cannot prove continuous feasibility. Check collisions and dynamics separately before choosing working poses.
